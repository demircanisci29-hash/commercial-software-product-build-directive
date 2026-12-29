import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestApp, type Client } from './harness.ts';

/**
 * A stand-in for Stripe that speaks its HTTP API. The real Stripe library talks to it, so requests and signatures are
 * the real thing. Only the other side is ours.
 */
class FakeStripe {
  requests: { method: string; path: string; form: URLSearchParams; authorization: string | undefined }[] = [];
  subscription: Record<string, unknown> = {};
  readonly #server: Server;

  constructor() {
    this.#server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (c: Buffer) => chunks.push(c));
      request.on('end', () => {
        const path = (request.url ?? '').split('?')[0] ?? '';
        this.requests.push({ method: request.method ?? '', path, form: new URLSearchParams(Buffer.concat(chunks).toString()), authorization: request.headers.authorization });
        const body = path === '/v1/checkout/sessions'
          ? { id: 'cs_test_1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }
          : path === '/v1/billing_portal/sessions'
            ? { id: 'bps_1', object: 'billing_portal.session', url: 'https://billing.stripe.com/p/session/test' }
            : path.startsWith('/v1/subscriptions/')
              ? this.subscription
              : null;
        response.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body ?? { error: { type: 'invalid_request_error', message: 'Unknown address' } }));
      });
    });
  }
  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }
  stop = () => new Promise((resolve) => this.#server.close(resolve));

  setSubscription(status: string, price: string, account: string, more: object = {}): void {
    this.subscription = {
      id: 'sub_1',
      object: 'subscription',
      status,
      customer: 'cus_1',
      cancel_at_period_end: false,
      cancel_at: null,
      metadata: { billing_account: account },
      items: { object: 'list', data: [{ id: 'si_1', object: 'subscription_item', price: { id: price, object: 'price' }, current_period_end: Date.parse('2026-04-04T10:00:00Z') / 1000 }] },
      ...more,
    };
  }
}

const SECRET = 'whsec_test_secret';
const PRICES = Object.fromEntries(['SHOP', 'BUSINESS', 'PRACTICE'].flatMap((p) => ['MONTH', 'YEAR'].map((i) => [`STRIPE_PRICE_${p}_${i}`, `price_${p}_${i}`.toLowerCase()])));

let fake: FakeStripe;
let test: TestApp;
let client: Client;
let ws: string;
let account: string;
beforeEach(async () => {
  fake = new FakeStripe();
  test = await TestApp.create({ STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: await fake.start(), ...PRICES });
  ({ client, ws } = await test.owner());
  account = (test.app.ctx.db.prepare('SELECT id FROM billing_accounts').get() as { id: string }).id;
});
afterEach(async () => {
  await test.close();
  await fake.stop();
});

const billing = async () => (await client.get(`/api/w/${ws}/billing`)).body;
let eventNumber = 0;
async function webhook(type: string, object: object, options: { id?: string; secret?: string } = {}) {
  const payload = JSON.stringify({ id: options.id ?? `evt_${(eventNumber += 1)}`, object: 'event', type, data: { object } });
  const signature = new Stripe('sk_test_123').webhooks.generateTestHeaderString({ payload, secret: options.secret ?? SECRET });
  return test.client().send({ method: 'POST', url: '/api/webhooks/stripe', payload, headers: { 'stripe-signature': signature, 'content-type': 'application/json' } });
}
const completed = () => webhook('checkout.session.completed', { id: 'cs_test_1', object: 'checkout.session', client_reference_id: account, customer: 'cus_1', subscription: 'sub_1' });

