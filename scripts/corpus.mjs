/**
 * Downloads the complete official e-invoice test suites and reads every file in them.
 * Usage: npm run corpus [folder]   (default: data/corpus, about 220 MB)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { InvoiceReadError, auditSupplier, readInvoices } from '../packages/engine/src/index.ts';

const SOURCES = [
  'itplr-kosit/xrechnung-testsuite',
  'ConnectingEurope/eInvoicing-EN16931',
  'OpenPEPPOL/peppol-bis-invoice-3',
  'ZUGFeRD/corpus',
];
const root = resolve(process.argv[2] ?? 'data/corpus');
mkdirSync(root, { recursive: true });
for (const source of SOURCES) {
  const target = join(root, source.replace('/', '_'));
  if (existsSync(target)) continue;
  console.log(`Downloading ${source}`);
  execFileSync('git', ['clone', '--depth', '1', '--quiet', `https://github.com/${source}.git`, target], { stdio: 'inherit' });
}

const files = [];
const walk = (folder) => {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (name === '.git') continue;
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(xml|pdf)$/i.test(name) && statSync(path).size < 25 * 1024 * 1024) files.push(path);
  }
};
walk(root);

const INVOICE = /<([\w.-]+:)?(Invoice|CreditNote|CrossIndustryInvoice|CrossIndustryDocument|FatturaElettronica)[\s>]/;
const refused = new Map();
const crashed = [];
let read = 0;
let lines = 0;
const doubts = [];
for (const file of files) {
  const data = readFileSync(file);
  const isXml = /\.xml$/i.test(file);
  // Skip rule unit tests and code lists, which are not invoices.
  if (/unit-(UBL|CII)/.test(file) || (isXml && !INVOICE.test(data.toString('latin1', 0, 8000)))) continue;
  try {
    for (const invoice of readInvoices(new Uint8Array(data), file)) {
      read += 1;
      lines += invoice.lines.length;
      const { marks } = auditSupplier({ invoices: [{ id: 'x', invoice }] });
      if (marks.some((m) => m.rule === 'line_math' || m.rule === 'total_math')) doubts.push(relative(root, file));
    }
  } catch (error) {
    if (error instanceof InvoiceReadError) refused.set(error.message, [...(refused.get(error.message) ?? []), relative(root, file)]);
    else crashed.push([relative(root, file), error]);
  }
}

console.log(`\nInvoices read: ${read} with ${lines.toLocaleString('en')} lines`);
console.log(`Files whose own arithmetic is wrong: ${doubts.length}`);
for (const file of doubts) console.log(`  ${file}`);
console.log(`Files refused with an explanation: ${[...refused.values()].flat().length}`);
for (const [message, list] of refused) console.log(`  ${message}\n${list.map((f) => `    ${f}`).join('\n')}`);
console.log(`Crashes: ${crashed.length}`);
for (const [file, error] of crashed) console.log(`  ${file}: ${error.stack}`);
process.exitCode = crashed.length > 0 ? 1 : 0;
