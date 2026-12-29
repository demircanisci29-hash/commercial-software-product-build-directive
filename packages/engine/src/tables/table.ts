import { unzipSync } from 'fflate';
import { InvoiceReadError } from '../model.ts';
import { parseXml, child, childrenOf, textAt, type XmlNode } from '../xml.ts';
import { say } from '@obelus/i18n';

/** A spreadsheet as plain text cells. Dates are ISO dates and numbers use a point as decimal separator. */
export interface Sheet {
  name: string;
  rows: string[][];
}

const MAX_ROWS = 200_000;
const MAX_COLUMNS = 200;
const MAX_UNPACKED = 150 * 1024 * 1024;

export function readWorkbook(bytes: Uint8Array): Sheet[] {
  if (bytes.length === 0) throw new InvoiceReadError('empty', say`This file is empty.`);
  const foreign = foreignFile(bytes);
  if (foreign) throw new InvoiceReadError('unsupported', foreign);
  const sheets = bytes[0] === 0x50 && bytes[1] === 0x4b ? readXlsx(bytes) : [{ name: 'CSV', rows: readCsv(decodeText(bytes)) }];
  const filled = sheets.map((s) => ({ ...s, rows: trimRows(s.rows) })).filter((s) => s.rows.length > 0);
  if (filled.length === 0) throw new InvoiceReadError('empty', say`This spreadsheet has no data.`);
  return filled;
}

/** Says what to do with a file that is something else than its name suggests. */
function foreignFile(bytes: Uint8Array): string | null {
  const startsWith = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
  if (startsWith(0xd0, 0xcf, 0x11, 0xe0)) {
    // Excel puts password-protected workbooks into the container of its old format.
    return new TextDecoder('latin1').decode(bytes).includes([...'EncryptedPackage'].join('\0'))
      ? say`This workbook is protected with a password. Save a copy without the password and use that.`
      : say`This is an old Excel file (.xls). Open it in Excel and save it as .xlsx first.`;
  }
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return say`This is a PDF. Tables are read from Excel or CSV files.`;
  const utf16 = startsWith(0xff, 0xfe) || startsWith(0xfe, 0xff);
  if (!utf16 && !startsWith(0x50, 0x4b) && bytes.subarray(0, 4096).includes(0)) return say`This is not an Excel or CSV file.`;
  return null;
}

function trimRows(rows: string[][]): string[][] {
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some((cell) => cell !== ''));
}

// --- CSV -----------------------------------------------------------------------------------------------------------

