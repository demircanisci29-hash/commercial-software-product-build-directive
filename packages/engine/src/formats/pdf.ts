import { Inflate } from 'fflate';
import { InvoiceReadError } from '../model.ts';
import { say } from '@obelus/i18n';

/**
 * Finds the invoice XML inside a hybrid PDF (ZUGFeRD, Factur-X, XRechnung in PDF).
 *
 * PDF attachments are ordinary stream objects, so there is no need for a full PDF library: walk through the streams,
 * unpack the ones that can be attachments, and keep those that contain an invoice.
 */

const MAX_XML_BYTES = 30 * 1024 * 1024;
const INVOICE_ROOT = /<(?:[A-Za-z_][\w.-]*:)?(?:CrossIndustryInvoice|CrossIndustryDocument|Invoice|CreditNote|FatturaElettronica)[\s>]/;

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const STREAM = ascii('stream');
const END_STREAM = ascii('endstream');
const latin1 = new TextDecoder('latin1');

function indexOf(bytes: Uint8Array, pattern: Uint8Array, from: number, to = bytes.length): number {
  const first = pattern[0] as number;
  let i = bytes.indexOf(first, from);
  while (i !== -1 && i <= to - pattern.length) {
    let j = 1;
    while (j < pattern.length && bytes[i + j] === pattern[j]) j += 1;
    if (j === pattern.length) return i;
    i = bytes.indexOf(first, i + 1);
  }
  return -1;
}

export function isPdf(bytes: Uint8Array): boolean {
  // Some systems put a few bytes in front of the header, which readers accept.
  return latin1.decode(bytes.subarray(0, 1024)).includes('%PDF-');
}

export function extractPdfInvoice(bytes: Uint8Array): Uint8Array {
  const attachments: Uint8Array[] = [];
  const others: { start: number; end: number; dictionary: string }[] = [];
  let position = 0;

  while (position < bytes.length) {
    const keyword = indexOf(bytes, STREAM, position);
    if (keyword === -1) break;
    // Skip the "stream" inside "endstream".
    if (keyword >= 3 && bytes[keyword - 3] === 0x65 && bytes[keyword - 2] === 0x6e && bytes[keyword - 1] === 0x64) {
      position = keyword + STREAM.length;
      continue;
    }
    let start = keyword + STREAM.length;
    if (bytes[start] === 0x0d) start += 1;
    if (bytes[start] === 0x0a) start += 1;
    const dictionary = readDictionary(bytes, keyword);
    const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dictionary)?.[1];
    let end = length ? start + Number(length) : -1;
    // Trust the length only when the stream really ends there.
    if (end === -1 || end > bytes.length || indexOf(bytes, END_STREAM, end, Math.min(end + 24, bytes.length)) === -1) {
      end = indexOf(bytes, END_STREAM, start);
      if (end === -1) end = bytes.length;
    }
    if (/\/Type\s*\/EmbeddedFile/.test(dictionary)) {
      const content = unpack(bytes.subarray(start, end), dictionary);
      if (content && looksLikeInvoice(content)) attachments.push(content);
    } else if (!/\/(Image|FontFile|ObjStm|XRef|Form|ICCBased|Type1C|CIDFontType0C|OpenType)\b/.test(dictionary)) {
      others.push({ start, end, dictionary });
    }
    position = Math.max(end, start) + 1;
  }

  // Some writers leave out the type, so look at the remaining streams before giving up.
  if (attachments.length === 0) {
    for (const other of others) {
      const content = unpack(bytes.subarray(other.start, other.end), other.dictionary);
      if (content && looksLikeInvoice(content)) {
        attachments.push(content);
        break;
      }
    }
  }

  const found = attachments[0];
  if (found) return found;
  if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(latin1.decode(bytes.subarray(Math.max(0, bytes.length - 4096))))) {
    throw new InvoiceReadError('pdf_encrypted', say`This PDF is encrypted, so the invoice data inside it cannot be read.`);
  }
  throw new InvoiceReadError(
    'pdf_without_data',
    say`This PDF is a picture of an invoice without the data behind it. Ask the supplier for an e-invoice, or import the lines from a spreadsheet.`,
  );
}

/** The dictionary sits right before the stream keyword. Its nesting is shallow, so matching brackets is enough. */
function readDictionary(bytes: Uint8Array, keyword: number): string {
  const text = latin1.decode(bytes.subarray(Math.max(0, keyword - 4096), keyword));
  const close = text.lastIndexOf('>>');
  if (close === -1) return '';
  let depth = 0;
  for (let i = close; i >= 1; i -= 1) {
    if (text[i] === '>' && text[i + 1] === '>') {
      depth += 1;
      i -= 1;
    } else if (text[i - 1] === '<' && text[i] === '<') {
      depth -= 1;
      i -= 1;
      if (depth <= 0) return text.slice(i, close + 2);
    }
  }
  return text.slice(-1024);
}

function unpack(data: Uint8Array, dictionary: string): Uint8Array | null {
  const filters = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dictionary)?.[1] ?? '';
  const names = [...filters.matchAll(/\/(\w+)/g)].map((m) => m[1]);
  let current = data;
  for (const name of names) {
    if (name === 'FlateDecode' || name === 'Fl') {
      const inflated = inflateZlib(current);
      if (!inflated) return null;
      current = inflated;
    } else if (name === 'ASCIIHexDecode' || name === 'AHx') {
      current = decodeHex(current);
    } else {
      return null;
    }
  }
  return current;
}

/** Inflates in steps so that a small file cannot expand without limit. */
function inflateZlib(data: Uint8Array): Uint8Array | null {
  if (data.length < 3) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  const inflater = new Inflate((chunk) => {
    size += chunk.length;
    if (size <= MAX_XML_BYTES) parts.push(chunk);
  });
  const STEP = 32_768;
  try {
    // The first two bytes are the zlib header.
    // oxlint-disable-next-line no-unmodified-loop-condition -- the callback above adds to it
    for (let i = 2; i < data.length && size <= MAX_XML_BYTES; i += STEP) inflater.push(data.subarray(i, i + STEP), i + STEP >= data.length);
  } catch {
    // A damaged tail (often a missing checksum) is fine as long as the content came out.
    if (size === 0) return null;
  }
  if (size > MAX_XML_BYTES) return null;
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function decodeHex(data: Uint8Array): Uint8Array {
  const text = latin1.decode(data).replace(/[^0-9A-Fa-f]/g, '');
  const result = new Uint8Array(text.length >> 1);
  for (let i = 0; i < result.length; i += 1) result[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return result;
}

function looksLikeInvoice(content: Uint8Array): boolean {
  if (content.length < 100) return false;
  const utf16 = (content[0] === 0xff && content[1] === 0xfe) || (content[0] === 0xfe && content[1] === 0xff);
  const head = utf16
    ? new TextDecoder(content[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(content.subarray(0, 16_384))
    : latin1.decode(content.subarray(0, 8192));
  return INVOICE_ROOT.test(head);
}
