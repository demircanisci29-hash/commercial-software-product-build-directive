import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { brotliDecompressSync } from 'node:zlib';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';
import { backUp, restore } from '../src/db/backup.ts';
import { openDatabase, openMemoryDatabase } from '../src/db/connection.ts';
import { migrate } from '../src/db/migrate.ts';
import { decrypt, encrypt, hashPassword, totpCode, verifyPassword } from '../src/lib/crypto.ts';
import { toCsv } from '../src/lib/csv.ts';
import { Turns } from '../src/lib/turns.ts';
import { MIGRATIONS_DIR } from '../src/paths.ts';
import { TestApp, invoiceFile } from './harness.ts';

const dirs: string[] = [];
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'obelus-test-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('configuration', () => {
  const load = (env: Record<string, string>) => () => loadConfig({ DATA_DIR: folder(), ...env });
  const key = Buffer.alloc(32, 1).toString('base64');

  it('starts without any settings during development', () => {
    expect(load({})()).toMatchObject({ env: 'development', port: 4600, stripe: null, smtpUrl: null });
  });

  it.each([
    [{ NODE_ENV: 'production', PUBLIC_URL: 'https://app.example' }, /SECRET_KEY is required/],
    [{ NODE_ENV: 'production', PUBLIC_URL: 'http://app.example', SECRET_KEY: key }, /https/],
    [{ SECRET_KEY: 'short' }, /32 bytes/],
    [{ PORT: 'abc' }, /PORT/],
    [{ STRIPE_SECRET_KEY: 'sk_test_1' }, /STRIPE_WEBHOOK_SECRET/],
    [{ STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }, /STRIPE_PRICE_SHOP_MONTH/],
  ])('explains what is wrong with %j', (env, message) => {
    expect(load(env)).toThrow(ConfigError);
    expect(load(env)).toThrow(message);
  });
});