/** Spreadsheet programs on Windows still save CSV files in the old Western code page. */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function readCsv(source: string): string[][] {
  // Excel writes a hint such as "sep=;" as the first line.
  const hint = /^\uFEFF?sep=(.)\r?\n/i.exec(source);
  const text = hint ? source.slice(hint[0].length) : source;
  const separator = hint?.[1] ?? detectSeparator(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    if (row.length < MAX_COLUMNS) row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
    if (rows.length > MAX_ROWS) throw new InvoiceReadError('too_large', say`This spreadsheet has more than ${MAX_ROWS} rows.`);
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === separator) endCell();
    else if (c === '\n') endRow();
    else if (c === '\r') {
      if (text[i + 1] !== '\n') endRow();
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** The separator that splits the first lines into the same number of columns, and into the most. */
function detectSeparator(text: string): string {
  const lines = text.split(/\r?\n/, 25).filter((l) => l.trim() !== '');
  let best = ',';
  let bestScore = 0;
  for (const separator of [';', '\t', ',', '|']) {
    const counts = lines.map((line) => line.replace(/"[^"]*"/g, '').split(separator).length - 1);
    const typical = [...counts].sort((a, b) => a - b)[Math.floor(counts.length / 2)] ?? 0;
    const agreement = counts.filter((c) => c === typical).length / Math.max(1, counts.length);
    const score = typical * agreement;
    if (score > bestScore) {
      best = separator;
      bestScore = score;
    }
  }
  return best;
}

// --- Excel ---------------------------------------------------------------------------------------------------------

/**
 * An .xlsx file is a ZIP of small XML files. Reading the cell values takes little code, and it avoids a large
 * dependency with a history of security problems.
 */
function readXlsx(bytes: Uint8Array): Sheet[] {
  let total = 0;
  let openDocument = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        openDocument ||= file.name === 'content.xml';
        if (!/^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(file.name)) return false;
        total += file.originalSize;
        if (total > MAX_UNPACKED) throw new InvoiceReadError('too_large', say`This workbook is too large to read.`);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof InvoiceReadError) throw error;
    throw new InvoiceReadError('unsupported', say`This workbook is damaged and could not be opened.`);
  }
  const xml = (name: string): XmlNode | null => {
    const data = files[name];
    return data ? parseXml(new TextDecoder().decode(data)) : null;
  };

  const workbook = xml('xl/workbook.xml');
  if (!workbook) throw new InvoiceReadError('unsupported', openDocument ? say`This is an OpenDocument table (.ods). Save it as .xlsx or CSV first.` : say`This is not an Excel workbook.`);
  const strings = childrenOf(xml('xl/sharedStrings.xml'), 'si').map(richText);
  const dateStyles = readDateStyles(xml('xl/styles.xml'));
  const targets = new Map(childrenOf(xml('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [r.attrs['Id'] ?? '', r.attrs['Target'] ?? '']));
  const epoch1904 = child(workbook, 'workbookPr')?.attrs['date1904'] === '1';

  return childrenOf(child(workbook, 'sheets'), 'sheet').flatMap((sheet) => {
    if (sheet.attrs['state'] === 'hidden' || sheet.attrs['state'] === 'veryHidden') return [];
    const target = (targets.get(sheet.attrs['id'] ?? '') ?? '').replace(/^\/?(xl\/)?/, 'xl/');
    const content = xml(target);
    if (!content) return [];
    return [{ name: sheet.attrs['name'] ?? say`Sheet`, rows: readSheet(content, strings, dateStyles, epoch1904) }];
  });
}

function richText(node: XmlNode): string {
  const direct = childrenOf(node, 't').map((t) => t.text);
  const runs = childrenOf(node, 'r').flatMap((r) => childrenOf(r, 't').map((t) => t.text));
  return [...direct, ...runs].join('');
}

function readDateStyles(styles: XmlNode | null): boolean[] {
  const custom = new Map(
    childrenOf(child(styles, 'numFmts'), 'numFmt').map((f) => [Number(f.attrs['numFmtId']), f.attrs['formatCode'] ?? '']),
  );
  return childrenOf(child(styles, 'cellXfs'), 'xf').map((xf) => {
    const id = Number(xf.attrs['numFmtId'] ?? 0);
    if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return true;
    const format = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[dy]/i.test(format) && !/[#0]/.test(format);
  });
}

function readSheet(sheet: XmlNode, strings: string[], dateStyles: boolean[], epoch1904: boolean): string[][] {
  const rows: string[][] = [];
  for (const row of childrenOf(child(sheet, 'sheetData'), 'row')) {
    const cells: string[] = [];
    for (const cell of childrenOf(row, 'c')) {
      const column = columnIndex(cell.attrs['r'] ?? '') ?? cells.length;
      if (column >= MAX_COLUMNS) continue;
      while (cells.length < column) cells.push('');
      cells[column] = cellText(cell, strings, dateStyles, epoch1904);
    }
    rows.push(cells);
    if (rows.length > MAX_ROWS) throw new InvoiceReadError('too_large', say`This sheet has more than ${MAX_ROWS} rows.`);
  }
  return rows;
}

function columnIndex(reference: string): number | null {
  const letters = /^[A-Z]+/.exec(reference)?.[0];
  if (!letters) return null;
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function cellText(cell: XmlNode, strings: string[], dateStyles: boolean[], epoch1904: boolean): string {
  const type = cell.attrs['t'];
  const value = textAt(cell, 'v') ?? '';
  if (type === 's') return strings[Number(value)] ?? '';
  if (type === 'inlineStr') {
    const inline = child(cell, 'is');
    return inline ? richText(inline) : '';
  }
  if (type === 'e') return '';
  if (type === 'b') return value === '1' ? 'yes' : 'no';
  if (type === 'str' || value === '') return value;
  const number = Number(value);
  if (!Number.isFinite(number)) return value;
  if (dateStyles[Number(cell.attrs['s'] ?? -1)] && number > 0 && number < 2_958_466) return serialDate(number, epoch1904);
  // Excel stores 12.34 as 12.340000000000002. Fifteen digits is what it shows and what was typed.
  return plainNumber(Number(number.toPrecision(15)));
}

function serialDate(serial: number, epoch1904: boolean): string {
  const start = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(start + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}

function plainNumber(value: number): string {
  const text = String(value);
  return /e/i.test(text) ? value.toFixed(12).replace(/\.?0+$/, '') : text;
}
