import type { InvoiceLine } from './model.ts';

/** "OL-5000 " and "ol-5000" are the same code. */
export function exactCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, ' ');
}

/** Drops separators and leading zeros, because spreadsheets lose them: "00-123.4" and "1234". */
export function looseCode(code: string): string {
  const compact = code.toUpperCase().replace(/[\s.\-_/]/g, '');
  return /^\d+$/.test(compact) ? compact.replace(/^0+(?=\d)/, '') : compact;
}

export function normaliseName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface Identifiers {
  code: string | null;
  gtin: string | null;
  buyerCode?: string | null;
  name: string;
}

export type MatchedBy = 'code' | 'gtin' | 'buyer_code' | 'name';

/**
 * Finds the same product again across invoices and price lists of one supplier.
 *
 * The supplier's own code is the most reliable, then the GTIN, then our own code. The name is a last resort and only
 * counts when it does not contradict a code: two products may share a name but not an article number.
 */
export class ItemIndex<T> {
  readonly #exact = new Map<string, T>();
  readonly #loose = new Map<string, { exact: string; value: T } | 'ambiguous'>();
  readonly #gtin = new Map<string, T>();
  readonly #buyer = new Map<string, T>();
  readonly #name = new Map<string, { value: T; hasCode: boolean }>();

  find(ids: Identifiers): { value: T; by: MatchedBy } | null {
    if (ids.code) {
      const exact = this.#exact.get(exactCode(ids.code));
      if (exact !== undefined) return { value: exact, by: 'code' };
      const loose = this.#loose.get(looseCode(ids.code));
      if (loose && loose !== 'ambiguous') return { value: loose.value, by: 'code' };
    }
    if (ids.gtin) {
      const hit = this.#gtin.get(ids.gtin);
      if (hit !== undefined) return { value: hit, by: 'gtin' };
    }
    if (ids.buyerCode) {
      const hit = this.#buyer.get(exactCode(ids.buyerCode));
      if (hit !== undefined) return { value: hit, by: 'buyer_code' };
    }
    const named = this.#name.get(normaliseName(ids.name));
    if (named && !(named.hasCode && ids.code)) return { value: named.value, by: 'name' };
    return null;
  }

  add(ids: Identifiers, value: T): void {
    if (ids.code) {
      const exact = exactCode(ids.code);
      this.#exact.set(exact, value);
      const key = looseCode(ids.code);
      const current = this.#loose.get(key);
      if (current === undefined) this.#loose.set(key, { exact, value });
      else if (current !== 'ambiguous' && current.exact !== exact) this.#loose.set(key, 'ambiguous');
    }
    if (ids.gtin && !this.#gtin.has(ids.gtin)) this.#gtin.set(ids.gtin, value);
    if (ids.buyerCode && !this.#buyer.has(exactCode(ids.buyerCode))) this.#buyer.set(exactCode(ids.buyerCode), value);
    const name = normaliseName(ids.name);
    if (name && !this.#name.has(name)) this.#name.set(name, { value, hasCode: Boolean(ids.code) });
  }
}

export function lineIds(line: InvoiceLine): Identifiers {
  return { code: line.sellerCode, gtin: line.gtin, buyerCode: line.buyerCode, name: line.name };
}

/** A stable, readable key for a product within one supplier. */
export function itemKey(ids: Identifiers): string {
  if (ids.code) return `c:${exactCode(ids.code)}`;
  if (ids.gtin) return `g:${ids.gtin}`;
  if (ids.buyerCode) return `b:${exactCode(ids.buyerCode)}`;
  return `n:${normaliseName(ids.name)}`;
}

/** "INV-0042" and "inv 42" are the same invoice number written twice. */
export function invoiceNumberKey(number: string): string {
  return number
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/(^|\D)0+(?=\d)/g, '$1');
}
