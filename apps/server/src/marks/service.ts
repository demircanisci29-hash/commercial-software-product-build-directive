import { UNNAMED_CHARGE, chargeKey, type Facts, type RuleId, type Weight } from '@obelus/engine';
import type { ClaimStatus, MarkAction, MarkRow, MarkStatus, Page } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import { LANGUAGE_CODES, later, say } from '@obelus/i18n';
import { inLanguage } from '../lib/language.ts';

interface RawMark {
  id: string;
  rule: RuleId;
  weight: Weight;
  status: MarkStatus;
  impact_e4: number;
  currency: string;
  facts: string;
  line: number | null;
  item_key: string | null;
  item_name: string | null;
  item_code: string | null;
  note: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  supplier_id: string;
  supplier_name: string;
  invoice_id: string;
  number: string;
  issue_date: string;
  claim_id: string | null;
  claim_reference: string | null;
  claim_status: ClaimStatus | null;
}

const SELECT = `
  SELECT m.id, m.rule, m.weight, m.status, m.impact_e4, m.currency, m.facts, m.line, m.item_key, m.item_name, m.item_code, m.note, m.decided_at,
         u.name AS decided_by_name, m.supplier_id, s.name AS supplier_name, m.invoice_id, i.number, i.issue_date,
         m.claim_id, c.reference AS claim_reference, c.status AS claim_status
  FROM marks m
  JOIN suppliers s ON s.id = m.supplier_id
  JOIN invoices i ON i.id = m.invoice_id
  LEFT JOIN claims c ON c.id = m.claim_id
  LEFT JOIN users u ON u.id = m.decided_by`;

const toRow = (r: RawMark): MarkRow => ({
  id: r.id,
  rule: r.rule,
  weight: r.weight,
  status: r.status,
  impactE4: r.impact_e4,
  currency: r.currency,
  facts: JSON.parse(r.facts) as Facts,
  line: r.line,
  itemKey: r.item_key,
  itemName: r.item_name,
  itemCode: r.item_code,
  supplier: { id: r.supplier_id, name: r.supplier_name },
  invoice: { id: r.invoice_id, number: r.number, date: r.issue_date },
  claim: r.claim_id && r.claim_reference && r.claim_status ? { id: r.claim_id, reference: r.claim_reference, status: r.claim_status } : null,
  note: r.note,
  decidedBy: r.decided_by_name,
  decidedAt: r.decided_at,
});

export interface MarkFilter {
  status?: MarkStatus | undefined;
  weight?: Weight | undefined;
  supplierId?: string | undefined;
  after?: string | undefined;
  limit?: number | undefined;
}

/** Which actions make sense for which rule. */
const ACTIONS: Partial<Record<MarkAction, readonly RuleId[]>> = {
  accept_price: ['price_increase', 'pack_shrink'],
  hold_price: ['price_increase', 'pack_shrink'],
  float_price: ['price_increase', 'pack_shrink'],
  allow_charge: ['new_charge'],
  confirm_account: ['bank_changed'],
};

