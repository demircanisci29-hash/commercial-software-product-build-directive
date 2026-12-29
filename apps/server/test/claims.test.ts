import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { ClaimDetail, ClaimRow, MarkRow, Overview } from '@obelus/shared';
import { sendDigests } from '../src/mail/digest.ts';
import { SUPPLIER, TestApp, invoiceFile, type Client } from './harness.ts';

let test: TestApp;
let client: Client;
let ws: string;
beforeEach(async () => {
  test = await TestApp.create();
  ({ client, ws } = await test.owner());
});
afterEach(() => test.close());

const upload = async (...files: { name: string; content: string }[]) => {
  const reply = await client.upload(`/api/w/${ws}/imports`, files);
  test.app.ctx.audits.drain();
  return reply.body as unknown as { files: { invoiceId: string }[] };
};
const open = async () => ((await client.get(`/api/w/${ws}/marks?status=open`)).body as unknown as { rows: MarkRow[] }).rows;
const claim = async (id: string) => (await client.get(`/api/w/${ws}/claims/${id}`)).body as unknown as ClaimDetail;
const list = async () => (await client.get(`/api/w/${ws}/claims`)).body as unknown as ClaimRow[];
const status = (id: string, to: string) => client.post(`/api/w/${ws}/claims/${id}/status`, { to });

/** Two invoices, the second with an increase worth 20 euros. */
async function increase(): Promise<{ claimId: string; mark: MarkRow }> {
  await upload(invoiceFile({ number: 'F-1', date: '2026-01-05', price: '10.00' }), invoiceFile({ number: 'F-2', date: '2026-03-02', price: '12.00' }));
  const [mark] = await open();
  const { body } = await client.post(`/api/w/${ws}/claims`, { ids: [mark?.id] });
  return { claimId: body['claimIds'][0] as string, mark: mark as MarkRow };
}

