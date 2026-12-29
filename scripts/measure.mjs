/**
 * Measures how the server copes with a month of the largest plan: 4,000 invoices with 100,000 lines from 40 suppliers.
 * Uses a new database in a temporary folder and takes about a minute. Run it with: npm run measure
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../apps/server/src/app.ts';
import { loadConfig } from '../apps/server/src/config.ts';
import { openDatabase } from '../apps/server/src/db/connection.ts';
import { migrate } from '../apps/server/src/db/migrate.ts';
import { writeUbl } from '../packages/samples/src/index.ts';

const SUPPLIERS = Number(process.env.SUPPLIERS ?? 40);
const INVOICES = Number(process.env.INVOICES ?? 100);
const LINES = Number(process.env.LINES ?? 25);

const dir = mkdtempSync(join(tmpdir(), 'obelus-measure-'));
const config = loadConfig({ NODE_ENV: 'development', DATA_DIR: dir, LOG_LEVEL: 'error', PUBLIC_URL: 'http://localhost:4600' });
const db = openDatabase(dir);
migrate(db);
const { server, ctx } = await buildApp({ config, db, mailer: { send: async () => {} } });
const origin = config.publicUrl;
let cookie = '';
const call = async (method, url, payload, headers = {}) => {
  const reply = await server.inject({ method, url, payload, headers: { origin, cookie, ...headers } });
  if (reply.statusCode >= 400) throw new Error(`${method} ${url}: ${reply.statusCode} ${reply.body.slice(0, 300)}`);
  const set = reply.cookies.find((c) => c.name === 'obelus');
  if (set) cookie = `obelus=${set.value}`;
  return reply;
};
const ms = (n) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
const mb = (n) => `${Math.round(n / 1024 / 1024)} MB`;
const row = (label, value) => console.log(`${label.padEnd(46)} ${value}`);

await call('POST', '/api/auth/signup', { name: 'Measure', email: 'measure@example.com', password: 'correct horse battery' });
const ws = (await call('POST', '/api/workspaces', { name: 'Large company', country: 'DE', currency: 'EUR', vatId: '' })).json().id;
db.prepare("UPDATE billing_accounts SET plan = 'practice', billing_interval = 'year'").run();

const buyer = { name: 'Large company', vatId: 'DE100200301', legalId: '1', street: 'A 1', zip: '10115', city: 'Berlin', country: 'DE', email: 'a@example.com' };
const day = (n) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10);
/** Prices rise now and then, so there is something to find. */
function* makeFiles() {
  for (let s = 0; s < SUPPLIERS; s++) {
    const seller = { name: `Supplier ${s}`, vatId: `BE0${String(200_300_400 + s)}`, legalId: String(s), street: 'B 2', zip: '9000', city: 'Gent', country: 'BE', email: `s${s}@example.com` };
    for (let i = 0; i < INVOICES; i++) {
      const lines = Array.from({ length: LINES }, (_, l) => {
        const item = (i * 7 + l) % (LINES * 3);
        return { code: `S${s}-${item}`, name: `Product ${item} of supplier ${s}`, quantity: String(5 + (l % 9)), unit: 'C62', price: (2 + item * 0.35 + Math.floor((i + item) / 40) * 0.2).toFixed(2), vat: '21' };
      });
      yield { name: `${s}-${i}.xml`, content: writeUbl({ number: `R${s}-${i}`, date: day(i * 3), due: day(i * 3 + 30), order: `O${s}-${i}`, account: 'BE68539007547034', lines }, seller, buyer) };
    }
  }
}

const total = SUPPLIERS * INVOICES;
console.log(`${total.toLocaleString('en')} invoices, ${(total * LINES).toLocaleString('en')} lines, ${SUPPLIERS} suppliers`);
console.log(`${cpus()[0]?.model.trim()}, Node.js ${process.versions.node}\n`);

const boundary = 'measure-boundary';
let importing = 0;
let slowest = 0;
let batch = [];
let sent = 0;
for (const file of makeFiles()) {
  batch.push(file);
  if (batch.length < 10) continue;
  const body = batch.map((f) => `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: application/xml\r\n\r\n${f.content}\r\n`).join('');
  batch = [];
  sent += 1;
  const before = performance.now();
  // The requests come from many addresses, because this measures speed and not the limit per address.
  const reply = await server.inject({ method: 'POST', url: `/api/w/${ws}/imports`, payload: `${body}--${boundary}--\r\n`, headers: { origin, cookie, 'content-type': `multipart/form-data; boundary=${boundary}` }, remoteAddress: `10.0.${Math.floor(sent / 200)}.${sent % 200}` });
  if (reply.statusCode !== 200) throw new Error(reply.body);
  importing += performance.now() - before;
  slowest = Math.max(slowest, performance.now() - before);
}
ctx.audits.stop();
row('Import, per invoice', `${ms(importing / total)} (${Math.round(total / (importing / 1000))} per second)`);
row('Slowest request with 10 invoices', ms(slowest));

db.prepare('UPDATE suppliers SET audit_requested_at = ?').run(new Date().toISOString());
const supplier = db.prepare('SELECT id FROM suppliers LIMIT 1').pluck().get();
let started = performance.now();
ctx.audits.audit(supplier);
row(`Audit of one supplier (${INVOICES} invoices)`, ms(performance.now() - started));
started = performance.now();
ctx.audits.drain();
row(`Audit of everything (${total.toLocaleString('en')} invoices)`, `${((performance.now() - started) / 1000).toFixed(1)} s`);
row('Marks found', String(db.prepare("SELECT COUNT(*) FROM marks WHERE status = 'open'").pluck().get()));

console.log('\nAnswers of the server, middle and slowest of 20');
for (const [label, url] of [
  ['Company', `/api/w/${ws}`],
  ['Overview', `/api/w/${ws}/overview`],
  ['Marks, first 100', `/api/w/${ws}/marks?status=open&limit=100`],
  ['Invoices, first 60', `/api/w/${ws}/invoices?limit=60`],
  ['Search for a product', `/api/w/${ws}/invoices?q=Product%2042&limit=60`],
  ['Suppliers', `/api/w/${ws}/suppliers`],
  ['One supplier', `/api/w/${ws}/suppliers/${supplier}`],
]) {
  const times = [];
  for (let i = 0; i < 20; i++) {
    const before = performance.now();
    await call('GET', url);
    times.push(performance.now() - before);
  }
  times.sort((a, b) => a - b);
  row(`  ${label}`, `${ms(times[10])}, ${ms(times[19])}`);
}
db.pragma('wal_checkpoint(TRUNCATE)');
console.log('');
row('Database on disk', mb(statSync(join(dir, 'obelus.db')).size));
row('Memory of the whole process', mb(process.memoryUsage().rss));
await server.close();
db.close();
rmSync(dir, { recursive: true, force: true });
