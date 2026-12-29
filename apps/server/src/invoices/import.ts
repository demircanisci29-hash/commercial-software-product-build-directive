import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  InvoiceReadError,
  dataNameOf,
  fileKind,
  invoiceNumberKey,
  isReturnInvoice,
  normaliseId,
  readInvoices,
  toE4,
  unpackArchive,
  type Invoice,
} from '@obelus/engine';
import type { ImportRow, ImportedFile } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { WorkspaceRow } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow } from '../lib/time.ts';
import { matchSupplier } from '../suppliers/match.ts';
import type { WorkspaceService } from '../workspaces/service.ts';
import { sha256 } from './files.ts';
import { say, sayLater } from '@obelus/i18n';

export type ImportSource = ImportRow['source'];

/** What there is to say about an upload besides the result of each file. */
export interface Tally {
  /** Pictures of invoices whose data came with them. */
  pictures: number;
}

const MEDIA_TYPES: Record<string, string> = { xml: 'application/xml', pdf: 'application/pdf', signed: 'application/pkcs7-mime' };

export class ImportService {
  readonly #ctx: Context;
  readonly #workspaces: WorkspaceService;

  constructor(ctx: Context, workspaces: WorkspaceService) {
    this.#ctx = ctx;
    this.#workspaces = workspaces;
  }

  begin(workspace: WorkspaceRow, userId: string | null, source: ImportSource): string {
    const id = newId('imp');
    this.#ctx.db.prepare('INSERT INTO imports (id, workspace_id, user_id, source, created_at) VALUES (?, ?, ?, ?, ?)').run(id, workspace.id, userId, source, isoNow(this.#ctx.clock));
    return id;
  }

  /** An upload may arrive in several requests that belong together. */
  resume(workspace: WorkspaceRow, importId: string): string {
    const row = this.#ctx.db.prepare('SELECT id FROM imports WHERE id = ? AND workspace_id = ?').get(importId, workspace.id);
    if (!row) throw notFound(say`This import`);
    return importId;
  }

