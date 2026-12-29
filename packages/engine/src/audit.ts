import type { Invoice, InvoiceLine } from './model.ts';
import { HUNDRED, ONE, ZERO, dec, decimalPlaces, maxDec, percentChange, round, sum, type Dec } from './decimal.ts';
import { ItemIndex, exactCode, invoiceNumberKey, itemKey, lineIds, normaliseName, type Identifiers, type MatchedBy } from './identity.ts';
import { conversionFactor, contentLabel, countsThings, packContent, type PackContent } from './units.ts';
import { chargeKey, chargeMatches, surchargeLines } from './charges.ts';
import { daysBetween, addDays } from './dates.ts';
import { isValidIban, looksLikeIban } from './iban.ts';
import { RULES, UNNAMED_CHARGE, type Facts, type Mark, type RuleId } from './marks.ts';

export interface AgreedPrice {
  id: string;
  code: string | null;
  gtin: string | null;
  name: string;
  /** Price without VAT for `per` units. */
  price: string;
  per: string;
  unit: string;
  /** Smallest order quantity for this price. Zero for the normal price. */
  minQuantity: string;
  currency: string;
  validFrom: string;
  validTo: string | null;
  /** Name of the price list, shown as evidence. */
  source: string;
}

export interface AgreedCharge {
  label: string;
  key: string;
  maxAmount: string | null;
  maxPercent: string | null;
}

export interface SupplierTerms {
  paymentDays: number | null;
  discountPercent: string | null;
  charges: AgreedCharge[];
  confirmedAccounts: string[];
  /** Products with a market price, such as fuel. Their price is recorded but increases are not marked. */
  floatingItems: string[];
}

export interface AuditSettings {
  /** Differences up to this percentage above an agreed price are ignored. */
  pricePercent: string;
  /** Without an agreed price, an increase is marked once it reaches this percentage. */
  increasePercent: string;
  /** Marks worth less than this amount are ignored. */
  minImpact: string;
  disabledRules: RuleId[];
  buyerVatId: string | null;
}

export const DEFAULT_SETTINGS: AuditSettings = {
  pricePercent: '0.5',
  increasePercent: '2',
  minImpact: '1',
  disabledRules: [],
  buyerVatId: null,
};

export const NO_TERMS: SupplierTerms = {
  paymentDays: null,
  discountPercent: null,
  charges: [],
  confirmedAccounts: [],
  floatingItems: [],
};

export interface AuditInput {
  invoices: { id: string; invoice: Invoice }[];
  agreed?: AgreedPrice[];
  terms?: SupplierTerms;
  settings?: Partial<AuditSettings>;
}

export interface PricePoint {
  invoiceId: string;
  line: number;
  date: string;
  /** Price per unit after line discounts. */
  price: string;
  /** What the first pack size would cost at this price. Equal to `price` unless the pack changed. */
  comparable: string;
  unit: string;
  quantity: string;
  net: string;
  currency: string;
}

export interface ItemHistory {
  key: string;
  code: string | null;
  gtin: string | null;
  name: string;
  unit: string;
  /** Set when the content of the pack changed, such as "5 l" and "4.5 l". */
  pack: { first: string; now: string } | null;
  points: PricePoint[];
}

export interface AuditOutput {
  marks: Mark[];
  items: ItemHistory[];
  /** For every invoice, the product key of each line. Null for surcharges. */
  lineItems: Map<string, (string | null)[]>;
}

/** What we know about the price of one product in one unit. */
interface PriceState {
  unit: string;
  currency: string;
  regular: Dec;
  regularDate: string;
  regularNumber: string;
  steps: number;
  lastPrice: Dec;
  /** Consecutive invoices below the regular price. A temporary offer must not lower the baseline. */
  low: { count: number; highest: Dec } | null;
  content: PackContent | null;
  firstContent: PackContent | null;
  bought: { date: string; quantity: Dec }[];
}

interface ItemState {
  history: ItemHistory;
  prices: PriceState[];
}

interface SeenInvoice {
  id: string;
  number: string;
  numberKey: string;
  date: string;
  net: Dec;
  currency: string;
  fingerprint: string;
  orderRef: string | null;
  deliveryDate: string | null;
  lineCount: number;
}

/** A price must stay down this many invoices before it becomes the new normal. */
const LOW_PRICE_INVOICES = 3;
const ROUNDING = dec('0.02');

/**
 * Audits all invoices of one supplier in date order.
 *
 * The function is pure: the same input always gives the same marks, whatever order the files arrived in. That is why
 * a late invoice or a changed price list can simply trigger a new run.
 */
