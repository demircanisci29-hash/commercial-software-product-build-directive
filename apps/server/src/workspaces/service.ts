import { DEFAULT_SETTINGS, RULE_IDS, normaliseId, type RuleId } from '@obelus/engine';
import { PLANS, STARTER_INVOICES, type CheckSettings, type PlanId, type Usage, type Workspace, type WorkspaceRef } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access, WorkspaceRow } from '../auth/guard.ts';
import type { UserRow } from '../auth/service.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import { counted, say, sayLater } from '@obelus/i18n';

export interface BillingRow {
  id: string;
  owner_id: string;
  plan: PlanId;
  billing_interval: 'month' | 'year' | null;
  status: 'active' | 'past_due' | 'cancelled';
  starter_left: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  period_end: string | null;
  cancel_at_period_end: number;
}

export function readSettings(row: Pick<WorkspaceRow, 'settings'>): CheckSettings {
  const saved = JSON.parse(row.settings) as Partial<CheckSettings>;
  return {
    pricePercent: saved.pricePercent ?? DEFAULT_SETTINGS.pricePercent,
    increasePercent: saved.increasePercent ?? DEFAULT_SETTINGS.increasePercent,
    minImpact: saved.minImpact ?? DEFAULT_SETTINGS.minImpact,
    disabledRules: (saved.disabledRules ?? []).filter((r): r is RuleId => RULE_IDS.includes(r)),
  };
}

export class WorkspaceService {
  readonly #ctx: Context;
  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  list(userId: string): WorkspaceRef[] {
    const rows = this.#ctx.db
      .prepare(
        'SELECT w.id, w.name, w.currency, w.is_sample, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY w.is_sample, w.name COLLATE NOCASE',
      )
      .all(userId) as { id: string; name: string; currency: string; is_sample: number; role: WorkspaceRef['role'] }[];
    return rows.map((r) => ({ id: r.id, name: r.name, role: r.role, currency: r.currency, isSample: r.is_sample === 1 }));
  }

  /** The billing account a user owns. It is created with the first company. */
  billingAccountOf(user: UserRow): BillingRow {
    const { db, clock } = this.#ctx;
    const existing = db.prepare('SELECT * FROM billing_accounts WHERE owner_id = ? ORDER BY created_at LIMIT 1').get(user.id) as BillingRow | undefined;
    if (existing) return existing;
    const id = newId('bil');
    db.prepare('INSERT INTO billing_accounts (id, owner_id, starter_left, created_at) VALUES (?, ?, ?, ?)').run(id, user.id, STARTER_INVOICES, isoNow(clock));
    return this.billingAccount(id);
  }

  billingAccount(id: string): BillingRow {
    return this.#ctx.db.prepare('SELECT * FROM billing_accounts WHERE id = ?').get(id) as BillingRow;
  }

  companyCount(billingAccountId: string): number {
    return (this.#ctx.db.prepare('SELECT COUNT(*) AS n FROM workspaces WHERE billing_account_id = ? AND is_sample = 0').get(billingAccountId) as { n: number }).n;
  }

  create(user: UserRow, input: { name: string; country: string; currency: string; vatId: string | null; sample?: boolean }): string {
    const { db, clock } = this.#ctx;
    return tx(db, () => {
      const billing = this.billingAccountOf(user);
      const limit = PLANS[billing.plan].companies;
      if (!input.sample && limit !== null && this.companyCount(billing.id) >= limit) {
        throw new AppError(402, 'company_limit', say`The ${sayLater(PLANS[billing.plan].name)} plan includes ${counted(limit, 'company', 'companies')}. Choose a larger plan to add another.`);
      }
      const id = newId('ws');
      db.prepare('INSERT INTO workspaces (id, billing_account_id, name, country, currency, vat_id, is_sample, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        billing.id,
        input.name,
        input.country,
        input.currency,
        normaliseId(input.vatId),
        input.sample ? 1 : 0,
        isoNow(clock),
      );
      db.prepare("INSERT INTO memberships (workspace_id, user_id, role, digest, created_at) VALUES (?, ?, 'owner', ?, ?)").run(id, user.id, input.sample ? 0 : 1, isoNow(clock));
      logActivity(this.#ctx, { workspaceId: id, userId: user.id, action: 'company_created', details: { name: input.name } });
      return id;
    });
  }

  describe(access: Access): Workspace {
    const { workspace, role, userId } = access;
    const { db } = this.#ctx;
    const queue = { claim: 0, ask: 0, alert: 0 };
    for (const row of db.prepare("SELECT weight, COUNT(*) AS n FROM marks WHERE workspace_id = ? AND status = 'open' GROUP BY weight").all(workspace.id) as {
      weight: keyof typeof queue;
      n: number;
    }[]) queue[row.weight] = row.n;
    const digest = db.prepare('SELECT digest FROM memberships WHERE workspace_id = ? AND user_id = ?').get(workspace.id, userId) as { digest: number };
    return {
      id: workspace.id,
      name: workspace.name,
      role,
      currency: workspace.currency,
      isSample: workspace.is_sample === 1,
      country: workspace.country,
      vatId: workspace.vat_id,
      settings: readSettings(workspace),
      digest: digest.digest === 1,
      usage: this.usage(workspace.billing_account_id),
      auditing: this.isAuditing(workspace.id),
      queue,
    };
  }

  isAuditing(workspaceId: string): boolean {
    return this.#ctx.db.prepare('SELECT 1 FROM suppliers WHERE workspace_id = ? AND audit_requested_at IS NOT NULL LIMIT 1').get(workspaceId) !== undefined;
  }

  update(access: Access, input: { name: string; country: string; currency: string; vatId: string | null }): void {
    const vatId = normaliseId(input.vatId);
    this.#ctx.db
      .prepare('UPDATE workspaces SET name = ?, country = ?, currency = ?, vat_id = ? WHERE id = ?')
      .run(input.name, input.country, input.currency, vatId, access.workspace.id);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'company_updated' });
    // The VAT number decides whether an invoice is addressed to us.
    if (vatId !== access.workspace.vat_id) this.#ctx.audits.requestAll(access.workspace.id);
  }

