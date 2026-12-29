import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { writeUbl, type Company, type DraftInvoice } from '@obelus/samples';
import { recordControls } from './controls.ts';
import { NOTES } from './notes.ts';
import { APP, DATA_DIR } from './settings.mjs';

export { expect, APP };
export const PASSWORD = 'correct horse battery';

/**
 * What browsers report by themselves: refused requests, which tests check where they are expected, connections that a test
 * cuts on purpose, and requests and fonts that were still loading when the page was left.
 */
const EXPECTED = [
  /the server responded with a status of 4\d\d/,
  /net::ERR_FAILED/,
  /due to access control checks/, // Safari's words for "cancelled"
  /downloadable font: download failed.*status=2152398850/, // Firefox's words for "cancelled"
];
/** Playwright adds a style element for its screenshots, which the security policy refuses in Safari. The app itself has none. */
const FROM_PLAYWRIGHT = /Refused to apply a stylesheet/;

/**
 * Opens a tab. Our pages send Cross-Origin-Opener-Policy, for which Firefox moves a new tab to another process, and about one
 * time in fifty Playwright loses sight of it on the way. That also happens to an empty page with nothing but this header, and
 * only the first time. So a tab makes this move before the test starts, and one that got lost is replaced.
 */
export async function openPage(context: BrowserContext): Promise<Page> {
  const firefox = context.browser()?.browserType().name() === 'firefox';
  for (;;) {
    const page = await context.newPage();
    if (!firefox) return page;
    try {
      await page.goto(`${APP}/robots.txt`, { timeout: 5_000 });
      return page;
    } catch {
      await page.close();
    }
  }
}

let visitors = 0;

