import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { sampleSet, writeUbl, type Company, type DraftInvoice } from '@obelus/samples';
import { buildApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openMemoryDatabase } from '../src/db/connection.ts';
import { migrate } from '../src/db/migrate.ts';
import type { Message } from '../src/mail/mailer.ts';

export const ORIGIN = 'http://localhost:4600';
export const PASSWORD = 'correct horse battery';

// oxlint-disable-next-line no-explicit-any -- answers are checked by the assertions
type Json = { [key: string]: any };
interface Reply {
  status: number;
  body: Json;
  raw: Awaited<ReturnType<FastifyInstance['inject']>>;
}

export class TestApp {
  readonly app: App;
  readonly mails: Message[];
  readonly #dir: string;
  #now: Date;

  private constructor(app: App, mails: Message[], dir: string, clock: { value: Date }) {
    this.app = app;
    this.mails = mails;
    this.#dir = dir;
    this.#now = clock.value;
    this.#clock = clock;
  }
  readonly #clock: { value: Date };

  /** `web` holds the files of a built web app. Without it, the server behaves as if nothing was built. */
  static async create(env: Record<string, string> = {}, web: Record<string, string> = {}): Promise<TestApp> {
    const dir = mkdtempSync(join(tmpdir(), 'obelus-test-'));
    const webDir = join(dir, 'web');
    for (const [name, content] of Object.entries(web)) {
      mkdirSync(dirname(join(webDir, name)), { recursive: true });
      writeFileSync(join(webDir, name), content);
    }
    const db = openMemoryDatabase();
    migrate(db);
    const mails: Message[] = [];
    const clock = { value: new Date('2026-03-04T10:00:00Z') };
    const app = await buildApp({
      config: { ...loadConfig({ NODE_ENV: 'test', DATA_DIR: dir, LOG_LEVEL: 'silent', PUBLIC_URL: ORIGIN, ...env }), webDir, courierFile: join(webDir, 'courier.mjs') },
      db,
      clock: { now: () => clock.value },
      mailer: { send: async (message) => void mails.push(message) },
    });
    return new TestApp(app, mails, dir, clock);
  }

  advance(ms: number): void {
    this.#now = new Date(this.#now.getTime() + ms);
    this.#clock.value = this.#now;
  }

  setTime(iso: string): void {
    this.#now = new Date(iso);
    this.#clock.value = this.#now;
  }

  now(): Date {
    return this.#now;
  }

  async close(): Promise<void> {
    this.app.ctx.audits.stop();
    await this.app.server.close();
    this.app.ctx.db.close();
    rmSync(this.#dir, { recursive: true, force: true });
  }

  /** The token in the link of the last mail to an address. */
  tokenFor(address: string): string {
    const mail = this.mails.findLast((m) => m.to === address);
    const token = /token=([\w-]+)/.exec(mail?.text ?? '')?.[1];
    if (!token) throw new Error(`No link was mailed to ${address}`);
    return token;
  }

  client(): Client {
    return new Client(this);
  }

  /** Someone who is signed in and has a company. */
  async owner(name = 'Mia Lang', email = 'mia@example.com', company: Record<string, unknown> = {}): Promise<{ client: Client; ws: string }> {
    const client = this.client();
    const signup = await client.post('/api/auth/signup', { name, email, password: PASSWORD });
    if (signup.status !== 200) throw new Error(JSON.stringify(signup.body));
    const created = await client.post('/api/workspaces', { name: `${name}’s company`, country: 'BE', currency: 'EUR', vatId: '', ...company });
    return { client, ws: created.body['id'] as string };
  }
}

/** A browser: keeps its cookie and says where its requests come from. */
export class Client {
  cookie = '';
  readonly #test: TestApp;
  constructor(test: TestApp) {
    this.#test = test;
  }

  async send(options: InjectOptions & { url: string }): Promise<Reply> {
    const raw = await this.#test.app.server.inject({ ...options, headers: { origin: ORIGIN, ...(this.cookie ? { cookie: this.cookie } : {}), ...options.headers } } as InjectOptions);
    const set = raw.cookies.find((c) => c.name === 'obelus');
    if (set) this.cookie = set.value ? `obelus=${set.value}` : '';
    let body: Json = {} as Json;
    if (String(raw.headers['content-type']).includes('json')) body = raw.json() as Json;
    return { status: raw.statusCode, body, raw };
  }

  get = (url: string) => this.send({ method: 'GET', url });
  post = (url: string, payload: object = {}) => this.send({ method: 'POST', url, payload });
  patch = (url: string, payload: object = {}) => this.send({ method: 'PATCH', url, payload });
  put = (url: string, payload: object = {}) => this.send({ method: 'PUT', url, payload });
  delete = (url: string, payload?: object) => this.send({ method: 'DELETE', url, ...(payload ? { payload } : {}) });

  upload(url: string, files: { name: string; content: string | Uint8Array }[], options?: object, headers: Record<string, string> = {}): Promise<Reply> {
    const boundary = 'test-boundary-7d1';
    const parts: Buffer[] = [];
    if (options) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n${JSON.stringify(options)}\r\n`));
    for (const file of files) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), Buffer.from(file.content), Buffer.from('\r\n'));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    return this.send({ method: 'POST', url, payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...headers } });
  }
}

export const SUPPLIER: Company = { ...sampleSet('2026-03-01').suppliers.packaging };
export const BUYER: Company = { ...sampleSet('2026-03-01').company };

/** One small, correct invoice, as an e-invoice file. */
export function invoiceFile(part: Partial<DraftInvoice> & { price?: string; quantity?: string } = {}, seller: Company = SUPPLIER): { name: string; content: string } {
  const { price = '10.00', quantity = '10', ...rest } = part;
  const invoice: DraftInvoice = {
    number: 'F-1',
    date: '2026-03-02',
    due: '2026-04-01',
    account: 'BE68539007547034',
    lines: [{ code: 'OIL-1', name: 'Olive oil 5 l', quantity, unit: 'C62', price, vat: '6' }],
    ...rest,
  };
  return { name: `${invoice.number}.xml`, content: writeUbl(invoice, seller, BUYER) };
}
