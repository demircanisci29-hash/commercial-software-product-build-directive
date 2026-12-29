import { describe, expect, it } from 'vitest';
import {
  LETTERS,
  LETTER_LANGUAGES,
  RULE_IDS,
  buildLetter,
  conversionFactor,
  dec,
  explain,
  formatFor,
  fromE4,
  isValidIban,
  letterText,
  packContent,
  readDec,
  toE4,
  unitCode,
  type ClaimLine,
  type Mark,
} from '../src/index.ts';
import { agreed, audit, invoice, line } from './helpers.ts';
import { NO_TERMS } from '../src/index.ts';

const en = formatFor('en-GB');

/** One real mark of every kind, produced by the audit itself. */
function everyMark(): Map<string, Mark> {
  const fee = { kind: 'charge' as const, amount: '7.50', base: null, percent: null, reason: 'Energy surcharge', reasonCode: null };
  const good = invoice();
  const runs: Mark[][] = [
    audit([invoice({ lines: [line({ price: '12.00' })] })], { agreed: [agreed({ price: '10.00' })] }),
    audit([invoice({ lines: [line({ price: '4.50', quantity: '120' })] })], { agreed: [agreed({ price: '4.50' }), agreed({ id: 't', price: '4.10', minQuantity: '100' })] }),
    audit([invoice()], { terms: { ...NO_TERMS, discountPercent: '5' } }),
    audit([invoice({ lines: [line({ price: '4.20', net: '50.00' })] })]),
    audit([{ ...good, totals: { ...good.totals, payable: '200.00' } }]),
    audit([invoice({ number: 'D-1' }), invoice({ number: 'D-2' })]),
    audit([invoice({ lines: [line({ price: '5.00' }), line({ sellerCode: 'B', name: 'B', price: '1.00' }), line({ price: '5.00' })] })]),
    audit([invoice({ issueDate: '2026-01-01' }), invoice({ issueDate: '2026-02-01', lines: [line({ price: '11.00' })] })]),
    audit([invoice({ issueDate: '2026-01-01', lines: [line({ name: 'Oil 5 l', price: '10.00' })] }), invoice({ issueDate: '2026-02-01', lines: [line({ name: 'Oil 4 l', price: '10.00' })] })]),
    audit([invoice({ issueDate: '2026-01-01' }), invoice({ issueDate: '2026-02-01' }), invoice({ issueDate: '2026-03-01', adjustments: [fee] })]),
    audit([invoice({ issueDate: '2026-03-01', dueDate: '2026-03-08' })], { terms: { ...NO_TERMS, paymentDays: 30 } }),
    audit([invoice({ issueDate: '2026-01-01', accounts: [{ id: 'BE68539007547034', holder: null }] }), invoice({ issueDate: '2026-02-01', accounts: [{ id: 'DE89370400440532013000', holder: null }] })]),
    audit([invoice({ accounts: [{ id: 'BE68539007547035', holder: null }] })]),
    audit([invoice({ buyer: { ...good.buyer, vatId: 'BE0999999922' } })], { settings: { buyerVatId: 'BE0123456749' } }),
  ];
  const map = new Map<string, Mark>();
  for (const mark of runs.flat()) if (!map.has(mark.rule)) map.set(mark.rule, mark);
  return map;
}

const marks = everyMark();

describe('explanations', () => {
  it('has a real example of every rule', () => {
    expect([...marks.keys()].sort()).toEqual([...RULE_IDS].sort());
  });

  it.each(RULE_IDS)('%s is explained completely', (rule) => {
    const text = JSON.stringify(explain(marks.get(rule) as Mark, en));
    expect(text).not.toMatch(/undefined|NaN|null|\{\w+\}|Invalid Date/);
    expect(explain(marks.get(rule) as Mark, en).title.length).toBeLessThan(80);
  });

  it('shows the working for an overcharge', () => {
    const { title, working } = explain(marks.get('above_agreed') as Mark, en);
    expect(title).toBe('€2.00 per pc above the agreed price');
    expect(working.at(-1)).toMatchObject({ label: 'Overcharge', value: '€20.00', role: 'result' });
  });
});

