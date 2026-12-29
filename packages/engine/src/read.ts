import { unzipSync, type UnzipFileInfo } from 'fflate';
import { InvoiceReadError, type Invoice } from './model.ts';
import { decodeXmlBytes, findFirst, parseXml } from './xml.ts';
import { readUbl } from './formats/ubl.ts';
import { readCii } from './formats/cii.ts';
import { readFatturaPa } from './formats/fatturapa.ts';
import { extractPdfInvoice, isPdf } from './formats/pdf.ts';
import { dataFirst, isPdfName } from './pictures.ts';
import { say } from '@obelus/i18n';

export type FileKind = 'xml' | 'pdf' | 'zip' | 'xlsx' | 'csv' | 'signed' | 'unknown';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_ARCHIVE_BYTES = 400 * 1024 * 1024;
const PORTION_BYTES = 32 * 1024 * 1024;

const latin1 = new TextDecoder('latin1');

export function fileKind(bytes: Uint8Array, filename = ''): FileKind {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? '';
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    if (['xlsx', 'xlsm', 'xltx'].includes(extension)) return 'xlsx';
    return latin1.decode(bytes.subarray(0, 4096)).includes('[Content_Types].xml') || latin1.decode(bytes.subarray(-4096)).includes('xl/workbook.xml')
      ? 'xlsx'
      : 'zip';
  }
  if (isPdf(bytes)) return 'pdf';
  if (extension === 'p7m') return 'signed';
  const head = decodeXmlBytes(bytes.subarray(0, 400)).trimStart();
  if (head.startsWith('<')) return 'xml';
  if (['csv', 'tsv', 'txt'].includes(extension)) return 'csv';
  return 'unknown';
}

const UBL_ROOTS = new Set(['Invoice', 'CreditNote']);
const ALL_ROOTS = new Set(['Invoice', 'CreditNote', 'CrossIndustryInvoice', 'CrossIndustryDocument', 'FatturaElettronica']);

/** Reads every invoice in an XML or PDF file. Throws InvoiceReadError with a message meant for the user. */
export function readInvoices(bytes: Uint8Array, filename = ''): Invoice[] {
  if (bytes.length === 0) throw new InvoiceReadError('empty', say`This file is empty.`);
  if (bytes.length > MAX_FILE_BYTES) throw new InvoiceReadError('too_large', say`This file is larger than 25 MB.`);

  switch (fileKind(bytes, filename)) {
    case 'pdf':
      return readXmlInvoices(decodeXmlBytes(extractPdfInvoice(bytes)));
    case 'xml':
      return readXmlInvoices(decodeXmlBytes(bytes));
    case 'signed':
      return readXmlInvoices(unwrapSigned(bytes));
    case 'zip':
      throw new InvoiceReadError('unsupported', say`This is an archive. Unpack it first.`);
    case 'xlsx':
    case 'csv':
      throw new InvoiceReadError('table_columns', say`This is a spreadsheet. Import it on its own, so that you can say what each column holds.`);
    default:
      throw new InvoiceReadError('unsupported', say`This is not an e-invoice. Obelus reads XML invoices and PDF files with invoice data inside.`);
  }
}

export function readXmlInvoices(xml: string): Invoice[] {
  const document = parseXml(xml);
  // Peppol exports may wrap the invoice in an envelope.
  const root = ALL_ROOTS.has(document.name) ? document : findFirst(document, ALL_ROOTS);
  if (!root) {
    throw new InvoiceReadError('not_invoice', say`This XML file is not an invoice we know (it starts with "${document.name}").`);
  }
  if (UBL_ROOTS.has(root.name)) {
    if (!root.ns.includes('ubl:schema:xsd')) {
      throw new InvoiceReadError('not_invoice', say`This XML file is called an invoice but does not follow the UBL standard.`);
    }
    return [readUbl(root)];
  }
  if (root.name === 'FatturaElettronica') {
    const invoices = readFatturaPa(root);
    if (invoices.length === 0) throw new InvoiceReadError('not_invoice', say`This FatturaPA file contains no invoice.`);
    return invoices;
  }
  return [readCii(root)];
}

/** Italian invoices often travel as signed .p7m files. The XML sits inside in plain sight. */
function unwrapSigned(bytes: Uint8Array): string {
  const text = latin1.decode(bytes);
  const start = text.search(/<(?:\?xml|[\w.-]*:?FatturaElettronica[\s>])/);
  const end = /<\/[\w.-]*:?FatturaElettronica>/.exec(text);
  if (start === -1 || !end) {
    throw new InvoiceReadError('unsupported', say`This signed file could not be opened. Save the invoice as XML and try again.`);
  }
  return decodeXmlBytes(bytes.subarray(start, end.index + end[0].length));
}

export interface ArchiveEntry {
  name: string;
  bytes: Uint8Array;
  /** The file is over the limit, so it was not unpacked. */
  tooLarge?: boolean;
}

/**
 * Unpacks a ZIP in portions, so that neither thousands of invoices nor a trick in the file can fill the memory. An
 * archive that breaks a limit is refused before the first file is unpacked.
 */
export function unpackArchive(bytes: Uint8Array): Iterable<ArchiveEntry> {
  const entries: { name: string; size: number }[] = [];
  const tooLarge: ArchiveEntry[] = [];
  let count = 0;
  let total = 0;
  // The first pass only reads the table of contents.
  unzip(bytes, (file) => {
    const base = baseName(file.name);
    if (base === '' || base.startsWith('.') || file.name.startsWith('__MACOSX/')) return false;
    if (!/\.(xml|pdf|p7m|zip)$/i.test(base)) return false;
    count += 1;
    if (count > MAX_ARCHIVE_ENTRIES) throw new InvoiceReadError('zip_unsafe', say`This archive has more than ${MAX_ARCHIVE_ENTRIES} files. Split it up.`);
    if (file.originalSize > MAX_FILE_BYTES) {
      tooLarge.push({ name: base, bytes: new Uint8Array(), tooLarge: true });
      return false;
    }
    total += file.originalSize;
    if (total > MAX_ARCHIVE_BYTES) throw new InvoiceReadError('zip_unsafe', say`This archive unpacks to more than 400 MB. Split it up.`);
    entries.push({ name: file.name, size: file.originalSize });
    return false;
  });
  const portions: Set<string>[] = [];
  let inPortion = 0;
  let pictures = false;
  for (const { name, size } of dataFirst(entries)) {
    if (portions.length === 0 || inPortion + size > PORTION_BYTES || pictures !== isPdfName(name)) {
      portions.push(new Set());
      inPortion = 0;
      pictures = isPdfName(name);
    }
    inPortion += size;
    portions[portions.length - 1]?.add(name);
  }
  return (function* () {
    for (const names of portions) {
      for (const [path, content] of Object.entries(unzip(bytes, (file) => names.has(file.name)))) yield { name: baseName(path), bytes: content };
    }
    yield* tooLarge;
  })();
}

/** Some Windows programs write backslashes into archives, although the format asks for slashes. */
const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? '';

function unzip(bytes: Uint8Array, filter: (file: UnzipFileInfo) => boolean): Record<string, Uint8Array> {
  try {
    return unzipSync(bytes, { filter });
  } catch (error) {
    if (error instanceof InvoiceReadError) throw error;
    throw new InvoiceReadError('unsupported', say`This archive is damaged and could not be opened.`);
  }
}