export function auditSupplier(input: AuditInput): AuditOutput {
  const audit = new SupplierAudit(
    input.agreed ?? [],
    input.terms ?? NO_TERMS,
    { ...DEFAULT_SETTINGS, ...input.settings },
    genericCodes(input.invoices.map((i) => i.invoice)),
  );
  const ordered = [...input.invoices].sort(
    (a, b) =>
      compare(a.invoice.issueDate, b.invoice.issueDate) ||
      compare(invoiceNumberKey(a.invoice.number), invoiceNumberKey(b.invoice.number)) ||
      compare(a.id, b.id),
  );
  for (const { id, invoice } of ordered) audit.add(id, invoice);
  return audit.result();
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Some suppliers put one code, such as "DIV" or "1000", on many different products. A code that stands for two products
 * on the same invoice says nothing, so those lines are recognised by code and name together.
 */
function genericCodes(invoices: Invoice[]): Set<string> {
  const generic = new Set<string>();
  for (const invoice of invoices) {
    const names = new Map<string, string>();
    for (const line of invoice.lines) {
      if (!line.sellerCode) continue;
      const code = exactCode(line.sellerCode);
      const name = normaliseName(line.name).replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
      const first = names.get(code);
      if (first === undefined) names.set(code, name);
      else if (first !== name) generic.add(code);
    }
  }
  return generic;
}

/** The order field is mandatory in some networks, so suppliers fill it with "NA" or a dash. */
function realReference(reference: string | null): string | null {
  return reference !== null && /\d/.test(reference) && !/^[\s0.\-/]+$/.test(reference) ? reference : null;
}

/** Lines for one product on one invoice, judged together. */
interface Purchase {
  item: ItemState;
  unit: string;
  matchedBy: MatchedBy | null;
  /** The line the mark is attached to. */
  index: number;
  quantity: Dec;
  value: Dec;
  agreed: boolean;
}

class SupplierAudit {
  readonly #agreed = new ItemIndex<AgreedPrice[]>();
  readonly #terms: SupplierTerms;
  readonly #settings: AuditSettings;
  readonly #disabled: ReadonlySet<RuleId>;
  readonly #tolerance: Dec;
  readonly #increase: Dec;
  readonly #minImpact: Dec;

  readonly #items = new ItemIndex<ItemState>();
  readonly #histories: ItemHistory[] = [];
  readonly #seen: SeenInvoice[] = [];
  readonly #byFingerprint = new Map<string, SeenInvoice[]>();
  readonly #byNumber = new Map<string, SeenInvoice>();
  readonly #accounts = new Set<string>();
  readonly #charges = new Map<string, { amount: Dec; percent: Dec }>();
  readonly #paymentDays: number[] = [];
  readonly #marks: Mark[] = [];
  readonly #lineItems = new Map<string, (string | null)[]>();
  readonly #generic: ReadonlySet<string>;
  readonly #floating: ReadonlySet<string>;

  constructor(agreed: AgreedPrice[], terms: SupplierTerms, settings: AuditSettings, generic: ReadonlySet<string>) {
    this.#terms = terms;
    this.#generic = generic;
    this.#floating = new Set(terms.floatingItems);
    this.#settings = settings;
    this.#disabled = new Set(settings.disabledRules);
    this.#tolerance = ONE.plus(dec(settings.pricePercent).div(100));
    this.#increase = ONE.plus(dec(settings.increasePercent).div(100));
    this.#minImpact = dec(settings.minImpact);
    for (const price of agreed) {
      const ids = { code: price.code, gtin: price.gtin, name: price.name };
      const found = this.#agreed.find(ids);
      if (found) {
        found.value.push(price);
        this.#agreed.add(ids, found.value);
      } else this.#agreed.add(ids, [price]);
    }
  }

  result(): AuditOutput {
    return { marks: this.#marks, items: this.#histories, lineItems: this.#lineItems };
  }

  #ids(line: InvoiceLine): Identifiers {
    const ids = lineIds(line);
    if (!ids.code || !this.#generic.has(exactCode(ids.code))) return ids;
    return { ...ids, code: null, buyerCode: null, name: `${ids.code} ${ids.name}` };
  }

  add(id: string, invoice: Invoice): void {
    if (invoice.kind === 'credit_note') {
      this.#lineItems.set(id, invoice.lines.map((line) => this.#items.find(this.#ids(line))?.value.history.key ?? null));
      return;
    }
    const fees = surchargeLines(invoice.lines);

    this.#checkBuyer(id, invoice);
    this.#checkDuplicate(id, invoice);
    this.#checkAccounts(id, invoice);
    this.#checkTerms(id, invoice);
    this.#checkTotals(id, invoice);
    this.#checkRepeatedLines(id, invoice);
    this.#checkCharges(id, invoice, fees);
    this.#checkDiscount(id, invoice, fees);

    const keys: (string | null)[] = [];
    const purchases = new Map<string, Purchase>();
    invoice.lines.forEach((line, index) => {
      this.#checkLineMath(id, invoice, line, index);
      keys.push(fees.has(index) ? null : this.#checkPrice(id, invoice, line, index, purchases));
    });
    for (const purchase of purchases.values()) this.#trackPrice(id, invoice, purchase);
    this.#lineItems.set(id, keys);
  }

  // --- Recording ---------------------------------------------------------------------------------------------------

  #mark(
    rule: RuleId,
    invoiceId: string,
    invoice: Invoice,
    options: {
      line?: number;
      item?: string | null;
      impact?: Dec;
      facts: Facts;
      variant?: string;
      weight?: Mark['weight'];
      always?: boolean;
    },
  ): boolean {
    if (this.#disabled.has(rule)) return false;
    const impact = round(options.impact ?? ZERO, 2);
    if (!options.always && impact.lt(this.#minImpact)) return false;
    const line = options.line ?? null;
    const ref = line === null ? '' : `${line}`;
    this.#marks.push({
      key: [invoiceId, rule, ref, options.variant ?? ''].join('|'),
      invoiceId,
      rule,
      weight: options.weight ?? RULES[rule].weight,
      line,
      itemKey: options.item ?? null,
      impact: impact.toFixed(2),
      currency: invoice.currency,
      facts: options.facts,
    });
    return true;
  }

  // --- The document as a whole --------------------------------------------------------------------------------------

  #checkBuyer(id: string, invoice: Invoice): void {
    const ours = this.#settings.buyerVatId;
    const theirs = invoice.buyer.vatId;
    if (!ours || !theirs) return;
    const bare = (vat: string) => vat.replace(/^[A-Z]{2}/, '').replace(/^0+/, '');
    if (bare(ours) === bare(theirs)) return;
    this.#mark('wrong_buyer', id, invoice, {
      always: true,
      facts: { billedTo: invoice.buyer.name, billedVat: theirs, ourVat: ours },
    });
  }

  #checkDuplicate(id: string, invoice: Invoice): void {
    const net = dec(invoice.totals.net);
    const numberKey = invoiceNumberKey(invoice.number);
    const fingerprint = [
      invoice.currency,
      net.toFixed(2),
      ...invoice.lines.map((l) => `${itemKey(lineIds(l))}~${dec(l.quantity).toFixed()}~${dec(l.net).toFixed()}`).sort(),
    ].join('|');
    const current: SeenInvoice = {
      id,
      number: invoice.number,
      numberKey,
      date: invoice.issueDate,
      net,
      currency: invoice.currency,
      fingerprint,
      orderRef: realReference(invoice.orderRef),
      deliveryDate: invoice.lines.find((l) => l.deliveryDate)?.deliveryDate ?? null,
      lineCount: invoice.lines.length,
    };

    const sameNumber = this.#byNumber.get(numberKey);
    const twins = this.#byFingerprint.get(fingerprint) ?? [];
    const twin = twins[twins.length - 1];

    if (twin && twin.numberKey !== numberKey && net.gt(0)) {
      const gap = daysBetween(twin.date, invoice.issueDate);
      const first = twins.length === 1;
      const sameOrder = Boolean(current.orderRef && current.orderRef === twin.orderRef);
      const sameDelivery = Boolean(current.deliveryDate && current.deliveryDate === twin.deliveryDate);
      // Bakers and dairies bill the same goods day after day. For them, looking the same proves nothing.
      const recent = this.#seen.filter((s) => daysBetween(s.date, invoice.issueDate) <= 14).length;
      const everyday = recent >= 5;
      // A weekly order or a monthly service can look identical every time, and a standing order keeps its number. Only
      // an exact repeat close by, or one that points to the same delivery, is called a duplicate.
      const certain = (sameDelivery && gap <= 180) || (first && sameOrder && gap <= 10) || (first && gap <= 1 && !everyday);
      const likely = !certain && first && current.lineCount >= 2 && gap <= (everyday ? 0 : 10);
      if (certain || likely) {
        this.#mark('duplicate_invoice', id, invoice, {
          impact: net,
          weight: certain ? 'claim' : 'ask',
          facts: {
            otherId: twin.id,
            otherNumber: twin.number,
            otherDate: twin.date,
            days: String(gap),
            why: sameDelivery ? 'delivery' : sameOrder ? 'order' : certain ? 'day' : 'near',
            ...(sameOrder && current.orderRef ? { order: current.orderRef } : {}),
            ...(sameDelivery && current.deliveryDate ? { delivery: current.deliveryDate } : {}),
          },
        });
      }
    } else if (sameNumber && sameNumber.fingerprint !== fingerprint && numberKey !== '') {
      const sameYear = sameNumber.date.slice(0, 4) === invoice.issueDate.slice(0, 4);
      if (sameYear) {
        this.#mark('duplicate_invoice', id, invoice, {
          weight: 'ask',
          variant: 'number',
          always: true,
          facts: {
            otherId: sameNumber.id,
            otherNumber: sameNumber.number,
            otherDate: sameNumber.date,
            otherNet: sameNumber.net.toFixed(2),
            why: 'number',
          },
        });
      }
    }

    this.#seen.push(current);
    twins.push(current);
    this.#byFingerprint.set(fingerprint, twins);
    if (!sameNumber) this.#byNumber.set(numberKey, current);
  }

  #checkAccounts(id: string, invoice: Invoice): void {
    const confirmed = new Set(this.#terms.confirmedAccounts);
    for (const account of invoice.accounts) {
      if (looksLikeIban(account.id) && !isValidIban(account.id) && !confirmed.has(account.id)) {
        this.#mark('bank_invalid', id, invoice, { always: true, variant: account.id, facts: { account: account.id } });
      }
    }
    const known = new Set([...this.#accounts, ...confirmed]);
    const fresh = invoice.accounts.filter((a) => !known.has(a.id));
    const usual = [...this.#accounts].at(-1) ?? null;
    // The first account a supplier ever used is the starting point. Everything after that is a change.
    if (this.#accounts.size > 0) {
      for (const account of fresh) {
        this.#mark('bank_changed', id, invoice, {
          always: true,
          variant: account.id,
          facts: {
            account: account.id,
            ...(usual ? { usual } : {}),
            usualListed: invoice.accounts.some((a) => known.has(a.id)) ? 'yes' : 'no',
          },
        });
      }
    }
    for (const account of invoice.accounts) {
      // Re-adding moves the account to the end, so the last one is the most recently used.
      this.#accounts.delete(account.id);
      this.#accounts.add(account.id);
    }
  }

  #checkTerms(id: string, invoice: Invoice): void {
    if (!invoice.dueDate) return;
    const days = daysBetween(invoice.issueDate, invoice.dueDate);
    if (days < 0) return;
    const agreed = this.#terms.paymentDays;
    const usual = agreed === null ? this.#usualPaymentDays() : null;
    if (agreed !== null && days < agreed) {
      this.#mark('short_terms', id, invoice, {
        always: true,
        facts: { days: String(days), agreedDays: String(agreed), basis: 'agreed', due: invoice.dueDate, shouldBe: addDays(invoice.issueDate, agreed) },
      });
    } else if (usual !== null && days <= usual - 3) {
      this.#mark('short_terms', id, invoice, {
        always: true,
        facts: { days: String(days), agreedDays: String(usual), basis: 'usual', due: invoice.dueDate, shouldBe: addDays(invoice.issueDate, usual) },
      });
    }
    this.#paymentDays.push(days);
  }

  /** The payment term of at least three of the last five invoices. */
  #usualPaymentDays(): number | null {
    const recent = this.#paymentDays.slice(-5);
    for (const days of recent) if (recent.filter((d) => Math.abs(d - days) <= 1).length >= 3) return days;
    return null;
  }

  #checkTotals(id: string, invoice: Invoice): void {
    const { totals, lines, taxes } = invoice;
    const net = dec(totals.net);
    const check = (step: string, stated: Dec, computed: Dec, tolerance: Dec, extra: Facts = {}) => {
      const difference = stated.minus(computed);
      if (difference.gt(tolerance)) {
        this.#mark('total_math', id, invoice, {
          variant: step,
          impact: difference,
          facts: { step, stated: stated.toFixed(), computed: computed.toFixed(), ...extra },
        });
      }
    };

    if (lines.length > 0) {
      const lineSum = sum(lines.map((l) => l.net));
      const allowances = sum(invoice.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
      const charges = sum(invoice.adjustments.filter((a) => a.kind === 'charge').map((a) => a.amount));
      check('net', net, lineSum.minus(allowances).plus(charges), ROUNDING, {
        lines: lineSum.toFixed(),
        allowances: allowances.toFixed(),
        charges: charges.toFixed(),
      });
    }

    const rated = taxes.filter((t) => t.rate !== null);
    if (rated.length > 0 && rated.length === taxes.length) {
      const computed = sum(rated.map((t) => round(dec(t.taxable).times(t.rate as string).div(100), 2)));
      // Some systems round VAT on every line, so allow a cent per line.
      const tolerance = maxDec(dec('0.05'), dec('0.01').times(lines.length));
      check('vat', dec(totals.tax), computed, tolerance);
    }

    const due = net.plus(totals.tax).minus(totals.prepaid ?? 0).plus(totals.rounding ?? 0);
    if (totals.other && dec(totals.payable).minus(due).abs().eq(dec(totals.other).abs())) return;
    check('payable', dec(totals.payable), due, dec('0.05'), {
      net: net.toFixed(),
      tax: dec(totals.tax).toFixed(),
      prepaid: dec(totals.prepaid ?? 0).toFixed(),
    });
  }

  #checkRepeatedLines(id: string, invoice: Invoice): void {
    const first = new Map<string, number>();
    const repeats: { index: number; earlier: number }[] = [];
    invoice.lines.forEach((line, index) => {
      if (dec(line.net).lte(0)) return;
      const key = [
        itemKey(lineIds(line)),
        line.name,
        line.description ?? '',
        dec(line.quantity).toFixed(),
        dec(line.net).toFixed(),
        line.note ?? '',
        line.orderLineRef ?? '',
        line.deliveryDate ?? '',
      ].join('~');
      const earlier = first.get(key);
      if (earlier === undefined) first.set(key, index);
      else repeats.push({ index, earlier });
    });
    // Phone bills and long delivery lists repeat lines by nature. One or two in an invoice stand out, dozens do not.
    if (repeats.length > Math.min(5, Math.max(2, invoice.lines.length * 0.1))) return;
    for (const { index, earlier } of repeats) {
      const line = invoice.lines[index] as InvoiceLine;
      this.#mark('repeated_line', id, invoice, {
        line: index,
        item: itemKey(this.#ids(line)),
        impact: dec(line.net),
        facts: { otherLine: (invoice.lines[earlier] as InvoiceLine).ref, otherIndex: String(earlier) },
      });
    }
  }

  // --- Surcharges and discounts ------------------------------------------------------------------------------------

  #checkCharges(id: string, invoice: Invoice, fees: ReadonlySet<number>): void {
    const base = sum(invoice.lines.filter((_, i) => !fees.has(i)).map((l) => l.net));
    const found: { key: string; label: string; amount: Dec; line?: number }[] = [
      ...invoice.adjustments
        .filter((a) => a.kind === 'charge')
        .map((a) => ({ key: chargeKey(a.reason, a.reasonCode), label: a.reason ?? UNNAMED_CHARGE, amount: dec(a.amount) })),
      ...invoice.lines.flatMap((line, index) =>
        line.adjustments
          .filter((a) => a.kind === 'charge')
          .map((a) => ({ key: chargeKey(a.reason, a.reasonCode), label: a.reason ?? UNNAMED_CHARGE, amount: dec(a.amount), line: index })),
      ),
      ...[...fees].map((index) => {
        const line = invoice.lines[index] as InvoiceLine;
        return { key: chargeKey(line.name, null), label: line.name, amount: dec(line.net), line: index };
      }),
    ];

    // The same fee can appear on many lines. It is judged once, as a total.
    const grouped = new Map<string, { label: string; amount: Dec; line?: number; count: number }>();
    for (const charge of found) {
      if (charge.amount.lte(0)) continue;
      const current = grouped.get(charge.key);
      if (current) {
        current.amount = current.amount.plus(charge.amount);
        current.count += 1;
        delete current.line;
      } else {
        grouped.set(charge.key, { label: charge.label, amount: charge.amount, count: 1, ...(charge.line === undefined ? {} : { line: charge.line }) });
      }
    }

    for (const [key, charge] of grouped) {
      const percent = base.gt(0) ? charge.amount.times(HUNDRED).div(base) : ZERO;
      const agreed = this.#terms.charges.find((c) => chargeMatches(c.key, key));
      const common = { variant: key, facts: { label: charge.label, amount: charge.amount.toFixed(), percent: round(percent, 2).toFixed() } };
      const line = charge.line === undefined ? {} : { line: charge.line };

      if (agreed) {
        const limits = [
          ...(agreed.maxAmount === null ? [] : [dec(agreed.maxAmount)]),
          ...(agreed.maxPercent === null ? [] : [base.times(agreed.maxPercent).div(100)]),
        ];
        const limit = limits.length > 0 ? limits.reduce((a, b) => (a.gt(b) ? a : b)) : null;
        if (limit && charge.amount.gt(limit.times(this.#tolerance))) {
          this.#mark('new_charge', id, invoice, {
            ...common,
            ...line,
            weight: 'claim',
            impact: charge.amount.minus(limit),
            facts: { ...common.facts, basis: 'limit', limit: round(limit, 2).toFixed() },
          });
        }
      } else {
        const earlier = this.#charges.get(key);
        if (!earlier && this.#seen.length > 2) {
          // The current invoice is already in #seen, so this needs at least two earlier ones.
          this.#mark('new_charge', id, invoice, { ...common, ...line, impact: charge.amount, facts: { ...common.facts, basis: 'new' } });
        } else if (
          earlier &&
          charge.amount.gt(earlier.amount.times(this.#increase)) &&
          percent.gt(earlier.percent.times(this.#increase))
        ) {
          this.#mark('new_charge', id, invoice, {
            ...common,
            ...line,
            impact: charge.amount.minus(earlier.amount),
            facts: { ...common.facts, basis: 'raised', earlier: earlier.amount.toFixed(), earlierPercent: round(earlier.percent, 2).toFixed() },
          });
        }
      }
      this.#charges.set(key, { amount: charge.amount, percent });
    }
  }

  #checkDiscount(id: string, invoice: Invoice, fees: ReadonlySet<number>): void {
    if (this.#terms.discountPercent === null) return;
    const goods = invoice.lines.filter((_, i) => !fees.has(i));
    let given = sum(invoice.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
    let base = ZERO;
    for (const line of goods) {
      const lineAllowances = sum(line.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
      const priceDiscount =
        line.grossPrice && dec(line.grossPrice).gt(line.price)
          ? dec(line.grossPrice).minus(line.price).times(line.quantity).div(line.priceBase)
          : ZERO;
      given = given.plus(lineAllowances).plus(priceDiscount);
      base = base.plus(line.net).plus(lineAllowances).plus(priceDiscount);
    }
    if (base.lte(0)) return;
    const expected = base.times(this.#terms.discountPercent).div(100);
    const missing = expected.minus(given);
    if (missing.gt(expected.times('0.02'))) {
      this.#mark('discount_missing', id, invoice, {
        impact: missing,
        facts: { percent: this.#terms.discountPercent, base: base.toFixed(), expected: round(expected, 2).toFixed(), given: round(given, 2).toFixed() },
      });
    }
  }

  // --- Lines -------------------------------------------------------------------------------------------------------

  #checkLineMath(id: string, invoice: Invoice, line: InvoiceLine, index: number): void {
    // Lines exempt from VAT may include another tax, such as insurance tax, that has no field of its own.
    if (line.vatCategory === 'E' || line.vatCategory === 'O') return;
    const quantity = dec(line.quantity);
    const allowances = sum(line.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
    const charges = sum(line.adjustments.filter((a) => a.kind === 'charge').map((a) => a.amount));
    const computed = quantity.times(line.price).div(line.priceBase).minus(allowances).plus(charges);
    // A price printed with two decimals can hide up to half a cent per unit. That is rounding, not an error.
    const hidden = dec('0.5')
      .div(dec(10).pow(decimalPlaces(line.price)))
      .times(quantity.abs())
      .div(line.priceBase);
    const difference = dec(line.net).minus(computed);
    if (difference.gt(maxDec(ROUNDING, hidden))) {
      this.#mark('line_math', id, invoice, {
        line: index,
        item: itemKey(this.#ids(line)),
        impact: difference,
        facts: {
          quantity: line.quantity,
          unit: line.unit,
          price: line.price,
          per: line.priceBase,
          allowances: allowances.toFixed(),
          charges: charges.toFixed(),
          computed: round(computed, 2).toFixed(),
          stated: line.net,
        },
      });
    }
  }

  /** Checks one line against the agreed price and adds it to the purchases of this invoice. Returns the product key. */
  #checkPrice(id: string, invoice: Invoice, line: InvoiceLine, index: number, purchases: Map<string, Purchase>): string {
    const ids = this.#ids(line);
    const known = this.#items.find(ids);
    let item: ItemState;
    if (known) {
      item = known.value;
    } else {
      const history: ItemHistory = {
        key: itemKey(ids),
        code: line.sellerCode,
        gtin: line.gtin,
        name: line.name,
        unit: line.unit,
        pack: null,
        points: [],
      };
      item = { history, prices: [] };
      this.#histories.push(history);
    }
    this.#items.add(ids, item);
    const key = item.history.key;

    const quantity = dec(line.quantity);
    if (quantity.lte(0) || dec(line.net).lte(0)) return key;
    const allowances = sum(line.adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
    const price = dec(line.price).div(line.priceBase).minus(allowances.div(quantity));
    if (price.lte(0)) return key;

    item.history.name = line.name;
    item.history.gtin ??= line.gtin;
    item.history.code ??= line.sellerCode;

    const agreed = this.#checkAgreedPrice(id, invoice, line, index, key, price, quantity);
    const group = `${key}|${line.unit}`;
    const purchase = purchases.get(group);
    if (purchase) {
      purchase.quantity = purchase.quantity.plus(quantity);
      purchase.value = purchase.value.plus(price.times(quantity));
    } else {
      purchases.set(group, { item, unit: line.unit, matchedBy: known?.by ?? null, index, quantity, value: price.times(quantity), agreed });
    }
    return key;
  }

  /** Returns true when there was an agreed price to compare with. */
  #checkAgreedPrice(id: string, invoice: Invoice, line: InvoiceLine, index: number, key: string, price: Dec, quantity: Dec): boolean {
    const match = this.#agreed.find(lineIds(line));
    if (!match) return false;
    const usable = match.value
      .filter(
        (a) =>
          a.currency === invoice.currency &&
          a.validFrom <= invoice.issueDate &&
          (a.validTo === null || a.validTo >= invoice.issueDate),
      )
      .flatMap((agreed) => {
        const factor = conversionFactor(line.unit, agreed.unit);
        if (!factor) return [];
        const ordered = quantity.times(factor);
        // Agreed price expressed in the unit of the invoice line.
        return [{ agreed, ordered, unitPrice: dec(agreed.price).div(agreed.per).times(factor), min: dec(agreed.minQuantity) }];
      });
    if (usable.length === 0) return false;

    const newest = usable.reduce((latest, u) => (u.agreed.validFrom > latest ? u.agreed.validFrom : latest), '');
    const current = usable.filter((u) => u.agreed.validFrom === newest);
    const reached = current.filter((u) => u.min.lte(u.ordered)).sort((a, b) => b.min.cmp(a.min));
    const best = reached[0];
    if (!best) return false;

    if (price.gt(best.unitPrice.times(this.#tolerance))) {
      const overcharge = price.minus(best.unitPrice).times(quantity);
      const normal = reached.find((u) => u !== best && price.lte(u.unitPrice.times(this.#tolerance)));
      this.#mark(normal ? 'tier_missed' : 'above_agreed', id, invoice, {
        line: index,
        item: key,
        impact: overcharge,
        facts: {
          price: round(price, 6).toFixed(),
          agreed: round(best.unitPrice, 6).toFixed(),
          unit: line.unit,
          quantity: line.quantity,
          difference: round(price.minus(best.unitPrice), 6).toFixed(),
          percent: percentText(best.unitPrice, price),
          source: best.agreed.source,
          validFrom: best.agreed.validFrom,
          agreedId: best.agreed.id,
          ...(best.min.gt(0) ? { minQuantity: best.agreed.minQuantity, minUnit: best.agreed.unit } : {}),
          ...(normal ? { normal: round(normal.unitPrice, 6).toFixed() } : {}),
        },
      });
    }
    return true;
  }

  /** Compares the average price on this invoice with the last price that was accepted. */
  #trackPrice(id: string, invoice: Invoice, purchase: Purchase): void {
    const { item, index, matchedBy, quantity: rawQuantity } = purchase;
    const line = invoice.lines[index] as InvoiceLine;
    const rawPrice = purchase.value.div(rawQuantity);
    // With an agreed price the agreement decides, and floating prices are only recorded.
    const silent = purchase.agreed || this.#floating.has(item.history.key);

    // Names are only comparable when a code says that it is the same product.
    const sameProduct = matchedBy === 'code' || matchedBy === 'gtin' || matchedBy === 'buyer_code';
    const content = countsThings(line.unit) ? packContent(line.name) : null;

    let factor: Dec | null = null;
    const state = item.prices.find((s) => {
      if (s.currency !== invoice.currency) return false;
      factor = conversionFactor(line.unit, s.unit);
      return factor !== null;
    });

    const original = state?.firstContent ?? null;
    const resized = sameProduct && content && original && content.family === original.family && !content.amount.eq(original.amount);
    if (resized) item.history.pack = { first: contentLabel(original), now: contentLabel(content) };
    else if (content && original) item.history.pack = null;
    item.history.points.push({
      invoiceId: id,
      line: index,
      date: invoice.issueDate,
      price: round(rawPrice, 8).toFixed(),
      comparable: round(resized ? rawPrice.times(original.amount).div(content.amount) : rawPrice, 8).toFixed(),
      unit: line.unit,
      quantity: rawQuantity.toFixed(),
      net: round(purchase.value, 2).toFixed(),
      currency: invoice.currency,
    });

    if (!state || !factor) {
      item.prices.push({
        unit: line.unit,
        currency: invoice.currency,
        regular: rawPrice,
        regularDate: invoice.issueDate,
        regularNumber: invoice.number,
        steps: 0,
        lastPrice: rawPrice,
        low: null,
        content,
        firstContent: content,
        bought: [{ date: invoice.issueDate, quantity: rawQuantity }],
      });
      return;
    }

    const price = rawPrice.div(factor);
    const quantity = rawQuantity.times(factor);
    state.bought.push({ date: invoice.issueDate, quantity });

    const accept = () => {
      state.regular = price;
      state.regularDate = invoice.issueDate;
      state.regularNumber = invoice.number;
      state.steps = 0;
      state.low = null;
    };

    // A different pack size changes what a fair price is.
    const ratio =
      content && state.content && sameProduct && content.family === state.content.family
        ? content.amount.div(state.content.amount)
        : ONE;
    const previousContent = state.content;
    if (content) state.content = content;

    if (ratio.lt('0.99') || ratio.gt('1.01')) {
      const fair = state.regular.times(ratio);
      if (!silent && price.gt(fair.times(this.#increase)) && previousContent && content) {
        this.#mark(ratio.lt(1) ? 'pack_shrink' : 'price_increase', id, invoice, {
          line: index,
          item: item.history.key,
          impact: price.minus(fair).times(quantity),
          facts: {
            price: round(price, 6).toFixed(),
            before: round(state.regular, 6).toFixed(),
            fair: round(fair, 6).toFixed(),
            unit: state.unit,
            quantity: quantity.toFixed(),
            percent: percentText(fair, price),
            since: state.regularDate,
            sinceNumber: state.regularNumber,
            contentBefore: contentLabel(previousContent),
            contentNow: contentLabel(content),
          },
        });
      }
      accept();
      state.lastPrice = price;
      return;
    }

    if (price.gt(state.lastPrice)) state.steps += 1;
    state.lastPrice = price;

    if (price.lt(state.regular.times('0.995'))) {
      const low = state.low ?? { count: 0, highest: price };
      low.count += 1;
      low.highest = maxDec(low.highest, price);
      state.low = low;
      if (low.count >= LOW_PRICE_INVOICES) {
        accept();
        state.regular = low.highest;
      }
      return;
    }
    state.low = null;

    if (silent) {
      // Follow the price, so that nothing is reported twice when the agreement ends.
      accept();
      return;
    }

    // Comparing with the last accepted price, not the last price, is what catches many small steps.
    if (price.gte(state.regular.times(this.#increase))) {
      const yearAgo = addDays(invoice.issueDate, -365);
      const yearQuantity = sum(state.bought.filter((b) => b.date > yearAgo).map((b) => b.quantity));
      const difference = price.minus(state.regular);
      const marked = this.#mark('price_increase', id, invoice, {
        line: index,
        item: item.history.key,
        impact: difference.times(quantity),
        facts: {
          price: round(price, 6).toFixed(),
          before: round(state.regular, 6).toFixed(),
          unit: state.unit,
          quantity: quantity.toFixed(),
          difference: round(difference, 6).toFixed(),
          percent: percentText(state.regular, price),
          since: state.regularDate,
          sinceNumber: state.regularNumber,
          steps: String(Math.max(1, state.steps)),
          yearQuantity: yearQuantity.toFixed(),
          yearImpact: round(difference.times(yearQuantity), 2).toFixed(),
        },
      });
      // A step too small to report on this invoice stays open, so a later, larger order can still trigger it.
      if (marked || this.#disabled.has('price_increase')) accept();
    }
  }
}

function percentText(from: Dec, to: Dec): string {
  const change = percentChange(from, to);
  return change ? round(change, 1).toFixed() : '0';
}
