import { unitLabel } from './units.ts';

/** Formats numbers, money and dates for one language. */
export interface Format {
  /** Money with the usual number of decimals: "€1,234.50". */
  money(amount: string, currency: string): string;
  /** A unit price, which may need more decimals: "€0.0425". */
  price(amount: string, currency: string): string;
  number(value: string): string;
  percent(value: string): string;
  /** "3 March 2026" */
  date(iso: string): string;
  /** "3 Mar 2026" or the local short form. */
  shortDate(iso: string): string;
  /** "12 pc" */
  quantity(value: string, unit: string): string;
  unit(code: string): string;
}

const cache = new Map<string, Format>();

export function formatFor(locale: string): Format {
  const cached = cache.get(locale);
  if (cached) return cached;

  const language = locale.slice(0, 2);
  const numbers = new Map<string, Intl.NumberFormat>();
  const numberFormat = (key: string, options: Intl.NumberFormatOptions) => {
    let format = numbers.get(key);
    if (!format) {
      format = new Intl.NumberFormat(locale, options);
      numbers.set(key, format);
    }
    return format;
  };
  const currencyFormat = (currency: string, kind: 'money' | 'price') => {
    const code = /^[A-Z]{3}$/.test(currency) ? currency : 'EUR';
    return numberFormat(`${kind}:${code}`, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
      ...(kind === 'price' ? { maximumFractionDigits: 6 } : {}),
    });
  };
  const value = (text: string) => text as unknown as number; // Intl reads decimal strings exactly.
  const long = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const toDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

  const format: Format = {
    money: (amount, currency) => currencyFormat(currency, 'money').format(value(amount)),
    price: (amount, currency) => currencyFormat(currency, 'price').format(value(amount)),
    number: (text) => numberFormat('number', { maximumFractionDigits: 6 }).format(value(text)),
    percent: (text) => numberFormat('percent', { style: 'unit', unit: 'percent', maximumFractionDigits: 2 }).format(value(text)),
    date: (iso) => long.format(toDate(iso)),
    shortDate: (iso) => short.format(toDate(iso)),
    quantity: (text, unit) => `${format.number(text)} ${unitLabel(unit, language)}`,
    unit: (code) => unitLabel(code, language),
  };
  cache.set(locale, format);
  return format;
}
