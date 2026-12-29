import type { Format } from './format.ts';
import { UNNAMED_CHARGE, type Mark } from './marks.ts';
import { formatAccount } from './iban.ts';
import { counted, say, sayLater } from '@obelus/i18n';

/** One row of the working under a mark. */
export interface WorkingRow {
  label: string;
  value: string;
  /** `billed` is what the invoice says, `correct` what it should say, `result` the outcome. */
  role?: 'billed' | 'correct' | 'result';
  note?: string;
}

export interface Explanation {
  /** What is wrong, short enough for a list. */
  title: string;
  /** One or two sentences for someone who has not seen the invoice. */
  detail: string;
  working: WorkingRow[];
  /** What to do next, when that is not obvious. */
  advice?: string;
}

type Explainable = Pick<Mark, 'rule' | 'facts' | 'impact' | 'currency' | 'weight'>;

/** Puts a mark into words. Every number shown comes from the mark, so the text can never disagree with the sum. */
export function explain(mark: Explainable, f: Format): Explanation {
  const facts = mark.facts;
  const get = (key: string) => facts[key] ?? '';
  const price = (key: string) => f.price(get(key), mark.currency);
  const money = (key: string) => f.money(get(key), mark.currency);
  const impact = f.money(mark.impact, mark.currency);
  const unit = f.unit(get('unit'));

  switch (mark.rule) {
    case 'above_agreed':
      return {
        title: say`${price('difference')} per ${unit} above the agreed price`,
        detail: say`Billed at ${price('price')}. “${get('source')}” says ${price('agreed')}.`,
        working: [
          { label: say`Billed price per ${unit}`, value: price('price'), role: 'billed' },
          { label: say`Agreed price`, value: price('agreed'), role: 'correct', note: say`${get('source')}, from ${f.shortDate(get('validFrom'))}` },
          { label: say`Difference`, value: price('difference'), note: say`${f.percent(get('percent'))} too much` },
          { label: say`Quantity`, value: f.quantity(get('quantity'), get('unit')) },
          { label: say`Overcharge`, value: impact, role: 'result' },
        ],
      };

    case 'tier_missed':
      return {
        title: say`Quantity price of ${price('agreed')} not applied`,
        detail: say`You ordered ${f.quantity(get('quantity'), get('unit'))}. From ${f.quantity(get('minQuantity'), get('minUnit') || get('unit'))} the price is ${price('agreed')}, but you were billed ${price('price')}.`,
        working: [
          { label: say`Billed price per ${unit}`, value: price('price'), role: 'billed' },
          { label: say`Price from ${f.quantity(get('minQuantity'), get('minUnit') || get('unit'))}`, value: price('agreed'), role: 'correct', note: get('source') },
          { label: say`Difference`, value: price('difference') },
          { label: say`Quantity`, value: f.quantity(get('quantity'), get('unit')) },
          { label: say`Overcharge`, value: impact, role: 'result' },
        ],
      };

    case 'price_increase': {
      const steps = Number(get('steps') || '1');
      const content = facts['contentNow'];
      const rows: WorkingRow[] = [
        { label: say`Price per ${unit} now`, value: price('price'), role: 'billed' },
        content
          ? { label: say`Comparable old price`, value: price('fair'), role: 'correct', note: say`${price('before')} for ${get('contentBefore')}, adjusted to ${content}` }
          : { label: say`Last accepted price`, value: price('before'), role: 'correct', note: say`Invoice ${get('sinceNumber')}, ${f.shortDate(get('since'))}` },
        { label: say`Quantity`, value: f.quantity(get('quantity'), get('unit')) },
        { label: say`Extra on this invoice`, value: impact, role: 'result' },
      ];
      if (facts['yearImpact'] && facts['yearQuantity'] !== facts['quantity']) {
        rows.push({
          label: say`Extra in a year like the last`,
          value: money('yearImpact'),
          note: say`on the ${f.quantity(get('yearQuantity'), get('unit'))} you bought in 12 months`,
        });
      }
      return {
        title: say`Price up ${f.percent(get('percent'))} since ${f.shortDate(get('since'))}`,
        detail:
          steps > 1
            ? say`The price crept up in ${counted(steps, 'step')}, from ${price('before')} to ${price('price')} per ${unit}. Each step was too small to stand out.`
            : say`The price went from ${price(content ? 'fair' : 'before')} to ${price('price')} per ${unit}. There is no agreed price on file for this product.`,
        working: rows,
        advice: say`Accept the new price if you were told about it. Otherwise hold the old one, and every later invoice is checked against it.`,
      };
    }

    case 'pack_shrink':
      return {
        title: say`Pack went from ${get('contentBefore')} to ${get('contentNow')}`,
        detail: say`You pay ${price('price')} per ${unit} for less product. At the old rate the smaller pack would cost ${price('fair')}.`,
        working: [
          { label: say`Price per ${unit} now`, value: price('price'), role: 'billed', note: get('contentNow') },
          { label: say`Fair price for the new size`, value: price('fair'), role: 'correct', note: say`${price('before')} for ${get('contentBefore')}` },
          { label: say`Quantity`, value: f.quantity(get('quantity'), get('unit')) },
          { label: say`Hidden increase`, value: impact, role: 'result', note: say`${f.percent(get('percent'))} more per amount of product` },
        ],
      };

    case 'duplicate_invoice': {
      const other = say`${get('otherNumber')} of ${f.shortDate(get('otherDate'))}##number and date of an invoice`;
      if (get('why') === 'number') {
        return {
          title: say`Invoice number ${get('otherNumber')} was used before`,
          detail: say`The same number is on an invoice of ${f.date(get('otherDate'))} for a different amount. Ask which of the two is valid.`,
          working: [{ label: say`Earlier invoice`, value: money('otherNet'), note: say`${other}, without VAT` }],
        };
      }
      const reasons: Record<string, string> = {
        delivery: facts['delivery'] ? say`Both point to the delivery of ${f.date(get('delivery'))}.` : say`Both point to a delivery on the same day.`,
        order: say`Both point to order ${get('order')}.`,
        day: say`Both were issued within a day.`,
        near: say`They were issued ${counted(Number(get('days')), 'day')} apart. If you did order the same thing twice, let this stand.`,
      };
      return {
        title: say`Looks like invoice ${get('otherNumber')} again`,
        detail: [say`Same lines, same quantities, same total as invoice ${other}.`, reasons[get('why')]].filter(Boolean).join(' '),
        working: [
          { label: say`Earlier invoice`, value: get('otherNumber'), note: f.shortDate(get('otherDate')) },
          { label: say`Billed again, without VAT`, value: impact, role: 'result' },
        ],
      };
    }

    case 'repeated_line':
      return {
        title: say`Same as line ${get('otherLine')}`,
        detail: say`This line repeats line ${get('otherLine')} exactly: same product, quantity and price. Check whether you received it twice.`,
        working: [{ label: say`Line total`, value: impact, role: 'result' }],
      };

    case 'line_math': {
      const adjustments = Number(get('allowances')) !== 0 || Number(get('charges')) !== 0;
      const base = Number(get('per')) === 1 ? null : f.number(get('per'));
      return {
        title: say`Line total is ${impact} too high`,
        detail: say`${f.quantity(get('quantity'), get('unit'))} at ${base ? say`${price('price')} per ${base}` : price('price')} comes to ${money('computed')}, not ${money('stated')}.`,
        working: [
          { label: say`Quantity`, value: f.quantity(get('quantity'), get('unit')) },
          { label: base ? say`Price per ${base}` : say`Price`, value: price('price') },
          ...(adjustments
            ? [{ label: say`Discounts and charges`, value: f.money(String(Number(get('charges')) - Number(get('allowances'))), mark.currency) }]
            : []),
          { label: say`Should be`, value: money('computed'), role: 'correct' as const },
          { label: say`Invoice says`, value: money('stated'), role: 'billed' as const },
          { label: say`Too much`, value: impact, role: 'result' as const },
        ],
      };
    }

    case 'total_math': {
      const step = get('step');
      const what = step === 'net' ? say`Total without VAT` : step === 'vat' ? say`VAT` : say`Amount to pay`;
      const how =
        step === 'net'
          ? Number(get('charges')) || Number(get('allowances'))
            ? say`The lines, discounts and charges add up to ${money('computed')}, but the invoice says ${money('stated')}.`
            : say`The lines add up to ${money('computed')}, but the invoice says ${money('stated')}.`
          : step === 'vat'
            ? say`The VAT rates on the invoice give ${money('computed')}, but it charges ${money('stated')}.`
            : say`Total plus VAT comes to ${money('computed')}, but the invoice asks for ${money('stated')}.`;
      return {
        title: say`${what} is ${impact} too high`,
        detail: how,
        working: [
          { label: say`Should be`, value: money('computed'), role: 'correct' },
          { label: say`Invoice says`, value: money('stated'), role: 'billed' },
          { label: say`Too much`, value: impact, role: 'result' },
        ],
      };
    }

    case 'new_charge': {
      const label = say`“${get('label') === UNNAMED_CHARGE ? sayLater(UNNAMED_CHARGE) : get('label')}”`;
      if (get('basis') === 'limit') {
        return {
          title: say`${label} is above the agreed limit`,
          detail: say`You agreed to at most ${money('limit')} on this invoice. It charges ${money('amount')}.`,
          working: [
            { label: say`Charged`, value: money('amount'), role: 'billed', note: say`${f.percent(get('percent'))} of the goods` },
            { label: say`Agreed limit`, value: money('limit'), role: 'correct' },
            { label: say`Too much`, value: impact, role: 'result' },
          ],
        };
      }
      if (get('basis') === 'raised') {
        return {
          title: say`${label} went up`,
          detail: say`This surcharge was ${money('earlier')} (${f.percent(get('earlierPercent'))} of the goods) before and is ${money('amount')} (${f.percent(get('percent'))}) now.`,
          working: [
            { label: say`Now`, value: money('amount'), role: 'billed', note: say`${f.percent(get('percent'))} of the goods` },
            { label: say`Before`, value: money('earlier'), role: 'correct', note: say`${f.percent(get('earlierPercent'))} of the goods` },
            { label: say`Extra`, value: impact, role: 'result' },
          ],
        };
      }
      return {
        title: say`New surcharge: ${label}`,
        detail: say`This supplier has not charged this before. If you agreed to it, allow it and it will not be marked again.`,
        working: [{ label: say`Charged`, value: impact, role: 'result', note: say`${f.percent(get('percent'))} of the goods` }],
      };
    }

    case 'discount_missing':
      return {
        title: say`Discount of ${f.percent(get('percent'))} not given in full`,
        detail: say`Your terms include ${f.percent(get('percent'))} off. This invoice takes off ${money('given')} instead of ${money('expected')}.`,
        working: [
          { label: say`Goods before discount`, value: money('base') },
          { label: say`${f.percent(get('percent'))} of that`, value: money('expected'), role: 'correct' },
          { label: say`Discount given`, value: money('given'), role: 'billed' },
          { label: say`Missing`, value: impact, role: 'result' },
        ],
      };

    case 'short_terms':
      return {
        title: say`${counted(Number(get('days')), 'day')} to pay instead of ${get('agreedDays')}`,
        detail:
          get('basis') === 'agreed'
            ? say`Payment is due on ${f.date(get('due'))}. With the agreed ${counted(Number(get('agreedDays')), 'day')} it would be ${f.date(get('shouldBe'))}.`
            : say`Payment is due on ${f.date(get('due'))}. With this supplier’s usual ${counted(Number(get('agreedDays')), 'day')} it would be ${f.date(get('shouldBe'))}.`,
        working: [
          { label: say`Due date on the invoice`, value: f.shortDate(get('due')), role: 'billed' },
          { label: say`Due date with ${counted(Number(get('agreedDays')), 'day')}`, value: f.shortDate(get('shouldBe')), role: 'correct' },
        ],
      };

    case 'bank_changed':
      return {
        title: say`Payment goes to an account you have not used before`,
        detail:
          get('usualListed') === 'yes'
            ? say`The usual account is also on the invoice, but this one is new.`
            : say`The bank account differs from the one on earlier invoices. This is how invoice fraud usually works.`,
        working: [
          { label: say`Account on this invoice`, value: formatAccount(get('account')), role: 'billed' },
          ...(facts['usual'] ? [{ label: say`Account used so far`, value: formatAccount(get('usual')), role: 'correct' as const }] : []),
        ],
        advice: say`Call the supplier on a number you already have, not the one on this invoice. Confirm the account only after that.`,
      };

    case 'bank_invalid':
      return {
        title: say`This IBAN is not valid`,
        detail: say`The check digits do not match, so at least one character is wrong. A transfer would be rejected or delayed.`,
        working: [{ label: say`IBAN on the invoice`, value: formatAccount(get('account')), role: 'billed' }],
        advice: say`Ask the supplier for the correct account before paying.`,
      };

    case 'wrong_buyer':
      return {
        title: say`Addressed to a different VAT number`,
        detail: say`The invoice is made out to ${get('billedTo') || say`another company`}. You may not be able to deduct the VAT until it is corrected.`,
        working: [
          { label: say`VAT number on the invoice`, value: get('billedVat'), role: 'billed' },
          { label: say`Your VAT number`, value: get('ourVat'), role: 'correct' },
        ],
      };
  }
}
