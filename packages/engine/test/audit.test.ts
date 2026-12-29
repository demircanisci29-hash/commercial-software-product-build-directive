import { describe, expect, it } from 'vitest';
import { NO_TERMS, auditSupplier, chargeKey, type Mark } from '../src/index.ts';
import { agreed, audit, invoice, line, rules } from './helpers.ts';

const of = (marks: Mark[], rule: string) => marks.filter((m) => m.rule === rule);

describe('agreed prices', () => {
  it('claims the difference to the agreed price', () => {
    const marks = audit([invoice({ lines: [line({ price: '12.40', quantity: '48' })] })], { agreed: [agreed({ price: '11.80' })] });
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'above_agreed', weight: 'claim', impact: '28.80', line: 0 });
    expect(marks[0]?.facts).toMatchObject({ price: '12.4', agreed: '11.8', difference: '0.6', percent: '5.1', source: 'Price list 2026' });
  });

  it('says nothing when the price is right or lower', () => {
    expect(audit([invoice({ lines: [line({ price: '11.80' })] })], { agreed: [agreed({ price: '11.80' })] })).toEqual([]);
    expect(audit([invoice({ lines: [line({ price: '11.00' })] })], { agreed: [agreed({ price: '11.80' })] })).toEqual([]);
  });

  it('compares prices per hundred with prices per piece', () => {
    const lines = [line({ price: '45.00', priceBase: '100', quantity: '2000', net: '900.00' })];
    expect(audit([invoice({ lines })], { agreed: [agreed({ price: '0.45' })] })).toEqual([]);
    const marks = audit([invoice({ lines })], { agreed: [agreed({ price: '40.00', per: '100' })] });
    expect(marks[0]).toMatchObject({ rule: 'above_agreed', impact: '100.00' });
  });

  it('converts units, so tonnes can be checked against kilograms', () => {
    const lines = [line({ price: '1300.00', unit: 'TNE', quantity: '2' })];
    const marks = audit([invoice({ lines })], { agreed: [agreed({ price: '1.25', unit: 'KGM' })] });
    expect(marks[0]).toMatchObject({ rule: 'above_agreed', impact: '100.00' });
  });

  it('never compares units that do not convert', () => {
    const lines = [line({ price: '50.00', unit: 'XBX' })];
    expect(audit([invoice({ lines })], { agreed: [agreed({ price: '1.25', unit: 'C62' })] })).toEqual([]);
  });

  it('counts line discounts before comparing', () => {
    const discount = { kind: 'allowance' as const, amount: '20.00', base: '120.00', percent: null, reason: 'Discount', reasonCode: null };
    const lines = [line({ price: '12.00', quantity: '10', adjustments: [discount] })];
    expect(audit([invoice({ lines })], { agreed: [agreed({ price: '10.00' })] })).toEqual([]);
  });

  it('uses the price that was valid on the invoice date', () => {
    const list = [agreed({ id: 'old', price: '10.00', validFrom: '2026-01-01', validTo: '2026-06-30' }), agreed({ id: 'new', price: '11.00', validFrom: '2026-07-01' })];
    const june = invoice({ issueDate: '2026-06-30', lines: [line({ price: '11.00' })] });
    const july = invoice({ issueDate: '2026-07-01', lines: [line({ price: '11.00' })] });
    const marks = audit([june, july], { agreed: list });
    expect(of(marks, 'above_agreed').map((m) => m.invoiceId)).toEqual([june.number]);
  });

  it('claims the quantity price once enough was ordered', () => {
    const list = [agreed({ price: '4.50' }), agreed({ id: 'tier', price: '4.10', minQuantity: '100' })];
    const enough = audit([invoice({ lines: [line({ price: '4.50', quantity: '120' })] })], { agreed: list });
    expect(enough[0]).toMatchObject({ rule: 'tier_missed', impact: '48.00' });
    expect(audit([invoice({ lines: [line({ price: '4.50', quantity: '99' })] })], { agreed: list })).toEqual([]);
  });

  it('calls it an overcharge when even the normal price was exceeded', () => {
    const list = [agreed({ price: '4.50' }), agreed({ id: 'tier', price: '4.10', minQuantity: '100' })];
    expect(rules(audit([invoice({ lines: [line({ price: '4.80', quantity: '120' })] })], { agreed: list }))).toEqual(['above_agreed']);
  });

  it('ignores differences below the tolerance and the minimum amount', () => {
    const list = { agreed: [agreed({ price: '10.00' })] };
    expect(audit([invoice({ lines: [line({ price: '10.04', quantity: '1000' })] })], list)).toEqual([]);
    expect(audit([invoice({ lines: [line({ price: '10.90', quantity: '1' })] })], list)).toEqual([]);
    expect(audit([invoice({ lines: [line({ price: '10.90', quantity: '1' })] })], { ...list, settings: { minImpact: '0.10' } })).toHaveLength(1);
  });

  it('finds the product when a spreadsheet dropped the leading zeros of the code', () => {
    const marks = audit([invoice({ lines: [line({ price: '12.00', sellerCode: '000457' })] })], { agreed: [agreed({ price: '10.00', code: '457' })] });
    expect(rules(marks)).toEqual(['above_agreed']);
  });
});

