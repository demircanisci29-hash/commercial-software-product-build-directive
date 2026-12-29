import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { strFromU8, unzipSync } from 'fflate';
import { sendDigests } from '../src/mail/digest.ts';
import { ORIGIN, PASSWORD, SUPPLIER, TestApp, invoiceFile, type Client } from './harness.ts';

let test: TestApp;
beforeEach(async () => {
  test = await TestApp.create();
});
afterEach(() => test.close());

const settled = () => test.app.ctx.audits.drain();
/** Signs up in a browser that prefers this language. */
async function signUp(client: Client, language: string, email = `${language}@example.com`) {
  return client.send({ method: 'POST', url: '/api/auth/signup', payload: { name: 'Mia Lang', email, password: PASSWORD }, headers: { 'accept-language': language } });
}

describe('the language of a request', () => {
  it('decides how problems are explained', async () => {
    const wrong = (language?: string) =>
      test.client().send({ method: 'POST', url: '/api/auth/signin', payload: { email: 'nobody@example.com', password: PASSWORD }, headers: language ? { 'accept-language': language } : {} });
    expect((await wrong()).body['error'].message).toBe('The email address or password is not correct.');
    expect((await wrong('tr-TR,tr;q=0.9,en;q=0.8')).body['error'].message).toBe('E-posta adresi ya da parola yanlış.');
    expect((await wrong('de')).body['error'].message).toBe('E-Mail-Adresse oder Passwort ist falsch.');
    expect((await wrong('fr-BE')).body['error'].message).toBe('L’adresse e-mail ou le mot de passe est incorrect.');
    expect((await wrong('nl')).body['error'].message).toBe('Het e-mailadres of wachtwoord klopt niet.');
    expect((await wrong('ja')).body['error'].message).toBe('The email address or password is not correct.');
  });

  it('also decides how fields are explained, and never shows technical English', async () => {
    const reply = await test.client().send({ method: 'POST', url: '/api/auth/signup', payload: { name: ' ', email: 'nonsense', password: 7 }, headers: { 'accept-language': 'tr' } });
    expect(reply.status).toBe(422);
    expect(reply.body['error'].fields).toEqual({ name: 'Adınız gerekli.', email: 'Bu bir e-posta adresine benzemiyor.', password: 'Parolanızı girin.' });
    const { client, ws } = await test.owner();
    const settings = await client.patch(`/api/w/${ws}/settings`, { pricePercent: '1', increasePercent: '2', minImpact: '1', disabledRules: 'all' });
    expect(settings.body['error'].fields).toEqual({ disabledRules: 'Please check this.' });
  });

  it('stays the same over a real connection, also for many people at once', async () => {
    await test.app.server.listen({ port: 0, host: '127.0.0.1' });
    const address = `http://127.0.0.1:${(test.app.server.server.address() as AddressInfo).port}/api/auth/reset`;
    const expected = { en: 'The link is incomplete.', de: 'Der Link ist unvollständig.', fr: 'Le lien est incomplet.', nl: 'De link is niet compleet.', tr: 'Bağlantı eksik.' };
    const languages = Array.from({ length: 5 }, () => Object.entries(expected)).flat();
    const answers = await Promise.all(
      languages.map(async ([language], i) => {
        const reply = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'accept-language': language, 'x-forwarded-for': `10.0.0.${i}` }, body: JSON.stringify({ token: 'short', password: PASSWORD }) });
        return ((await reply.json()) as { error: { fields: { token: string } } }).error.fields.token;
      }),
    );
    expect(answers).toEqual(languages.map(([, text]) => text));
    // A body that cannot be read fails before the route is reached.
    const broken = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'accept-language': 'de' }, body: '{"token":' });
    expect(((await broken.json()) as { error: { message: string } }).error.message).toBe('Die Anfrage war nicht verständlich.');
  });
});