  updateSettings(access: Access, settings: CheckSettings): void {
    this.#ctx.db.prepare('UPDATE workspaces SET settings = ? WHERE id = ?').run(JSON.stringify(settings), access.workspace.id);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'checks_updated' });
    this.#ctx.audits.requestAll(access.workspace.id);
  }

  setDigest(access: Access, on: boolean): void {
    this.#ctx.db.prepare('UPDATE memberships SET digest = ? WHERE workspace_id = ? AND user_id = ?').run(on ? 1 : 0, access.workspace.id, access.userId);
  }

  remove(access: Access): void {
    const { db, files } = this.#ctx;
    const { id, billing_account_id: accountId, is_sample: isSample } = access.workspace;
    // Without a company there is no page left on which to cancel.
    if (isSample === 0 && this.companyCount(accountId) === 1) this.#refuseWhileSubscribed(accountId);
    db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    files.removeWorkspace(id);
  }

  /** Removes what belongs only to this person. Companies with real invoices have to be deleted one by one first. */
  removeOwned(user: UserRow): void {
    const { db, files } = this.#ctx;
    const owned = db.prepare('SELECT w.id, w.name, w.is_sample FROM workspaces w JOIN billing_accounts b ON b.id = w.billing_account_id WHERE b.owner_id = ? ORDER BY w.name').all(user.id) as { id: string; name: string; is_sample: number }[];
    const real = owned.filter((w) => w.is_sample === 0).map((w) => w.name);
    if (real.length > 0) throw conflict('owns_companies', real.length === 1 ? say`You own ${real.join(', ')}. Delete this company first, under Settings, Your data.` : say`You own ${real.join(', ')}. Delete these companies first, under Settings, Your data.`);
    for (const { id } of db.prepare('SELECT id FROM billing_accounts WHERE owner_id = ?').all(user.id) as { id: string }[]) this.#refuseWhileSubscribed(id);
    for (const { id } of owned) {
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
      files.removeWorkspace(id);
    }
    db.prepare('DELETE FROM billing_accounts WHERE owner_id = ?').run(user.id);
  }

  #refuseWhileSubscribed(accountId: string): void {
    const { stripe_subscription_id: subscription, cancel_at_period_end: ends } = this.billingAccount(accountId);
    if (subscription && ends === 0) throw conflict('still_subscribed', say`Your paid plan would go on and cost money. Cancel it first, under Settings, Plan, Manage subscription.`);
  }

  // --- Usage ---------------------------------------------------------------------------------------------------------

  usage(billingAccountId: string): Usage {
    const account = this.billingAccount(billingAccountId);
    const row = this.#ctx.db.prepare('SELECT invoices FROM usage WHERE billing_account_id = ? AND month = ?').get(billingAccountId, this.#month()) as
      | { invoices: number }
      | undefined;
    const plan = effectivePlan(account);
    return { plan, used: row?.invoices ?? 0, limit: PLANS[plan].invoicesPerMonth, starterLeft: account.starter_left };
  }

  /** Counts one checked invoice. Returns false when the allowance is used up. */
  countInvoice(workspace: WorkspaceRow): boolean {
    if (workspace.is_sample === 1) return true;
    const { db } = this.#ctx;
    const id = workspace.billing_account_id;
    if (db.prepare('UPDATE billing_accounts SET starter_left = starter_left - 1 WHERE id = ? AND starter_left > 0').run(id).changes === 1) return true;
    const { used, limit } = this.usage(id);
    if (used >= limit) return false;
    db.prepare(
      'INSERT INTO usage (billing_account_id, month, invoices) VALUES (?, ?, 1) ON CONFLICT (billing_account_id, month) DO UPDATE SET invoices = invoices + 1',
    ).run(id, this.#month());
    return true;
  }

  #month(): string {
    return isoNow(this.#ctx.clock).slice(0, 7);
  }
}

/** A subscription that ended falls back to the free plan. Late payments keep the plan while the provider retries. */
export const effectivePlan = (account: BillingRow): PlanId => (account.status === 'cancelled' ? 'free' : account.plan);
