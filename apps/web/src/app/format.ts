import { formatFor, fromE4, type Format } from '@obelus/engine';
import { count, locale, say } from '@obelus/i18n';

export { count, plural } from '@obelus/i18n';

/** Numbers and dates the way people write them in the chosen language: €1,234.50 or 1.234,50 €. */
export const f: Format = {
  money: (amount, currency) => formatFor(locale()).money(amount, currency),
  price: (amount, currency) => formatFor(locale()).price(amount, currency),
  number: (value) => formatFor(locale()).number(value),
  percent: (value) => formatFor(locale()).percent(value),
  date: (iso) => formatFor(locale()).date(iso),
  shortDate: (iso) => formatFor(locale()).shortDate(iso),
  quantity: (value, unit) => formatFor(locale()).quantity(value, unit),
  unit: (code) => formatFor(locale()).unit(code),
};

export const money = (e4: number, currency: string): string => f.money(fromE4(e4).toFixed(2), currency);

/** Whole amounts for places where cents are noise. */
export const roundMoney = (e4: number, currency: string): string =>
  new Intl.NumberFormat(locale(), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(e4 / 10_000);

export const change = (percent: number): string => `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${f.percent(Math.abs(percent).toFixed(1))}`;

/** "5 minutes ago", "yesterday", then a date. */
export function ago(iso: string): string {
  const relative = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  if (seconds < 60) return say`just now`;
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), 'minute');
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), 'hour');
  if (seconds < 7 * 86_400) return relative.format(-Math.floor(seconds / 86_400), 'day');
  return f.shortDate(iso);
}

export const clock = (iso: string): string => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

/** Today in the user's own time zone, as an ISO date. */
export function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const fileSize = (bytes: number): string => (bytes < 1024 * 1024 ? `${count(Math.max(1, Math.round(bytes / 1024)))} KB` : `${count(Math.round(bytes / 1024 / 102.4) / 10)} MB`);
