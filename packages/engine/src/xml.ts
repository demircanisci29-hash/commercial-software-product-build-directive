import { SaxesParser } from 'saxes';
import { InvoiceReadError } from './model.ts';
import { say } from '@obelus/i18n';

export interface XmlNode {
  /** Local name, without the namespace prefix. */
  name: string;
  ns: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const MAX_DEPTH = 64;
const MAX_NODES = 6_000_000;

/**
 * Parses XML into a small tree. Document type declarations are refused outright, which removes external entity
 * attacks and entity expansion attacks. Invoices never need them.
 */
export function parseXml(source: string): XmlNode {
  const parser = new SaxesParser({ xmlns: true });
  let root: XmlNode | null = null;
  let failure: Error | null = null;
  let count = 0;
  const stack: XmlNode[] = [];

  parser.on('error', (error) => {
    failure ??= new InvoiceReadError('not_xml', say`This file is not valid XML (${error.message.replace(/^undefined:/, 'line ')}).`);
  });
  parser.on('doctype', () => {
    failure ??= new InvoiceReadError(
      'unsafe_xml',
      say`This file contains a document type declaration. Invoices never need one, so it was refused for safety.`,
    );
  });
  parser.on('opentag', (tag) => {
    if (failure) return;
    count += 1;
    if (stack.length >= MAX_DEPTH || count > MAX_NODES) {
      failure = new InvoiceReadError('unsafe_xml', say`This file is nested too deeply or has too many elements to be an invoice.`);
      return;
    }
    const attrs: Record<string, string> = {};
    for (const key in tag.attributes) {
      const attribute = tag.attributes[key] as { local: string; value: string; prefix: string };
      if (attribute.prefix !== 'xmlns' && key !== 'xmlns') attrs[attribute.local] = attribute.value;
    }
    const node: XmlNode = { name: tag.local, ns: tag.uri, attrs, children: [], text: '' };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else root = node;
    stack.push(node);
  });
  const addText = (text: string) => {
    const node = stack[stack.length - 1];
    if (node && !failure) node.text += text;
  };
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.on('closetag', () => {
    stack.pop();
  });

  // Feeding the parser in chunks lets a dangerous file fail early instead of after it was read in full.
  const CHUNK = 65_536;
  try {
    // oxlint-disable-next-line no-unmodified-loop-condition -- the handlers above set it
    for (let i = 0; i < source.length && !failure; i += CHUNK) parser.write(source.slice(i, i + CHUNK));
    if (!failure) parser.close();
  } catch (error) {
    failure ??= new InvoiceReadError('not_xml', say`This file is not valid XML (${(error as Error).message}).`);
  }
  if (failure) throw failure as Error;
  if (!root) throw new InvoiceReadError('not_xml', say`This file has no XML content.`);
  return root;
}

/** First child with one of the given local names, tried in order. */
export function child(node: XmlNode | null | undefined, ...names: string[]): XmlNode | null {
  if (!node) return null;
  for (const name of names) for (const c of node.children) if (c.name === name) return c;
  return null;
}

export function childrenOf(node: XmlNode | null | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** Walks a path such as "Party/PostalAddress/Country". */
export function at(node: XmlNode | null | undefined, path: string): XmlNode | null {
  let current: XmlNode | null = node ?? null;
  for (const step of path.split('/')) {
    current = child(current, step);
    if (!current) return null;
  }
  return current;
}

/** Trimmed text at a path, or null when missing or blank. */
export function textAt(node: XmlNode | null | undefined, path: string): string | null {
  return clean(at(node, path)?.text);
}

export function clean(text: string | null | undefined): string | null {
  if (!text) return null;
  const result = text.replace(/\s+/g, ' ').trim();
  return result === '' ? null : result;
}

export function findFirst(node: XmlNode, names: ReadonlySet<string>, depth = 6): XmlNode | null {
  if (names.has(node.name)) return node;
  if (depth === 0) return null;
  for (const c of node.children) {
    const hit = findFirst(c, names, depth - 1);
    if (hit) return hit;
  }
  return null;
}

/** Decodes bytes using the byte order mark or the encoding named in the XML declaration. */
export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const declared = /^\s*<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1]?.toLowerCase();
  if (declared && declared !== 'utf-8' && declared !== 'utf8') {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      // An encoding name we do not know: fall through and read it as UTF-8.
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}