describe('subscriptions', () => {
  it('opens Stripe’s payment page with the right price and never touches card data', async () => {
    const reply = await client.post(`/api/w/${ws}/billing/checkout`, { plan: 'business', interval: 'year' });
    expect(reply.body).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    const [request] = fake.requests;
    expect(request?.authorization).toMatch(/sk_test_123/);
    expect(Object.fromEntries(request?.form ?? [])).toMatchObject({
      mode: 'subscription',
      'line_items[0][price]': 'price_business_year',
      client_reference_id: account,
      customer_email: 'mia@example.com',
      'subscription_data[metadata][billing_account]': account,
      'tax_id_collection[enabled]': 'true',
      success_url: `http://localhost:4600/app/w/${ws}/settings/plan?checkout=done`,
    });
  });

  it('raises the allowance once Stripe confirms the payment', async () => {
    fake.setSubscription('active', 'price_business_month', account);
    expect((await completed()).status).toBe(200);
    expect(await billing()).toMatchObject({ usage: { plan: 'business', limit: 1000 }, interval: 'month', status: 'active', periodEnd: '2026-04-04T10:00:00.000Z' });
    expect((await client.post(`/api/w/${ws}/billing/portal`)).body['url']).toMatch(/^https:\/\/billing\.stripe\.com/);
    // A second subscription next to the first would charge twice.
    expect((await client.post(`/api/w/${ws}/billing/checkout`, { plan: 'shop', interval: 'month' })).body['error'].code).toBe('already_subscribed');
  });

  it('follows plan changes, late payments, planned and final cancellation', async () => {
    fake.setSubscription('active', 'price_shop_month', account);
    await completed();
    fake.setSubscription('active', 'price_practice_year', account);
    await webhook('customer.subscription.updated', { id: 'sub_1' });
    expect(await billing()).toMatchObject({ usage: { plan: 'practice', limit: 4000 }, interval: 'year' });

    fake.setSubscription('past_due', 'price_practice_year', account);
    await webhook('invoice.payment_failed', { id: 'in_1', parent: { subscription_details: { subscription: 'sub_1' } } });
    expect(await billing()).toMatchObject({ usage: { plan: 'practice' }, status: 'past_due' });

    fake.setSubscription('active', 'price_practice_year', account, { cancel_at: 1_780_000_000 });
    await webhook('customer.subscription.updated', { id: 'sub_1' });
    expect(await billing()).toMatchObject({ cancelAtPeriodEnd: true, usage: { plan: 'practice' } });

    fake.setSubscription('canceled', 'price_practice_year', account);
    await webhook('customer.subscription.deleted', { id: 'sub_1' });
    expect(await billing()).toMatchObject({ usage: { plan: 'free', limit: 15 }, status: 'active', cancelAtPeriodEnd: false });
  });

  it('does not let someone delete the last company while the plan still renews', async () => {
    fake.setSubscription('active', 'price_business_month', account);
    await completed();
    const remove = () => client.delete(`/api/w/${ws}`, { confirm: 'Mia Lang’s company' });
    expect((await remove()).body['error'].code).toBe('still_subscribed');
    fake.setSubscription('active', 'price_business_month', account, { cancel_at_period_end: true });
    await webhook('customer.subscription.updated', { id: 'sub_1' });
    expect((await remove()).status).toBe(200);
  });

  it('refuses messages that do not come from Stripe', async () => {
    fake.setSubscription('active', 'price_practice_year', account);
    expect((await webhook('checkout.session.completed', { client_reference_id: account, customer: 'cus_1', subscription: 'sub_1' }, { secret: 'whsec_wrong' })).status).toBe(400);
    expect((await billing())['usage'].plan).toBe('free');
  });

  it('handles a repeated message once', async () => {
    fake.setSubscription('active', 'price_shop_month', account);
    await webhook('customer.subscription.updated', { id: 'sub_1' }, { id: 'evt_same' });
    await webhook('customer.subscription.updated', { id: 'sub_1' }, { id: 'evt_same' });
    expect(fake.requests.filter((r) => r.path === '/v1/subscriptions/sub_1')).toHaveLength(1);
  });

  it('ignores subscriptions and prices it does not know', async () => {
    fake.setSubscription('active', 'price_of_something_else', account);
    expect((await completed()).status).toBe(200);
    fake.setSubscription('active', 'price_shop_month', 'bil_unknown', { customer: 'cus_other' });
    expect((await webhook('customer.subscription.updated', { id: 'sub_9' })).status).toBe(200);
    expect((await billing())['usage'].plan).toBe('free');
  });

  it('only lets the account owner change the plan', async () => {
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await client.post(`/api/w/${ws}/team/invites`, { email: 'ben@example.com', role: 'admin' });
    const ben = test.client();
    await ben.post('/api/auth/signup', { name: 'Ben', email: 'ben@example.com', password: 'correct horse battery', invite: test.tokenFor('ben@example.com') });
    expect((await ben.get(`/api/w/${ws}/billing`)).body).toMatchObject({ canManage: false });
    expect((await ben.post(`/api/w/${ws}/billing/checkout`, { plan: 'shop', interval: 'month' })).status).toBe(403);
  });
});

describe('without Stripe', () => {
  it('says that payments are not set up', async () => {
    const plain = await TestApp.create();
    const owner = await plain.owner();
    expect((await owner.client.get(`/api/w/${owner.ws}/billing`)).body).toMatchObject({ enabled: false });
    expect((await owner.client.post(`/api/w/${owner.ws}/billing/checkout`, { plan: 'shop', interval: 'month' })).status).toBe(503);
    await plain.close();
  });
});