describe('claim letters', () => {
  const lines: ClaimLine[] = [...marks.values()]
    .filter((m) => m.weight !== 'alert' && Number(m.impact) > 0)
    .map((m) => ({ rule: m.rule, weight: m.weight, invoiceNumber: 'F-1', invoiceDate: '2026-03-02', item: m.line === null ? null : 'Olive oil', itemCode: 'OIL-1', impact: m.impact, facts: m.facts }));
  const letter = (language: (typeof LETTER_LANGUAGES)[number], sentOn: string | null = null, only = lines) =>
    buildLetter({ language, reference: 'OB-7', supplierName: 'Alba', senderName: 'Mia Lang', senderCompany: 'Lang Foods', currency: 'EUR', lines: only, deadline: '2026-04-01', message: null, sentOn });

  const placeholders = (value: unknown): string[] =>
    typeof value === 'string' ? [...value.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort() : Object.values(value as object).map((v) => JSON.stringify(placeholders(v)));

  it.each(LETTER_LANGUAGES)('%s uses the same placeholders as English', (language) => {
    for (const key of Object.keys(LETTERS.en) as (keyof typeof LETTERS.en)[]) {
      if (key === 'locale' || key === 'languageName') continue;
      expect(placeholders(LETTERS[language][key]), key).toEqual(placeholders(LETTERS.en[key]));
    }
  });

  it.each(LETTER_LANGUAGES)('%s produces a complete letter and reminder', (language) => {
    for (const text of [letterText(letter(language)), letterText(letter(language, '2026-03-10'))]) {
      expect(text).not.toMatch(/undefined|NaN|\{\w+\}|Invalid Date/);
      expect(text).toContain('Mia Lang');
      expect(text).toContain('OB-7');
    }
  });

  it('separates what must be credited from what must be explained', () => {
    const result = letter('en');
    expect(result.sections.map((s) => s.heading)).toEqual(['Please credit', 'Please explain or credit']);
    expect(result.request).toMatch(/credit note for €[\d,.]+ plus VAT by 1 April 2026/);
  });

  it('only asks for a price notice when nothing was agreed', () => {
    expect(letter('en', null, lines.filter((l) => l.weight === 'ask')).request).toMatch(/price notice or a credit note/);
  });

  it('formats amounts the local way', () => {
    expect(letterText(letter('de'))).toMatch(/\d,\d\d\s€/);
    expect(letterText(letter('tr'))).toMatch(/€\d+,\d\d|\d,\d\d\s?€/);
  });
});

describe('small tools', () => {
  it('stores money exactly', () => {
    expect(toE4('0.1')).toBe(1000);
    expect(toE4('1234567.8901')).toBe(12345678901);
    expect(fromE4(toE4('-19.99')).toFixed(2)).toBe('-19.99');
    expect(() => toE4('99999999999999')).toThrow(/too large/);
  });

  it('refuses text that is not a number', () => {
    for (const text of ['', ' ', '1,5', '0x10', 'Infinity', 'NaN', '1e', '--1']) expect(readDec(text)).toBeNull();
    expect(readDec(' 1e2 ')?.toFixed()).toBe('100');
  });

  it('converts only what can be converted', () => {
    expect(conversionFactor('TNE', 'KGM')?.toFixed()).toBe('1000');
    expect(conversionFactor('DZN', 'C62')?.toFixed()).toBe('12');
    expect(conversionFactor('H87', 'EA')?.toFixed()).toBe('1');
    expect(conversionFactor('XBX', 'C62')).toBeNull();
    expect(conversionFactor('XBX', 'XCT')).toBeNull();
    expect(conversionFactor('MON', 'DAY')).toBeNull();
  });

  it('reads units from free text', () => {
    expect(['Stk', 'pcs.', 'KG', 'ltr', 'koli', 'szt', '', 'ZZZ9'].map(unitCode)).toEqual(['C62', 'C62', 'KGM', 'LTR', 'XCT', 'C62', 'C62', 'ZZZ9']);
  });

  it.each([
    ['Olive oil 5 l', '5000'],
    ['Cola 24x0,33l', '7920'],
    ['Butter 250g', '250'],
    ['Screw 4x40 mm, 200 pcs', '200'],
    ['Copy paper A4 80 g/m² 500 sheets', '500'],
    ['Hammer', null],
  ])('finds the content in "%s"', (name, amount) => {
    expect(packContent(name)?.amount.toFixed() ?? null).toBe(amount);
  });

  it('checks IBANs', () => {
    expect(['BE68539007547034', 'DE89370400440532013000', 'TR330006100519786457841326', 'FR1420041010050500013M02606'].map(isValidIban)).toEqual([true, true, true, true]);
    expect(['BE68539007547035', 'DE8937040044053201300', 'XX00'].map(isValidIban)).toEqual([false, false, false]);
  });

  it('keeps unit prices precise and money tidy', () => {
    expect(en.price('0.0425', 'EUR')).toBe('€0.0425');
    expect(en.money('1234.5', 'EUR')).toBe('€1,234.50');
    expect(dec('0.1').plus('0.2').toFixed()).toBe('0.3');
  });
});
