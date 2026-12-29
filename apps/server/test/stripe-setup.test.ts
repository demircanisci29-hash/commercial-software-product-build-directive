import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setUpStripe } from '../src/billing/setup.ts';

type Thing = Record<string, unknown> & { id: string };

/** A small Stripe account in memory. It keeps what is created, so that a second run finds it. */
class Account {
  readonly created: string[] = [];
  readonly things: Record<string, Thing[]> = { products: [], prices: [], 'billing_portal/configurations': [], webhook_endpoints: [] };
  readonly #server: Server;

  constructor() {
    this.#server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (c: Buffer) => chunks.push(c));
      request.on('end', () => {
        const url = new URL(request.url ?? '', 'http://stripe');
        const path = url.pathname.replace('/v1/', '');
        const form = new URLSearchParams(Buffer.concat(chunks).toString());
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(this.answer(request.method ?? '', path, url.searchParams, form)));
      });
    });
  }

  answer(method: string, path: string, query: URLSearchParams, form: URLSearchParams): object {
    if (method === 'GET') {
      const wanted = [...query].filter(([key]) => key.startsWith('lookup_keys')).map(([, value]) => value);
      const data = (this.things[path] ?? []).filter((t) => wanted.length === 0 || wanted.includes(String(t['lookup_key'])));
      return { object: 'list', data, has_more: false };
    }
    const list = this.things[path] ?? this.things['billing_portal/configurations'] ?? [];
    const metadata = Object.fromEntries([...form].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    const known = list.find((t) => path.endsWith(t.id));
    const thing: Thing = {
      id: known?.id ?? `${path.split('/').at(-1)}_${list.length + 1}`,
      metadata,
      lookup_key: form.get('lookup_key'),
      unit_amount: Number(form.get('unit_amount')),
      currency: form.get('currency'),
      product: form.get('product'),
      url: form.get('url'),
      secret: 'whsec_new',
      form: Object.fromEntries(form),
    };
    if (known) Object.assign(known, thing);
    else {
      // The name of a price moves to its successor.
      if (form.get('transfer_lookup_key') === 'true') for (const old of list) if (old['lookup_key'] === thing['lookup_key']) old['lookup_key'] = null;
      list.push(thing);
      this.created.push(path);
    }
    return thing;
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }
  stop = () => new Promise((resolve) => this.#server.close(resolve));
}

let account: Account;
let apiBase: string;
let said: string[];
beforeEach(async () => {
  account = new Account();
  apiBase = await account.start();
  said = [];
});
afterEach(() => account.stop());
const run = (more: object = {}) => setUpStripe({ secretKey: 'sk_test_1', apiBase, publicUrl: 'https://obelus.example.com', live: false, say: (line) => said.push(line), ...more });

it('creates products, prices, the customer page and the address for messages', async () => {
  const settings = await run();
  expect(Object.keys(settings)).toEqual(['STRIPE_PRICE_SHOP_MONTH', 'STRIPE_PRICE_SHOP_YEAR', 'STRIPE_PRICE_BUSINESS_MONTH', 'STRIPE_PRICE_BUSINESS_YEAR', 'STRIPE_PRICE_PRACTICE_MONTH', 'STRIPE_PRICE_PRACTICE_YEAR', 'STRIPE_PORTAL_CONFIGURATION', 'STRIPE_WEBHOOK_SECRET']);
  expect(account.created.filter((p) => p === 'products')).toHaveLength(3);
  expect(account.things['prices']?.map((p) => p['unit_amount'])).toEqual([2900, 29000, 7900, 79000, 19900, 199000]);
  expect(account.things['prices']?.[1]?.['form']).toMatchObject({ currency: 'eur', 'recurring[interval]': 'year', tax_behavior: 'exclusive', lookup_key: 'obelus_shop_year' });
  const [page] = account.things['billing_portal/configurations'] ?? [];
  expect(page?.['form']).toMatchObject({ 'features[subscription_cancel][mode]': 'at_period_end', 'features[subscription_update][products][2][prices][1]': settings['STRIPE_PRICE_PRACTICE_YEAR'], 'business_profile[terms_of_service_url]': 'https://obelus.example.com/terms' });
  const [endpoint] = account.things['webhook_endpoints'] ?? [];
  expect(endpoint).toMatchObject({ url: 'https://obelus.example.com/api/webhooks/stripe' });
  expect(settings['STRIPE_WEBHOOK_SECRET']).toBe('whsec_new');
});

it('finds everything again on the second run', async () => {
  const first = await run();
  account.created.length = 0;
  const { STRIPE_WEBHOOK_SECRET: _, ...same } = first;
  expect(await run()).toEqual(same);
  expect(account.created).toEqual([]);
  expect(said.at(-1)).toContain('Keep the STRIPE_WEBHOOK_SECRET you have');
});

it('replaces only a price that changed, on the same product', async () => {
  const first = await run();
  const old = account.things['prices']?.find((p) => p['lookup_key'] === 'obelus_shop_month') as Thing;
  old['unit_amount'] = 1900;
  account.created.length = 0;
  const second = await run();
  expect(account.created).toEqual(['prices']);
  expect(second['STRIPE_PRICE_SHOP_MONTH']).not.toBe(first['STRIPE_PRICE_SHOP_MONTH']);
  expect(account.things['prices']?.at(-1)?.['product']).toBe(old['product']);
});

it('is careful with real money and explains what to do on a laptop', async () => {
  await expect(run({ secretKey: 'sk_live_1' })).rejects.toThrow('--live');
  await expect(run({ secretKey: 'pk_test_1' })).rejects.toThrow('does not look like');
  expect(account.created).toEqual([]);
  const settings = await run({ publicUrl: 'http://localhost:4600' });
  expect(settings).not.toHaveProperty('STRIPE_WEBHOOK_SECRET');
  expect(said.join('\n')).toContain('stripe listen --forward-to http://localhost:4600/api/webhooks/stripe');
});
