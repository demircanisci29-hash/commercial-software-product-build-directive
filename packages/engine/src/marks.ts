/** A mark is one doubtful thing on one invoice, with the numbers that prove it. */

import { later } from '@obelus/i18n';

export const RULES = {
  above_agreed: { weight: 'claim', label: later`Above agreed price` },
  tier_missed: { weight: 'claim', label: later`Quantity price missed` },
  discount_missing: { weight: 'claim', label: later`Discount missing` },
  line_math: { weight: 'claim', label: later`Line does not add up` },
  total_math: { weight: 'claim', label: later`Total does not add up` },
  duplicate_invoice: { weight: 'claim', label: later`Billed twice` },
  repeated_line: { weight: 'ask', label: later`Repeated line` },
  price_increase: { weight: 'ask', label: later`Price increase` },
  pack_shrink: { weight: 'ask', label: later`Smaller pack` },
  new_charge: { weight: 'ask', label: later`New surcharge` },
  short_terms: { weight: 'ask', label: later`Shorter payment term` },
  bank_changed: { weight: 'alert', label: later`Bank account changed` },
  bank_invalid: { weight: 'alert', label: later`Invalid IBAN` },
  wrong_buyer: { weight: 'alert', label: later`Addressed to someone else` },
} as const satisfies Record<string, { weight: Weight; label: string }>;

/**
 * - `claim`: the invoice contradicts something agreed or its own arithmetic. Money can be asked back.
 * - `ask`: something changed. Worth a question before paying.
 * - `alert`: a risk that has nothing to do with the price. Stop and check.
 */
export type Weight = 'claim' | 'ask' | 'alert';
export type RuleId = keyof typeof RULES;
export const RULE_IDS = Object.keys(RULES) as RuleId[];

export interface Mark {
  /** Stays the same when the same invoice is audited again, so decisions are kept. */
  key: string;
  invoiceId: string;
  rule: RuleId;
  weight: Weight;
  /** Index into the invoice lines, or null when the mark is about the whole document. */
  line: number | null;
  itemKey: string | null;
  /** Amount at stake without VAT, in the invoice currency, rounded to cents. Zero when no money is involved. */
  impact: string;
  currency: string;
  facts: Facts;
}

export type Facts = Record<string, string>;

/** Stands in the facts of a mark when an invoice charges something without saying what for. */
export const UNNAMED_CHARGE = later`Charge`;
