import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import type { MarkRow } from '@obelus/shared';
import { BUYER, SUPPLIER, TestApp, invoiceFile, type Client } from './harness.ts';

let test: TestApp;
let client: Client;
let ws: string;
beforeEach(async () => {
  test = await TestApp.create();
  ({ client, ws } = await test.owner());
});
afterEach(() => test.close());

const upload = async (...files: { name: string; content: string | Uint8Array }[]) => {
  const reply = await client.upload(`/api/w/${ws}/imports`, files);
  test.app.ctx.audits.drain();
  return reply.body as unknown as { importId: string; files: { outcome: string; message: string | null; invoiceId: string | null; label: string }[]; usage: { starterLeft: number; used: number } };
};
const marks = async (query = 'status=open') => (await client.get(`/api/w/${ws}/marks?${query}`)).body as unknown as { rows: MarkRow[]; total: number };
const supplierId = async () => ((await client.get(`/api/w/${ws}/suppliers`)).body as unknown as { id: string }[])[0]?.id as string;
const act = (mark: MarkRow | undefined, action: string, more: object = {}) => client.post(`/api/w/${ws}/marks/${mark?.id}/act`, { action, ...more });

describe('importing', () => {
  it('reads a file, creates the supplier and keeps the original', async () => {
    const file = invoiceFile();
    const { files } = await upload(file);
    expect(files).toMatchObject([{ outcome: 'imported', label: `${SUPPLIER.name}, F-1` }]);
    const detail = await client.get(`/api/w/${ws}/invoices/${files[0]?.invoiceId}`);
    expect(detail.body).toMatchObject({ supplier: { name: SUPPLIER.name }, invoice: { number: 'F-1', totals: { net: '100.00' } }, document: { filename: 'F-1.xml' } });
    const original = await client.get(`/api/w/${ws}/invoices/${files[0]?.invoiceId}/file`);
    expect(original.raw.body).toBe(file.content);
    // An uploaded file must never run as a page of this site.
    expect(original.raw.headers['content-disposition']).toMatch(/^attachment/);
    expect(original.raw.headers['x-content-type-options']).toBe('nosniff');
  });

  it('takes archives, and reports every file separately', async () => {
    const good = invoiceFile();
    const zip = zipSync({ 'a/one.xml': new TextEncoder().encode(good.content), 'two.xml': new TextEncoder().encode('<html/>') });
    const { files } = await upload({ name: 'march.zip', content: zip }, { name: 'photo.pdf', content: '%PDF-1.4 nothing here' });
    expect(files.map((f) => f.outcome)).toEqual(['imported', 'failed', 'failed']);
    expect(files[2]?.message).toMatch(/picture of an invoice/);
  });

  it('needs no picture of an invoice when the data comes with it', async () => {
    const picture = '%PDF-1.4 nothing here';
    const zip = zipSync(Object.fromEntries([['1.pdf', picture], ['1.xml', invoiceFile().content], ['2.PDF', picture]].map(([name, text]) => [name, new TextEncoder().encode(text)])));
    const reply = await client.upload(`/api/w/${ws}/imports`, [{ name: 'march.zip', content: zip }, { name: 'F-2.pdf', content: picture }, invoiceFile({ number: 'F-2' })]);
    expect(reply.body).toMatchObject({ pictures: 2, files: [{ filename: '1.xml', outcome: 'imported' }, { filename: '2.PDF', outcome: 'failed' }, { filename: 'F-2.xml', outcome: 'imported' }] });
    // On another day, the same name can belong to another invoice.
    expect((await upload({ name: '1.pdf', content: picture })).files).toMatchObject([{ outcome: 'failed' }]);
  });

  it('recognises the same file, and the same invoice in another file', async () => {
    const file = invoiceFile();
    await upload(file);
    const again = await upload(file, { name: 'copy.xml', content: file.content.replace('<cbc:ID>F-1<', '<cbc:ID>f 1<') });
    expect(again.files.map((f) => f.outcome)).toEqual(['duplicate', 'duplicate']);
    expect(again.usage.starterLeft).toBe(299);
  });

  it('puts invoices of one supplier together, even when a number is missing', async () => {
    const second = invoiceFile({ number: 'F-2' }, { ...SUPPLIER, name: `${SUPPLIER.name} BV` });
    const third = invoiceFile({ number: 'F-3' }, { ...SUPPLIER, name: 'A Trading Name' });
    await upload(invoiceFile(), second, third);
    expect((await client.get(`/api/w/${ws}/suppliers`)).body).toHaveLength(1);
  });

  it('keeps two companies with the same name but different VAT numbers apart', async () => {
    await upload(invoiceFile(), invoiceFile({ number: 'F-2' }, { ...SUPPLIER, vatId: 'BE0777777777', legalId: '0777777777' }));
    expect((await client.get(`/api/w/${ws}/suppliers`)).body).toHaveLength(2);
  });

  it('refuses invoices we sent ourselves', async () => {
    await client.patch(`/api/w/${ws}`, { name: 'Us', country: 'BE', currency: 'EUR', vatId: SUPPLIER.vatId });
    expect((await upload(invoiceFile())).files[0]).toMatchObject({ outcome: 'failed', message: expect.stringMatching(/you sent/) });
  });

  it('explains why a spreadsheet cannot be read, wherever it is used', async () => {
    await upload(invoiceFile());
    const old = { name: 'old.xls', content: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]) };
    for (const url of [`/api/w/${ws}/imports/table/preview`, `/api/w/${ws}/imports/table`, `/api/w/${ws}/suppliers/${await supplierId()}/price-lists/preview`]) {
      const reply = await client.upload(url, [old], {});
      expect([url, reply.status, reply.body['error'].code]).toEqual([url, 422, 'unreadable']);
      expect(reply.body['error'].message).toContain('old Excel file');
    }
  });

  it('imports invoice lines from a spreadsheet after a preview', async () => {
    const csv = 'Leverancier;Factuur;Datum;Artikel;Aantal;Prijs\nAlba;17;02-03-2026;Olie;10;4,00\nAlba;18;09-03-2026;Olie;10;4,60\n';
    const preview = await client.upload(`/api/w/${ws}/imports/table/preview`, [{ name: 'lines.csv', content: csv }], {});
    expect(preview.body).toMatchObject({ header: 0, invoiceCount: 2, lineCount: 2, suppliers: ['Alba'] });
    const done = await client.upload(`/api/w/${ws}/imports/table`, [{ name: 'lines.csv', content: csv }], { columns: preview.body['columns'], header: 0 });
    test.app.ctx.audits.drain();
    expect(done.body['files']).toHaveLength(2);
    expect((await marks()).rows).toMatchObject([{ rule: 'price_increase', impactE4: 60_000 }]);
  });

  it('shows past imports with what went wrong', async () => {
    await upload(invoiceFile(), { name: 'x.xml', content: '<nope/>' });
    const list = (await client.get(`/api/w/${ws}/imports`)).body as unknown as { imported: number; failed: number; problems: { filename: string }[] }[];
    expect(list[0]).toMatchObject({ imported: 1, failed: 1, problems: [{ filename: 'x.xml' }] });
  });
});