describe('price increases without an agreement', () => {
  const at = (date: string, price: string, quantity = '100') => invoice({ issueDate: date, lines: [line({ price, quantity })] });

  it('marks one clear increase, once', () => {
    const marks = audit([at('2026-01-05', '10.00'), at('2026-02-05', '10.80'), at('2026-03-05', '10.80')]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'price_increase', weight: 'ask', impact: '80.00' });
    expect(marks[0]?.facts).toMatchObject({ before: '10', price: '10.8', percent: '8', since: '2026-01-05', steps: '1' });
  });

  it('catches an increase made in steps that are each too small to notice', () => {
    const marks = audit([at('2026-01-05', '10.00'), at('2026-02-05', '10.10'), at('2026-03-05', '10.19'), at('2026-04-05', '10.25')]);
    expect(marks).toHaveLength(1);
    expect(marks[0]?.facts).toMatchObject({ before: '10', price: '10.25', steps: '3', since: '2026-01-05' });
  });

  it('does not mark the end of a temporary offer', () => {
    expect(audit([at('2026-01-05', '10.00'), at('2026-02-05', '8.00'), at('2026-03-05', '10.00')])).toEqual([]);
  });

  it('accepts a lower price as normal after three invoices', () => {
    const marks = audit([at('2026-01-05', '10.00'), at('2026-02-05', '8.00'), at('2026-03-05', '8.00'), at('2026-04-05', '8.00'), at('2026-05-05', '10.00')]);
    expect(marks[0]?.facts).toMatchObject({ before: '8', price: '10' });
  });

  it('keeps a small increase open until an order is large enough to matter', () => {
    const marks = audit([at('2026-01-05', '10.00', '1'), at('2026-02-05', '10.50', '1'), at('2026-03-05', '10.50', '200')]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ impact: '100.00' });
  });

  it('adds up what the increase costs in a year', () => {
    const marks = audit([at('2026-01-05', '10.00', '100'), at('2026-02-05', '11.00', '50')]);
    expect(marks[0]?.facts).toMatchObject({ yearQuantity: '150', yearImpact: '150' });
  });

  it('judges several lines of one product as one purchase', () => {
    const first = at('2026-01-05', '10.00');
    const second = invoice({ issueDate: '2026-02-05', lines: [line({ price: '9.00', quantity: '10' }), line({ price: '11.00', quantity: '10', note: 'second drop' })] });
    expect(audit([first, second])).toEqual([]);
  });

  it('leaves products with a market price alone when told to', () => {
    const invoices = [at('2026-01-05', '10.00'), at('2026-02-05', '12.00')];
    expect(audit(invoices, { terms: { ...NO_TERMS, floatingItems: ['c:OIL-1'] } })).toEqual([]);
  });

  it('gives the same result in whatever order the files arrive', () => {
    const invoices = [at('2026-01-05', '10.00'), at('2026-02-05', '10.80'), at('2026-03-05', '12.00'), at('2026-04-05', '12.00')];
    const keys = (list: typeof invoices) => audit(list).map((m) => `${m.key}:${m.impact}`);
    expect(keys([...invoices].reverse())).toEqual(keys(invoices));
    expect(keys([invoices[2], invoices[0], invoices[3], invoices[1]] as typeof invoices)).toEqual(keys(invoices));
  });

  it('does not mix up products that share a catch-all code', () => {
    const misc = (date: string, a: string, b: string) =>
      invoice({ issueDate: date, lines: [line({ sellerCode: 'DIV', name: 'Gloves', price: a }), line({ sellerCode: 'DIV', name: 'Drill', price: b })] });
    expect(audit([misc('2026-01-05', '2.00', '80.00'), misc('2026-02-05', '2.00', '80.00')])).toEqual([]);
  });
});

