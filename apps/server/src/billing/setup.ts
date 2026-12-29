import Stripe from 'stripe';
import { PLANS, PLAN_ORDER, type BillingInterval } from '@obelus/shared';
import { ConfigError } from '../config.ts';

const INTERVALS: BillingInterval[] = ['month', 'year'];
const EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
];

export interface SetupOptions {
  secretKey: string;
  apiBase: string | null;
  publicUrl: string;
  /** Allows a key that moves real money. */
  live: boolean;
  say: (line: string) => void;
}

/**
 * Creates everything Obelus needs in a Stripe account: products, prices, the customer page and the address for messages.
 * What is already there is found again and reused, so it can be run as often as you like. Returns the settings for .env.
 */
export async function setUpStripe({ secretKey, apiBase, publicUrl, live, say }: SetupOptions): Promise<Record<string, string>> {
  if (!/^(sk|rk)_(test|live)_/.test(secretKey)) throw new ConfigError('STRIPE_SECRET_KEY does not look like a Stripe key. It starts with sk_test_ or sk_live_.');
  if (/_live_/.test(secretKey) && !live) throw new ConfigError('This is a live key, which moves real money. Try everything with a test key first. If you are sure, add --live.');
  const base = apiBase ? new URL(apiBase) : null;
  const stripe = new Stripe(secretKey, base ? { host: base.hostname, port: base.port, protocol: base.protocol === 'http:' ? 'http' : 'https' } : {});
  const settings: Record<string, string> = {};

  const keys = PLAN_ORDER.filter((id) => id !== 'free').flatMap((plan) => INTERVALS.map((interval) => ({ plan, interval, lookup: `obelus_${plan}_${interval}` })));
  const { data: known } = await stripe.prices.list({ active: true, lookup_keys: keys.map((k) => k.lookup), limit: 100 });
  const products = new Map<string, { id: string; prices: string[] }>();
  for (const { plan, interval, lookup } of keys) {
    const { name, price, invoicesPerMonth, companies } = PLANS[plan];
    const amount = price[interval] * 100;
    const found = known.find((p) => p.lookup_key === lookup);
    const existing = products.get(plan)?.id ?? idOf(known.find((p) => p.lookup_key?.startsWith(`obelus_${plan}_`))?.product);
    const product =
      existing ??
      (await stripe.products.create({
        name: `Obelus ${name}`,
        description: `${invoicesPerMonth.toLocaleString('en')} supplier invoices a month, ${companies === null ? 'any number of companies' : companies === 1 ? '1 company' : `${companies} companies`}`,
        metadata: { obelus_plan: plan },
      })).id;
    let id = found?.id;
    if (!found || found.unit_amount !== amount || found.currency !== 'eur') {
      // A price cannot be changed in Stripe. The new one takes over the name, and current subscribers keep the old one.
      ({ id } = await stripe.prices.create({ product, currency: 'eur', unit_amount: amount, recurring: { interval }, tax_behavior: 'exclusive', lookup_key: lookup, transfer_lookup_key: true }));
      say(`Created the price ${name}, €${price[interval]} a ${interval}`);
    } else say(`Found the price ${name}, €${price[interval]} a ${interval}`);
    const entry = products.get(plan) ?? { id: product, prices: [] };
    entry.prices.push(id as string);
    products.set(plan, entry);
    settings[`STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}`] = id as string;
  }

  const portal: Stripe.BillingPortal.ConfigurationCreateParams = {
    business_profile: { privacy_policy_url: `${publicUrl}/privacy`, terms_of_service_url: `${publicUrl}/terms` },
    features: {
      customer_update: { enabled: true, allowed_updates: ['name', 'email', 'address', 'tax_id'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
      subscription_update: { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'always_invoice', products: [...products.values()].map((p) => ({ product: p.id, prices: p.prices })) },
    },
    metadata: { obelus: 'portal' },
  };
  const { data: pages } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const page = pages.find((c) => c.metadata?.['obelus'] === 'portal');
  settings['STRIPE_PORTAL_CONFIGURATION'] = (page ? await stripe.billingPortal.configurations.update(page.id, portal) : await stripe.billingPortal.configurations.create(portal)).id;
  say(`${page ? 'Updated' : 'Created'} the page where customers change or cancel their plan`);

  const url = `${publicUrl}/api/webhooks/stripe`;
  if (!publicUrl.startsWith('https://')) {
    say('Stripe cannot reach this computer. To receive its messages here, install the Stripe CLI and run:');
    say(`  stripe listen --forward-to ${url}`);
    say('It prints the STRIPE_WEBHOOK_SECRET to use.');
    return settings;
  }
  const { data: endpoints } = await stripe.webhookEndpoints.list({ limit: 100 });
  if (endpoints.some((e) => e.url === url)) say('Stripe already sends messages to this server. Keep the STRIPE_WEBHOOK_SECRET you have.');
  else {
    const endpoint = await stripe.webhookEndpoints.create({ url, enabled_events: EVENTS, api_version: Stripe.API_VERSION as Stripe.WebhookEndpointCreateParams.ApiVersion, description: 'Obelus subscriptions' });
    settings['STRIPE_WEBHOOK_SECRET'] = endpoint.secret as string;
    say(`Stripe now sends messages to ${url}`);
  }
  return settings;
}

const idOf = (value: string | { id: string } | null | undefined): string | undefined => (typeof value === 'string' ? value : value?.id);