export class MarkService {
  readonly #ctx: Context;
  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  /** Alerts first, then the largest amounts. */
  list(workspaceId: string, filter: MarkFilter): Page<MarkRow> {
    const conditions = ['m.workspace_id = @workspaceId'];
    if (filter.status) conditions.push('m.status = @status');
    if (filter.weight) conditions.push('m.weight = @weight');
    if (filter.supplierId) conditions.push('m.supplier_id = @supplierId');
    const where = conditions.join(' AND ');
    const limit = Math.min(filter.limit ?? 50, 200);
    const offset = Math.max(0, Number.parseInt(filter.after ?? '0', 10) || 0);
    const values = { workspaceId, status: filter.status ?? null, weight: filter.weight ?? null, supplierId: filter.supplierId ?? null };
    const order = filter.status === 'open' || !filter.status ? "(m.weight = 'alert') DESC, m.impact_e4 DESC, i.issue_date DESC, m.id" : 'm.decided_at DESC, m.id';
    const { db } = this.#ctx;
    const rows = db.prepare(`${SELECT} WHERE ${where} ORDER BY ${order} LIMIT @limit OFFSET @offset`).all({ ...values, limit, offset }) as RawMark[];
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM marks m WHERE ${where}`).get(values) as { n: number };
    return { rows: rows.map(toRow), total: n, next: offset + rows.length < n ? String(offset + rows.length) : null };
  }

  ofInvoice(invoiceId: string): MarkRow[] {
    return (this.#ctx.db.prepare(`${SELECT} WHERE m.invoice_id = ? ORDER BY m.line IS NOT NULL, m.line, m.impact_e4 DESC, m.id`).all(invoiceId) as RawMark[]).map(toRow);
  }

  ofClaim(claimId: string): MarkRow[] {
    return (this.#ctx.db.prepare(`${SELECT} WHERE m.claim_id = ? ORDER BY m.weight, i.issue_date, i.number, m.line, m.id`).all(claimId) as RawMark[]).map(toRow);
  }

  get(workspaceId: string, id: string): MarkRow {
    const row = this.#ctx.db.prepare(`${SELECT} WHERE m.id = ? AND m.workspace_id = ?`).get(id, workspaceId) as RawMark | undefined;
    if (!row) throw notFound(say`This mark`);
    return toRow(row);
  }

  act(access: Access, id: string, action: MarkAction, options: { note?: string | undefined; maxAmount?: string | undefined; maxPercent?: string | undefined }): void {
    const { db, clock, audits } = this.#ctx;
    const mark = this.get(access.workspace.id, id);
    const allowed = ACTIONS[action];
    if (allowed && !allowed.includes(mark.rule)) throw new AppError(400, 'wrong_action', say`This cannot be done with this kind of mark.`);
    if (action === 'reopen') {
      if (mark.status !== 'stands') throw conflict('not_decided', say`This mark is already open.`);
    } else if (mark.status !== 'open') {
      throw conflict('already_decided', mark.status === 'claimed' ? say`This mark is already part of a claim.` : say`Someone already decided on this mark.`);
    }

    const now = isoNow(clock);
    const decide = db.prepare("UPDATE marks SET status = 'stands', note = ?, decided_by = ?, decided_at = ? WHERE id = ?");
    const { facts, supplier, itemKey } = mark;
    let reaudit = false;

    tx(db, () => {
      switch (action) {
        case 'stand':
          decide.run(options.note?.trim() || null, access.userId, now, id);
          break;
        case 'accept_price':
          decide.run(options.note?.trim() || later`New price accepted`, access.userId, now, id);
          break;
        case 'reopen':
          db.prepare("UPDATE marks SET status = 'open', note = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?").run(id);
          reaudit = true;
          break;
        case 'hold_price': {
          const price = facts['fair'] ?? facts['before'];
          if (!price) throw new AppError(400, 'wrong_action', say`The earlier price is not known.`);
          const listId = this.#heldPrices(supplier.id, access, mark.invoice.date);
          db.prepare(
            'INSERT INTO agreed_prices (id, price_list_id, supplier_id, code, gtin, name, price, unit, currency, valid_from) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ).run(newId('prc'), listId, supplier.id, mark.itemCode, this.#gtin(supplier.id, itemKey), mark.itemName ?? '', price, facts['unit'] ?? 'C62', mark.currency, mark.invoice.date);
          reaudit = true;
          break;
        }
        case 'float_price':
          decide.run(later`Market price, not watched any more`, access.userId, now, id);
          db.prepare('INSERT OR IGNORE INTO floating_items (supplier_id, item_key, created_at) VALUES (?, ?, ?)').run(supplier.id, itemKey, now);
          reaudit = true;
          break;
        case 'allow_charge':
          decide.run(later`Surcharge allowed`, access.userId, now, id);
          db.prepare(
            `INSERT INTO allowed_charges (id, supplier_id, label, key, max_amount, max_percent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (supplier_id, key) DO UPDATE SET max_amount = excluded.max_amount, max_percent = excluded.max_percent`,
          ).run(newId('chg'), supplier.id, facts['label'] ?? UNNAMED_CHARGE, chargeKey(facts['label'] ?? null, null), options.maxAmount ?? null, options.maxPercent ?? null, now);
          reaudit = true;
          break;
        case 'confirm_account':
          decide.run(later`Account confirmed with the supplier`, access.userId, now, id);
          db.prepare('INSERT OR IGNORE INTO supplier_accounts (supplier_id, account, confirmed_at, confirmed_by) VALUES (?, ?, ?, ?)').run(supplier.id, facts['account'], now, access.userId);
          reaudit = true;
          break;
      }
      logActivity(this.#ctx, {
        workspaceId: access.workspace.id,
        userId: access.userId,
        action: `mark_${action}`,
        subjectId: supplier.id,
        details: { rule: mark.rule, supplier: supplier.name, invoice: mark.invoice.number, ...(mark.itemName ? { item: mark.itemName } : {}), ...(facts['account'] ? { account: facts['account'] } : {}) },
      });
    });
    if (reaudit) audits.audit(supplier.id);
  }

  /** Lets several marks stand at once. */
  standMany(access: Access, ids: string[], note: string | undefined): number {
    const { db, clock } = this.#ctx;
    const update = db.prepare("UPDATE marks SET status = 'stands', note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND workspace_id = ? AND status = 'open'");
    return tx(db, () => {
      const changed = ids.reduce((n, id) => n + update.run(note?.trim() || null, access.userId, isoNow(clock), id, access.workspace.id).changes, 0);
      if (changed > 0) logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'marks_stand', details: { count: String(changed) } });
      return changed;
    });
  }

  #gtin(supplierId: string, itemKey: string | null): string | null {
    const row = this.#ctx.db.prepare('SELECT gtin FROM items WHERE supplier_id = ? AND key = ?').get(supplierId, itemKey) as { gtin: string | null } | undefined;
    return row?.gtin ?? null;
  }

  #heldPrices(supplierId: string, access: Access, from: string): string {
    const { db, clock } = this.#ctx;
    // The list carries a name in the language of whoever held a price first, and colleagues may use another one.
    const names = LANGUAGE_CODES.map((language) => inLanguage(language, () => say`Prices we hold`));
    const existing = db
      .prepare("SELECT id, valid_from FROM price_lists WHERE supplier_id = ? AND origin = 'manual' AND name IN (SELECT value FROM json_each(?))")
      .get(supplierId, JSON.stringify(names)) as { id: string; valid_from: string } | undefined;
    if (existing) {
      if (from < existing.valid_from) db.prepare('UPDATE price_lists SET valid_from = ? WHERE id = ?').run(from, existing.id);
      return existing.id;
    }
    const id = newId('lst');
    const name = say`Prices we hold`;
    db.prepare("INSERT INTO price_lists (id, workspace_id, supplier_id, name, origin, valid_from, created_by, created_at) VALUES (?, ?, ?, ?, 'manual', ?, ?, ?)").run(
      id,
      access.workspace.id,
      supplierId,
      name,
      from,
      access.userId,
      isoNow(clock),
    );
    return id;
  }
}