describe('allowance', () => {
  it('uses the starter invoices first, then the monthly ones, then stops', async () => {
    test.app.ctx.db.prepare('UPDATE billing_accounts SET starter_left = 1').run();
    test.app.ctx.db.prepare("INSERT INTO usage SELECT id, '2026-03', 14 FROM billing_accounts").run();
    const { files, usage } = await upload(invoiceFile({ number: 'A' }), invoiceFile({ number: 'B' }), invoiceFile({ number: 'C' }));
    expect(files.map((f) => f.outcome)).toEqual(['imported', 'imported', 'limit']);
    expect(usage).toMatchObject({ starterLeft: 0, used: 15 });
    // Credit notes are always free, and a new month starts at zero.
    expect((await upload(invoiceFile({ number: 'CN', kind: 'credit_note' }))).files[0]?.outcome).toBe('imported');
    test.setTime('2026-04-01T08:00:00Z');
    expect((await upload(invoiceFile({ number: 'C' }))).files[0]?.outcome).toBe('imported');
  });

  it('limits the number of companies by plan', async () => {
    expect((await client.post('/api/workspaces', { name: 'Second', country: 'BE', currency: 'EUR' })).body['error'].code).toBe('company_limit');
    test.app.ctx.db.prepare("UPDATE billing_accounts SET plan = 'practice'").run();
    expect((await client.post('/api/workspaces', { name: 'Second', country: 'BE', currency: 'EUR' })).status).toBe(200);
  });
});

