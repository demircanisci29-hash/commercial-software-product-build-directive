import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestApp, invoiceFile, type Client } from '../../server/test/harness.ts';
import { Courier, type Rest } from '../src/courier.ts';
import { KeyRefused, Server, serverAddress } from '../src/server.ts';
import { Store, defaultHome } from '../src/store.ts';

const SETTLE = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let test: TestApp;
let client: Client;
let ws: string;
let key: string;
let address: string;
let home: string;
let folder: string;
let said: string[];

beforeEach(async () => {
  test = await TestApp.create();
  ({ client, ws } = await test.owner());
  key = (await client.post(`/api/w/${ws}/keys`, { name: 'Office PC' })).body['key'] as string;
  address = await test.app.server.listen({ host: '127.0.0.1', port: 0 });
  home = mkdtempSync(join(tmpdir(), 'courier-home-'));
  folder = mkdtempSync(join(tmpdir(), 'courier-folder-'));
  said = [];
});
afterEach(async () => {
  await test.close();
  for (const dir of [home, folder]) rmSync(dir, { recursive: true, force: true });
});

const start = (options: { server?: string; folders?: string[] } = {}) =>
  new Courier({ server: new Server(options.server ?? address, key), companyId: ws, folders: options.folders ?? [folder], store: new Store(home), say: (line) => said.push(line), settle: SETTLE });
const put = (name: string, content: string | Uint8Array) => writeFileSync(join(folder, name), content);
const invoices = async () => (await client.get(`/api/w/${ws}/invoices`)).body['rows'] as { number: string }[];
/** Looks twice, with enough time in between for the files to count as finished. */
const lookTwice = async (courier: Courier): Promise<Rest> => {
  await courier.look();
  await wait(SETTLE + 5);
  return courier.look();
};

