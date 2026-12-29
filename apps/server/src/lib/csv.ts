/**
 * Writes CSV that is safe to open in a spreadsheet. Text from invoices could start with "=", which Excel would run as
 * a formula, so such cells get a leading apostrophe.
 */
export function toCsv(headings: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null): string => {
    if (value === null) return '';
    if (typeof value === 'number') return String(value);
    const isNumber = /^-?\d+(\.\d+)?$/.test(value);
    const safe = !isNumber && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  // The byte order mark tells Excel that the file is UTF-8.
  return `\uFEFF${[headings, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