describe('price increases', () => {
  const january = invoiceFile({ number: 'F-1', date: '2026-01-05', price: '10.00' });
  const february = invoiceFile({ number: 'F-2', date: '2026-02-05', price: '10.80' });
  const march = invoiceFile({ number: 'F-3', date: '2026-03-02', price: '10.80' });

  it('are found whatever order the files arrive in', async () => {
    await upload(march);
    await upload(february);
    expect((await marks()).rows).toHaveLength(0);
    await upload(january);
    const { rows } = await marks();
    expect(rows).toMatchObject([{ rule: 'price_increase', invoice: { number: 'F-2' }, impactE4: 80_000, itemName: 'Olive oil 5 l' }]);
  });

  it('can be accepted, and stay accepted when more invoices arrive', async () => {
    await upload(january, february);
    expect((await act((await marks()).rows[0], 'accept_price')).status).toBe(200);
    await upload(march);
    expect((await marks()).rows).toHaveLength(0);
    expect((await marks('status=stands')).rows).toMatchObject([{ note: 'New price accepted', decidedBy: 'Mia Lang' }]);
  });

  it('can be refused, which turns every invoice at the new price into a claim', async () => {
    await upload(january, february, march);
    expect((await act((await marks()).rows[0], 'hold_price')).status).toBe(200);
    const { rows } = await marks();
    expect(rows.map((m) => [m.rule, m.weight, m.invoice.number, m.impactE4])).toEqual([
      ['above_agreed', 'claim', 'F-3', 80_000],
      ['above_agreed', 'claim', 'F-2', 80_000],
    ]);
  });

  it('are no longer watched for a product with a market price', async () => {
    await upload(january, february);
    await act((await marks()).rows[0], 'float_price');
    await upload(invoiceFile({ number: 'F-9', date: '2026-03-03', price: '14.00' }));
    expect((await marks()).rows).toHaveLength(0);
    const id = await supplierId();
    const detail = await client.get(`/api/w/${ws}/suppliers/${id}`);
    expect(detail.body['items'][0]).toMatchObject({ floating: true, lastPrice: '14', change: 40, pack: null });
    await client.post(`/api/w/${ws}/suppliers/${id}/floating`, { itemKey: detail.body['items'][0].key, on: false });
    expect((await marks()).rows.length).toBeGreaterThan(0);
  });

  it('refuses actions that make no sense', async () => {
    await upload(january, february);
    const [mark] = (await marks()).rows;
    expect((await act(mark, 'confirm_account')).body['error'].code).toBe('wrong_action');
    await act(mark, 'stand', { note: 'Told us by phone' });
    expect((await act(mark, 'stand')).body['error'].code).toBe('already_decided');
    await act(mark, 'reopen');
    expect((await marks()).rows).toHaveLength(1);
  });
});

