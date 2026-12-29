import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeEFatura, type Company, type DraftInvoice } from '@obelus/samples';
import { TestApp, type Client } from './harness.ts';

/** In Turkey, returns and refunds are invoices that the buyer writes. So a company's own file can be what it was waiting for. */
const company = (vatId: string, name: string): Company => ({ name, vatId, legalId: '', street: 'Örnek Sokak 5', zip: '34000', city: 'İstanbul', country: 'TR', email: 'muhasebe@example.com' });
const US = company('1000200030', 'Fırın Ltd. Şti.');
const SUPPLIER = company('4000500060', 'Örnek Gıda A.Ş.');

function eFatura(number: string, date: string, { from = SUPPLIER, to = US, price = '30', quantity = '100', ...more }: Partial<DraftInvoice> & { from?: Company; to?: Company; price?: string; quantity?: string } = {}) {
  const draft: DraftInvoice = { number, date, due: '2026-04-30', account: 'TR330006100519786457841326', lines: [{ code: 'SUT-1', name: 'Süt 1 l', quantity, unit: 'C62', price, vat: '1' }], ...more };
  return { name: `${number}.xml`, content: writeEFatura(draft, from, to) };
}

describe('a company in Turkey', () => {
  let test: TestApp;
  let client: Client;
  let ws: string;
  const upload = async (...files: { name: string; content: string }[]) => {
    const { body } = await client.upload(`/api/w/${ws}/imports`, files);
    test.app.ctx.audits.drain();
    return body['files'] as { outcome: string; message: string | null; invoiceId: string | null }[];
  };

  beforeEach(async () => {
    test = await TestApp.create();
    // People type their number with or without the country.
    ({ client, ws } = await test.owner('Ayşe Yılmaz', 'ayse@example.com', { country: 'TR', currency: 'TRY', vatId: `TR ${US.vatId}` }));
  });
  afterEach(() => test.close());

  it('counts its own return invoice as the refund of a claim', async () => {
    await upload(eFatura('ORN1', '2026-01-10'), eFatura('ORN2', '2026-02-10', { price: '36' }));
    const { rows } = (await client.get(`/api/w/${ws}/marks`)).body;
    expect(rows).toMatchObject([{ rule: 'price_increase', impactE4: 6_000_000 }]);
    const { claimIds } = (await client.post(`/api/w/${ws}/claims`, { ids: [rows[0].id] })).body;
    await client.post(`/api/w/${ws}/claims/${claimIds[0]}/status`, { to: 'sent' });

    const [file] = await upload(eFatura('IAD1', '2026-02-20', { from: US, to: SUPPLIER, kind: 'credit_note', quantity: '10', price: '36', corrects: { number: 'ORN2', date: '2026-02-10' } }));
    expect(file).toMatchObject({ outcome: 'imported' });
    const invoice = (await client.get(`/api/w/${ws}/invoices/${file?.invoiceId}`)).body;
    expect(invoice['invoice']).toMatchObject({ kind: 'credit_note', seller: { name: 'Örnek Gıda A.Ş.' }, buyer: { name: 'Fırın Ltd. Şti.' } });
    expect((await client.get(`/api/w/${ws}/suppliers`)).body).toHaveLength(1);
    const claim = (await client.get(`/api/w/${ws}/claims/${claimIds[0]}`)).body;
    expect(claim['suggestions']).toMatchObject([{ number: 'IAD1', reason: expect.stringContaining('corrects invoice ORN2') }]);
  });

  it('is told when a file is an ordinary invoice that it sent itself', async () => {
    expect(await upload(eFatura('FRN1', '2026-01-10', { from: US, to: SUPPLIER }))).toMatchObject([{ outcome: 'failed', message: 'This is an invoice you sent, not one you received.' }]);
  });

  it('hears about invoices for another company, and only about those', async () => {
    await upload(eFatura('ORN1', '2026-01-10'), eFatura('ORN2', '2026-02-10', { to: company('5000000070', 'Başka Ltd. Şti.') }));
    const { rows } = (await client.get(`/api/w/${ws}/marks`)).body;
    expect(rows).toMatchObject([{ rule: 'wrong_buyer', invoice: { number: 'ORN2' } }]);
  });
});