/** Every test comes from its own address, records what it uses, and fails when the page reports an error. */
async function prepare(context: BrowserContext, worker: number, problems: string[]): Promise<void> {
  const safari = context.browser()?.browserType().name() === 'webkit';
  const report = (page: Page, text: string) => {
    if (!EXPECTED.some((e) => e.test(text)) && !(safari && FROM_PLAYWRIGHT.test(text))) problems.push(`${page.url()}: ${text}`);
  };
  visitors += 1;
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${worker}.${Math.floor(visitors / 250)}.${(visitors % 250) + 1}` });
  mkdirSync(NOTES, { recursive: true });
  await context.exposeBinding('__control', (_source, kind: string, name: string) => appendFileSync(join(NOTES, `${worker}.log`), `${kind} ${name}\n`));
  await context.addInitScript(recordControls);
  // Firefox asks which program should open a mail link, and that question swallows the next click of a test.
  if (context.browser()?.browserType().name() === 'firefox') {
    await context.addInitScript(() => addEventListener('click', (event) => (event.target as Element).closest?.('a[href^="mailto:"]') && event.preventDefault()));
  }
  context.on('page', (page) => {
    page.on('pageerror', (error) => report(page, error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') report(page, message.text());
    });
    page.on('response', (response) => {
      if (response.status() >= 500) problems.push(`${response.status()} from ${response.url()}`);
    });
  });
}

interface Fixtures {
  problems: string[];
  /** Reads what a copy button put on the clipboard. */
  copied: (page: Page) => Promise<string>;
  /** Another person with their own browser. */
  stranger: Page;
}

export const test = base.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the names from this pattern
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems, 'The page reported errors').toEqual([]);
  },
  context: async ({ context, problems }, use, info) => {
    await prepare(context, info.parallelIndex, problems);
    await use(context);
  },
  page: async ({ context }, use) => use(await openPage(context)),
  copied: async ({ context, browserName }, use) => {
    // Only Chromium lets a test read the clipboard. In the others, the text is caught on its way there.
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    else await context.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void Object.assign(window, { copiedText: text }) } }));
    await use((page) => (browserName === 'chromium' ? page.evaluate(() => navigator.clipboard.readText()) : page.evaluate(() => (window as unknown as { copiedText?: string }).copiedText ?? '')));
  },
  stranger: async ({ browser, problems }, use, info) => {
    const context = await browser.newContext({ baseURL: APP, locale: 'en-GB', viewport: { width: 1366, height: 768 } });
    await prepare(context, info.parallelIndex + 100, problems);
    await use(await openPage(context));
    await context.close();
  },
});

/** The last message to someone, from the folder where the server leaves mail when no mail server is set up. */
export async function mailTo(address: string, subject: RegExp): Promise<{ text: string; link: string }> {
  const folder = join(DATA_DIR, 'outbox');
  let text = '';
  await expect
    .poll(() => {
      const names = readdirSync(folder).filter((n) => n.endsWith(`_${address.replace(/[^\w@.-]/g, '')}.html`)).sort().reverse();
      text = names.map((n) => readFileSync(join(folder, n), 'utf8').split('-->')[0] ?? '').find((t) => subject.test(t)) ?? '';
      return text;
    }, { message: `No mail to ${address} about ${subject}` })
    .not.toBe('');
  return { text, link: /https?:\/\/\S+/.exec(text)?.[0] ?? '' };
}

let people = 0;
export const newAddress = (name: string): string => `${name}.${process.pid}.${(people += 1)}@example.com`;

const headers = { origin: APP };
async function call<T>(page: Page, method: 'post' | 'patch' | 'put' | 'get', path: string, data?: object): Promise<T> {
  const reply = await page.request[method](`/api${path}`, { headers, ...(data ? { data } : {}) });
  expect(reply.status(), `${method} ${path}: ${reply.status()} ${reply.status() >= 400 ? await reply.text() : ''}`).toBeLessThan(400);
  return (await reply.json()) as T;
}

/** Creates an account without going through the pages, which have their own tests. */
export async function signUp(page: Page, name = 'Mia Lang'): Promise<string> {
  const email = newAddress(name.split(' ')[0]?.toLowerCase() ?? 'someone');
  await call(page, 'post', '/auth/signup', { name, email, password: PASSWORD });
  return email;
}

export async function withSample(page: Page): Promise<{ email: string; ws: string }> {
  const email = await signUp(page);
  const { id } = await call<{ id: string }>(page, 'post', '/workspaces/sample');
  return { email, ws: id };
}

export const BUYER: Company = { name: 'Bakery One', vatId: 'BE0100200301', legalId: '0100200301', street: 'Main Street 1', zip: '9000', city: 'Gent', country: 'BE', email: 'office@example.com' };
export const OIL: Company = { name: 'Olio Verde', vatId: 'BE0300400501', legalId: '0300400501', street: 'Harbour 2', zip: '2030', city: 'Antwerpen', country: 'BE', email: 'billing.olio@example.com' };
export const PAPER: Company = { name: 'Papier & Co', vatId: 'BE0500600701', legalId: '0500600701', street: 'Mill 3', zip: '8000', city: 'Brugge', country: 'BE', email: 'papier@example.com' };

export async function withCompany(page: Page): Promise<{ email: string; ws: string }> {
  const email = await signUp(page);
  const { id } = await call<{ id: string }>(page, 'post', '/workspaces', { name: BUYER.name, country: 'BE', currency: 'EUR', vatId: BUYER.vatId });
  return { email, ws: id };
}

export type Draft = Partial<DraftInvoice> & { price?: string; quantity?: string; from?: Company };

/** One small e-invoice as a file. */
export function invoice(number: string, date: string, { price = '10.00', quantity = '20', from = OIL, ...more }: Draft = {}): { name: string; mimeType: string; buffer: Buffer } {
  const draft: DraftInvoice = {
    number,
    date,
    due: date.replace(/-\d\d$/, '-28'),
    account: 'BE68539007547034',
    lines: [
      { code: 'OIL-5', name: 'Olive oil 5 l', quantity, unit: 'C62', price, vat: '6' },
      { code: 'VIN-1', name: 'Vinegar 1 l', quantity: '12', unit: 'C62', price: '2.40', vat: '6' },
    ],
    ...more,
  };
  return { name: `${number}.xml`, mimeType: 'application/xml', buffer: Buffer.from(writeUbl(draft, from, BUYER)) };
}

/** Imports files in the background and waits until every line was checked. */
export async function importFiles(page: Page, ws: string, files: { name: string; mimeType: string; buffer: Buffer }[]): Promise<void> {
  const form = new FormData();
  for (const file of files) form.append('files', new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }), file.name);
  const reply = await page.request.post(`/api/w/${ws}/imports`, { headers, multipart: form });
  const result = (await reply.json()) as { files: { filename: string; outcome: string; message: string }[] };
  expect(result.files.filter((f) => f.outcome !== 'imported')).toEqual([]);
  await checked(page, ws);
}

export async function checked(page: Page, ws: string): Promise<void> {
  await expect.poll(async () => (await call<{ auditing: boolean }>(page, 'get', `/w/${ws}`)).auditing).toBe(false);
}

export { call };