describe('price lists', () => {
  const csv = 'Code;Name;Price;Unit\nOIL-1;Olive oil 5 l;9,50;pcs\nSALT;Salt;1,20;kg\n';
  const choose = { name: 'Prices 2026', validFrom: '2026-01-01', mode: 'replace', currency: 'EUR' };

  it('are previewed, saved, and then decide', async () => {
    await upload(invoiceFile());
    const id = await supplierId();
    const preview = await client.upload(`/api/w/${ws}/suppliers/${id}/price-lists/preview`, [{ name: 'prices_2026.csv', content: csv }], {});
    expect(preview.body).toMatchObject({ priceCount: 2, suggestedName: 'prices 2026', columns: { code: 0, name: 1, price: 2, unit: 3 } });
    expect((await client.upload(`/api/w/${ws}/suppliers/${id}/price-lists`, [{ name: 'p.csv', content: csv }], choose)).body).toMatchObject({ prices: 2 });
    expect((await marks()).rows).toMatchObject([{ rule: 'above_agreed', impactE4: 50_000, facts: { source: 'Prices 2026' } }]);
  });

  it('take over from the previous list on the chosen day', async () => {
    await upload(invoiceFile({ number: 'F-1', date: '2026-02-20' }), invoiceFile({ number: 'F-2', date: '2026-03-02' }));
    const id = await supplierId();
    const url = `/api/w/${ws}/suppliers/${id}/price-lists`;
    await client.upload(url, [{ name: 'p.csv', content: csv }], choose);
    const next = csv.replace('9,50', '10,00');
    const preview = await client.upload(`${url}/preview`, [{ name: 'p.csv', content: next }], {});
    expect((preview.body['changes'] as { kind: string; percent: string }[]).map((c) => [c.kind, c.percent])).toEqual([['raised', '5.3'], ['same', '0']]);
    await client.upload(url, [{ name: 'p.csv', content: next }], { ...choose, name: 'From March', validFrom: '2026-03-01' });
    expect((await marks()).rows.map((m) => m.invoice.number)).toEqual(['F-1']);
    const prices = (await client.get(`/api/w/${ws}/suppliers/${id}/prices`)).body as unknown as { validTo: string | null; list: string }[];
    expect(prices.filter((p) => p.list === 'Prices 2026').every((p) => p.validTo === '2026-02-28')).toBe(true);
  });

  it('can be taken from an invoice, and entered or removed by hand', async () => {
    const { files } = await upload(invoiceFile({ date: '2026-02-01' }));
    expect((await client.post(`/api/w/${ws}/invoices/${files[0]?.invoiceId}/agree-prices`)).body).toMatchObject({ prices: 1 });
    await upload(invoiceFile({ number: 'F-2', price: '10.50' }));
    expect((await marks()).rows[0]).toMatchObject({ rule: 'above_agreed', weight: 'claim' });

    const id = await supplierId();
    await client.post(`/api/w/${ws}/suppliers/${id}/prices`, { code: 'OIL-1', name: 'Olive oil 5 l', price: '10,50', unit: 'pc', currency: 'EUR', validFrom: '2026-03-01' });
    expect((await marks()).rows).toHaveLength(0);
    const prices = (await client.get(`/api/w/${ws}/suppliers/${id}/prices`)).body as unknown as { id: string; price: string }[];
    await client.delete(`/api/w/${ws}/suppliers/${id}/prices/${prices.find((p) => p.price === '10.50')?.id}`);
    expect((await client.get(`/api/w/${ws}/suppliers/${id}/prices`)).body).toHaveLength(1);
  });
});

