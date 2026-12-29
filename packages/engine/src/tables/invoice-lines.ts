import { dec, sum } from '../decimal.ts';
import { emptyParty, type Invoice, type InvoiceLine } from '../model.ts';
import { deriveTotals, gtin14, normaliseId } from '../formats/shared.ts';
import { fallbackPrice } from '../formats/ubl.ts';
import { unitCode } from '../units.ts';
import { numberStyle, parseDate, parseNumber } from './values.ts';
import type { ColumnField, ColumnMap } from './columns.ts';
import type { TableProblem } from './price-list.ts';
import { later, say } from '@obelus/i18n';

export interface InvoiceTableOptions {
  /** Used when the table has no supplier column. */
  supplierName: string | null;
  currency: string;
}

/** Builds invoices from a table with one row per invoice line. */
export function readInvoiceTable(
  rows: string[][],
  header: number,
  columns: ColumnMap,
  options: InvoiceTableOptions,
): { invoices: Invoice[]; problems: TableProblem[] } {
  const data = rows.slice(header + 1);
  const cell = (row: string[], field: ColumnField): string => {
    const column = columns[field];
    return column === undefined ? '' : (row[column] ?? '');
  };
  const styles = new Map<ColumnField, ReturnType<typeof numberStyle>>();
  const number = (row: string[], field: ColumnField): string | null => {
    let style = styles.get(field);
    if (!style) {
      style = numberStyle(data.slice(0, 2000).map((r) => cell(r, field)));
      styles.set(field, style);
    }
    return parseNumber(cell(row, field), style);
  };

  const problems: TableProblem[] = [];
  const groups = new Map<string, { supplier: string; vat: string | null; number: string; date: string; due: string | null; currency: string; lines: InvoiceLine[] }>();

  data.forEach((row, offset) => {
    const line = header + offset + 2;
    const supplier = cell(row, 'supplier') || options.supplierName || '';
    const invoiceNumber = cell(row, 'number');
    const date = parseDate(cell(row, 'date'));
    const name = cell(row, 'name') || cell(row, 'code');
    if (!invoiceNumber && !name) return;
    if (!supplier) return void problems.push({ row: line, message: say`No supplier name.` });
    if (!invoiceNumber) return void problems.push({ row: line, message: say`No invoice number.` });
    if (!date) return void problems.push({ row: line, message: say`The date "${cell(row, 'date')}" could not be read.` });

    const quantity = number(row, 'quantity') ?? '1';
    const price = number(row, 'price');
    const net = number(row, 'net') ?? (price ? dec(price).times(quantity).round(2, 1).toFixed() : null);
    if (net === null) return void problems.push({ row: line, message: say`Neither a price nor a line total.` });

    const vat = normaliseId(cell(row, 'supplierVat') || null);
    const key = [vat ?? supplier.toLowerCase(), invoiceNumber.toUpperCase()].join('~');
    let group = groups.get(key);
    if (!group) {
      const currency = cell(row, 'currency');
      group = {
        supplier,
        vat,
        number: invoiceNumber,
        date,
        due: parseDate(cell(row, 'dueDate')),
        currency: /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : options.currency,
        lines: [],
      };
      groups.set(key, group);
    }
    group.lines.push({
      ref: String(group.lines.length + 1),
      name: name || `#${group.lines.length + 1}`,
      description: null,
      sellerCode: cell(row, 'code') || null,
      buyerCode: null,
      gtin: gtin14(cell(row, 'gtin')),
      quantity,
      unit: unitCode(cell(row, 'unit')),
      net,
      price: price ?? fallbackPrice(net, quantity),
      priceBase: '1',
      grossPrice: null,
      vatRate: number(row, 'vatRate'),
      vatCategory: null,
      adjustments: [],
      note: null,
      orderLineRef: null,
      deliveryDate: null,
    });
  });

  const invoices = [...groups.values()].map((group): Invoice => {
    const rates = new Map<string, InvoiceLine[]>();
    for (const line of group.lines) if (line.vatRate) rates.set(line.vatRate, [...(rates.get(line.vatRate) ?? []), line]);
    const complete = [...rates.values()].reduce((n, lines) => n + lines.length, 0) === group.lines.length;
    const taxes = complete
      ? [...rates].map(([rate, lines]) => {
          const taxable = sum(lines.map((l) => l.net));
          return { category: null, rate, taxable: taxable.toFixed(), tax: taxable.times(rate).div(100).round(2, 1).toFixed() };
        })
      : [];
    const totals = deriveTotals({ lines: group.lines, stated: {}, taxSum: sum(taxes.map((t) => t.tax)).toFixed() });
    return {
      kind: dec(totals.net).lt(0) ? 'credit_note' : 'invoice',
      syntax: 'table',
      typeCode: null,
      profile: null,
      number: group.number,
      issueDate: group.date,
      dueDate: group.due,
      currency: group.currency,
      seller: { ...emptyParty(), name: group.supplier, vatId: group.vat },
      buyer: emptyParty(),
      accounts: [],
      paymentTerms: null,
      orderRef: null,
      contractRef: null,
      corrects: [],
      notes: [],
      adjustments: [],
      taxes,
      totals,
      lines: group.lines,
      warnings: [later`Built from a spreadsheet, so the supplier’s own totals and bank details could not be checked.`],
    };
  });
  return { invoices, problems };
}
