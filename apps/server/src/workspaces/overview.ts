import { problemKey, type Attention, type DriftRow, type MoneyRow, type Overview } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { ClaimService } from '../claims/service.ts';
import type { MarkService } from '../marks/service.ts';

export function buildOverview(ctx: Context, workspace: { id: string; currency: string }, marks: MarkService, claims: ClaimService): Overview {
  const { db } = ctx;
  const id = workspace.id;
  const totals = db
    .prepare('SELECT COUNT(*) AS invoices, COUNT(DISTINCT supplier_id) AS suppliers, COALESCE(SUM(line_count), 0) AS lines, MIN(issue_date) AS first, MAX(issue_date) AS last FROM invoices WHERE workspace_id = ?')
    .get(id) as { invoices: number; suppliers: number; lines: number; first: string | null; last: string | null };

  const money = new Map<string, MoneyRow>();
  const row = (currency: string): MoneyRow => {
    let entry = money.get(currency);
    if (!entry) {
      entry = { currency, toClaimE4: 0, toAskE4: 0, claimedE4: 0, recoveredE4: 0 };
      money.set(currency, entry);
    }
    return entry;
  };
  row(workspace.currency);
  const counts = { claim: 0, ask: 0, alert: 0 };
  for (const m of db.prepare("SELECT weight, currency, COUNT(*) AS n, SUM(impact_e4) AS total FROM marks WHERE workspace_id = ? AND status = 'open' GROUP BY weight, currency").all(id) as {
    weight: 'claim' | 'ask' | 'alert';
    currency: string;
    n: number;
    total: number;
  }[]) {
    counts[m.weight] += m.n;
    if (m.weight === 'claim') row(m.currency).toClaimE4 += m.total;
    if (m.weight === 'ask') row(m.currency).toAskE4 += m.total;
  }
  const allClaims = claims.list(id);
  for (const claim of allClaims) {
    if (claim.status === 'draft' || claim.status === 'sent') row(claim.currency).claimedE4 += Math.max(0, claim.totalE4 - claim.creditedE4);
    row(claim.currency).recoveredE4 += claim.creditedE4;
  }

  const attention: Attention[] = [
    ...marks.list(id, { status: 'open', weight: 'alert', limit: 5 }).rows.map((mark): Attention => ({ kind: 'alert', mark })),
    ...claims.suggestions(id).flatMap((s): Attention[] => {
      const claim = allClaims.find((c) => c.id === s.claimId);
      return claim
        ? [{ kind: 'credit', claim: { id: claim.id, reference: claim.reference, status: claim.status }, supplier: claim.supplier, creditNote: { id: s.invoiceId, number: s.number, date: s.date, amountE4: s.amountE4, currency: s.currency } }]
        : [];
    }),
    ...allClaims
      .filter((c) => c.overdue)
      .map((c): Attention => ({ kind: 'overdue', claim: { id: c.id, reference: c.reference, status: c.status }, supplier: c.supplier, deadline: c.deadline, outstandingE4: c.totalE4 - c.creditedE4, currency: c.currency })),
  ];

  const drift = (
    db
      .prepare(
        `SELECT s.id, s.name, s.currency, s.price_index, s.price_change,
           (SELECT COALESCE(SUM(i.net_e4), 0) FROM invoices i WHERE i.supplier_id = s.id AND i.kind = 'invoice' AND i.currency = s.currency) AS spend_e4
         FROM suppliers s WHERE s.workspace_id = ? AND s.price_change IS NOT NULL ORDER BY spend_e4 DESC LIMIT 8`,
      )
      .all(id) as { id: string; name: string; currency: string; price_index: string; price_change: number; spend_e4: number }[]
  )
    .map((s): DriftRow => ({ supplier: { id: s.id, name: s.name }, currency: s.currency, points: JSON.parse(s.price_index) as [string, number][], change: s.price_change, spendE4: s.spend_e4 }))
    .sort((a, b) => b.change - a.change);

  const groups = new Map<string, Overview['marks'][number]>();
  for (const mark of marks.list(id, { status: 'open', limit: 200 }).rows) {
    if (mark.weight === 'alert') continue;
    const group = groups.get(problemKey(mark));
    if (group) {
      group.count += 1;
      group.totalE4 += mark.impactE4;
    } else groups.set(problemKey(mark), { mark, count: 1, totalE4: mark.impactE4 });
  }

  return {
    invoiceCount: totals.invoices,
    supplierCount: totals.suppliers,
    lineCount: totals.lines,
    firstInvoice: totals.first,
    lastInvoice: totals.last,
    // Our own currency first, then the others by size.
    money: [...money.values()].sort(
      (a, b) => Number(b.currency === workspace.currency) - Number(a.currency === workspace.currency) || b.toClaimE4 + b.toAskE4 - a.toClaimE4 - a.toAskE4,
    ),
    counts,
    attention,
    marks: [...groups.values()].sort((a, b) => b.totalE4 - a.totalE4).slice(0, 6),
    drift,
  };
}