describe('the folder watcher', () => {
  it('sends new invoices once, also from folders inside, and leaves the files alone', async () => {
    const first = invoiceFile({ number: 'F-1' });
    mkdirSync(join(folder, '2026', 'March'), { recursive: true });
    put(first.name, first.content);
    put(join('2026', 'March', 'F-2.XML'), invoiceFile({ number: 'F-2' }).content);
    put('notes.txt', 'not an invoice');
    put('~$F-3.xml', 'left behind by another program');
    const before = statSync(join(folder, first.name)).mtimeMs;

    const courier = start();
    expect(await lookTwice(courier)).toEqual({ ms: 30_000, wakeable: true });
    expect((await invoices()).map((i) => i.number).sort()).toEqual(['F-1', 'F-2']);
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/^\+ F-\d\.xml: .+, F-\d/i);
    expect(readFileSync(join(folder, first.name), 'utf8')).toBe(first.content);
    expect(statSync(join(folder, first.name)).mtimeMs).toBe(before);

    // Nothing is sent again, not even after a restart.
    said.length = 0;
    await lookTwice(courier);
    await lookTwice(start());
    expect(said).toEqual([]);
  });

  it('waits until a file is completely written', async () => {
    const { content } = invoiceFile({ number: 'F-9' });
    const courier = start();
    put('F-9.xml', content.slice(0, 300));
    expect(await courier.look()).toEqual({ ms: SETTLE, wakeable: false });
    await wait(SETTLE + 5);
    appendFileSync(join(folder, 'F-9.xml'), content.slice(300));
    expect(await courier.look()).toEqual({ ms: SETTLE, wakeable: false });
    expect(await invoices()).toEqual([]);
    await wait(SETTLE + 5);
    await courier.look();
    expect(await invoices()).toHaveLength(1);
  });

  it('sends a file again when it was replaced by another one', async () => {
    const courier = start();
    put('invoice.xml', invoiceFile({ number: 'F-1' }).content);
    await lookTwice(courier);
    put('invoice.xml', invoiceFile({ number: 'F-2 with a longer number' }).content);
    await lookTwice(courier);
    expect(await invoices()).toHaveLength(2);
  });

  it('says why a file could not be read, once', async () => {
    const courier = start();
    put('scan.pdf', '%PDF-1.7 only a picture');
    await lookTwice(courier);
    await lookTwice(courier);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^! scan\.pdf\. .+/);
  });

  it('keeps files for later when the plan is used up', async () => {
    const { db } = test.app.ctx;
    const account = db.prepare('SELECT billing_account_id AS id FROM workspaces WHERE id = ?').get(ws) as { id: string };
    db.prepare('UPDATE billing_accounts SET starter_left = 0 WHERE id = ?').run(account.id);
    for (let n = 1; n <= 16; n++) put(`F-${n}.xml`, invoiceFile({ number: `F-${n}` }).content);
    const courier = start();
    expect(await lookTwice(courier)).toEqual({ ms: 3_600_000, wakeable: false });
    expect(await invoices()).toHaveLength(15);
    expect(said.at(-1)).toMatch(/used up/);

    db.prepare('UPDATE billing_accounts SET starter_left = 5 WHERE id = ?').run(account.id);
    expect(await courier.look()).toEqual({ ms: 30_000, wakeable: true });
    expect(await invoices()).toHaveLength(16);
  });

  it('waits longer and longer while Obelus is away, then carries on', async () => {
    const away = createServer().listen(0, '127.0.0.1');
    await new Promise((resolve) => away.once('listening', resolve));
    const { port } = away.address() as AddressInfo;
    await new Promise((resolve) => away.close(resolve));

    put('F-1.xml', invoiceFile().content);
    const courier = start({ server: `http://127.0.0.1:${port}` });
    expect(await lookTwice(courier)).toEqual({ ms: 5_000, wakeable: false });
    expect(await courier.look()).toEqual({ ms: 10_000, wakeable: false });
    expect(await courier.look()).toEqual({ ms: 20_000, wakeable: false });
    expect(said).toEqual([`http://127.0.0.1:${port} cannot be reached. Trying again until it works.`]);

    // The same address answers again.
    const proxy = createServer((request, response) => {
      void fetch(`${address}${request.url}`, { method: request.method ?? 'GET', headers: request.headers as Record<string, string>, body: request as never, duplex: 'half' } as RequestInit).then(async (answer) => {
        response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? '' });
        response.end(Buffer.from(await answer.arrayBuffer()));
      });
    }).listen(port, '127.0.0.1');
    await new Promise((resolve) => proxy.once('listening', resolve));
    expect(await courier.look()).toEqual({ ms: 30_000, wakeable: true });
    expect(said).toContain('Obelus answers again.');
    expect(await invoices()).toHaveLength(1);
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
  });

  it('takes a break when Obelus asks for one, and does not trust answers from someone else', async () => {
    let answer: { status: number; headers: Record<string, string>; body: string } = { status: 429, headers: { 'retry-after': '7', 'content-type': 'application/json' }, body: '{}' };
    const other = createServer((request, response) => {
      request.resume();
      request.on('end', () => response.writeHead(answer.status, answer.headers).end(answer.body));
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => other.once('listening', resolve));
    const server = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    put('F-1.xml', invoiceFile().content);
    const courier = start({ server });
    expect(await lookTwice(courier)).toEqual({ ms: 7_000, wakeable: false });
    answer = { status: 200, headers: { 'content-type': 'text/html' }, body: '<h1>Welcome to the hotel network</h1>' };
    expect((await courier.look()).wakeable).toBe(false);
    answer = { status: 301, headers: { location: 'https://obelus.example.com/' }, body: '' };
    await expect(courier.look()).rejects.toThrow('sends visitors to https://obelus.example.com/');
    await new Promise((resolve) => other.close(resolve));
  });

  it('stops when the key was deleted', async () => {
    const [row] = (await client.get(`/api/w/${ws}/keys`)).body as unknown as { id: string }[];
    await client.delete(`/api/w/${ws}/keys/${row?.id}`);
    put('F-1.xml', invoiceFile().content);
    await expect(lookTwice(start())).rejects.toBeInstanceOf(KeyRefused);
  });

  it('notices a folder that disappears and comes back', async () => {
    const drive = join(folder, 'drive');
    const courier = start({ folders: [drive] });
    await courier.look();
    await courier.look();
    mkdirSync(drive);
    writeFileSync(join(drive, 'F-1.xml'), invoiceFile().content);
    await lookTwice(courier);
    expect(said[0]).toBe(`${drive} cannot be opened. Trying again until it is back.`);
    expect(said[1]).toBe(`${drive} is back.`);
    expect(await invoices()).toHaveLength(1);
  });

  it('reacts to a new file right away while it runs', async () => {
    const stop = new AbortController();
    const running = start().run(stop.signal);
    await wait(60);
    put('F-1.xml', invoiceFile().content);
    await expect.poll(invoices, { timeout: 4_000, interval: 30 }).toHaveLength(1);
    stop.abort();
    await running;
  });
});

