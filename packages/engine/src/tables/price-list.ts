import { dec, percentChange, round, type Dec } from '../decimal.ts';
import { gtin14 } from '../formats/shared.ts';
import { ItemIndex } from '../identity.ts';
import { conversionFactor, unitCode } from '../units.ts';
import { numberStyle, parseDate, parseNumber } from './values.ts';
import type { ColumnField, ColumnMap } from './columns.ts';
import { say } from '@obelus/i18n';

/** One price in a supplier's price list. */
export interface PriceEntry {
  code: string | null;
  gtin: string | null;
  name: string;
  price: string;
  per: string;
  unit: string;
  minQuantity: string;
  currency: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export interface TableProblem {
  /** Row number as shown in the spreadsheet, starting at 1. */
  row: number;
  message: string;
}

export interface PriceListResult {
  entries: PriceEntry[];
  problems: TableProblem[];
  /** Rows without a price, such as section headings. They are normal and only counted. */
  skipped: number;
}

export function readPriceList(rows: string[][], header: number, columns: ColumnMap): PriceListResult {
  const data = rows.slice(header + 1);
  const cell = (row: string[], field: ColumnField): string => {
    const column = columns[field];
    return column === undefined ? '' : (row[column] ?? '');
  };
  const style = (field: ColumnField) => numberStyle(data.slice(0, 2000).map((row) => cell(row, field)));
  const priceStyle = style('price');
  const quantityStyle = style('minQuantity');
  const perStyle = style('per');

  const entries: PriceEntry[] = [];
  const problems: TableProblem[] = [];
  const seen = new Map<string, number>();
  const headings = rows[header]?.join();
  let skipped = 0;

  data.forEach((row, offset) => {
    const line = header + offset + 2;
    const code = cell(row, 'code') || null;
    const gtin = gtin14(cell(row, 'gtin'));
    const name = cell(row, 'name') || code || gtin || '';
    const priceText = cell(row, 'price');
    const price = priceText === '' ? null : parseNumber(priceText, priceStyle);
    if (price === null) {
      // Titles and repeated headings have no code. A product without a price is worth knowing about.
      if ((code || gtin) && cell(row, 'name') && row.join() !== headings) {
        problems.push({ row: line, message: priceText === '' ? say`${name} has no price.` : say`“${priceText.slice(0, 40)}” is not a price (${name}).` });
      } else skipped += 1;
      return;
    }
    if (!code && !gtin && !cell(row, 'name')) {
      problems.push({ row: line, message: say`There is a price but no code, barcode or name.` });
      return;
    }
    if (dec(price).lte(0)) {
      problems.push({ row: line, message: say`The price of ${name} is ${price}. Prices must be above zero.` });
      return;
    }
    const perNumber = parseNumber(cell(row, 'per'), perStyle);
    const minNumber = parseNumber(cell(row, 'minQuantity'), quantityStyle);
    const minQuantity = minNumber && dec(minNumber).gt(1) ? minNumber : '0';
    const currency = /^[A-Za-z]{3}$/.test(cell(row, 'currency')) ? cell(row, 'currency').toUpperCase() : symbolCurrency(cell(row, 'currency') || priceText);

    const key = [code ?? gtin ?? name, minQuantity].join('~').toUpperCase();
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      const first = entries[earlier] as PriceEntry;
      if (dec(first.price).eq(price)) return;
      problems.push({ row: line, message: say`${name} appears twice with different prices. The first one (${first.price}) is used.` });
      return;
    }
    seen.set(key, entries.length);
    entries.push({
      code,
      gtin,
      name,
      price,
      per: perNumber && dec(perNumber).gt(0) ? perNumber : '1',
      unit: unitCode(cell(row, 'unit')),
      minQuantity,
      currency,
      validFrom: parseDate(cell(row, 'validFrom')),
      validTo: parseDate(cell(row, 'validTo')),
    });
  });
  return { entries, problems, skipped };
}

function symbolCurrency(text: string): string | null {
  if (text.includes('€')) return 'EUR';
  if (text.includes('£')) return 'GBP';
  if (text.includes('₺')) return 'TRY';
  if (text.includes('zł')) return 'PLN';
  if (text.includes('$')) return 'USD';
  return null;
}

// --- Comparing two price lists -------------------------------------------------------------------------------------

export type ChangeKind = 'raised' | 'lowered' | 'added' | 'removed' | 'same' | 'unit_changed';

export interface PriceChange {
  kind: ChangeKind;
  before: PriceEntry | null;
  after: PriceEntry | null;
  /** Percentage change of the unit price, one decimal. */
  percent: string | null;
}

type Comparable = Pick<PriceEntry, 'code' | 'gtin' | 'name' | 'price' | 'per' | 'unit' | 'minQuantity'>;

export function comparePriceLists<A extends Comparable & PriceEntry>(before: A[], after: PriceEntry[]): PriceChange[] {
  const index = new ItemIndex<Map<string, A>>();
  for (const entry of before) {
    const found = index.find(entry);
    const tiers = found?.value ?? new Map<string, A>();
    tiers.set(dec(entry.minQuantity).toFixed(), entry);
    index.add(entry, tiers);
  }
  const matched = new Set<A>();
  const changes: PriceChange[] = after.map((next) => {
    const previous = index.find(next)?.value.get(dec(next.minQuantity).toFixed()) ?? null;
    if (!previous) return { kind: 'added', before: null, after: next, percent: null };
    matched.add(previous);
    const factor = conversionFactor(next.unit, previous.unit);
    if (!factor) return { kind: 'unit_changed', before: previous, after: next, percent: null };
    const oldPrice: Dec = dec(previous.price).div(previous.per).times(factor);
    const newPrice: Dec = dec(next.price).div(next.per);
    const change = percentChange(oldPrice, newPrice);
    const percent = change ? round(change, 1).toFixed() : null;
    if (newPrice.minus(oldPrice).abs().lte(oldPrice.times('0.0001'))) return { kind: 'same', before: previous, after: next, percent: '0' };
    return { kind: newPrice.gt(oldPrice) ? 'raised' : 'lowered', before: previous, after: next, percent };
  });
  for (const entry of before) if (!matched.has(entry)) changes.push({ kind: 'removed', before: entry, after: null, percent: null });
  return changes;
}
