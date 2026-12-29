import { chargeKey, languageForCountry, type Invoice, type LetterLanguage } from '@obelus/engine';
import type { AgreedPriceRow, ItemRow, PriceListRow, SupplierDetail, SupplierRow } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { AppError, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow, today } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import { say } from '@obelus/i18n';

interface SupplierRecord {
  id: string;
  name: string;
  vat_id: string | null;
  country: string | null;
  email: string | null;
  language: LetterLanguage | null;
  payment_days: number | null;
  discount_percent: string | null;
  notes: string;
  currency: string | null;
  price_index: string;
  price_change: number | null;
}

export interface SupplierInput {
  name: string;
  email: string | null;
  language: LetterLanguage;
  paymentDays: number | null;
  discountPercent: string | null;
  notes: string;
}

export class SupplierService {
  readonly #ctx: Context;
  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  record(workspaceId: string, id: string): SupplierRecord {
    const row = this.#ctx.db.prepare('SELECT * FROM suppliers WHERE id = ? AND workspace_id = ?').get(id, workspaceId) as SupplierRecord | undefined;
    if (!row) throw notFound(say`This supplier`);
    return row;
  }

  list(workspaceId: string): SupplierRow[] {
    const now = today(this.#ctx.clock);
    const rows = this.#ctx.db
      .prepare(
        `SELECT s.id, s.name, s.country, s.currency, s.price_change,
           (SELECT COUNT(*) FROM invoices i WHERE i.supplier_id = s.id AND i.kind = 'invoice') AS invoice_count,
           (SELECT MAX(i.issue_date) FROM invoices i WHERE i.supplier_id = s.id) AS last_invoice,
           (SELECT COALESCE(SUM(CASE i.kind WHEN 'invoice' THEN i.net_e4 ELSE -ABS(i.net_e4) END), 0) FROM invoices i WHERE i.supplier_id = s.id AND i.currency = s.currency) AS spend_e4,
           (SELECT COUNT(*) FROM marks m WHERE m.supplier_id = s.id AND m.status = 'open') AS open_marks,
           (SELECT COALESCE(SUM(m.impact_e4), 0) FROM marks m WHERE m.supplier_id = s.id AND m.status = 'open' AND m.currency = s.currency) AS open_e4,
           (SELECT COALESCE(SUM(k.amount_e4), 0) FROM claim_credits k JOIN claims c ON c.id = k.claim_id WHERE c.supplier_id = s.id AND c.currency = s.currency) AS recovered_e4,
           (SELECT COUNT(*) FROM agreed_prices p WHERE p.supplier_id = s.id AND p.valid_from <= @now AND (p.valid_to IS NULL OR p.valid_to >= @now)) AS agreed_prices
         FROM suppliers s WHERE s.workspace_id = @workspaceId ORDER BY s.name COLLATE NOCASE`,
      )
      .all({ workspaceId, now }) as {
      id: string;
      name: string;
      country: string | null;
      currency: string | null;
      price_change: number | null;
      invoice_count: number;
      last_invoice: string | null;
      spend_e4: number;
      open_marks: number;
      open_e4: number;
      recovered_e4: number;
      agreed_prices: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      country: r.country,
      invoiceCount: r.invoice_count,
      lastInvoice: r.last_invoice,
      spend: r.currency ? { currency: r.currency, amountE4: r.spend_e4 } : null,
      openMarks: r.open_marks,
      openE4: r.open_e4,
      recoveredE4: r.recovered_e4,
      priceChange: r.price_change,
      agreedPrices: r.agreed_prices,
    }));
  }

  detail(access: Access, id: string): SupplierDetail {
    const { db } = this.#ctx;
    const s = this.record(access.workspace.id, id);
    const summary = this.list(access.workspace.id).find((r) => r.id === id) as SupplierRow;
    const { first_invoice: firstInvoice } = db.prepare('SELECT MIN(issue_date) AS first_invoice FROM invoices WHERE supplier_id = ?').get(id) as { first_invoice: string | null };
    const { n: claimed } = db
      .prepare(
        `SELECT COALESCE(SUM(m.impact_e4), 0) - COALESCE((SELECT SUM(k.amount_e4) FROM claim_credits k JOIN claims c2 ON c2.id = k.claim_id WHERE c2.supplier_id = @id AND c2.status IN ('draft', 'sent')), 0) AS n
         FROM marks m JOIN claims c ON c.id = m.claim_id WHERE c.supplier_id = @id AND c.status IN ('draft', 'sent')`,
      )
      .get({ id }) as { n: number };
    return {
      id: s.id,
      name: s.name,
      country: s.country,
      vatId: s.vat_id,
      email: s.email,
      language: s.language ?? languageForCountry(s.country),
      paymentDays: s.payment_days,
      discountPercent: s.discount_percent,
      notes: s.notes,
      invoiceCount: summary.invoiceCount,
      firstInvoice,
      lastInvoice: summary.lastInvoice,
      currency: s.currency ?? access.workspace.currency,
      spendE4: summary.spend?.amountE4 ?? 0,
      openE4: summary.openE4,
      openMarks: summary.openMarks,
      claimedE4: Math.max(0, claimed),
      recoveredE4: summary.recoveredE4,
      index: JSON.parse(s.price_index) as [string, number][],
      accounts: this.#accounts(id),
      charges: (db.prepare('SELECT id, label, max_amount, max_percent FROM allowed_charges WHERE supplier_id = ? ORDER BY label COLLATE NOCASE').all(id) as {
        id: string;
        label: string;
        max_amount: string | null;
        max_percent: string | null;
      }[]).map((c) => ({ id: c.id, label: c.label, maxAmount: c.max_amount, maxPercent: c.max_percent })),
      items: this.#items(id),
      priceLists: this.priceLists(id),
    };
  }

  /** Bank accounts seen on invoices, oldest first. */
  #accounts(id: string): SupplierDetail['accounts'] {
    const { db } = this.#ctx;
    const seen = new Map<string, { first: string; last: string }>();
    for (const row of db.prepare("SELECT issue_date, json_extract(content, '$.accounts') AS accounts FROM invoices WHERE supplier_id = ? ORDER BY issue_date, id").all(id) as {
      issue_date: string;
      accounts: string;
    }[]) {
      for (const { id: account } of JSON.parse(row.accounts) as Invoice['accounts']) {
        const entry = seen.get(account);
        if (entry) entry.last = row.issue_date;
        else seen.set(account, { first: row.issue_date, last: row.issue_date });
      }
    }
    const confirmed = new Map(
      (db.prepare('SELECT a.account, a.confirmed_at, u.name FROM supplier_accounts a LEFT JOIN users u ON u.id = a.confirmed_by WHERE a.supplier_id = ?').all(id) as {
        account: string;
        confirmed_at: string;
        name: string | null;
      }[]).map((a) => [a.account, a]),
    );
    return [...seen].map(([account, dates], index) => {
      const check = confirmed.get(account);
      return {
        account,
        firstSeen: dates.first,
        lastSeen: dates.last,
        first: index === 0,
        confirmed: check !== undefined,
        confirmedBy: check?.name ?? null,
        confirmedAt: check?.confirmed_at ?? null,
      };
    });
  }

  #items(id: string): ItemRow[] {
    const { db } = this.#ctx;
    const now = today(this.#ctx.clock);
    const floating = new Set((db.prepare('SELECT item_key FROM floating_items WHERE supplier_id = ?').all(id) as { item_key: string }[]).map((f) => f.item_key));
    const agreed = new Map<string, { id: string; price: string; per: string; unit: string }>();
    for (const p of db
      .prepare("SELECT id, code, gtin, name, price, per, unit FROM agreed_prices WHERE supplier_id = ? AND min_quantity = '0' AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?) ORDER BY valid_from")
      .all(id, now, now) as { id: string; code: string | null; gtin: string | null; name: string; price: string; per: string; unit: string }[]) {
      const value = { id: p.id, price: p.price, per: p.per, unit: p.unit };
      if (p.code) agreed.set(`c:${p.code.toUpperCase()}`, value);
      if (p.gtin) agreed.set(`g:${p.gtin}`, value);
      agreed.set(`n:${p.name.toLowerCase()}`, value);
    }
    const rows = db.prepare('SELECT * FROM items WHERE supplier_id = ? ORDER BY spend_e4 DESC').all(id) as {
      key: string;
      code: string | null;
      gtin: string | null;
      name: string;
      unit: string;
      currency: string;
      last_price: string;
      change: number;
      pack_first: string | null;
      pack_now: string | null;
      first_date: string;
      last_date: string;
      invoice_count: number;
      spend_e4: number;
      points: string;
    }[];
    return rows.map((r) => ({
      key: r.key,
      code: r.code,
      name: r.name,
      unit: r.unit,
      currency: r.currency,
      lastPrice: r.last_price,
      pack: r.pack_first && r.pack_now ? { first: r.pack_first, now: r.pack_now } : null,
      firstDate: r.first_date,
      lastDate: r.last_date,
      invoiceCount: r.invoice_count,
      spendE4: r.spend_e4,
      change: r.change,
      points: (JSON.parse(r.points) as [string, string][]).slice(-200).map(([date, price]) => [date, Number(price)]),
      agreed:
        (r.code ? agreed.get(`c:${r.code.toUpperCase()}`) : undefined) ??
        (r.gtin ? agreed.get(`g:${r.gtin}`) : undefined) ??
        (r.code ? undefined : agreed.get(`n:${r.name.toLowerCase()}`)) ??
        null,
      floating: floating.has(r.key),
    }));
  }

  priceLists(id: string): PriceListRow[] {
    const now = today(this.#ctx.clock);
    return (
      this.#ctx.db
        .prepare(
          `SELECT l.id, l.name, l.origin, l.valid_from, l.created_at, u.name AS by_name,
             (SELECT COUNT(*) FROM agreed_prices p WHERE p.price_list_id = l.id) AS price_count,
             (SELECT COUNT(*) FROM agreed_prices p WHERE p.price_list_id = l.id AND p.valid_from <= @now AND (p.valid_to IS NULL OR p.valid_to >= @now)) AS active_count
           FROM price_lists l LEFT JOIN users u ON u.id = l.created_by WHERE l.supplier_id = @id ORDER BY l.valid_from DESC, l.created_at DESC`,
        )
        .all({ id, now }) as { id: string; name: string; origin: PriceListRow['origin']; valid_from: string; created_at: string; by_name: string | null; price_count: number; active_count: number }[]
    ).map((l) => ({ id: l.id, name: l.name, origin: l.origin, validFrom: l.valid_from, createdAt: l.created_at, createdBy: l.by_name, priceCount: l.price_count, activeCount: l.active_count }));
  }

  prices(workspaceId: string, id: string): AgreedPriceRow[] {
    this.record(workspaceId, id);
    return this.#ctx.db
      .prepare(
        `SELECT p.id, p.code, p.gtin, p.name, p.price, p.per, p.unit, p.min_quantity AS minQuantity, p.currency, p.valid_from AS validFrom, p.valid_to AS validTo, l.name AS list
         FROM agreed_prices p JOIN price_lists l ON l.id = p.price_list_id WHERE p.supplier_id = ? ORDER BY p.valid_to IS NOT NULL, p.name COLLATE NOCASE, p.min_quantity + 0, p.valid_from DESC LIMIT 20000`,
      )
      .all(id) as AgreedPriceRow[];
  }

  update(access: Access, id: string, input: SupplierInput): void {
    const before = this.record(access.workspace.id, id);
    this.#ctx.db
      .prepare('UPDATE suppliers SET name = ?, email = ?, language = ?, payment_days = ?, discount_percent = ?, notes = ? WHERE id = ?')
      .run(input.name, input.email, input.language, input.paymentDays, input.discountPercent, input.notes, id);
    this.#log(access, 'supplier_updated', id, { supplier: input.name });
    if (before.payment_days !== input.paymentDays || before.discount_percent !== input.discountPercent) this.#ctx.audits.audit(id);
  }

  addCharge(access: Access, id: string, input: { label: string; maxAmount: string | null; maxPercent: string | null }): void {
    const supplier = this.record(access.workspace.id, id);
    const key = chargeKey(input.label, null);
    this.#ctx.db
      .prepare(
        `INSERT INTO allowed_charges (id, supplier_id, label, key, max_amount, max_percent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (supplier_id, key) DO UPDATE SET label = excluded.label, max_amount = excluded.max_amount, max_percent = excluded.max_percent`,
      )
      .run(newId('chg'), id, input.label, key, input.maxAmount, input.maxPercent, isoNow(this.#ctx.clock));
    this.#log(access, 'charge_allowed', id, { supplier: supplier.name, charge: input.label });
    this.#ctx.audits.audit(id);
  }

  removeCharge(access: Access, id: string, chargeId: string): void {
    this.record(access.workspace.id, id);
    if (this.#ctx.db.prepare('DELETE FROM allowed_charges WHERE id = ? AND supplier_id = ?').run(chargeId, id).changes === 0) throw notFound(say`This surcharge`);
    this.#ctx.audits.audit(id);
  }

  setFloating(access: Access, id: string, itemKey: string, on: boolean): void {
    this.record(access.workspace.id, id);
    if (on) this.#ctx.db.prepare('INSERT OR IGNORE INTO floating_items (supplier_id, item_key, created_at) VALUES (?, ?, ?)').run(id, itemKey, isoNow(this.#ctx.clock));
    else this.#ctx.db.prepare('DELETE FROM floating_items WHERE supplier_id = ? AND item_key = ?').run(id, itemKey);
    this.#ctx.audits.audit(id);
  }

  /** Two entries for one supplier become one. Used when an invoice came in under a different name. */
  merge(access: Access, fromId: string, intoId: string): void {
    const { db } = this.#ctx;
    const from = this.record(access.workspace.id, fromId);
    const into = this.record(access.workspace.id, intoId);
    if (fromId === intoId) throw new AppError(400, 'same_supplier', say`Choose a different supplier.`);
    tx(db, () => {
      for (const table of ['supplier_identities', 'invoices', 'price_lists', 'agreed_prices', 'claims', 'marks']) db.prepare(`UPDATE ${table} SET supplier_id = ? WHERE supplier_id = ?`).run(intoId, fromId);
      for (const table of ['supplier_accounts', 'allowed_charges', 'floating_items']) db.prepare(`UPDATE OR IGNORE ${table} SET supplier_id = ? WHERE supplier_id = ?`).run(intoId, fromId);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(fromId);
      this.#log(access, 'suppliers_merged', intoId, { supplier: into.name, other: from.name });
    });
    this.#ctx.audits.audit(intoId);
  }

  remove(access: Access, id: string): void {
    const { db, files } = this.#ctx;
    const supplier = this.record(access.workspace.id, id);
    const documents = db.prepare('SELECT DISTINCT d.id, d.sha256 FROM documents d JOIN invoices i ON i.document_id = d.id WHERE i.supplier_id = ?').all(id) as { id: string; sha256: string }[];
    tx(db, () => {
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
      for (const document of documents) db.prepare('DELETE FROM documents WHERE id = ? AND NOT EXISTS (SELECT 1 FROM invoices WHERE document_id = documents.id)').run(document.id);
      this.#log(access, 'supplier_deleted', id, { supplier: supplier.name });
    });
    for (const document of documents) {
      if (!db.prepare('SELECT 1 FROM documents WHERE id = ?').get(document.id)) files.remove(access.workspace.id, document.sha256);
    }
  }

  #log(access: Access, action: string, id: string, details: Record<string, string>): void {
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action, subjectId: id, details });
  }
}