describe('other decisions', () => {
  it('allowing a surcharge silences it up to the limit', async () => {
    const dates = ['2025-11-02', '2025-12-02', '2026-01-02', '2026-02-02', '2026-03-02'];
    const month = (n: number, amount?: string) => invoiceFile({ number: `F-${n}`, date: dates[n - 1] as string, ...(amount ? { charges: [{ reason: 'Energy surcharge', amount, vat: '21' }] } : {}) });
    await upload(month(1), month(2), month(3, '4.00'));
    const [mark] = (await marks()).rows;
    expect(mark).toMatchObject({ rule: 'new_charge', weight: 'ask' });
    await act(mark, 'allow_charge', { maxAmount: '5' });
    await upload(month(4, '5.00'), month(5, '9.00'));
    expect((await marks()).rows).toMatchObject([{ rule: 'new_charge', weight: 'claim', invoice: { number: 'F-5' }, impactE4: 40_000 }]);
  });

  it('a new bank account raises an alert and a mail until it is confirmed', async () => {
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await upload(invoiceFile({ number: 'F-1', date: '2026-02-02' }), invoiceFile({ number: 'F-2', account: 'DE89370400440532013000' }));
    const [mark] = (await marks()).rows;
    expect(mark).toMatchObject({ rule: 'bank_changed', weight: 'alert' });
    expect(test.mails.at(-1)?.subject).toBe(`Check before paying: new bank account for ${SUPPLIER.name}`);
    expect((await client.post(`/api/w/${ws}/claims`, { ids: [mark?.id] })).body['error'].code).toBe('no_money');
    await act(mark, 'confirm_account');
    await upload(invoiceFile({ number: 'F-3', date: '2026-03-03', account: 'DE89370400440532013000' }));
    expect((await marks()).rows).toHaveLength(0);
    const detail = await client.get(`/api/w/${ws}/suppliers/${await supplierId()}`);
    expect(detail.body['accounts']).toMatchObject([{ first: true }, { confirmed: true, confirmedBy: 'Mia Lang' }]);
  });

  it('settings change what is marked', async () => {
    await upload(invoiceFile({ number: 'F-1', date: '2026-01-05', price: '10.00' }), invoiceFile({ number: 'F-2', price: '10.50' }));
    expect((await marks()).rows).toHaveLength(1);
    const settings = { pricePercent: '0.5', increasePercent: '6', minImpact: '1', disabledRules: [] };
    expect((await client.patch(`/api/w/${ws}/settings`, settings)).status).toBe(200);
    test.app.ctx.audits.drain();
    expect((await marks()).rows).toHaveLength(0);
    expect((await client.patch(`/api/w/${ws}/settings`, { ...settings, increasePercent: '-1' })).body['error'].fields).toHaveProperty('increasePercent');
    expect((await client.patch(`/api/w/${ws}/settings`, { ...settings, disabledRules: ['made_up'] })).status).toBe(422);
  });

  it('two entries for one supplier can be joined', async () => {
    await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'X-1', price: '12.00' }, { ...SUPPLIER, name: 'Successor', vatId: 'BE0888888888', legalId: '0888888888' }));
    const list = (await client.get(`/api/w/${ws}/suppliers`)).body as unknown as { id: string; name: string }[];
    const from = list.find((s) => s.name === 'Successor')?.id;
    const into = list.find((s) => s.name !== 'Successor')?.id;
    expect((await client.post(`/api/w/${ws}/suppliers/${from}/merge`, { into })).status).toBe(200);
    expect((await marks()).rows).toMatchObject([{ rule: 'price_increase' }]);
    await upload(invoiceFile({ number: 'X-2', price: '12.00', date: '2026-03-03' }, { ...SUPPLIER, name: 'Successor', vatId: 'BE0888888888', legalId: '0888888888' }));
    expect((await client.get(`/api/w/${ws}/suppliers`)).body).toHaveLength(1);
  });

  it('deleting an invoice removes its marks and its file', async () => {
    const { files } = await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' }));
    const id = files[1]?.invoiceId;
    expect((await client.delete(`/api/w/${ws}/invoices/${id}`)).status).toBe(200);
    expect((await marks()).rows).toHaveLength(0);
    expect((await client.get(`/api/w/${ws}/invoices/${id}`)).status).toBe(404);
    // It can be imported again afterwards.
    expect((await upload(invoiceFile({ number: 'F-2', price: '12.00' }))).files[0]?.outcome).toBe('imported');
  });

  it('finds invoices by number, supplier, product and article code', async () => {
    await upload(invoiceFile(), invoiceFile({ number: 'Z-9', date: '2026-02-01' }));
    const search = async (q: string) => ((await client.get(`/api/w/${ws}/invoices?q=${encodeURIComponent(q)}`)).body as unknown as { total: number }).total;
    expect([await search('z-9'), await search('karton'), await search('olive'), await search('oil-1'), await search('%'), await search("' OR 1=1 --")]).toEqual([1, 2, 2, 2, 0, 0]);
    // Several words in any order, also across supplier and product, and without accents.
    await upload(invoiceFile({ number: 'M-1', lines: [{ code: 'KS-7', name: 'Käse würzig', quantity: '1', unit: 'KGM', price: '20.00', vat: '6' }] }));
    expect([await search('wurzig kase'), await search('KÄSE'), await search('karton kase'), await search('olive kase'), await search('ks-7')]).toEqual([1, 1, 1, 0, 1]);
  });
});

