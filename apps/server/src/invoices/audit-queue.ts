import {
  auditSupplier,
  dec,
  formatAccount,
  percentChange,
  priceIndex,
  round,
  sum,
  toE4,
  type AgreedPrice,
  type AuditInput,
  type Invoice,
  type ItemHistory,
  type Mark,
} from '@obelus/engine';
import type { Context } from '../context.ts';
import { tx } from '../db/connection.ts';
import { newId } from '../lib/ids.ts';
import { isoNow } from '../lib/time.ts';
import { bankAccountChanged } from '../mail/templates.ts';
import { readSettings } from '../workspaces/service.ts';
import type { Language } from '@obelus/i18n';
import { inLanguage } from '../lib/language.ts';

/** An audit waits until no new invoice came for this long, because large imports arrive in many parts. */
const QUIET_MS = 350;
/** But it never waits longer than this. */
const PATIENCE_MS = 10_000;

/**
 * Re-checks suppliers whose invoices, prices or terms changed. A request is only a timestamp on the supplier, so it
 * survives a restart, and importing a hundred files from one supplier leads to one audit instead of a hundred.
 */
export class AuditQueue {
  readonly #ctx: Context;
  /** Suppliers that may get more invoices any moment: when the first and the last of them came. */
  readonly #arriving = new Map<string, { first: number; last: number }>();
  #timer: NodeJS.Timeout | null = null;
  #stopped = false;

  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  request(supplierId: string): void {
    this.#ctx.db.prepare('UPDATE suppliers SET audit_requested_at = ? WHERE id = ?').run(isoNow(this.#ctx.clock), supplierId);
    this.#schedule();
  }

  /** Like request, for a new invoice. More of them may follow within a moment. */
  requestSoon(supplierId: string): void {
    const now = performance.now();
    this.#arriving.set(supplierId, { first: this.#arriving.get(supplierId)?.first ?? now, last: now });
    this.request(supplierId);
  }

  requestAll(workspaceId: string): void {
    this.#ctx.db.prepare('UPDATE suppliers SET audit_requested_at = ? WHERE workspace_id = ?').run(isoNow(this.#ctx.clock), workspaceId);
    this.#schedule();
  }

  /** Picks up work that was left over from before a restart. */
  start(): void {
    this.#schedule();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #schedule(delay = 60): void {
    if (this.#timer || this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#runNext({ patient: true })) this.#schedule(0);
      else if (this.#arriving.size > 0) this.#schedule(QUIET_MS / 3);
    }, delay);
    this.#timer.unref();
  }

  /** Finishes all waiting audits now. Used before answering when the result is needed right away. */
  drain(workspaceId?: string): void {
    while (this.#runNext({ workspaceId })) {
      // Each round handles one supplier.
    }
  }

