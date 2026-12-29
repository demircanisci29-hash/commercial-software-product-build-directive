import { sum } from '../decimal.ts';
import { formatFor, type Format } from '../format.ts';
import type { Facts, RuleId, Weight } from '../marks.ts';
import { countsThings } from '../units.ts';
import { LETTERS, type LetterLanguage, type LetterStrings } from './strings.ts';

export interface ClaimLine {
  rule: RuleId;
  weight: Weight;
  invoiceNumber: string;
  invoiceDate: string;
  /** Product name, or null when the mark is about the whole invoice. */
  item: string | null;
  itemCode: string | null;
  impact: string;
  facts: Facts;
}

export interface LetterInput {
  language: LetterLanguage;
  reference: string;
  supplierName: string;
  senderName: string;
  senderCompany: string;
  currency: string;
  lines: ClaimLine[];
  deadline: string;
  /** Extra text from the user, placed before the request. */
  message: string | null;
  /** Set for a reminder: the day the first letter was sent. */
  sentOn: string | null;
}

export interface LetterRow {
  invoice: string;
  item: string;
  reason: string;
  billed: string;
  difference: string;
}

export interface LetterSection {
  heading: string;
  text: string | null;
  rows: LetterRow[];
  subtotal: string;
}

export interface Letter {
  language: LetterLanguage;
  subject: string;
  greeting: string;
  opening: string;
  sections: LetterSection[];
  columns: LetterStrings['columns'];
  totalLabel: string;
  total: string;
  note: string;
  message: string | null;
  request: string;
  disagree: string;
  closing: string;
  signature: string[];
  referenceLabel: string;
  reference: string;
}

export function buildLetter(input: LetterInput): Letter {
  const strings: LetterStrings = LETTERS[input.language];
  const f = formatFor(strings.locale);
  const credit = input.lines.filter((l) => l.weight === 'claim');
  const explain = input.lines.filter((l) => l.weight !== 'claim');
  const money = (amount: string) => f.money(amount, input.currency);
  const amount = (lines: ClaimLine[]) => money(sum(lines.map((l) => l.impact)).toFixed(2));
  const total = amount(input.lines);

  const row = (line: ClaimLine): LetterRow => ({
    invoice: fill(strings.invoiceOf, { number: line.invoiceNumber, date: f.shortDate(line.invoiceDate) }),
    item: line.item ? [line.itemCode, line.item].filter(Boolean).join(' · ') : strings.wholeInvoice,
    reason: reason(line, strings, f, input.currency),
    billed: billed(line, f, input.currency),
    difference: money(line.impact),
  });
  const section = (lines: ClaimLine[], heading: string, text: string | null): LetterSection[] =>
    lines.length === 0 ? [] : [{ heading, text, rows: lines.map(row), subtotal: amount(lines) }];

  const values = { ref: input.reference, total, deadline: f.date(input.deadline), supplier: input.supplierName, sent: input.sentOn ? f.date(input.sentOn) : '' };
  return {
    language: input.language,
    subject: fill(input.sentOn ? strings.reminderSubject : strings.subject, values),
    greeting: fill(strings.greeting, values),
    opening: fill(input.sentOn ? strings.reminderOpening : strings.opening, values),
    sections: [...section(credit, strings.creditHeading, null), ...section(explain, strings.explainHeading, strings.explainText)],
    columns: strings.columns,
    totalLabel: strings.total,
    total,
    note: strings.withoutVat,
    message: input.message?.trim() || null,
    request: fill(credit.length > 0 ? strings.request : strings.requestExplainOnly, values),
    disagree: strings.disagree,
    closing: strings.closing,
    signature: [input.senderName, input.senderCompany].filter((s) => s.trim() !== ''),
    referenceLabel: strings.reference,
    reference: input.reference,
  };
}

function reason(line: ClaimLine, strings: LetterStrings, f: Format, currency: string): string {
  const { facts, rule } = line;
  const get = (key: string) => facts[key] ?? '';
  const price = (key: string) => f.price(get(key), currency) + perUnit(facts, f);
  const money = (key: string) => f.money(get(key), currency);
  const r = strings.reasons;
  switch (rule) {
    case 'above_agreed':
      return fill(r.above_agreed, { agreed: price('agreed'), source: get('source'), date: f.shortDate(get('validFrom')) });
    case 'tier_missed':
      return fill(r.tier_missed, { agreed: price('agreed'), min: amountOf(get('minQuantity'), get('minUnit') || get('unit'), strings, f) });
    case 'discount_missing':
      return fill(r.discount_missing, { percent: f.percent(get('percent')) });
    case 'line_math':
      return fill(r.line_math, { quantity: f.number(get('quantity')), price: f.price(get('price'), currency) + (Number(get('per')) === 1 ? '' : ` / ${f.number(get('per'))}`), computed: money('computed') });
    case 'total_math':
      return fill(r.total_math, { computed: money('computed') });
    case 'duplicate_invoice':
      return fill(r.duplicate_invoice, { other: get('otherNumber'), date: f.shortDate(get('otherDate')) });
    case 'repeated_line':
      return fill(r.repeated_line, { other: get('otherLine') });
    case 'price_increase':
      return fill(r.price_increase, { before: price(facts['fair'] ? 'fair' : 'before'), other: get('sinceNumber'), date: f.shortDate(get('since')) });
    case 'pack_shrink':
      return fill(r.pack_shrink, { now: get('contentNow'), before: get('contentBefore'), fair: price('fair') });
    case 'new_charge':
      if (get('basis') === 'limit') return fill(r.charge_limit, { limit: money('limit') });
      if (get('basis') === 'raised') return fill(r.charge_raised, { earlier: money('earlier') });
      return r.charge_new;
    default:
      return '';
  }
}

function billed(line: ClaimLine, f: Format, currency: string): string {
  const { facts } = line;
  const unitPrice = facts['price'];
  if (unitPrice && line.rule !== 'line_math') return f.price(unitPrice, currency) + perUnit(facts, f);
  const total = facts['stated'] ?? facts['amount'] ?? line.impact;
  return f.money(total, currency);
}

/** "/kg" after a price by weight or volume. Prices per piece or pack need no explanation. */
function perUnit(facts: Facts, f: Format): string {
  const unit = facts['unit'];
  return unit && !countsThings(unit) ? `/${f.unit(unit)}` : '';
}

function amountOf(quantity: string, unit: string, strings: LetterStrings, f: Format): string {
  return `${f.number(quantity)} ${countsThings(unit) ? strings.pieces : f.unit(unit)}`;
}

export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

/** The letter as plain text, for an email. */
export function letterText(letter: Letter): string {
  const lines: string[] = [letter.greeting, '', letter.opening, ''];
  for (const section of letter.sections) {
    lines.push(`${section.heading}:`);
    if (section.text) lines.push(section.text);
    for (const row of section.rows) {
      lines.push(`- ${row.invoice}, ${row.item}`);
      lines.push(`  ${letter.columns.billed}: ${row.billed}. ${row.reason}.`);
      lines.push(`  ${letter.columns.difference}: ${row.difference}`);
    }
    lines.push('');
  }
  lines.push(`${letter.totalLabel}: ${letter.total}`, letter.note, '');
  if (letter.message) lines.push(letter.message, '');
  lines.push(letter.request, letter.disagree, '', letter.closing, ...letter.signature);
  return lines.join('\n');
}