  /** Imports one uploaded file. Archives are unpacked, so one file can give many results. */
  async addFile(workspace: WorkspaceRow, importId: string, filename: string, bytes: Uint8Array, tally: Tally = { pictures: 0 }, depth = 0): Promise<ImportedFile[]> {
    if (fileKind(bytes, filename) === 'zip') {
      const results: ImportedFile[] = [];
      const before = tally.pictures;
      try {
        for (const entry of depth < 2 ? unpackArchive(bytes) : []) {
          if (entry.tooLarge) results.push(this.#record(importId, entry.name, 'failed', say`This file is larger than 25 MB.`));
          else results.push(...(await this.addFile(workspace, importId, entry.name, entry.bytes, tally, depth + 1)));
        }
      } catch (error) {
        results.push(this.#record(importId, filename, 'failed', this.#explain(error, filename)));
      }
      return results.length > 0 || tally.pictures > before ? results : [this.#record(importId, filename, 'failed', say`There are no invoices in this archive.`)];
    }
    // Reading keeps the server busy. Between two files, everyone else gets their turn.
    await nextTurn();

    const hash = sha256(bytes);
    const { db } = this.#ctx;
    const known = db
      .prepare('SELECT i.id, i.number, s.name FROM documents d JOIN invoices i ON i.document_id = d.id JOIN suppliers s ON s.id = i.supplier_id WHERE d.workspace_id = ? AND d.sha256 = ? LIMIT 1')
      .get(workspace.id, hash) as { id: string; number: string; name: string } | undefined;
    if (known) return [this.#record(importId, filename, 'duplicate', say`This file was imported before.`, known.id, `${known.name}, ${known.number}`)];

    let invoices: Invoice[];
    try {
      invoices = readInvoices(bytes, filename);
    } catch (error) {
      if (error instanceof InvoiceReadError && error.code === 'pdf_without_data' && this.#hasData(importId, filename)) {
        tally.pictures += 1;
        return [];
      }
      return [this.#record(importId, filename, 'failed', this.#explain(error, filename))];
    }
    const document = { hash, filename, bytes, mediaType: MEDIA_TYPES[fileKind(bytes, filename)] ?? 'application/octet-stream' };
    return invoices.map((invoice) => this.addInvoice(workspace, importId, filename, invoice, document));
  }

  addInvoice(
    workspace: WorkspaceRow,
    importId: string,
    filename: string,
    invoice: Invoice,
    document: { hash: string; filename: string; bytes: Uint8Array; mediaType: string } | null,
  ): ImportedFile {
    const { db, clock, files, audits } = this.#ctx;
    const ours = normaliseId(workspace.vat_id);
    if (ours && [invoice.seller.vatId, invoice.seller.taxId].includes(ours)) {
      if (!isReturnInvoice(invoice)) return this.#record(importId, filename, 'failed', say`This is an invoice you sent, not one you received.`);
      // In Turkey, the buyer writes the invoice for a return. It works like a credit note from the supplier.
      invoice = { ...invoice, seller: invoice.buyer, buyer: invoice.seller };
    }
    const result = tx(db, (): { outcome: ImportedFile; supplierId: string | null } => {
      const supplier = matchSupplier(this.#ctx, workspace.id, invoice.seller);
      const numberKey = invoiceNumberKey(invoice.number);
      const payable = toE4(invoice.totals.payable);
      const label = `${invoice.seller.name || say`Unnamed supplier`}, ${invoice.number}`;
      // The same invoice often arrives twice, once as XML and once as PDF.
      const same = db
        .prepare('SELECT id FROM invoices WHERE supplier_id = ? AND number_key = ? AND issue_date = ? AND payable_e4 = ? AND kind = ?')
        .get(supplier.id, numberKey, invoice.issueDate, payable, invoice.kind) as { id: string } | undefined;
      if (same) return { outcome: this.#record(importId, filename, 'duplicate', say`You already have this invoice.`, same.id, label), supplierId: null };

      if (invoice.kind === 'invoice' && !this.#workspaces.countInvoice(workspace)) {
        if (supplier.created) db.prepare('DELETE FROM suppliers WHERE id = ?').run(supplier.id);
        return { outcome: this.#record(importId, filename, 'limit', say`Your plan’s invoices for this month are used up.`, null, label), supplierId: null };
      }

      const now = isoNow(clock);
      let documentId: string | null = null;
      if (document) {
        const existing = db.prepare('SELECT id FROM documents WHERE workspace_id = ? AND sha256 = ?').get(workspace.id, document.hash) as { id: string } | undefined;
        documentId = existing?.id ?? newId('doc');
        if (!existing) {
          db.prepare('INSERT INTO documents (id, workspace_id, sha256, filename, media_type, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
            documentId,
            workspace.id,
            document.hash,
            document.filename.slice(0, 200),
            document.mediaType,
            document.bytes.length,
            now,
          );
          files.put(workspace.id, document.hash, document.bytes);
        }
      }
      const id = newId('inv');
      db.prepare(
        `INSERT INTO invoices (id, workspace_id, supplier_id, document_id, kind, number, number_key, issue_date, due_date, currency, net_e4, tax_e4, payable_e4, line_count, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        workspace.id,
        supplier.id,
        documentId,
        invoice.kind,
        invoice.number.slice(0, 200),
        numberKey,
        invoice.issueDate,
        invoice.dueDate,
        invoice.currency,
        toE4(invoice.totals.net),
        toE4(invoice.totals.tax),
        payable,
        invoice.lines.length,
        JSON.stringify(invoice),
        now,
      );
      db.prepare('INSERT INTO invoice_words (workspace_id, invoice_id, words) SELECT workspace_id, id, words_of(content) FROM invoices WHERE id = ?').run(id);
      return { outcome: this.#record(importId, filename, 'imported', invoice.warnings[0] ? sayLater(invoice.warnings[0]) : null, id, label), supplierId: supplier.id };
    });
    if (result.supplierId) audits.requestSoon(result.supplierId);
    return result.outcome;
  }

  /** True when the data of this picture came with the same upload. */
  #hasData(importId: string, filename: string): boolean {
    const read = this.#ctx.db.prepare("SELECT 1 FROM import_files WHERE import_id = ? AND outcome <> 'failed' AND filename = ? COLLATE NOCASE LIMIT 1");
    return read.get(importId, dataNameOf(filename).slice(0, 200)) !== undefined;
  }

  #explain(error: unknown, filename: string): string {
    if (error instanceof InvoiceReadError) return error.message;
    this.#ctx.log.error({ err: error, filename }, 'An invoice could not be read because of an unexpected error.');
    return say`Something went wrong while reading this file. It was logged so that we can look into it.`;
  }

  #record(importId: string, filename: string, outcome: ImportedFile['outcome'], message: string | null, invoiceId: string | null = null, label: string | null = null): ImportedFile {
    this.#ctx.db
      .prepare('INSERT INTO import_files (id, import_id, filename, outcome, message, invoice_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('fil'), importId, filename.slice(0, 200), outcome, message, invoiceId, isoNow(this.#ctx.clock));
    return { filename, outcome, message, invoiceId, label };
  }

  list(workspaceId: string): ImportRow[] {
    const { db } = this.#ctx;
    const rows = db
      .prepare(
        `SELECT i.id, i.source, i.created_at, u.name AS by_name,
                COALESCE(SUM(f.outcome = 'imported'), 0) AS imported, COALESCE(SUM(f.outcome = 'duplicate'), 0) AS duplicate,
                COALESCE(SUM(f.outcome IN ('failed', 'limit')), 0) AS failed
         FROM imports i LEFT JOIN import_files f ON f.import_id = i.id LEFT JOIN users u ON u.id = i.user_id
         WHERE i.workspace_id = ? GROUP BY i.id HAVING COUNT(f.id) > 0 ORDER BY i.created_at DESC LIMIT 25`,
      )
      .all(workspaceId) as { id: string; source: ImportSource; created_at: string; by_name: string | null; imported: number; duplicate: number; failed: number }[];
    const problems = db.prepare("SELECT filename, message FROM import_files WHERE import_id = ? AND outcome IN ('failed', 'limit') ORDER BY created_at LIMIT 50");
    return rows.map((r) => ({
      id: r.id,
      source: r.source,
      createdAt: r.created_at,
      by: r.by_name,
      imported: r.imported,
      duplicate: r.duplicate,
      failed: r.failed,
      problems: r.failed > 0 ? (problems.all(r.id) as { filename: string; message: string }[]) : [],
    }));
  }
}