describe('smaller packs', () => {
  const pack = (date: string, name: string, price: string) => invoice({ issueDate: date, lines: [line({ name, price, quantity: '20' })] });

  it('marks a pack that shrank while the price stayed', () => {
    const marks = audit([pack('2026-01-05', 'Olive oil 5 l', '30.00'), pack('2026-02-05', 'Olive oil 4.5 l', '30.00')]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'pack_shrink', impact: '60.00' });
    expect(marks[0]?.facts).toMatchObject({ contentBefore: '5 l', contentNow: '4.5 l', fair: '27' });
  });

  it('accepts a smaller pack at a fair price, and a larger pack at a higher one', () => {
    expect(audit([pack('2026-01-05', 'Olive oil 5 l', '30.00'), pack('2026-02-05', 'Olive oil 4.5 l', '27.00')])).toEqual([]);
    expect(audit([pack('2026-01-05', 'Paper 500 sheets', '5.00'), pack('2026-02-05', 'Paper 1000 sheets', '10.00')])).toEqual([]);
  });

  it('reads multipacks', () => {
    const marks = audit([pack('2026-01-05', 'Cola 24 x 33 cl', '12.00'), pack('2026-02-05', 'Cola 24 x 30 cl', '12.00')]);
    expect(rules(marks)).toEqual(['pack_shrink']);
  });
});