describe('claims', () => {
  it('collect marks per supplier, write a letter and leave the queue', async () => {
    const { claimId } = await increase();
    expect(await open()).toHaveLength(0);
    const detail = await claim(claimId);
    expect(detail).toMatchObject({ reference: 'OB-0001', status: 'draft', totalE4: 200_000, language: 'nl', deadline: '2026-03-18', supplier: { name: SUPPLIER.name } });
    expect(detail.letterText).toContain('OB-0001');
    expect(detail.letter.total).toMatch(/20,00/);

    // Another mark of the same supplier joins the open draft.
    await upload(invoiceFile({ number: 'F-3', date: '2026-03-03', price: '14.00' }));
    await client.post(`/api/w/${ws}/claims`, { ids: (await open()).map((m) => m.id) });
    expect(await list()).toHaveLength(1);
    expect((await claim(claimId)).markCount).toBe(2);
  });

  it('check a mark again when it leaves the draft, because prices may have changed', async () => {
    const { claimId, mark } = await increase();
    await client.post(`/api/w/${ws}/suppliers/${mark.supplier.id}/floating`, { itemKey: mark.itemKey, on: true });
    test.app.ctx.audits.drain();
    // What is in a claim stays as it was.
    expect((await claim(claimId)).markCount).toBe(1);
    await client.delete(`/api/w/${ws}/claims/${claimId}/marks/${mark.id}`);
    expect(await open()).toHaveLength(0);
  });

  it('can be edited, and the supplier keeps the chosen language', async () => {
    const { claimId } = await increase();
    await client.patch(`/api/w/${ws}/claims/${claimId}`, { language: 'fr', message: 'Merci d’avance.', deadline: '2026-03-31' });
    const detail = await claim(claimId);
    expect(detail.letterText).toMatch(/Demande|avis de changement/);
    expect(detail.letterText).toContain('Merci d’avance.');
    expect(detail.letterText).toContain('31 mars 2026');
    expect((await client.patch(`/api/w/${ws}/claims/${claimId}`, { deadline: '2026-03-01' })).status).toBe(422);
    expect((await client.get(`/api/w/${ws}/suppliers/${detail.supplier.id}`)).body['language']).toBe('fr');
  });

  it('give their marks back when discarded', async () => {
    const { claimId, mark } = await increase();
    expect((await client.delete(`/api/w/${ws}/claims/${claimId}/marks/${mark.id}`)).body).toEqual({ deleted: true });
    expect(await open()).toHaveLength(1);
    expect(await list()).toHaveLength(0);
  });

  it('go from sent to overdue to reminded', async () => {
    const { claimId } = await increase();
    await status(claimId, 'sent');
    expect((await list())[0]).toMatchObject({ status: 'sent', sentOn: '2026-03-04', overdue: false });
    test.advance(15 * 86_400_000);
    expect((await list())[0]?.overdue).toBe(true);
    // The letter is now a reminder that mentions the first one.
    expect((await claim(claimId)).letter.subject).toMatch(/Herinnering/);
    const overview = (await client.get(`/api/w/${ws}/overview`)).body as unknown as Overview;
    expect(overview.attention).toMatchObject([{ kind: 'overdue', outstandingE4: 200_000 }]);
    await status(claimId, 'reminded');
    expect((await list())[0]).toMatchObject({ overdue: false, remindedOn: '2026-03-19', deadline: '2026-03-26' });
  });

  it.each([
    ['names our reference', { note: 'Correction for OB-0001', price: '1.50' }, /mentions OB-0001/],
    ['has exactly the open amount', { price: '2.00' }, /matches what is still open/],
    ['corrects an invoice from the claim', { corrects: { number: 'F-2', date: '2026-03-02' }, price: '1.00' }, /corrects invoice F-2/],
  ])('recognise a credit note that %s', async (_, part, reason) => {
    const { claimId } = await increase();
    await status(claimId, 'sent');
    await upload(invoiceFile({ kind: 'credit_note', number: 'CN-1', date: '2026-03-04', ...part }));
    const [suggestion] = (await claim(claimId)).suggestions;
    expect(suggestion?.reason).toMatch(reason);
    const overview = (await client.get(`/api/w/${ws}/overview`)).body as unknown as Overview;
    expect(overview.attention[0]).toMatchObject({ kind: 'credit', creditNote: { number: 'CN-1' } });
  });

  it('do not suggest a credit note that has nothing to do with them', async () => {
    const { claimId } = await increase();
    await upload(invoiceFile({ kind: 'credit_note', number: 'CN-1', date: '2026-03-04', price: '3.33' }));
    expect((await claim(claimId)).suggestions).toEqual([]);
  });

  it('settle by themselves once everything was credited', async () => {
    const { claimId } = await increase();
    await status(claimId, 'sent');
    const { files } = await upload(invoiceFile({ kind: 'credit_note', number: 'CN-1', date: '2026-03-04', price: '2.00' }));
    const credit = { amount: '20', invoiceId: files[0]?.invoiceId };
    expect((await client.post(`/api/w/${ws}/claims/${claimId}/credits`, credit)).status).toBe(200);
    expect((await list())[0]).toMatchObject({ status: 'settled', creditedE4: 200_000 });
    const overview = (await client.get(`/api/w/${ws}/overview`)).body as unknown as Overview;
    expect(overview.money[0]).toMatchObject({ claimedE4: 0, recoveredE4: 200_000 });
    expect((await client.get(`/api/w/${ws}/invoices/${files[0]?.invoiceId}`)).body['creditedTo']).toMatchObject({ reference: 'OB-0001' });

    // Taking the credit back opens the claim again.
    const { credits } = await claim(claimId);
    await client.delete(`/api/w/${ws}/claims/${claimId}/credits/${credits[0]?.id}`);
    expect((await list())[0]).toMatchObject({ status: 'sent', creditedE4: 0 });
  });

  it('count a credit note only once', async () => {
    const { claimId } = await increase();
    const { files } = await upload(invoiceFile({ kind: 'credit_note', number: 'CN-1', date: '2026-03-04', price: '0.50' }));
    const credit = { amount: '5', invoiceId: files[0]?.invoiceId };
    await client.post(`/api/w/${ws}/claims/${claimId}/credits`, credit);
    expect((await client.post(`/api/w/${ws}/claims/${claimId}/credits`, credit)).body['error'].code).toBe('already_counted');
  });

  it('can end with part of the money, or be withdrawn and reopened', async () => {
    const { claimId } = await increase();
    expect((await status(claimId, 'settled')).status).toBe(409);
    await status(claimId, 'sent');
    await client.post(`/api/w/${ws}/claims/${claimId}/credits`, { amount: '12.50', note: 'Agreed by phone' });
    expect((await list())[0]).toMatchObject({ status: 'sent', creditedE4: 125_000 });
    await status(claimId, 'settled');
    await status(claimId, 'reopened');
    await status(claimId, 'withdrawn');
    expect((await list())[0]?.status).toBe('withdrawn');
    expect((await claim(claimId)).history.map((h) => h.action)).toEqual(['claim_withdrawn', 'claim_reopened', 'claim_settled', 'claim_credited', 'claim_sent', 'claim_created']);
  });

  it('are not changed by later audits', async () => {
    const { claimId, mark } = await increase();
    await status(claimId, 'sent');
    await client.delete(`/api/w/${ws}/invoices/${mark.invoice.id}`);
    expect((await claim(claimId)).markCount).toBe(1);
    // An older invoice changes the price history, but not what was already claimed.
    await upload(invoiceFile({ number: 'F-0', date: '2025-12-01', price: '12.00' }));
    expect((await claim(claimId)).totalE4).toBe(200_000);
  });

  it('make a PDF', async () => {
    const { claimId } = await increase();
    const pdf = await client.get(`/api/w/${ws}/claims/${claimId}/letter.pdf`);
    expect(pdf.raw.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.raw.headers['content-disposition']).toContain('OB-0001.pdf');
  });

  it('make a long PDF without losing rows', async () => {
    const files = Array.from({ length: 60 }, (_, i) => invoiceFile({ number: `N-${i}`, date: `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, '0')}`, price: (10 * 1.05 ** i).toFixed(2) }));
    await upload(...files);
    const { body } = await client.post(`/api/w/${ws}/claims`, { ids: (await open()).map((m) => m.id) });
    const pdf = await client.get(`/api/w/${ws}/claims/${body['claimIds'][0]}/letter.pdf`);
    expect((pdf.raw.rawPayload.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(2);
  });
});

describe('access keys', () => {
  it('let another program import files and read marks, for one company only', async () => {
    const { body } = await client.post(`/api/w/${ws}/keys`, { name: 'Folder on the office PC' });
    const headers = { authorization: `Bearer ${body['key']}` };
    const machine = test.client();
    expect((await machine.send({ method: 'GET', url: '/api/v1/company', headers })).body).toMatchObject({ id: ws });
    const sent = await machine.upload('/api/v1/invoices', [invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' })], undefined, headers);
    expect(sent.body['files'].map((f: { outcome: string }) => f.outcome)).toEqual(['imported', 'imported']);
    test.app.ctx.audits.drain();
    expect((await machine.send({ method: 'GET', url: '/api/v1/marks', headers })).body).toMatchObject({ total: 1, marks: [{ rule: 'price_increase', amount: '20.00', supplier: SUPPLIER.name }] });

    // A key opens the small API and nothing else.
    expect((await machine.send({ method: 'GET', url: `/api/w/${ws}/marks`, headers })).status).toBe(401);
    const keys = (await client.get(`/api/w/${ws}/keys`)).body as unknown as { id: string; hint: string; lastUsedAt: string }[];
    expect(keys[0]).toMatchObject({ hint: (body['key'] as string).slice(-4), lastUsedAt: expect.any(String) });
    expect(JSON.stringify(keys)).not.toContain(body['key']);
    await client.delete(`/api/w/${ws}/keys/${keys[0]?.id}`);
    expect((await machine.send({ method: 'GET', url: '/api/v1/company', headers })).status).toBe(401);
  });

  it('are refused when missing or invented', async () => {
    for (const authorization of ['', 'Bearer', 'Bearer obk_short', `Bearer obk_${'x'.repeat(43)}`, 'Basic abc']) {
      expect((await test.client().send({ method: 'GET', url: '/api/v1/marks', headers: { authorization } })).status).toBe(401);
    }
  });
});

describe('leaving and looking back', () => {
  it('exports everything, safely for spreadsheets', async () => {
    const evil = { ...SUPPLIER, name: '=HYPERLINK("http://evil.example")' };
    await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }, evil), invoiceFile({ number: 'F-2', price: '12.00' }, evil));
    const reply = await client.get(`/api/w/${ws}/export`);
    const files = unzipSync(new Uint8Array(reply.raw.rawPayload));
    expect(Object.keys(files).sort()).toEqual(['activity.csv', 'agreed-prices.csv', 'claims.csv', 'files/F-1.xml', 'files/F-2.xml', 'invoices.csv', 'invoices.json', 'marks.csv', 'suppliers.csv']);
    expect(strFromU8(files['invoices.csv'] as Uint8Array)).toContain('"\'=HYPERLINK');
    expect(strFromU8(files['marks.csv'] as Uint8Array)).toContain('Price up 20% since 5 Jan 2026');
  });

  it('deletes a company with everything in it', async () => {
    await upload(invoiceFile());
    expect((await client.delete(`/api/w/${ws}`, { confirm: 'wrong' })).status).toBe(422);
    expect((await client.delete(`/api/w/${ws}`, { confirm: 'Mia Lang’s company' })).status).toBe(200);
    const { db } = test.app.ctx;
    for (const table of ['workspaces', 'suppliers', 'invoices', 'documents', 'marks', 'activity', 'supplier_identities', 'items', 'imports']) {
      expect((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, table).toBe(0);
    }
  });

  it('keeps a log of who did what', async () => {
    await increase();
    const log = (await client.get(`/api/w/${ws}/activity`)).body as unknown as { action: string; by: string }[];
    expect(log[0]).toMatchObject({ action: 'claim_created', by: 'Mia Lang' });
  });
});

describe('weekly summary', () => {
  it('goes out once on Monday when there is news', async () => {
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' }));
    expect(await sendDigests(test.app.ctx)).toBe(0); // Wednesday
    test.setTime('2026-03-09T07:00:00Z');
    expect(await sendDigests(test.app.ctx)).toBe(1);
    expect(test.mails.at(-1)?.text).toMatch(/Kartonova Packaging: Price up 20%.*€20\.00/);
    expect(await sendDigests(test.app.ctx)).toBe(0);
    test.setTime('2026-03-16T07:00:00Z');
    expect(await sendDigests(test.app.ctx)).toBe(0); // nothing new
  });

  it('respects people who switched it off', async () => {
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await client.put(`/api/w/${ws}/digest`, { on: false });
    await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' }));
    test.setTime('2026-03-09T07:00:00Z');
    expect(await sendDigests(test.app.ctx)).toBe(0);
  });
});

describe('sample company', () => {
  it('shows every kind of result without using the allowance', async () => {
    const { body } = await client.post('/api/workspaces/sample');
    const sample = body['id'] as string;
    const overview = (await client.get(`/api/w/${sample}/overview`)).body as unknown as Overview;
    expect(overview).toMatchObject({ invoiceCount: 87, supplierCount: 6 });
    expect(overview.counts.claim).toBeGreaterThan(4);
    expect(overview.money[0]?.recoveredE4).toBe(612_000);
    expect(overview.attention.map((a) => a.kind).sort()).toEqual(['alert', 'overdue']);
    expect((await client.get(`/api/w/${sample}`)).body).toMatchObject({ isSample: true, usage: { used: 0, starterLeft: 300 } });
    // Asking again leads to the same company.
    expect((await client.post('/api/workspaces/sample')).body['id']).toBe(sample);
  });
});
