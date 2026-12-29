import { normaliseName, type DocumentKind, type Invoice } from '@obelus/engine';
import type { ClaimStatus, InvoiceDetail, InvoiceRow, Page } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { conflict, notFound } from '../lib/errors.ts';
import { logActivity } from '../lib/activity.ts';
import type { MarkService } from '../marks/service.ts';
import { searchTerms } from './words.ts';
import { say } from '@obelus/i18n';

export interface InvoiceFilter {
  q?: string | undefined;
  supplierId?: string | undefined;
  /** `marked` has open marks, `clean` has none. */
  show?: 'all' | 'marked' | 'clean' | 'credit_notes' | undefined;
  after?: string | undefined;
  limit?: number | undefined;
}

interface RawInvoice {
  id: string;
  kind: DocumentKind;
  number: string;
  issue_date: string;
  due_date: string | null;
  supplier_id: string;
  supplier_name: string;
  currency: string;
  net_e4: number;
  payable_e4: number;
  line_count: number;
  open_marks: number;
  open_e4: number;
  alerts: number;
}

export class InvoiceService {
  readonly #ctx: Context;
  readonly #marks: MarkService;

  constructor(ctx: Context, marks: MarkService) {
    this.#ctx = ctx;
    this.#marks = marks;
  }

  list(workspaceId: string, filter: InvoiceFilter): Page<InvoiceRow> {
    const { db } = this.#ctx;
    const conditions = ['i.workspace_id = @workspaceId'];
    const open = "SELECT 1 FROM marks m WHERE m.invoice_id = i.id AND m.status = 'open'";
    if (filter.supplierId) conditions.push('i.supplier_id = @supplierId');
    if (filter.show === 'marked') conditions.push(`EXISTS (${open})`);
    if (filter.show === 'clean') conditions.push(`i.kind = 'invoice' AND NOT EXISTS (${open})`);
    if (filter.show === 'credit_notes') conditions.push("i.kind = 'credit_note'");
    const terms = filter.q ? searchTerms(filter.q) : [];
    if (filter.q && terms.length === 0) conditions.push('FALSE');
    const suppliers = terms.length > 0 ? (db.prepare('SELECT id, name FROM suppliers WHERE workspace_id = ?').all(workspaceId) as { id: string; name: string }[]).map((s) => ({ id: s.id, name: normaliseName(s.name) })) : [];
    const search: Record<string, string> = {};
    terms.forEach((term, i) => {
      // Folded words hold letters and digits only, so there is nothing to escape.
      search[`word${i}`] = `%${term}%`;
      search[`named${i}`] = JSON.stringify(suppliers.filter((s) => s.name.includes(term)).map((s) => s.id));
      conditions.push(`(i.id IN (SELECT invoice_id FROM invoice_words WHERE workspace_id = @workspaceId AND words LIKE @word${i}) OR i.supplier_id IN (SELECT value FROM json_each(@named${i})))`);
    });
    const values = { workspaceId, supplierId: filter.supplierId ?? null, ...search };
    const where = `FROM invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE ${conditions.join(' AND ')}`;
    const limit = Math.min(filter.limit ?? 60, 200);
    const offset = Math.max(0, Number.parseInt(filter.after ?? '0', 10) || 0);
    const rows = db
      .prepare(
        `SELECT i.id, i.kind, i.number, i.issue_date, i.due_date, i.supplier_id, s.name AS supplier_name, i.currency, i.net_e4, i.payable_e4, i.line_count,
           (SELECT COUNT(*) FROM marks m WHERE m.invoice_id = i.id AND m.status = 'open') AS open_marks,
           (SELECT COALESCE(SUM(m.impact_e4), 0) FROM marks m WHERE m.invoice_id = i.id AND m.status = 'open') AS open_e4,
           (SELECT COUNT(*) FROM marks m WHERE m.invoice_id = i.id AND m.status = 'open' AND m.weight = 'alert') AS alerts
         ${where} ORDER BY i.issue_date DESC, i.number DESC, i.id LIMIT @limit OFFSET @offset`,
      )
      .all({ ...values, limit, offset }) as RawInvoice[];
    const { n } = db.prepare(`SELECT COUNT(*) AS n ${where}`).get(values) as { n: number };
    return {
      rows: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        number: r.number,
        issueDate: r.issue_date,
        dueDate: r.due_date,
        supplier: { id: r.supplier_id, name: r.supplier_name },
        currency: r.currency,
        netE4: r.net_e4,
        payableE4: r.payable_e4,
        lineCount: r.line_count,
        openMarks: r.open_marks,
        openE4: r.open_e4,
        hasAlert: r.alerts > 0,
      })),
      total: n,
      next: offset + rows.length < n ? String(offset + rows.length) : null,
    };
  }

  detail(workspaceId: string, id: string): InvoiceDetail {
    const { db } = this.#ctx;
    const row = db
      .prepare(
        `SELECT i.id, i.supplier_id, s.name AS supplier_name, i.issue_date, i.number, i.content, i.created_at, d.filename, d.media_type, d.size,
           c.id AS claim_id, c.reference, c.status
         FROM invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN documents d ON d.id = i.document_id
         LEFT JOIN claim_credits k ON k.invoice_id = i.id LEFT JOIN claims c ON c.id = k.claim_id WHERE i.id = ? AND i.workspace_id = ?`,
      )
      .get(id, workspaceId) as
      | {
          id: string;
          supplier_id: string;
          supplier_name: string;
          issue_date: string;
          number: string;
          content: string;
          created_at: string;
          filename: string | null;
          media_type: string | null;
          size: number | null;
          claim_id: string | null;
          reference: string | null;
          status: ClaimStatus | null;
        }
      | undefined;
    if (!row) throw notFound(say`This invoice`);
    const neighbour = (direction: 'before' | 'after') =>
      (
        db
          .prepare(
            `SELECT id FROM invoices WHERE supplier_id = @supplier AND (issue_date, number, id) ${direction === 'before' ? '<' : '>'} (@date, @number, @id)
             ORDER BY issue_date ${direction === 'before' ? 'DESC' : 'ASC'}, number ${direction === 'before' ? 'DESC' : 'ASC'}, id ${direction === 'before' ? 'DESC' : 'ASC'} LIMIT 1`,
          )
          .get({ supplier: row.supplier_id, date: row.issue_date, number: row.number, id }) as { id: string } | undefined
      )?.id ?? null;
    return {
      id: row.id,
      supplier: { id: row.supplier_id, name: row.supplier_name },
      invoice: JSON.parse(row.content) as Invoice,
      marks: this.#marks.ofInvoice(id),
      document: row.filename && row.media_type && row.size !== null ? { filename: row.filename, mediaType: row.media_type, size: row.size } : null,
      importedAt: row.created_at,
      previous: neighbour('before'),
      following: neighbour('after'),
      creditedTo: row.claim_id && row.reference && row.status ? { id: row.claim_id, reference: row.reference, status: row.status } : null,
    };
  }

  document(workspaceId: string, id: string): { filename: string; mediaType: string; bytes: Buffer } {
    const row = this.#ctx.db
      .prepare('SELECT d.sha256, d.filename, d.media_type FROM invoices i JOIN documents d ON d.id = i.document_id WHERE i.id = ? AND i.workspace_id = ?')
      .get(id, workspaceId) as { sha256: string; filename: string; media_type: string } | undefined;
    if (!row) throw notFound(say`The original file`);
    return { filename: row.filename, mediaType: row.media_type, bytes: this.#ctx.files.get(workspaceId, row.sha256) };
  }

  remove(access: Access, id: string): void {
    const { db, files, audits } = this.#ctx;
    const workspaceId = access.workspace.id;
    const row = db
      .prepare('SELECT i.supplier_id, i.number, i.document_id, d.sha256, s.name FROM invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN documents d ON d.id = i.document_id WHERE i.id = ? AND i.workspace_id = ?')
      .get(id, workspaceId) as { supplier_id: string; number: string; document_id: string | null; sha256: string | null; name: string } | undefined;
    if (!row) throw notFound(say`This invoice`);
    const claimed = db.prepare('SELECT c.reference FROM marks m JOIN claims c ON c.id = m.claim_id WHERE m.invoice_id = ? LIMIT 1').get(id) as { reference: string } | undefined;
    if (claimed) throw conflict('in_claim', say`This invoice is part of claim ${claimed.reference}. Remove it from the claim first.`);
    const orphan = tx(db, () => {
      db.prepare('DELETE FROM invoices WHERE id = ?').run(id);
      logActivity(this.#ctx, { workspaceId, userId: access.userId, action: 'invoice_deleted', details: { supplier: row.name, invoice: row.number } });
      if (!row.document_id || db.prepare('SELECT 1 FROM invoices WHERE document_id = ?').get(row.document_id)) return false;
      db.prepare('DELETE FROM documents WHERE id = ?').run(row.document_id);
      return true;
    });
    if (orphan && row.sha256) files.remove(workspaceId, row.sha256);
    audits.audit(row.supplier_id);
  }
}