describe('one company cannot see another', () => {
  it('answers as if nothing were there', async () => {
    const { files } = await upload(invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' }));
    const [mark] = (await marks()).rows;
    const { body: created } = await client.post(`/api/w/${ws}/claims`, { ids: [mark?.id] });
    const claim = created['claimIds'][0] as string;
    const supplier = await supplierId();
    const { client: eve, ws: hers } = await test.owner('Eve', 'eve@example.com');

    const attempts = [ws, hers].flatMap((space) => [
      () => eve.get(`/api/w/${space}/invoices/${files[0]?.invoiceId}`),
      () => eve.get(`/api/w/${space}/invoices/${files[0]?.invoiceId}/file`),
      () => eve.delete(`/api/w/${space}/invoices/${files[0]?.invoiceId}`),
      () => eve.post(`/api/w/${space}/invoices/${files[0]?.invoiceId}/agree-prices`),
      () => eve.post(`/api/w/${space}/marks/${mark?.id}/act`, { action: 'stand' }),
      () => eve.post(`/api/w/${space}/claims`, { ids: [mark?.id] }),
      () => eve.get(`/api/w/${space}/claims/${claim}`),
      () => eve.get(`/api/w/${space}/claims/${claim}/letter.pdf`),
      () => eve.patch(`/api/w/${space}/claims/${claim}`, { message: 'hi' }),
      () => eve.post(`/api/w/${space}/claims/${claim}/status`, { to: 'sent' }),
      () => eve.post(`/api/w/${space}/claims/${claim}/credits`, { amount: '1' }),
      () => eve.delete(`/api/w/${space}/claims/${claim}`),
      () => eve.get(`/api/w/${space}/suppliers/${supplier}`),
      () => eve.get(`/api/w/${space}/suppliers/${supplier}/prices`),
      () => eve.delete(`/api/w/${space}/suppliers/${supplier}`),
      () => eve.post(`/api/w/${space}/suppliers/${supplier}/merge`, { into: supplier }),
      () => eve.post(`/api/w/${space}/suppliers/${supplier}/floating`, { itemKey: 'c:OIL-1', on: true }),
    ]);
    for (const attempt of attempts) expect((await attempt()).status).toBe(404);
    for (const path of ['', '/overview', '/marks', '/invoices', '/claims', '/suppliers', '/team', '/activity', '/export', '/keys', '/billing', '/imports']) {
      expect((await eve.get(`/api/w/${ws}${path}`)).status, path).toBe(404);
    }
    // Bulk changes silently skip what is not hers.
    expect((await eve.post(`/api/w/${hers}/marks/stand`, { ids: [mark?.id] })).body).toEqual({ changed: 0 });
    expect((await eve.upload(`/api/w/${hers}/suppliers/${supplier}/price-lists/preview`, [{ name: 'p.csv', content: 'Code;Price\nA;1' }], {})).status).toBe(404);
    expect((await marks('status=claimed')).rows).toHaveLength(1);
  });

  it('needs a session everywhere', async () => {
    const visitor = test.client();
    for (const path of ['', '/overview', '/marks', '/invoices', '/claims', '/suppliers']) expect((await visitor.get(`/api/w/${ws}${path}`)).status).toBe(401);
  });

  it('the buyer in the sample files is made up', () => expect(BUYER.email).toMatch(/@example\.com$/));
});