describe('duplicates', () => {
  const order = (part: Parameters<typeof invoice>[0]) => invoice({ lines: [line({ price: '10.00' }), line({ sellerCode: 'B', name: 'Bread', price: '3.00' })], ...part });

  it('marks the same invoice sent again under another number', () => {
    const first = order({ number: 'A-1', issueDate: '2026-03-02' });
    const marks = audit([first, order({ number: 'A-2', issueDate: '2026-03-03' })]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'duplicate_invoice', weight: 'claim', invoiceId: 'A-2', impact: '130.00' });
    expect(marks[0]?.facts).toMatchObject({ otherNumber: 'A-1' });
  });

  it('is sure when both point to the same delivery', () => {
    const lines = [line({ price: '10.00', deliveryDate: '2026-02-20' })];
    const marks = audit([order({ number: 'A-1', issueDate: '2026-02-21', lines }), order({ number: 'A-9', issueDate: '2026-04-15', lines })]);
    expect(marks[0]).toMatchObject({ weight: 'claim', facts: { why: 'delivery' } });
  });

  it('only asks when the invoices are a few days apart', () => {
    const marks = audit([order({ number: 'A-1', issueDate: '2026-03-02' }), order({ number: 'A-2', issueDate: '2026-03-09' })]);
    expect(marks[0]).toMatchObject({ weight: 'ask', facts: { why: 'near' } });
  });

  it('leaves a standing weekly order alone', () => {
    const weeks = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23'].map((issueDate, i) => order({ number: `W-${i}`, issueDate }));
    // The second week is a fair question. After that it is clearly a pattern.
    expect(of(audit(weeks), 'duplicate_invoice').map((m) => m.invoiceId)).toEqual(['W-1']);
  });

  it('leaves a monthly service alone, even under one standing order', () => {
    const months = (orderRef: string) => ['2026-01-05', '2026-02-04', '2026-03-06'].map((issueDate, i) => order({ number: `M-${orderRef}-${i}`, issueDate, orderRef }));
    expect(audit(months('NA'))).toEqual([]);
    expect(audit(months('PO-778'))).toEqual([]);
  });

  it('is sure when the same order is billed twice within days, but not when the order field is a placeholder', () => {
    const pair = (orderRef: string) => [order({ number: 'A-1', issueDate: '2026-03-02', orderRef }), order({ number: 'A-2', issueDate: '2026-03-08', orderRef })];
    expect(audit(pair('PO-778'))[0]).toMatchObject({ weight: 'claim', facts: { why: 'order' } });
    expect(audit(pair('N/A'))[0]).toMatchObject({ weight: 'ask', facts: { why: 'near' } });
  });

  it('does not suspect a supplier who delivers the same goods every day', () => {
    const days = Array.from({ length: 12 }, (_, i) => order({ number: `B-${i}`, issueDate: `2026-03-${String(i + 1).padStart(2, '0')}`, lines: [line({ price: '3.00', quantity: String(10 + (Math.floor(i / 2) % 6)) })] }));
    // Before a pattern is visible, one question is fair. After that the daily delivery is recognised.
    expect(of(audit(days), 'duplicate_invoice').length).toBeLessThanOrEqual(2);
    expect(of(audit(days), 'duplicate_invoice').every((m) => m.invoiceId <= 'B-5')).toBe(true);
  });

  it('asks about a number that was used twice in a year', () => {
    const marks = audit([order({ number: 'A-0017', issueDate: '2026-03-02' }), order({ number: 'a 17', issueDate: '2026-05-02', lines: [line({ price: '99.00' })] })]);
    expect(of(marks, 'duplicate_invoice')[0]?.facts).toMatchObject({ why: 'number', otherNumber: 'A-0017' });
  });

  it('marks a repeated line but not a long repetitive bill', () => {
    const twice = invoice({ lines: [line({ price: '10.00' }), line({ sellerCode: 'B', name: 'Bread', price: '3.00' }), line({ price: '10.00' })] });
    expect(audit([twice])[0]).toMatchObject({ rule: 'repeated_line', line: 2, impact: '100.00', facts: { otherLine: '1' } });
    const phoneBill = invoice({ lines: Array.from({ length: 60 }, () => line({ name: 'Call', sellerCode: null, price: '0.50' })) });
    expect(of(audit([phoneBill]), 'repeated_line')).toEqual([]);
  });

  it('does not call separate deliveries on one invoice repeated', () => {
    const lines = ['2026-02-02', '2026-02-09'].map((deliveryDate) => line({ price: '10.00', deliveryDate }));
    expect(audit([invoice({ lines })])).toEqual([]);
  });
});

describe('arithmetic', () => {
  it('marks a line total that is too high', () => {
    const marks = audit([invoice({ lines: [line({ price: '4.20', quantity: '12', net: '54.40' })] })]);
    expect(marks[0]).toMatchObject({ rule: 'line_math', impact: '4.00', facts: { computed: '50.4', stated: '54.40' } });
  });

  it('allows what rounding of the unit price can explain', () => {
    // 1000 pieces at a real price of 0.3333 print as 0.33 with a total of 333.30.
    expect(audit([invoice({ lines: [line({ price: '0.33', quantity: '1000', net: '333.30' })] })])).toEqual([]);
  });

  it('says nothing when the mistake is in your favour', () => {
    expect(audit([invoice({ lines: [line({ price: '4.20', quantity: '12', net: '40.00' })] })])).toEqual([]);
  });

  it.each([
    ['net', { net: '110.00', gross: '131.00', payable: '131.00' }, '10.00'],
    ['vat', { tax: '25.00', gross: '125.00', payable: '125.00' }, '4.00'],
    ['payable', { payable: '141.00' }, '20.00'],
  ])('marks a wrong %s total', (step, totals, impact) => {
    const good = invoice();
    const marks = audit([{ ...good, totals: { ...good.totals, ...totals } }]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'total_math', impact, facts: { step } });
  });
});