describe('migrations', () => {
  it('run once and refuse a changed file', () => {
    const dir = folder();
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id INTEGER) STRICT;');
    const db = openMemoryDatabase();
    expect(migrate(db, dir)).toHaveLength(1);
    expect(migrate(db, dir)).toHaveLength(0);
    // Windows line endings are not a change.
    writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (id INTEGER) STRICT;\n');
    migrate(db, dir);
    writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (id INTEGER) STRICT;\r\n');
    expect(migrate(db, dir)).toHaveLength(0);
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id TEXT) STRICT;');
    expect(() => migrate(db, dir)).toThrow(/was changed/);
  });

  it('bring the search to invoices that were there before it', () => {
    const first = folder();
    copyFileSync(join(MIGRATIONS_DIR, '0001_initial.sql'), join(first, '0001_initial.sql'));
    const db = openMemoryDatabase();
    migrate(db, first);
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@example.com', 'A', 'x', '2026');
      INSERT INTO billing_accounts (id, owner_id, starter_left, created_at) VALUES ('b', 'u', 0, '2026');
      INSERT INTO workspaces (id, billing_account_id, name, country, currency, created_at) VALUES ('w', 'b', 'W', 'BE', 'EUR', '2026');
      INSERT INTO suppliers (id, workspace_id, name, language, created_at) VALUES ('s', 'w', 'S', 'nl', '2026');`);
    const content = JSON.stringify({ number: 'F-1', orderRef: 'B-77', lines: [{ name: 'Crème fraîche', sellerCode: 'CF.9', buyerCode: null, gtin: null }] });
    db.prepare("INSERT INTO invoices (id, workspace_id, supplier_id, kind, number, number_key, issue_date, currency, net_e4, tax_e4, payable_e4, line_count, content, created_at) VALUES ('i', 'w', 's', 'invoice', 'F-1', 'F1', '2026-01-01', 'EUR', 0, 0, 0, 1, ?, '2026')").run(content);
    expect(migrate(db).map((m) => m.name)).toEqual(['0002_invoice_search.sql', '0003_languages.sql']);
    expect(db.prepare('SELECT words FROM invoice_words').pluck().get()).toBe('f 1 b 77 creme fraiche cf 9');
  });

  it('undo a migration that fails halfway', () => {
    const dir = folder();
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id INTEGER) STRICT; CREATE TABLE a (id INTEGER) STRICT;');
    const db = openMemoryDatabase();
    expect(() => migrate(db, dir)).toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'a'").get()).toEqual({ n: 0 });
  });
});

describe('cryptography', () => {
  it('hashes passwords with a salt', async () => {
    const [a, b] = await Promise.all([hashPassword('secret password'), hashPassword('secret password')]);
    expect(a).not.toBe(b);
    expect(await verifyPassword('secret password', a)).toBe(true);
    expect(await verifyPassword('Secret password', a)).toBe(false);
    expect(await verifyPassword('secret password', 'nonsense')).toBe(false);
  });

  it('matches the test vectors of RFC 6238', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect([59, 1111111109, 1234567890, 20000000000].map((t) => totpCode(secret, Math.floor(t / 30)))).toEqual(['287082', '081804', '005924', '353130']);
  });

  it('notices when encrypted data was changed', () => {
    const key = Buffer.alloc(32, 7);
    const data = encrypt('secret', key);
    expect(decrypt(data, key)).toBe('secret');
    data[data.length - 1] = (data[data.length - 1] as number) ^ 1;
    expect(() => decrypt(data, key)).toThrow();
  });
});

describe('turns', () => {
  it('let a few work at once, in order, and send the rest away when the queue is full', async () => {
    const turns = new Turns(2, 3);
    const started: number[] = [];
    const finish: (() => void)[] = [];
    const work = (n: number) => () => {
      started.push(n);
      return new Promise<number>((resolve) => finish.push(() => resolve(n)));
    };
    const full = () => new Error('full');
    const results = [1, 2, 3, 4, 5].map((n) => turns.take(work(n), full));
    await expect(turns.take(work(6), full)).rejects.toThrow('full');
    expect(started).toEqual([1, 2]);
    for (let i = 0; i < 5; i++) {
      finish[i]?.();
      await new Promise((resolve) => setImmediate(resolve));
      expect(started.length).toBe(Math.min(5, i + 3));
    }
    expect(await Promise.all(results)).toEqual([1, 2, 3, 4, 5]);
    expect(started).toEqual([1, 2, 3, 4, 5]);
  });

  it('give the place back when something fails', async () => {
    const turns = new Turns(1, 1);
    const never = () => new Error('full');
    const results = await Promise.allSettled([turns.take(() => Promise.reject(new Error('broken')), never), turns.take(async () => 'fine', never)]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect(await turns.take(async () => 'still fine', never)).toBe('still fine');
  });
});

describe('CSV', () => {
  it('stops spreadsheets from running text as a formula', () => {
    expect(toCsv(['a'], [['=1+1'], ['@x'], ['-5.20'], ['+cmd'], ['a "quote", here']])).toBe('\uFEFFa\r\n\'=1+1\r\n\'@x\r\n-5.20\r\n\'+cmd\r\n"a ""quote"", here"\r\n');
  });
});

describe('backups', () => {
  it('are complete, link what did not change and leave only as many as wanted', async () => {
    const test = await TestApp.create();
    const { client, ws } = await test.owner();
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-1' })]);
    const { db, config } = test.app.ctx;
    const target = join(folder(), 'backups');
    const day = (n: number) => new Date(Date.UTC(2026, 2, n, 3));

    const first = await backUp(db, config.dataDir, target, 2, day(1));
    expect(first).toMatchObject({ files: 1, removed: [] });
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-2' })]);
    const second = await backUp(db, config.dataDir, target, 2, day(2));
    expect(second.files).toBe(2);
    const third = await backUp(db, config.dataDir, target, 2, day(3));
    expect(third.removed).toEqual(['2026-03-01_030000']);
    expect(readdirSync(target)).toEqual(['2026-03-02_030000', '2026-03-03_030000']);

    // The copy can be opened like the original, and it has every file.
    const copy = openDatabase(third.folder);
    expect(migrate(copy)).toEqual([]);
    expect(copy.prepare('SELECT number FROM invoices ORDER BY number').pluck().all()).toEqual(['F-1', 'F-2']);
    for (const hash of copy.prepare('SELECT sha256 FROM documents').pluck().all() as string[]) {
      const file = join(third.folder, 'files', ws, hash.slice(0, 2), hash);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).nlink).toBe(2);
    }
    copy.close();
    await expect(backUp(db, config.dataDir, target, 2, day(3))).rejects.toThrow('already a backup');
    await test.close();
  });
});

describe('restoring', () => {
  it('brings a backup back and keeps the data from before', async () => {
    const data = folder();
    const target = folder();
    const db = openDatabase(data);
    migrate(db);
    const note = (text: string) => db.prepare('INSERT INTO throttle (key, hits, reset_at) VALUES (?, 1, ?)').run(text, '2030');
    note('before the backup');
    mkdirSync(join(data, 'files', 'ws_1'), { recursive: true });
    writeFileSync(join(data, 'files', 'ws_1', 'a'), 'original');
    const { folder: backup } = await backUp(db, data, target, 5);
    note('after the backup');
    writeFileSync(join(data, 'files', 'ws_1', 'b'), 'newer');

    expect(() => restore(target, data)).toThrow('There is no backup in');
    expect(() => restore(backup, data)).toThrow('still running');
    db.close();
    const aside = restore(backup, data, new Date('2026-03-05T10:00:00Z'));
    expect(aside).toBe(join(data, 'before-restore_2026-03-05_100000'));

    const read = (dir: string) => {
      const opened = openDatabase(dir);
      const keys = opened.prepare('SELECT key FROM throttle ORDER BY key').pluck().all();
      opened.close();
      return keys;
    };
    expect(read(data)).toEqual(['before the backup']);
    expect(readdirSync(join(data, 'files', 'ws_1'))).toEqual(['a']);
    expect(read(aside as string)).toEqual(['after the backup', 'before the backup']);
    expect(readdirSync(join(aside as string, 'files', 'ws_1'))).toEqual(['a', 'b']);

    writeFileSync(join(backup, 'obelus.db'), 'not a database');
    expect(() => restore(backup, data)).toThrow('is damaged');
    expect(read(data)).toEqual(['before the backup']);
  });

  it('works on an empty server', async () => {
    const data = folder();
    const db = openDatabase(data);
    migrate(db);
    const { folder: backup } = await backUp(db, data, folder(), 5);
    db.close();
    const fresh = folder();
    expect(restore(backup, fresh)).toBeNull();
    expect(existsSync(join(fresh, 'obelus.db'))).toBe(true);
  });
});

describe('the website', () => {
  const legal = readFileSync(new URL('../../web/privacy.html', import.meta.url), 'utf8');
  const web = { 'app.html': 'the app', 'index.html': 'the website', '404.html': 'not here', 'privacy.html': legal, 'terms.html': legal, 'imprint.html': legal, 'assets/app-1a2b.js': 'console.log(1)', 'assets/app-1a2b.js.br': 'compressed' };

  it('is served next to the app, with the right caching', async () => {
    const test = await TestApp.create({}, web);
    const get = async (url: string, headers = {}) => (await test.client().send({ method: 'GET', url, headers })).raw;
    expect((await get('/')).body).toBe('the website');
    expect((await get('/app')).body).toBe('the app');
    expect((await get('/app/marks?status=open')).body).toBe('the app');
    expect((await get('/app')).headers['cache-control']).toBe('no-cache');
    expect((await get('/assets/app-1a2b.js')).headers['cache-control']).toContain('immutable');
    const small = await get('/assets/app-1a2b.js', { 'accept-encoding': 'br, gzip' });
    expect([small.headers['content-encoding'], small.body]).toEqual(['br', 'compressed']);
    expect(small.headers['content-type']).toContain('javascript');
    const missing = await get('/no/such/page');
    expect([missing.statusCode, missing.body]).toEqual([404, 'not here']);
    // Unknown addresses of the API still answer the way programs expect.
    expect((await get('/api/nothing')).json()).toMatchObject({ error: { code: 'not_found' } });
    expect((await get('/../../package.json')).statusCode).toBe(404);
    await test.close();
  });

  it('welcomes visitors in their own language', async () => {
    const test = await TestApp.create({}, { ...web, 'index.html': '<link rel="canonical" href="%PUBLIC_URL%/" />', 'tr/index.html': '<link rel="canonical" href="%PUBLIC_URL%/tr/" />' });
    const get = async (url: string, headers: Record<string, string> = {}) => (await test.client().send({ method: 'GET', url, headers })).raw;
    const arriving = { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', 'accept-language': 'tr-TR,tr;q=0.9,en;q=0.8' };

    const turkish = await get('/?utm_source=fair', arriving);
    expect([turkish.statusCode, turkish.headers['location']]).toEqual([302, '/tr/?utm_source=fair']);
    expect((await get('/tr')).headers['location']).toBe('/tr/');
    const page = await get('/tr/', arriving);
    expect([page.statusCode, page.headers['content-type'], page.body]).toEqual([200, 'text/html; charset=utf-8', '<link rel="canonical" href="http://localhost:4600/tr/" />']);

    // Choosing English on the site, search engines, and everyone who speaks something else get the English page.
    const english = '<link rel="canonical" href="http://localhost:4600/" />';
    for (const headers of [{ ...arriving, 'sec-fetch-site': 'same-origin' }, {}, { ...arriving, 'accept-language': 'en-GB,tr;q=0.5' }, { ...arriving, 'accept-language': 'ja' }]) {
      const reply = await get('/', headers);
      expect([reply.statusCode, reply.body]).toEqual([200, english]);
    }

    // It is sent compressed, and not at all when the browser still has it.
    const small = await get('/tr/', { 'accept-encoding': 'gzip, deflate, br, zstd' });
    expect(small.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(small.rawPayload).toString()).toBe(page.body);
    const again = await get('/tr/', { 'if-none-match': `W/${String(page.headers['etag'])}` });
    expect([again.statusCode, again.body]).toEqual([304, '']);
    await test.close();
  });

  it('names the operator on the legal pages', async () => {
    const plain = await TestApp.create({}, web);
    expect((await plain.client().get('/privacy')).raw.body).toContain('This is a test installation');
    await plain.close();
    const test = await TestApp.create({ OPERATOR_NAME: 'Fennel & Co. <GmbH>', OPERATOR_ADDRESS: 'Hauptstr. 1 | 52062 Aachen', OPERATOR_DETAILS: 'HRB 12345', SUPPORT_EMAIL: 'help@example.com' }, web);
    for (const page of ['/privacy', '/terms', '/imprint', '/privacy.html']) {
      const { raw } = await test.client().get(page);
      expect(raw.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(raw.body).toContain('<p>Fennel &amp; Co. &lt;GmbH&gt;<br />Hauptstr. 1<br />52062 Aachen<br />HRB 12345</p><p><a href="mailto:help@example.com">');
      expect(raw.body).not.toContain('test installation');
    }
    await test.close();
  });

  it('hands out the folder watcher', async () => {
    const without = await TestApp.create();
    expect((await without.client().get('/api/courier')).body['error'].code).toBe('not_built');
    expect((await without.client().get('/')).status).toBe(404);
    await without.close();
    const test = await TestApp.create({}, { ...web, 'courier.mjs': '#!/usr/bin/env node' });
    const { raw } = await test.client().get('/api/courier');
    expect(raw.headers['content-disposition']).toContain('attachment; filename="obelus-courier.mjs"');
    expect(raw.body).toBe('#!/usr/bin/env node');
    await test.close();
  });
});

describe('the server itself', () => {
  it('answers health checks, sends security headers and hides details of failures', async () => {
    const test = await TestApp.create();
    const client = test.client();
    expect((await client.get('/healthz')).body).toEqual({ ok: true });
    const { raw } = await client.get('/api/info');
    expect(raw.headers['content-security-policy']).toContain("script-src 'self'");
    expect(raw.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(raw.headers['cache-control']).toBe('no-store');
    expect((await client.get('/api/nothing')).body['error'].code).toBe('not_found');
    expect((await client.send({ method: 'POST', url: '/api/auth/signin', payload: '{broken', headers: { 'content-type': 'application/json' } })).status).toBe(400);

    test.app.ctx.db.exec('DROP TABLE throttle');
    const broken = await client.post('/api/auth/signin', { email: 'a@example.com', password: 'whatever' });
    expect(broken.status).toBe(500);
    expect(broken.raw.body).not.toMatch(/throttle|SQL/i);
    expect(broken.body['error'].requestId).toBeTruthy();
    await test.close();
  });

  it('picks up unfinished audits after a restart', async () => {
    const test = await TestApp.create();
    const { client, ws } = await test.owner();
    await client.upload(`/api/w/${ws}/imports`, [invoiceFile({ number: 'F-1', date: '2026-01-05' }), invoiceFile({ number: 'F-2', price: '12.00' })]);
    test.app.ctx.audits.stop();
    expect((await client.get(`/api/w/${ws}`)).body['auditing']).toBe(true);
    test.app.ctx.audits.drain();
    expect((await client.get(`/api/w/${ws}`)).body).toMatchObject({ auditing: false, queue: { ask: 1 } });
    await test.close();
  });

  it('slows down too many attempts from one address', async () => {
    const test = await TestApp.create();
    const client = test.client();
    const replies = [];
    for (let i = 0; i < 32; i += 1) replies.push((await client.post('/api/auth/forgot', { email: `a${i}@example.com` })).status);
    expect(replies.at(-1)).toBe(429);
    await test.close();
  });
});
