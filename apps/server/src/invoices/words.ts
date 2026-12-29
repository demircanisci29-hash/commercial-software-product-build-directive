import { normaliseName, type Invoice } from '@obelus/engine';

/** Everything an invoice can be found by, except the name of the supplier, which can change later. */
export function wordsOf(invoice: Pick<Invoice, 'number' | 'orderRef' | 'lines'>): string {
  const parts = [invoice.number, invoice.orderRef, ...invoice.lines.flatMap((line) => [line.name, line.sellerCode, line.buyerCode, line.gtin])];
  return [...new Set(parts.filter((p): p is string => Boolean(p)).map(normaliseName))].join(' ');
}

/** Splits a search into words. Each of them has to be found, in any order. */
export const searchTerms = (query: string): string[] => normaliseName(query).split(' ').filter(Boolean).slice(0, 8);