describe('surcharges and discounts', () => {
  const fee = (amount: string, reason = 'Energiezuschlag') => ({ kind: 'charge' as const, amount, base: null, percent: null, reason, reasonCode: null });
  const month = (n: number, part: Parameters<typeof invoice>[0] = {}) => invoice({ issueDate: `2026-0${n}-05`, ...part });

  it('marks a surcharge that shows up for the first time', () => {
    const marks = audit([month(1), month(2), month(3, { adjustments: [fee('7.50')] })]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'new_charge', weight: 'ask', impact: '7.50', facts: { basis: 'new', label: 'Energiezuschlag' } });
  });

  it('accepts a surcharge that was always there, and marks it when it grows', () => {
    const usual = [month(1, { adjustments: [fee('5.00')] }), month(2, { adjustments: [fee('5.00')] })];
    expect(audit(usual)).toEqual([]);
    expect(audit([...usual, month(3, { adjustments: [fee('9.00')] })])[0]).toMatchObject({ rule: 'new_charge', impact: '4.00', facts: { basis: 'raised' } });
  });

  it('recognises a surcharge billed as an ordinary line', () => {
    const lines = [line({ price: '10.00' }), line({ sellerCode: null, name: 'Fuel surcharge', price: '6.00', quantity: '1' })];
    expect(audit([month(1), month(2), month(3, { lines })])[0]).toMatchObject({ rule: 'new_charge', line: 1, impact: '6.00' });
  });

  it('does not treat a haulier’s transport as a surcharge', () => {
    const haul = (n: number, price: string) => month(n, { lines: [line({ sellerCode: null, name: 'Transport Antwerp to Cologne', price, quantity: '1' })] });
    const marks = audit([haul(1, '400.00'), haul(2, '400.00'), haul(3, '440.00')]);
    expect(rules(marks)).toEqual(['price_increase']);
  });

  it('respects an agreed limit', () => {
    const terms = { ...NO_TERMS, charges: [{ label: 'Energiezuschlag', key: chargeKey('Energiezuschlag', null), maxAmount: null, maxPercent: '3' }] };
    expect(audit([month(1), month(2), month(3, { adjustments: [fee('3.00', 'Energiezuschlag 3 %')] })], { terms })).toEqual([]);
    const over = audit([month(1, { adjustments: [fee('5.00')] })], { terms });
    expect(over[0]).toMatchObject({ rule: 'new_charge', weight: 'claim', impact: '2.00', facts: { basis: 'limit' } });
  });

  it('claims an agreed discount that was not given', () => {
    const terms = { ...NO_TERMS, discountPercent: '5' };
    expect(audit([invoice()], { terms })[0]).toMatchObject({ rule: 'discount_missing', impact: '5.00' });
    const given = { kind: 'allowance' as const, amount: '5.00', base: '100.00', percent: '5', reason: 'Discount', reasonCode: null };
    expect(audit([invoice({ adjustments: [given] })], { terms })).toEqual([]);
  });
});