  #runNext({ workspaceId, patient = false }: { workspaceId?: string | undefined; patient?: boolean }): boolean {
    const { db, log } = this.#ctx;
    const waiting = db
      .prepare(`SELECT id FROM suppliers WHERE audit_requested_at IS NOT NULL ${workspaceId ? 'AND workspace_id = @workspaceId' : ''} ORDER BY audit_requested_at`)
      .all(workspaceId ? { workspaceId } : {}) as { id: string }[];
    const now = performance.now();
    const next = waiting.find(({ id }) => {
      const arriving = this.#arriving.get(id);
      return !patient || !arriving || now - arriving.last >= QUIET_MS || now - arriving.first >= PATIENCE_MS;
    });
    if (waiting.length === 0) this.#arriving.clear();
    if (!next) return false;
    this.#arriving.delete(next.id);
    try {
      this.audit(next.id);
    } catch (error) {
      // One broken supplier must not block the others. It is audited again after its next change.
      log.error({ err: error, supplierId: next.id }, 'The audit of a supplier failed.');
      db.prepare('UPDATE suppliers SET audit_requested_at = NULL WHERE id = ?').run(next.id);
    }
    return true;
  }

  audit(supplierId: string): void {
    const { db, clock } = this.#ctx;
    const alerts = tx(db, () => {
      const input = this.#load(supplierId);
      const result = auditSupplier(input);
      this.#saveItems(supplierId, result.items);
      this.#savePriceIndex(supplierId, result.items);
      const fresh = this.#saveMarks(supplierId, result.marks, new Map(input.invoices.map((i) => [i.id, i.invoice])));
      db.prepare('UPDATE suppliers SET audit_requested_at = NULL, audited_at = ? WHERE id = ?').run(isoNow(clock), supplierId);
      return fresh.filter((m) => m.rule === 'bank_changed');
    });
    for (const alert of alerts) this.#warnAboutAccount(supplierId, alert);
  }

  #load(supplierId: string): AuditInput {
    const { db } = this.#ctx;
    const supplier = db
      .prepare('SELECT s.payment_days, s.discount_percent, w.vat_id AS our_vat, w.settings FROM suppliers s JOIN workspaces w ON w.id = s.workspace_id WHERE s.id = ?')
      .get(supplierId) as { payment_days: number | null; discount_percent: string | null; our_vat: string | null; settings: string };
    const invoices = (db.prepare('SELECT id, content FROM invoices WHERE supplier_id = ?').all(supplierId) as { id: string; content: string }[]).map((r) => ({
      id: r.id,
      invoice: JSON.parse(r.content) as Invoice,
    }));
    const agreed = db
      .prepare(
        `SELECT p.id, p.code, p.gtin, p.name, p.price, p.per, p.unit, p.min_quantity AS minQuantity, p.currency, p.valid_from AS validFrom, p.valid_to AS validTo, l.name AS source
         FROM agreed_prices p JOIN price_lists l ON l.id = p.price_list_id WHERE p.supplier_id = ? ORDER BY p.valid_from, p.rowid`,
      )
      .all(supplierId) as AgreedPrice[];
    const charges = db.prepare('SELECT label, key, max_amount AS maxAmount, max_percent AS maxPercent FROM allowed_charges WHERE supplier_id = ?').all(supplierId) as {
      label: string;
      key: string;
      maxAmount: string | null;
      maxPercent: string | null;
    }[];
    const accounts = db.prepare('SELECT account FROM supplier_accounts WHERE supplier_id = ? ORDER BY confirmed_at').all(supplierId) as { account: string }[];
    const floating = db.prepare('SELECT item_key FROM floating_items WHERE supplier_id = ?').all(supplierId) as { item_key: string }[];
    return {
      invoices,
      agreed,
      terms: {
        paymentDays: supplier.payment_days,
        discountPercent: supplier.discount_percent,
        charges,
        confirmedAccounts: accounts.map((a) => a.account),
        floatingItems: floating.map((f) => f.item_key),
      },
      settings: { ...readSettings(supplier), buyerVatId: supplier.our_vat },
    };
  }

  #saveItems(supplierId: string, items: ItemHistory[]): void {
    const { db } = this.#ctx;
    db.prepare('DELETE FROM items WHERE supplier_id = ?').run(supplierId);
    const insert = db.prepare(
      `INSERT OR REPLACE INTO items (supplier_id, key, code, gtin, name, unit, currency, last_price, change, pack_first, pack_now, first_date, last_date, invoice_count, spend_e4, points)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const item of items) {
      const last = item.points[item.points.length - 1];
      if (!last) continue;
      // Prices are only comparable within one currency and unit. The most recent ones are what the user cares about.
      const points = item.points.filter((p) => p.currency === last.currency && p.unit === last.unit);
      const first = points[0] ?? last;
      insert.run(
        supplierId,
        item.key,
        item.code,
        item.gtin,
        item.name,
        last.unit,
        last.currency,
        last.price,
        changePercent(first.comparable, last.comparable),
        item.pack?.first ?? null,
        item.pack?.now ?? null,
        first.date,
        last.date,
        new Set(points.map((p) => p.invoiceId)).size,
        toE4(sum(points.map((p) => p.net))),
        JSON.stringify(points.map((p) => [p.date, p.comparable])),
      );
    }
  }

  #savePriceIndex(supplierId: string, items: ItemHistory[]): void {
    const spend = new Map<string, ReturnType<typeof dec>>();
    for (const point of items.flatMap((i) => i.points)) spend.set(point.currency, (spend.get(point.currency) ?? dec(0)).plus(point.net));
    const currency = [...spend].sort((a, b) => b[1].cmp(a[1]))[0]?.[0] ?? null;
    const index = currency ? priceIndex(items, currency).map((p) => [p.date, Number(p.value)] as const) : [];
    const last = index[index.length - 1];
    const change = last && index.length > 1 ? Math.round((last[1] - 100) * 10) / 10 : null;
    this.#ctx.db.prepare('UPDATE suppliers SET currency = ?, price_index = ?, price_change = ? WHERE id = ?').run(currency, JSON.stringify(index), change, supplierId);
  }

  /**
   * Brings the stored marks in line with the audit. Decisions are kept: a mark that was dismissed or claimed is never
   * reopened or changed, and an open mark that no longer applies disappears.
   */
  #saveMarks(supplierId: string, marks: Mark[], invoices: Map<string, Invoice>): Mark[] {
    const { db, clock } = this.#ctx;
    const { workspace_id: workspaceId } = db.prepare('SELECT workspace_id FROM suppliers WHERE id = ?').get(supplierId) as { workspace_id: string };
    const existing = new Map(
      (db.prepare('SELECT id, key, status FROM marks WHERE supplier_id = ?').all(supplierId) as { id: string; key: string; status: string }[]).map((m) => [m.key, m]),
    );
    const insert = db.prepare(
      `INSERT INTO marks (id, workspace_id, supplier_id, invoice_id, key, rule, weight, line, item_key, item_name, item_code, impact_e4, currency, facts, created_at)
       VALUES (@id, @workspaceId, @supplierId, @invoiceId, @key, @rule, @weight, @line, @itemKey, @itemName, @itemCode, @impact, @currency, @facts, @now)`,
    );
    const update = db.prepare(
      'UPDATE marks SET weight = @weight, line = @line, item_key = @itemKey, item_name = @itemName, item_code = @itemCode, impact_e4 = @impact, currency = @currency, facts = @facts WHERE id = @id',
    );
    const now = isoNow(clock);
    const fresh: Mark[] = [];
    for (const mark of marks) {
      const known = existing.get(mark.key);
      existing.delete(mark.key);
      const line = mark.line === null ? undefined : invoices.get(mark.invoiceId)?.lines[mark.line];
      const values = {
        weight: mark.weight,
        line: mark.line,
        itemKey: mark.itemKey,
        itemName: line?.name ?? null,
        itemCode: line?.sellerCode ?? null,
        impact: toE4(mark.impact),
        currency: mark.currency,
        facts: JSON.stringify(mark.facts),
      };
      if (!known) {
        insert.run({ id: newId('mrk'), workspaceId, supplierId, invoiceId: mark.invoiceId, key: mark.key, rule: mark.rule, now, ...values });
        fresh.push(mark);
      } else if (known.status === 'open') update.run({ id: known.id, ...values });
    }
    const remove = db.prepare('DELETE FROM marks WHERE id = ?');
    for (const left of existing.values()) if (left.status === 'open') remove.run(left.id);
    return fresh;
  }

  /** The one mark that cannot wait for the weekly summary. */
  #warnAboutAccount(supplierId: string, mark: Mark): void {
    const { db, mailer, config, log, clock } = this.#ctx;
    const info = db
      .prepare(
        `SELECT s.name AS supplier, w.id AS workspace_id, w.name AS company, w.is_sample, i.number, i.issue_date FROM suppliers s
         JOIN workspaces w ON w.id = s.workspace_id JOIN invoices i ON i.id = ? WHERE s.id = ?`,
      )
      .get(mark.invoiceId, supplierId) as { supplier: string; workspace_id: string; company: string; is_sample: number; number: string; issue_date: string };
    // A change long ago, found while importing old invoices, is shown in the app but is no emergency.
    const ageDays = (clock.now().getTime() - Date.parse(info.issue_date)) / 86_400_000;
    if (info.is_sample === 1 || ageDays > 45) return;
    const people = db
      .prepare("SELECT u.email, u.language FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.role <> 'viewer' AND u.email_verified_at IS NOT NULL")
      .all(info.workspace_id) as { email: string; language: Language }[];
    const url = `${config.publicUrl}/app/w/${info.workspace_id}/invoices/${mark.invoiceId}`;
    for (const { email, language } of people) {
      mailer
        .send(inLanguage(language, () => bankAccountChanged(email, info.company, info.supplier, info.number, formatAccount(mark.facts['account'] ?? ''), url)))
        .catch((error: unknown) => log.error({ err: error }, 'Could not send a bank account warning.'));
    }
  }
}

/** Percentage change between two prices as a number with one decimal, for lists. */
function changePercent(first: string, last: string): number {
  const change = percentChange(dec(first), dec(last));
  return change ? Number(round(change, 1).toFixed()) : 0;
}
