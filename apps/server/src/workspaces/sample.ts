import { addDays } from '@obelus/engine';
import { sampleSet } from '@obelus/samples';
import type { Context } from '../context.ts';
import { workspaceAccess } from '../auth/guard.ts';
import type { UserRow } from '../auth/service.ts';
import { today } from '../lib/time.ts';
import type { ClaimService } from '../claims/service.ts';
import type { ImportService } from '../invoices/import.ts';
import type { MarkService } from '../marks/service.ts';
import type { PriceListService } from '../suppliers/price-lists.ts';
import type { WorkspaceService } from './service.ts';

interface Services {
  workspaces: WorkspaceService;
  imports: ImportService;
  prices: PriceListService;
  marks: MarkService;
  claims: ClaimService;
}

/**
 * Creates a company with a year of made-up invoices. The files take the same way through the app as real ones, and
 * nothing is written to the results directly. Only two claims are dated back, so that there is a history to look at.
 */
export async function createSample(ctx: Context, services: Services, user: UserRow): Promise<string> {
  const { db, clock, audits } = ctx;
  const date = today(clock);
  const set = sampleSet(date);
  const workspaceId = services.workspaces.create(user, { ...set.company, currency: 'EUR', sample: true });
  const access = workspaceAccess(ctx, user.id, workspaceId);
  const encode = (text: string) => new TextEncoder().encode(text);

  const importId = services.imports.begin(access.workspace, user.id, 'sample');
  for (const file of set.files) await services.imports.addFile(access.workspace, importId, file.name, encode(file.xml));

  const supplierId = (key: keyof typeof set.suppliers) =>
    (db.prepare('SELECT id FROM suppliers WHERE workspace_id = ? AND vat_id = ?').get(workspaceId, set.suppliers[key].vatId) as { id: string }).id;
  db.prepare('UPDATE suppliers SET payment_days = 30 WHERE id = ?').run(supplierId('mill'));
  for (const list of [set.priceList, set.coffeePriceList]) {
    services.prices.save(access, supplierId(list.supplier), encode(list.csv), {}, { name: list.name, validFrom: list.validFrom, mode: 'replace', currency: 'EUR' });
  }
  audits.drain(workspaceId);

  const open = (key: keyof typeof set.suppliers, rule: string) =>
    services.marks.list(workspaceId, { status: 'open', supplierId: supplierId(key), limit: 200 }).rows.filter((m) => m.rule === rule);
  const backdate = (claimId: string, sentOn: string) => {
    const moment = `${sentOn}T09:12:00.000Z`;
    db.prepare('UPDATE claims SET sent_on = ?, deadline = ?, created_at = ? WHERE id = ?').run(sentOn, addDays(sentOn, 14), moment, claimId);
    db.prepare('UPDATE activity SET created_at = ? WHERE subject_id = ?').run(moment, claimId);
  };

  // The coffee roaster charged too much in spring and sent a credit note that names the claim.
  const coffee = open('coffee', 'above_agreed');
  const [settled] = coffee.length > 0 ? services.claims.addMarks(access, coffee.map((m) => m.id)) : [];
  if (settled && coffee[0]) {
    services.claims.markSent(access, settled);
    backdate(settled, addDays(coffee[0].invoice.date, 6));
    const [credit] = services.claims.suggestions(workspaceId, settled);
    if (credit) services.claims.addCredit(access, settled, { amountE4: credit.amountE4, invoiceId: credit.invoiceId, note: '', creditedOn: credit.date });
  }

  // The packaging supplier has not answered yet.
  const packaging = open('packaging', 'line_math');
  const [waiting] = packaging.length > 0 ? services.claims.addMarks(access, packaging.map((m) => m.id)) : [];
  if (waiting) {
    services.claims.markSent(access, waiting);
    backdate(waiting, addDays(date, -24));
  }
  return workspaceId;
}
