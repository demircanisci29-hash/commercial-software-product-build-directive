/**
 * Many people at once: signs them in at the same moment, lets them click around, and imports thousands of invoices
 * meanwhile. Runs against the built server in its own process and takes about a minute.
 *
 *   npm run build && npm run load
 *   USERS=300 SECONDS=20 npm run load
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeUbl } from '../packages/samples/src/index.ts';

const USERS = Number(process.env.USERS ?? 100);
const COMPANIES = Math.min(USERS, Number(process.env.COMPANIES ?? 40));
const SECONDS = Number(process.env.SECONDS ?? 15);
const IMPORTERS = Number(process.env.IMPORTERS ?? 5);
const PORT = Number(process.env.PORT ?? 4780);

const main = fileURLToPath(new URL('../apps/server/dist/main.js', import.meta.url));
if (!existsSync(main)) throw new Error('Build the server first: npm run build');
const dir = mkdtempSync(join(tmpdir(), 'obelus-load-'));
const origin = `http://localhost:${PORT}`;
const server = spawn(process.execPath, [main], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), PUBLIC_URL: origin, DATA_DIR: dir, SECRET_KEY: randomBytes(32).toString('base64'), TRUST_PROXY: '1', LOG_LEVEL: 'error' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
process.on('SIGINT', () => (stop(), process.exit(1)));

const agent = new Agent({ keepAlive: true, maxSockets: 1000 });
/** Every person has their own address, because this measures the server and not the limit per address. */
function send(person, method, path, body, type = 'application/json') {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const data = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const call = request(`${origin}${path}`, { method, agent, headers: { origin, cookie: person.cookie ?? '', 'x-forwarded-for': person.address, ...(data ? { 'content-type': type, 'content-length': data.length } : {}) } }, (reply) => {
      const chunks = [];
      reply.on('data', (chunk) => chunks.push(chunk));
      reply.on('end', () => {
        const set = reply.headers['set-cookie']?.[0]?.split(';')[0];
        if (set) person.cookie = set;
        const text = Buffer.concat(chunks).toString();
        resolve({ status: reply.statusCode, ms: performance.now() - started, json: () => JSON.parse(text), text });
      });
    });
    call.on('error', reject);
    call.end(data);
  });
}
const must = (reply) => {
  if (reply.status >= 400) throw new Error(`${reply.status} ${reply.text.slice(0, 300)}`);
  return reply;
};

const row = (label, value) => console.log(`${label.padEnd(44)} ${value}`);
const ms = (n) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
const memory = () => {
  try {
    return `${Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(server.pid)]).toString()) / 1024)} MB`;
  } catch {
    return 'not known on this system';
  }
};