describe('the command line', () => {
  const run = promisify(execFile);
  const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
  const call = async (args: string[], env: Record<string, string> = {}) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [main, ...args], { env: { ...process.env, OBELUS_COURIER_HOME: home, NO_PROXY: '127.0.0.1', ...env } });
      return { code: 0, out: stdout + stderr };
    } catch (error) {
      const failed = error as { code: number; stdout: string; stderr: string };
      return { code: failed.code, out: failed.stdout + failed.stderr };
    }
  };

  it('sends what is there and stops', async () => {
    put('F-1.xml', invoiceFile().content);
    const { code, out } = await call(['--server', address, '--folder', folder, '--once'], { OBELUS_KEY: key });
    expect(out).toContain('Connected to Mia Lang’s company.');
    expect(out).toMatch(/\d\d:\d\d {2}\+ F-1\.xml: .+, F-1\n/);
    expect(out).toMatch(/Done\.\n$/);
    expect(code).toBe(0);
    expect(await invoices()).toHaveLength(1);
  });

  it('explains what is missing instead of failing with a stack trace', async () => {
    const problems = await Promise.all([
      call([]),
      call(['--folder', folder]),
      call(['--server', address]),
      call(['--server', address, '--folder', join(folder, 'nowhere')]),
      call(['--server', 'http://obelus.example.com', '--folder', folder]),
      call(['--server', address, '--folder', folder]),
      call(['--server', address, '--folder', folder], { OBELUS_KEY: 'obk_this_key_does_not_exist_at_all' }),
      call(['--wrong']),
    ]);
    expect(problems.map((p) => p.code)).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
    expect(problems[0]?.out).toContain('--folder <path>');
    expect(problems[1]?.out).toContain('Say where your Obelus runs');
    expect(problems[2]?.out).toContain('Say which folder to watch');
    expect(problems[3]?.out).toContain('There is no folder');
    expect(problems[4]?.out).toContain('must start with https://');
    expect(problems[5]?.out).toContain('There is no access key yet');
    expect(problems[6]?.out).toContain('does not accept this key');
    expect(problems[7]?.out).toContain('--help');
    for (const { out } of problems) expect(out).not.toMatch(/\n\s+at /);
  });
});

describe('details', () => {
  it('reads addresses the way people type them', () => {
    expect(serverAddress('obelus.example.com')).toBe('https://obelus.example.com');
    expect(serverAddress('https://obelus.example.com/app/')).toBe('https://obelus.example.com');
    expect(serverAddress('http://localhost:4600')).toBe('http://localhost:4600');
    expect(() => serverAddress('http://192.168.1.5')).toThrow('https://');
    expect(() => serverAddress('not an address')).toThrow('is not an address');
  });

  it('keeps settings where each system expects them', () => {
    expect(defaultHome({ APPDATA: '/roaming' }, 'win32', '/home')).toBe(join('/roaming', 'Obelus Courier'));
    expect(defaultHome({}, 'darwin', '/home')).toBe(join('/home', 'Library', 'Application Support', 'Obelus Courier'));
    expect(defaultHome({}, 'linux', '/home')).toBe(join('/home', '.config', 'obelus-courier'));
  });

  it('remembers keys per server, readable only by the owner', () => {
    const store = new Store(home);
    store.saveKey('https://a.example', 'obk_a');
    expect(new Store(home).key('https://a.example')).toBe('obk_a');
    expect(new Store(home).key('https://b.example')).toBeNull();
    if (process.platform !== 'win32') expect(statSync(join(home, 'keys.json')).mode & 0o777).toBe(0o600);
    expect(store.forgetKey('https://a.example')).toBe(true);
    expect(store.forgetKey('https://a.example')).toBe(false);
    writeFileSync(join(home, 'sent.json'), '{ half');
    expect(() => new Store(home)).toThrow('is damaged');
  });
});
