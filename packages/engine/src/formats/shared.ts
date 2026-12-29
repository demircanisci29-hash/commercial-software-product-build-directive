import { dec, maxDec, readDec, sum } from '../decimal.ts';
import { InvoiceReadError, type Invoice, type InvoiceLine } from '../model.ts';
import { later, say } from '@obelus/i18n';

/** "BE 0123.456.789" becomes "BE0123456789". Turkish numbers are written without the country, 10 digits for a company. */
export function normaliseId(value: string | null): string | null {
  if (!value) return null;
  const result = value.replace(/[\s.\-/]/g, '').toUpperCase();
  return result === '' ? null : result.replace(/^TR(?=\d{10,11}$)/, '');
}

export function normaliseAccount(value: string | null): string | null {
  if (!value) return null;
  const result = value.replace(/\s/g, '').toUpperCase();
  return result === '' ? null : result;
}

/** Keeps the number exactly as written, or returns null when it is not a number. */
export function numberText(value: string | null): string | null {
  const parsed = readDec(value);
  if (!parsed || value === null) return null;
  const text = value.trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  return parsed.toFixed();
}

export function isoDate(value: string | null): string | null {
  if (!value) return null;
  const text = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})/.exec(text);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) return null;
  return `${y}-${m}-${d}`;
}

/** Without these, an invoice cannot be checked at all. */
export const missing = {
  currency: () => say`This invoice has no currency, so it cannot be checked.`,
  number: () => say`This invoice has no invoice number, so it cannot be checked.`,
  date: () => say`This invoice has no valid issue date, so it cannot be checked.`,
};
export function requireField(value: string | null, problem: () => string): string {
  if (!value) throw new InvoiceReadError('missing_field', problem());
  return value;
}

const GTIN = /^\d{8}$|^\d{12,14}$/;

/** Returns a 14-digit GTIN when the value is one, including its check digit. */
export function gtin14(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\s/g, '');
  if (!GTIN.test(digits)) return null;
  const padded = digits.padStart(14, '0');
  let total = 0;
  for (let i = 0; i < 13; i += 1) total += Number(padded[i]) * (i % 2 === 0 ? 3 : 1);
  const check = (10 - (total % 10)) % 10;
  return check === Number(padded[13]) && !/^0+$/.test(padded) ? padded : null;
}

/** Fills totals that a file leaves out, from the parts it does give. */
export function deriveTotals(invoice: {
  lines: InvoiceLine[];
  stated: Partial<Record<keyof Invoice['totals'], string | null>>;
  taxSum: string | null;
}): Invoice['totals'] {
  const { stated } = invoice;
  const lines = stated.lines ?? null;
  const allowances = stated.allowances ?? null;
  const charges = stated.charges ?? null;
  const lineSum = lines ?? sum(invoice.lines.map((l) => l.net)).toFixed();
  const net =
    stated.net ??
    dec(lineSum)
      .minus(allowances ?? 0)
      .plus(charges ?? 0)
      .toFixed();
  const tax = stated.tax ?? invoice.taxSum ?? (stated.gross ? dec(stated.gross).minus(net).toFixed() : '0');
  const gross = stated.gross ?? dec(net).plus(tax).toFixed();
  const payable =
    stated.payable ??
    dec(gross)
      .minus(stated.prepaid ?? 0)
      .plus(stated.rounding ?? 0)
      .toFixed();
  return {
    lines,
    allowances,
    charges,
    net,
    tax,
    gross,
    prepaid: stated.prepaid ?? null,
    rounding: stated.rounding ?? null,
    other: stated.other ?? null,
    payable,
  };
}

/**
 * Cleans up two mistakes that real systems make, so that they are not reported as supplier errors.
 *
 * Some converters fill in a price basis ("price per 1273 pieces") that their own line total ignores. When the total is
 * right without the basis, the basis is wrong and the price is per single unit.
 */
export function settleLine(line: InvoiceLine): InvoiceLine {
  if (dec(line.priceBase).eq(1)) return line;
  const extra = sum(line.adjustments.map((a) => (a.kind === 'charge' ? a.amount : dec(a.amount).times(-1))));
  const gross = dec(line.quantity).times(line.price);
  const tolerance = maxDec(dec('0.02'), dec(line.quantity).abs().times('0.005'));
  const off = (amount: ReturnType<typeof dec>) => amount.plus(extra).minus(line.net).abs().gt(tolerance);
  return off(gross.div(line.priceBase)) && !off(gross) ? { ...line, priceBase: '1' } : line;
}

export const NO_LINES_WARNING =
  later`This file carries totals only, without invoice lines. Totals, duplicates and bank details were checked. Prices could not be.`;
export const UNPRICED_LINES_WARNING = later`Some lines in this file have no amounts, so they could not be checked.`;