describe('payment details', () => {
  const pay = (n: number, account: string | null, dueDate: string | null = null) =>
    invoice({ issueDate: `2026-0${n}-01`, dueDate, accounts: account ? [{ id: account, holder: null }] : [] });
  const USUAL = 'BE68539007547034';
  const OTHER = 'DE89370400440532013000';

  it('raises an alert when the bank account changes, once', () => {
    const marks = audit([pay(1, USUAL), pay(2, USUAL), pay(3, OTHER), pay(4, OTHER)]);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'bank_changed', weight: 'alert', impact: '0.00', facts: { account: OTHER, usual: USUAL, usualListed: 'no' } });
  });

  it('stays quiet for a confirmed account and for the first one', () => {
    expect(audit([pay(1, USUAL)])).toEqual([]);
    expect(audit([pay(1, USUAL), pay(2, OTHER)], { terms: { ...NO_TERMS, confirmedAccounts: [OTHER] } })).toEqual([]);
  });

  it('checks the IBAN itself', () => {
    expect(rules(audit([pay(1, 'BE68539007547035')]))).toEqual(['bank_invalid']);
  });

  it('marks a shorter payment term, agreed or usual', () => {
    const agreedTerm = audit([pay(1, null, '2026-01-15')], { terms: { ...NO_TERMS, paymentDays: 30 } });
    expect(agreedTerm[0]).toMatchObject({ rule: 'short_terms', facts: { days: '14', agreedDays: '30', shouldBe: '2026-01-31' } });
    const usual = audit([pay(1, null, '2026-01-31'), pay(2, null, '2026-03-03'), pay(3, null, '2026-03-31'), pay(4, null, '2026-04-08')]);
    expect(usual.map((m) => m.facts['basis'])).toEqual(['usual']);
  });

  it('alerts when the invoice is addressed to another company', () => {
    const wrong = invoice({ buyer: { ...invoice().buyer, name: 'Other', vatId: 'BE0999999922' } });
    expect(rules(audit([wrong], { settings: { buyerVatId: 'BE0123456749' } }))).toEqual(['wrong_buyer']);
    expect(audit([wrong], { settings: { buyerVatId: '0999999922' } })).toEqual([]);
  });
});

describe('behaviour of the audit as a whole', () => {
  it('ignores rules that are switched off', () => {
    const invoices = [invoice({ issueDate: '2026-01-05' }), invoice({ issueDate: '2026-02-05', lines: [line({ price: '15.00' })] })];
    expect(audit(invoices)).toHaveLength(1);
    expect(audit(invoices, { settings: { disabledRules: ['price_increase'] } })).toEqual([]);
  });

  it('does not let a credit note change the price history', () => {
    const credit = invoice({ kind: 'credit_note', issueDate: '2026-02-01', lines: [line({ price: '5.00' })] });
    const marks = audit([invoice({ issueDate: '2026-01-05' }), credit, invoice({ issueDate: '2026-03-05' })]);
    expect(marks).toEqual([]);
  });

  it('gives every mark a unique key', () => {
    const lines = [line({ price: '12.00' }), line({ sellerCode: 'B', name: 'Bread', price: '5.00', net: '70.00' })];
    const marks = audit([invoice({ lines, accounts: [{ id: 'BE68539007547035', holder: null }] })], { agreed: [agreed({ price: '10.00' })], terms: { ...NO_TERMS, discountPercent: '3' } });
    expect(marks.length).toBeGreaterThan(2);
    expect(new Set(marks.map((m) => m.key)).size).toBe(marks.length);
  });

  it('audits 2,000 invoices of 20 lines within a few seconds', () => {
    const invoices = Array.from({ length: 2000 }, (_, i) =>
      invoice({
        number: `P-${i}`,
        issueDate: new Date(Date.UTC(2024, 0, 1 + (i % 700))).toISOString().slice(0, 10),
        lines: Array.from({ length: 20 }, (_, n) => line({ sellerCode: `S-${n}`, name: `Product ${n}`, price: (10 + n + (i % 7) / 100).toFixed(2), quantity: String(1 + ((i + n) % 9)) })),
      }),
    );
    const started = performance.now();
    auditSupplier({ invoices: invoices.map((v) => ({ id: v.number, invoice: v })) });
    expect(performance.now() - started).toBeLessThan(8000);
  }, 20_000);
});
