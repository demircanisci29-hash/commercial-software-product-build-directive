import { locale } from './index.ts';

const separators = new Map<string, { group: string; decimal: string }>();
function separatorsOf(where: string): { group: string; decimal: string } {
  let found = separators.get(where);
  if (!found) {
    const parts = new Intl.NumberFormat(where).formatToParts(1_234_567.8);
    const of = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    separators.set(where, (found = { group: of('group'), decimal: of('decimal') }));
  }
  return found;
}

/**
 * Reads a number the way people type it, and returns it as a program writes it: "1.234,50" in German and "1,234.50" in
 * English both give "1234.50". Null when it is not a number.
 *
 * A single point or comma is the decimal one, unless it stands exactly where this language separates thousands. So
 * "1.234" is one thousand two hundred and thirty-four in German, but "0.234" and "11.5" keep their decimals.
 */
export function readNumber(text: string): string | null {
  const { group } = separatorsOf(locale());
  const plain = text.replace(/[\s\u00a0\u202f'’]/g, '');
  if (!/\d/.test(plain)) return null;
  const grouped = /^[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*(?:(?!\1)[.,]\d*)?$/.exec(plain);
  if (grouped) {
    const [, mark = ''] = grouped;
    const hasDecimals = plain.includes(mark === '.' ? ',' : '.');
    // Several groups, or both marks, can only be read in one way. One group alone depends on the language.
    if (hasDecimals || plain.split(mark).length > 2 || mark === group) return tidy(plain.replaceAll(mark, '').replace(',', '.'));
  }
  return /^\d*[.,]?\d*$/.test(plain) ? tidy(plain.replace(',', '.')) : null;
}

const tidy = (value: string): string => (value.startsWith('.') ? `0${value}` : value).replace(/\.$/, '');

/** The other way round, for a field that already holds a number: "1234.5" becomes "1234,5" in German. */
export const editable = (value: string): string => (/^\d+\.\d+$/.test(value) ? value.replace('.', separatorsOf(locale()).decimal) : value);
