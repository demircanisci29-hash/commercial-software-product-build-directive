import { later } from '@obelus/i18n';

export type PlanId = 'free' | 'shop' | 'business' | 'practice';
export type BillingInterval = 'month' | 'year';

export interface Plan {
  id: PlanId;
  /** Names stay the same in every language, except for the free plan. Show it with `sayLater`. */
  name: string;
  /** Who it is for, in one short line. */
  audience: string;
  /** Supplier invoices that can be checked each calendar month. Credit notes are free. */
  invoicesPerMonth: number;
  /** Number of companies, or null for no limit. */
  companies: number | null;
  /** Price in whole euros without VAT. */
  price: Record<BillingInterval, number>;
}

/** Every new account can check this many invoices for free, once, on top of the monthly allowance. */
export const STARTER_INVOICES = 300;

export const PLANS: Record<PlanId, Plan> = {
  free: { id: 'free', name: later`Free`, audience: 'A first look, or a handful of suppliers', invoicesPerMonth: 15, companies: 1, price: { month: 0, year: 0 } },
  shop: { id: 'shop', name: 'Shop', audience: 'One company with regular deliveries', invoicesPerMonth: 200, companies: 1, price: { month: 29, year: 290 } },
  business: { id: 'business', name: 'Business', audience: 'Many suppliers, several people checking', invoicesPerMonth: 1000, companies: 3, price: { month: 79, year: 790 } },
  practice: { id: 'practice', name: 'Practice', audience: 'Bookkeepers who look after many companies', invoicesPerMonth: 4000, companies: null, price: { month: 199, year: 1990 } },
};

export const PLAN_ORDER: PlanId[] = ['free', 'shop', 'business', 'practice'];