describe('the language of a person', () => {
  it('is the one they signed up in, and can be changed', async () => {
    const client = test.client();
    expect((await signUp(client, 'tr-TR')).body['user'].language).toBe('tr');
    expect(test.mails.at(-1)?.subject).toBe('E-posta adresinizi onaylayın');
    expect(test.mails.at(-1)?.html).toContain('<html lang="tr">');
    // From now on their own choice counts, whatever the browser says.
    expect((await client.get('/api/w/nothing')).body['error'].message).toBe('Bu şirket bulunamadı. Silinmiş olabilir.');

    const changed = await client.patch('/api/auth/profile', { language: 'de' });
    expect(changed.body['user']).toMatchObject({ language: 'de', name: 'Mia Lang' });
    expect((await client.get('/api/w/nothing')).body['error'].message).toBe('Diese Firma wurde nicht gefunden. Vielleicht wurde der Eintrag gelöscht.');
    expect((await client.patch('/api/auth/profile', { name: 'Mia L.' })).body['user']).toMatchObject({ language: 'de', name: 'Mia L.' });
    expect((await client.patch('/api/auth/profile', { language: 'xx' })).status).toBe(422);
  });

  it('decides the language of their emails, even when someone else causes them', async () => {
    const { client, ws } = await test.owner('Mia Lang', 'mia@example.com');
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    const colleague = test.client();
    await signUp(colleague, 'tr', 'can@example.com');
    await colleague.post('/api/auth/verify', { token: test.tokenFor('can@example.com') });
    await client.post(`/api/w/${ws}/team/invites`, { email: 'can@example.com', role: 'reviewer' });
    await colleague.post('/api/auth/invite/accept', { token: test.tokenFor('can@example.com') });

    test.mails.length = 0;
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-1', date: '2026-02-01' }), invoiceFile({ number: 'F-2', price: '12.00', account: 'LT601010012345678901' })]);
    settled();
    const subjects = () => Object.fromEntries(test.mails.map((m) => [m.to, m.subject]));
    expect(subjects()).toEqual({
      'mia@example.com': `Check before paying: new bank account for ${SUPPLIER.name}`,
      'can@example.com': `Ödemeden önce kontrol edin: ${SUPPLIER.name} için yeni banka hesabı`,
    });

    test.mails.length = 0;
    test.setTime('2026-03-09T07:00:00Z');
    expect(await sendDigests(test.app.ctx)).toBe(2);
    expect(subjects()['can@example.com']).toMatch(/: Tedarikçi faturalarınızda 2 yeni işaret$/);
    const text = test.mails.find((m) => m.to === 'can@example.com')?.text ?? '';
    expect(text).toMatch(/Önce kontrol edin/);
    expect(text).toMatch(/Fiyat 1 Şub 2026 tarihinden beri %20 arttı: €20,00/);
    expect(test.mails.find((m) => m.to === 'mia@example.com')?.text).toMatch(/Price up 20% since 1 Feb 2026: €20\.00/);
  });

  it('decides the language of what they download', async () => {
    const { client, ws } = await test.owner();
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-1', date: '2026-02-01' }), invoiceFile({ number: 'F-2', price: '12.00' })]);
    settled();
    await client.patch('/api/auth/profile', { language: 'fr' });
    // The browser opens a download by itself and asks in its own language.
    const reply = await client.send({ method: 'GET', url: `/api/w/${ws}/export`, headers: { 'accept-language': 'en-US' } });
    const marks = strFromU8(unzipSync(reply.raw.rawPayload)['marks.csv'] as Uint8Array);
    expect(marks.split('\r\n')[0]).toMatch(/Fournisseur,Facture,Date,Article/);
    expect(marks).toMatch(/Hausse de prix,Prix en hausse de 20/);
  });
});

describe('other languages at work', () => {
  it('find the list of held prices that a colleague started in another language', async () => {
    const { client, ws } = await test.owner();
    const line = (code: string, price: string) => ({ code, name: code, quantity: '10', unit: 'C62', price, vat: '6' });
    await client.upload(`/api/w/${ws}/imports`, [
      invoiceFile({ number: 'F-1', date: '2026-01-02', lines: [line('A', '10.00'), line('B', '20.00')] }),
      invoiceFile({ number: 'F-2', date: '2026-02-02', lines: [line('A', '12.00'), line('B', '24.00')] }),
    ]);
    settled();
    const marks = (await client.get(`/api/w/${ws}/marks`)).body['rows'] as { id: string; itemCode: string; supplier: { id: string } }[];
    const hold = (code: string) => client.post(`/api/w/${ws}/marks/${marks.find((m) => m.itemCode === code)?.id}/act`, { action: 'hold_price' });
    expect((await hold('A')).status).toBe(200);
    await client.patch('/api/auth/profile', { language: 'tr' });
    expect((await hold('B')).status).toBe(200);
    const lists = test.app.ctx.db.prepare('SELECT l.name, COUNT(p.id) AS prices FROM price_lists l JOIN agreed_prices p ON p.price_list_id = l.id GROUP BY l.id').all();
    expect(lists).toEqual([{ name: 'Prices we hold', prices: 2 }]);
  });

  it('answer programs in the language of whoever made the key, unless they ask for one', async () => {
    const { client, ws } = await test.owner();
    await client.patch('/api/auth/profile', { language: 'nl' });
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-1', date: '2026-02-01' }), invoiceFile({ number: 'F-2', price: '12.00' })]);
    settled();
    const { key } = (await client.post(`/api/w/${ws}/keys`, { name: 'Office' })).body as unknown as { key: string };
    const title = async (language?: string) =>
      (await test.client().send({ method: 'GET', url: '/api/v1/marks', headers: { authorization: `Bearer ${key}`, ...(language ? { 'accept-language': language } : {}) } })).body['marks'][0].title as string;
    expect(await title()).toBe('Prijs 20% gestegen sinds 1 feb 2026');
    expect(await title('*')).toBe('Prijs 20% gestegen sinds 1 feb 2026');
    expect(await title('en')).toBe('Price up 20% since 1 Feb 2026');
  });
});