const importing = new AbortController();
try {
  for (let i = 0; i < 100; i++) {
    if (await send({ address: '10.0.0.1' }, 'GET', '/healthz').then((r) => r.status === 200, () => false)) break;
    await sleep(100);
  }
  console.log(`${USERS} people, ${COMPANIES} companies with a year of invoices each`);
  console.log(`${cpus()[0]?.model.trim()}, ${cpus().length} threads, Node.js ${process.versions.node}\n`);

  const password = 'correct horse battery';
  const owners = Array.from({ length: COMPANIES }, (_, i) => ({ address: `10.1.${Math.floor(i / 250)}.${(i % 250) + 1}`, email: `owner${i}@example.com` }));
  for (const group of Array.from({ length: Math.ceil(COMPANIES / 8) }, (_, i) => owners.slice(i * 8, i * 8 + 8))) {
    await Promise.all(
      group.map(async (person) => {
        must(await send(person, 'POST', '/api/auth/signup', { name: 'Load Test', email: person.email, password }));
        person.ws = must(await send(person, 'POST', '/api/workspaces/sample')).json().id;
      }),
    );
  }
  for (const person of owners) {
    while (must(await send(person, 'GET', `/api/w/${person.ws}`)).json().auditing) await sleep(100);
    person.invoices = must(await send(person, 'GET', `/api/w/${person.ws}/invoices?limit=60`)).json().rows.map((r) => r.id);
    person.suppliers = must(await send(person, 'GET', `/api/w/${person.ws}/suppliers`)).json().map((s) => s.id);
  }

  // Monday morning: everyone signs in at the same moment.
  const people = Array.from({ length: USERS }, (_, i) => ({ ...owners[i % COMPANIES], cookie: '', address: `10.2.${Math.floor(i / 250)}.${(i % 250) + 1}` }));
  let started = performance.now();
  const allIn = new AbortController();
  const everyone = Promise.all(people.map((person) => send(person, 'POST', '/api/auth/signin', { email: person.email, password })));
  void everyone.finally(() => allIn.abort());
  // Meanwhile, visitors of the website ask for a file from the disk.
  const file = /\/assets\/[\w.-]+\.js/.exec((await send({ address: '10.3.0.1' }, 'GET', '/')).text)?.[0] ?? '/favicon.svg';
  const waits = [];
  while (!allIn.signal.aborted) {
    waits.push(must(await send({ address: `10.3.1.${(waits.length % 250) + 1}` }, 'GET', file)).ms);
    await sleep(20);
  }
  const signIns = (await everyone).map((r) => must(r).ms).sort((a, b) => a - b);
  waits.sort((a, b) => a - b);
  row(`${USERS} people sign in at once`, `${((performance.now() - started) / 1000).toFixed(1)} s until the last one is in`);
  row('  middle, slowest', `${ms(at(signIns, 0.5))}, ${ms(at(signIns, 1))}`);
  row('  a file of the website meanwhile', `${ms(at(waits, 0.5))}, ${ms(at(waits, 1))}`);
  row('  memory', memory());

  /** One page of the app, with the requests that it makes. */
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const pages = [
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/overview`],
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/marks?status=open&limit=100`],
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/invoices?limit=60`],
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/invoices/${pick(p.invoices)}`],
    (p) => [`/api/w/${p.ws}/invoices?q=${pick(['milk', 'flour', 'sack', 'box', '35'])}&limit=60`],
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/suppliers/${pick(p.suppliers)}`],
    (p) => [`/api/w/${p.ws}`, `/api/w/${p.ws}/claims`],
  ];
  const work = async (seconds) => {
    const end = performance.now() + seconds * 1000;
    const times = [];
    let refused = 0;
    await Promise.all(
      people.map(async (person) => {
        await sleep(Math.random() * 2000);
        while (performance.now() < end) {
          for (const reply of await Promise.all(pick(pages)(person).map((path) => send(person, 'GET', path)))) {
            times.push(reply.ms);
            if (reply.status !== 200) refused += 1;
          }
          await sleep(1000 + Math.random() * 2000); // reading takes longer than loading
        }
      }),
    );
    times.sort((a, b) => a - b);
    return { times, refused, perSecond: times.length / seconds };
  };
  const report = (label, { times, refused, perSecond }) => {
    row(label, `${Math.round(perSecond)} requests per second, ${refused} refused`);
    row('  middle, 95 of 100, 99 of 100, slowest', [0.5, 0.95, 0.99, 1].map((share) => ms(at(times, share))).join(', '));
    row('  memory', memory());
  };
  report(`Everyone clicks around`, await work(SECONDS));

  // The same again, while some of them import all they have.
  const buyer = { name: 'Bakery', vatId: 'BE0100200301', legalId: '1', street: 'A 1', zip: '9000', city: 'Gent', country: 'BE', email: 'a@example.com' };
  const boundary = 'load-boundary';
  let imported = 0;
  const imports = owners.slice(0, IMPORTERS).map(async (person, who) => {
    const seller = { name: `Importer ${who}`, vatId: `BE0${200_300_400 + who}`, legalId: String(who), street: 'B 2', zip: '9000', city: 'Gent', country: 'BE', email: 's@example.com' };
    for (let batch = 0; !importing.signal.aborted; batch++) {
      const files = Array.from({ length: 10 }, (_, i) => {
        const n = batch * 10 + i;
        const date = new Date(Date.UTC(2024, 0, 1 + n)).toISOString().slice(0, 10);
        const lines = Array.from({ length: 20 }, (_line, l) => ({ code: `P${l}`, name: `Product ${l}`, quantity: '10', unit: 'C62', price: (2 + l + Math.floor(n / 60) * 0.1).toFixed(2), vat: '21' }));
        return `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${n}.xml"\r\nContent-Type: application/xml\r\n\r\n${writeUbl({ number: `N${n}`, date, due: date, account: 'BE68539007547034', lines }, seller, buyer)}\r\n`;
      });
      const reply = must(await send(person, 'POST', `/api/w/${person.ws}/imports`, Buffer.from(`${files.join('')}--${boundary}--\r\n`), `multipart/form-data; boundary=${boundary}`)).json();
      imported += reply.files.filter((f) => f.outcome === 'imported').length;
    }
  });
  started = performance.now();
  const busy = await work(SECONDS);
  importing.abort();
  await Promise.all(imports);
  console.log('');
  report(`Everyone clicks, ${IMPORTERS} import without a break`, busy);
  row('  imported meanwhile', `${imported.toLocaleString('en')} invoices, ${Math.round(imported / ((performance.now() - started) / 1000))} per second`);
} finally {
  importing.abort();
  stop();
}
