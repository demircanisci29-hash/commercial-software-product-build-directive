import Stripe from 'stripe';
import type { BillingInterval, PlanId } from '@obelus/shared';
import type { StripeConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { BillingRow } from '../workspaces/service.ts';
import { AppError, conflict } from '../lib/errors.ts';
import { language, say } from '@obelus/i18n';

type PaidPlan = Exclude<PlanId, 'free'>;

interface Log {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

/**
 * Subscriptions through Stripe Checkout and the Stripe customer portal. Card details are entered on Stripe's own pages
 * and never reach this server.
 */
export class StripeBilling {
  readonly #stripe: Stripe;
  readonly #config: StripeConfig;
  readonly #db: Db;
  readonly #log: Log;

  constructor(config: StripeConfig, db: Db, log: Log) {
    this.#config = config;
    this.#db = db;
    this.#log = log;
    const base = config.apiBase ? new URL(config.apiBase) : null;
    this.#stripe = new Stripe(config.secretKey, {
      timeout: 15_000,
      maxNetworkRetries: 2,
      appInfo: { name: 'Obelus' },
      ...(base ? { host: base.hostname, port: base.port || (base.protocol === 'https:' ? 443 : 80), protocol: base.protocol === 'http:' ? 'http' : 'https' } : {}),
    });
  }

  /** Starts a new subscription. Returns the address of Stripe's payment page. */
  async checkout(account: BillingRow, email: string, plan: PaidPlan, interval: BillingInterval, returnUrl: string): Promise<string> {
    if (account.stripe_subscription_id && account.status !== 'cancelled') {
      throw conflict('already_subscribed', say`You already have a subscription. Change the plan under “Manage subscription”.`);
    }
    const price = this.#config.prices[`${plan}_${interval}`];
    if (!price) throw new AppError(500, 'price_missing', say`This plan is not set up yet.`);
    const session = await this.#stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price, quantity: 1 }],
      client_reference_id: account.id,
      ...(account.stripe_customer_id ? { customer: account.stripe_customer_id, customer_update: { address: 'auto', name: 'auto' } } : { customer_email: email }),
      subscription_data: { metadata: { billing_account: account.id } },
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true },
      ...(this.#config.automaticTax ? { automatic_tax: { enabled: true } } : {}),
      success_url: `${returnUrl}?checkout=done`,
      cancel_url: `${returnUrl}?checkout=cancelled`,
      locale: language(),
    });
    if (!session.url) throw new AppError(502, 'no_checkout', say`Stripe did not return a payment page. Please try again.`);
    return session.url;
  }

  /** Opens Stripe's page for changing the plan, the card or the billing address, and for cancelling. */
  async portal(account: BillingRow, returnUrl: string): Promise<string> {
    if (!account.stripe_customer_id) throw conflict('no_subscription', say`There is no subscription to manage yet.`);
    const session = await this.#stripe.billingPortal.sessions.create({
      customer: account.stripe_customer_id,
      return_url: returnUrl,
      locale: language(),
      ...(this.#config.portal ? { configuration: this.#config.portal } : {}),
    });
    return session.url;
  }

  /** Checks that a message really comes from Stripe. */
  verify(body: Buffer, signature: string): Stripe.Event {
    try {
      return this.#stripe.webhooks.constructEvent(body, signature, this.#config.webhookSecret);
    } catch {
      throw new AppError(400, 'bad_signature', say`The signature of this message is not valid.`);
    }
  }

  async handle(event: Stripe.Event): Promise<void> {
    // Stripe repeats messages until they are confirmed, so each one is handled once.
    if (this.#db.prepare('SELECT 1 FROM stripe_events WHERE id = ?').get(event.id)) return;
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const accountId = session.client_reference_id;
        const customer = idOf(session.customer);
        const subscription = idOf(session.subscription);
        if (accountId && customer && subscription) {
          this.#db.prepare('UPDATE billing_accounts SET stripe_customer_id = ? WHERE id = ?').run(customer, accountId);
          await this.#sync(subscription);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await this.#sync(event.data.object.id);
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const subscription = event.data.object.parent?.subscription_details?.subscription;
        const id = idOf(subscription ?? null);
        if (id) await this.#sync(id);
        break;
      }
      default:
        break;
    }
    this.#db.prepare('INSERT OR IGNORE INTO stripe_events (id, type, received_at) VALUES (?, ?, ?)').run(event.id, event.type, new Date().toISOString());
  }

  /**
   * Copies the current state of a subscription. Messages can arrive in the wrong order, so the state is always read
   * from Stripe instead of from the message.
   */
  async #sync(subscriptionId: string): Promise<void> {
    const subscription = await this.#stripe.subscriptions.retrieve(subscriptionId);
    const customer = idOf(subscription.customer);
    const account = this.#db
      .prepare('SELECT * FROM billing_accounts WHERE id = ? OR stripe_subscription_id = ? OR stripe_customer_id = ? LIMIT 1')
      .get(subscription.metadata['billing_account'] ?? '', subscriptionId, customer) as BillingRow | undefined;
    if (!account) {
      this.#log.warn({ subscriptionId }, 'A Stripe subscription does not belong to any account here.');
      return;
    }
    if (subscription.status === 'incomplete') return;
    const ended = subscription.status === 'canceled' || subscription.status === 'incomplete_expired';
    // An old subscription that ends must not switch off a newer one.
    if (ended && account.stripe_subscription_id && account.stripe_subscription_id !== subscriptionId) return;
    const item = subscription.items.data[0];
    const plan = Object.entries(this.#config.prices).find(([, price]) => price === item?.price.id)?.[0];
    if (!ended && !plan) {
      this.#log.warn({ subscriptionId, price: item?.price.id }, 'A Stripe subscription has a price that is not configured.');
      return;
    }
    const [planId, interval] = (plan ?? `${account.plan}_${account.billing_interval ?? 'month'}`).split('_') as [PlanId, BillingInterval];
    const status = ended ? 'cancelled' : ['active', 'trialing'].includes(subscription.status) ? 'active' : 'past_due';
    this.#db
      .prepare(
        `UPDATE billing_accounts SET plan = ?, billing_interval = ?, status = ?, stripe_customer_id = ?, stripe_subscription_id = ?, period_end = ?, cancel_at_period_end = ? WHERE id = ?`,
      )
      .run(
        ended ? 'free' : planId,
        ended ? null : interval,
        ended ? 'active' : status,
        customer,
        ended ? null : subscriptionId,
        ended || !item ? null : new Date(item.current_period_end * 1000).toISOString(),
        !ended && (subscription.cancel_at_period_end || subscription.cancel_at !== null) ? 1 : 0,
        account.id,
      );
    this.#log.info({ accountId: account.id, plan: planId, status }, 'Updated a subscription.');
  }
}

const idOf = (value: string | { id: string } | null): string | null => (value === null ? null : typeof value === 'string' ? value : value.id);
