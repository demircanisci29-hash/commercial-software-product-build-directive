import {
  PRICE_LIST_FIELDS,
  addDays,
  comparePriceLists,
  dec,
  guessColumns,
  readPriceList,
  readWorkbook,
  round,
  sum,
  surchargeLines,
  type ColumnMap,
  type Invoice,
  type PriceEntry,
} from '@obelus/engine';
import type { PriceListPreview } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow, today } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import type { SupplierService } from './service.ts';
import { say } from '@obelus/i18n';

export interface TableChoice {
  sheet?: number | undefined;
  header?: number | undefined;
  columns?: ColumnMap | undefined;
}

export interface PriceListInput {
  name: string;
  validFrom: string;
  /** `replace` ends every earlier price. `update` only ends the prices of products in this list. */
  mode: 'replace' | 'update';
  currency: string;
}

type StoredPrice = PriceEntry & { id: string; currency: string };

export class PriceListService {
  readonly #ctx: Context;
  readonly #suppliers: SupplierService;

  constructor(ctx: Context, suppliers: SupplierService) {
    this.#ctx = ctx;
    this.#suppliers = suppliers;
  }

  #read(supplierId: string, bytes: Uint8Array, choice: TableChoice) {
    const sheets = readWorkbook(bytes);
    // Price lists often have a cover sheet, so start with the sheet that looks most like a table of prices.
    const guesses = sheets.map((s) => guessColumns(s.rows, PRICE_LIST_FIELDS));
    const best = guesses.reduce((b, g, i) => (Object.keys(g.columns).length > Object.keys(guesses[b]?.columns ?? {}).length ? i : b), 0);
    const sheet = Math.min(choice.sheet ?? best, sheets.length - 1);
    const rows = sheets[sheet]?.rows ?? [];
    const guess = guesses[sheet] ?? { header: -1, columns: {} };
    let { header, columns } = { header: choice.header ?? guess.header, columns: choice.columns ?? guess.columns };
    if (!choice.columns) {
      const saved = this.#ctx.db.prepare('SELECT price_columns FROM suppliers WHERE id = ?').get(supplierId) as { price_columns: string | null };
      const remembered = saved.price_columns ? (JSON.parse(saved.price_columns) as { headings: string[]; header: number; columns: ColumnMap }) : null;
      // Use last time's choice when the file still has the same headings.
      if (remembered && rows[remembered.header]?.join('|') === remembered.headings.join('|')) ({ header, columns } = remembered);
    }
    return { sheets: sheets.map((s) => s.name), sheet, rows, header, columns };
  }

  /** Prices that apply today and later. */
  #current(supplierId: string): StoredPrice[] {
    return this.#ctx.db
      .prepare(
        `SELECT id, code, gtin, name, price, per, unit, min_quantity AS minQuantity, currency, valid_from AS validFrom, valid_to AS validTo
         FROM agreed_prices WHERE supplier_id = ? AND (valid_to IS NULL OR valid_to >= ?) ORDER BY valid_from`,
      )
      .all(supplierId, today(this.#ctx.clock)) as StoredPrice[];
  }

  preview(access: Access, supplierId: string, filename: string, bytes: Uint8Array, choice: TableChoice): PriceListPreview {
    const supplier = this.#suppliers.record(access.workspace.id, supplierId);
    const table = this.#read(supplierId, bytes, choice);
    const usable = table.columns.price !== undefined;
    const { entries, problems, skipped } = usable ? readPriceList(table.rows, table.header, table.columns) : { entries: [], problems: [], skipped: 0 };
    return {
      sheets: table.sheets,
      sheet: table.sheet,
      header: table.header,
      columns: table.columns,
      rows: table.rows.slice(0, 25).map((r) => r.slice(0, 40).map((c) => c.slice(0, 80))),
      problems: problems.slice(0, 100),
      priceCount: entries.length,
      skipped,
      changes: comparePriceLists(this.#current(supplierId), entries),
      suggestedName: filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || say`Price list`,
      currency: entries.find((e) => e.currency)?.currency ?? supplier.currency ?? access.workspace.currency,
    };
  }

  save(access: Access, supplierId: string, bytes: Uint8Array, choice: TableChoice, input: PriceListInput): { listId: string; prices: number } {
    const table = this.#read(supplierId, bytes, choice);
    if (table.columns.price === undefined) throw new AppError(422, 'no_price_column', say`Choose the column with the price first.`);
    const { entries } = readPriceList(table.rows, table.header, table.columns);
    if (entries.length === 0) throw new AppError(422, 'no_prices', say`There are no prices in these columns.`);
    const listId = this.#store(access, supplierId, 'file', entries, input);
    this.#ctx.db
      .prepare('UPDATE suppliers SET price_columns = ? WHERE id = ?')
      .run(JSON.stringify({ headings: table.rows[table.header] ?? [], header: table.header, columns: table.columns }), supplierId);
    return { listId, prices: entries.length };
  }

  #store(access: Access, supplierId: string, origin: 'file' | 'invoice' | 'manual', entries: PriceEntry[], input: PriceListInput): string {
    const { db, clock } = this.#ctx;
    const supplier = this.#suppliers.record(access.workspace.id, supplierId);
    const listId = newId('lst');
    tx(db, () => {
      const lastDay = addDays(input.validFrom, -1);
      const current = db
        .prepare('SELECT id, code, gtin, name, price, per, unit, min_quantity AS minQuantity, currency, valid_from AS validFrom, valid_to AS validTo FROM agreed_prices WHERE supplier_id = ? AND (valid_to IS NULL OR valid_to >= ?)')
        .all(supplierId, input.validFrom) as StoredPrice[];
      const changes = comparePriceLists(current, entries);
      const replaced = new Set(changes.flatMap((c) => (c.after && c.before ? [(c.before as StoredPrice).id] : [])));
      const end = db.prepare('UPDATE agreed_prices SET valid_to = ? WHERE id = ?');
      const drop = db.prepare('DELETE FROM agreed_prices WHERE id = ?');
      for (const price of current) {
        if (input.mode === 'update' && !replaced.has(price.id)) continue;
        // A price that would end before it began was never in force.
        if ((price.validFrom as string) > lastDay) drop.run(price.id);
        else end.run(lastDay, price.id);
      }
      db.prepare('INSERT INTO price_lists (id, workspace_id, supplier_id, name, origin, valid_from, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        listId,
        access.workspace.id,
        supplierId,
        input.name,
        origin,
        input.validFrom,
        access.userId,
        isoNow(clock),
      );
      const insert = db.prepare(
        'INSERT INTO agreed_prices (id, price_list_id, supplier_id, code, gtin, name, price, per, unit, min_quantity, currency, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const e of entries) {
        const from = e.validFrom && e.validFrom > input.validFrom ? e.validFrom : input.validFrom;
        insert.run(newId('prc'), listId, supplierId, e.code, e.gtin, e.name, e.price, e.per, e.unit, e.minQuantity, e.currency ?? input.currency, from, e.validTo && e.validTo >= from ? e.validTo : null);
      }
      logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'prices_agreed', subjectId: supplierId, details: { supplier: supplier.name, list: input.name, count: String(entries.length) } });
    });
    this.#ctx.audits.audit(supplierId);
    return listId;
  }

  /** Makes the prices of an invoice the agreed ones, for suppliers who never send a price list. */
  fromInvoice(access: Access, invoiceId: string): { supplierId: string; prices: number } {
    const row = this.#ctx.db.prepare('SELECT supplier_id, content FROM invoices WHERE id = ? AND workspace_id = ?').get(invoiceId, access.workspace.id) as
      | { supplier_id: string; content: string }
      | undefined;
    if (!row) throw notFound(say`This invoice`);
    const invoice = JSON.parse(row.content) as Invoice;
    if (invoice.kind !== 'invoice') throw conflict('credit_note', say`Prices cannot be taken from a credit note.`);
    const fees = surchargeLines(invoice.lines);
    const entries = new Map<string, PriceEntry>();
    invoice.lines.forEach((line, index) => {
      if (fees.has(index) || dec(line.quantity).lte(0) || dec(line.net).lte(0)) return;
      const allowances = sum(line.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
      const price = dec(line.price).div(line.priceBase).minus(allowances.div(line.quantity));
      if (price.lte(0)) return;
      const key = `${line.sellerCode ?? line.gtin ?? line.name}|${line.unit}`;
      if (entries.has(key)) return;
      entries.set(key, {
        code: line.sellerCode,
        gtin: line.gtin,
        name: line.name,
        // Keep "45.00 per 100" as it was instead of turning it into 0.45 with rounding.
        price: allowances.eq(0) ? line.price : round(price, 6).toFixed(),
        per: allowances.eq(0) ? line.priceBase : '1',
        unit: line.unit,
        minQuantity: '0',
        currency: invoice.currency,
        validFrom: null,
        validTo: null,
      });
    });
    if (entries.size === 0) throw new AppError(422, 'no_prices', say`This invoice has no lines with a price.`);
    this.#store(access, row.supplier_id, 'invoice', [...entries.values()], { name: say`Prices from invoice ${invoice.number}`, validFrom: invoice.issueDate, mode: 'update', currency: invoice.currency });
    return { supplierId: row.supplier_id, prices: entries.size };
  }

  addPrice(access: Access, supplierId: string, entry: PriceEntry & { currency: string }, validFrom: string): void {
    this.#store(access, supplierId, 'manual', [entry], { name: say`${entry.name}, entered by hand`.slice(0, 80), validFrom, mode: 'update', currency: entry.currency });
  }

  endPrice(access: Access, supplierId: string, priceId: string): void {
    const { db } = this.#ctx;
    this.#suppliers.record(access.workspace.id, supplierId);
    const removed = tx(db, () => {
      const row = db.prepare('DELETE FROM agreed_prices WHERE id = ? AND supplier_id = ? RETURNING price_list_id').get(priceId, supplierId) as { price_list_id: string } | undefined;
      if (row) db.prepare('DELETE FROM price_lists WHERE id = ? AND NOT EXISTS (SELECT 1 FROM agreed_prices WHERE price_list_id = price_lists.id)').run(row.price_list_id);
      return row;
    });
    if (!removed) throw notFound(say`This price`);
    this.#ctx.audits.audit(supplierId);
  }

  removeList(access: Access, supplierId: string, listId: string): void {
    const supplier = this.#suppliers.record(access.workspace.id, supplierId);
    const row = this.#ctx.db.prepare('DELETE FROM price_lists WHERE id = ? AND supplier_id = ? RETURNING name').get(listId, supplierId) as { name: string } | undefined;
    if (!row) throw notFound(say`This price list`);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'price_list_deleted', subjectId: supplierId, details: { supplier: supplier.name, list: row.name } });
    this.#ctx.audits.audit(supplierId);
  }
}
