import { isoDate } from '../formats/shared.ts';

export type NumberStyle = 'point' | 'comma';

/**
 * Decides once per column whether "1.234" means one thousand or one point two three four. A single cell cannot tell,
 * but the whole column usually can.
 */
export function numberStyle(cells: string[]): NumberStyle {
  let point = 0;
  let comma = 0;
  for (const cell of cells) {
    const text = strip(cell);
    const lastPoint = text.lastIndexOf('.');
    const lastComma = text.lastIndexOf(',');
    if (lastPoint !== -1 && lastComma !== -1) {
      if (lastPoint > lastComma) point += 3;
      else comma += 3;
    } else if (lastComma !== -1) {
      const decimals = text.length - lastComma - 1;
      if ((text.match(/,/g)?.length ?? 0) > 1) point += 3;
      else if (decimals === 3 && !/^-?0,/.test(text)) point += 0.4;
      else comma += 2;
    } else if (lastPoint !== -1) {
      const decimals = text.length - lastPoint - 1;
      if ((text.match(/\./g)?.length ?? 0) > 1) comma += 3;
      else if (decimals === 3 && !/^-?0\./.test(text)) comma += 0.4;
      else point += 2;
    }
  }
  return comma > point ? 'comma' : 'point';
}

function strip(cell: string): string {
  return cell.replace(/[^\d.,-]/g, '');
}

/** Turns "€ 1.234,50" into "1234.50". Returns null when there is no number in the cell. */
export function parseNumber(cell: string, style: NumberStyle): string | null {
  const text = cell.replace(/[\s\u00a0\u202f']/g, '').replace(/[^\d.,+-]/g, '');
  if (!/\d/.test(text)) return null;
  const plain = style === 'comma' ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  const negative = plain.startsWith('-') || plain.endsWith('-') || /^\(.*\)$/.test(cell.trim());
  const digits = plain.replace(/[+-]/g, '');
  if (!/^\d*\.?\d*$/.test(digits) || digits === '.') return null;
  const normal = digits.replace(/^\./, '0.').replace(/\.$/, '').replace(/^0+(?=\d)/, '');
  return `${negative && !/^0*\.?0*$/.test(normal) ? '-' : ''}${normal}`;
}

/** Reads 2026-03-01, 01.03.2026, 1/3/2026 and 01-03-26. Day first, as everywhere in Europe. */
export function parseDate(cell: string): string | null {
  const text = cell.trim();
  const iso = isoDate(text);
  if (iso) return iso;
  const match = /^(\d{1,2})[./\- ](\d{1,2})[./\- ](\d{2}|\d{4})(?:\s|$)/.exec(text);
  if (!match) return null;
  let [, day, month, year] = match as unknown as [string, string, string, string];
  if (Number(month) > 12 && Number(day) <= 12) [day, month] = [month, day];
  if (year.length === 2) year = `20${year}`;
  return isoDate(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
}
