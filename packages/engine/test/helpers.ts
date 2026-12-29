import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  auditSupplier,
  dec,
  emptyParty,
  sum,
  type Adjustment,
  type AgreedPrice,
  type AuditInput,
  type Invoice,
  type InvoiceLine,
  type Mark,
} from '../src/index.ts';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

export const fixture = (path: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, path)));
export const fixtureNames = (folder: string): string[] => readdirSync(join(FIXTURES, folder)).filter((f) => f !== 'LICENSE');
export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

export function line(part: Partial<InvoiceLine> & { price: string }): InvoiceLine {
  const quantity = part.quantity ?? '10';
  const adjustments = part.adjustments ?? [];
  const net =
    part.net ??
    dec(quantity)
      .times(part.price)
      .div(part.priceBase ?? '1')
      .minus(sum(adjustments.map((a) => (a.kind === 'allowance' ? a.amount : dec(a.amount).times(-1)))))
      .round(2, 1)
      .toFixed(2);
  return {
    ref: '1',
    name: 'Olive oil',
    description: null,
    sellerCode: 'OIL-1',
    buyerCode: null,
    gtin: null,
    unit: 'C62',
    priceBase: '1',
    grossPrice: null,
    vatRate: '21',
    vatCategory: 'S',
    note: null,
    orderLineRef: null,
    deliveryDate: null,
    ...part,
    quantity,
    adjustments,
    net,
  };
}

let counter = 0;

export function invoice(part: Partial<Invoice> & { lines?: InvoiceLine[] } = {}): Invoice {
  counter += 1;
  const lines = (part.lines ?? [line({ price: '10.00' })]).map((l, i) => ({ ...l, ref: String(i + 1) }));
  const adjustments: Adjustment[] = part.adjustments ?? [];
  const net = sum(lines.map((l) => l.net))
    .minus(sum(adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount)))
    .plus(sum(adjustments.filter((a) => a.kind === 'charge').map((a) => a.amount)));
  const tax = net.times('0.21').round(2, 1);
  const gross = net.plus(tax);
  return {
    kind: 'invoice',
    syntax: 'ubl',
    typeCode: '380',
    profile: null,
    number: `F-${1000 + counter}`,
    issueDate: '2026-03-02',
    dueDate: null,
    currency: 'EUR',
    seller: { ...emptyParty(), name: 'Supplier' },
    buyer: { ...emptyParty(), name: 'Buyer' },
    accounts: [],
    paymentTerms: null,
    orderRef: null,
    contractRef: null,
    corrects: [],
    notes: [],
    taxes: [{ category: 'S', rate: '21', taxable: net.toFixed(2), tax: tax.toFixed(2) }],
    totals: {
      lines: sum(lines.map((l) => l.net)).toFixed(2),
      allowances: null,
      charges: null,
      net: net.toFixed(2),
      tax: tax.toFixed(2),
      gross: gross.toFixed(2),
      prepaid: null,
      rounding: null,
      other: null,
      payable: gross.toFixed(2),
    },
    warnings: [],
    ...part,
    adjustments,
    lines,
  };
}

/** Audits invoices given in any order and returns the marks, optionally for one rule. */
export function audit(invoices: Invoice[], options: Omit<AuditInput, 'invoices'> = {}): Mark[] {
  return auditSupplier({ invoices: invoices.map((i) => ({ id: i.number, invoice: i })), ...options }).marks;
}

export const rules = (marks: Mark[]): string[] => marks.map((m) => m.rule);

export function agreed(part: Partial<AgreedPrice> & { price: string }): AgreedPrice {
  return {
    id: 'p1',
    code: 'OIL-1',
    gtin: null,
    name: 'Olive oil',
    per: '1',
    unit: 'C62',
    minQuantity: '0',
    currency: 'EUR',
    validFrom: '2026-01-01',
    validTo: null,
    source: 'Price list 2026',
    ...part,
  };
}
