import { NO_TERMS, PRICE_LIST_FIELDS, auditSupplier, guessColumns, readPriceList, readWorkbook, readXmlInvoices, toE4, type AgreedPrice, type AuditOutput, type Invoice, type SupplierTerms } from '@obelus/engine';
import { sampleSet, type SampleFile, type SupplierKey } from '@obelus/samples';
import type { MarkRow } from '@obelus/shared';
import { localToday } from '../app/format.ts';

/*
  Nothing on this page is a picture of the product. The files are real e-invoices, and they are read and checked right
  here by the same code that runs in the app. Files a visitor drops in are handled the same way and never leave the
  browser.
*/

export interface Checked {
  id: string;
  invoice: Invoice;
  marks: MarkRow[];
}

export const toRows = (output: AuditOutput, invoices: { id: string; invoice: Invoice }[]): Checked[] =>
  invoices.map(({ id, invoice }) => ({
    id,
    invoice,
    marks: output.marks
      .filter((m) => m.invoiceId === id)
      .map((m) => {
        const line = m.line === null ? undefined : invoice.lines[m.line];
        return {
          ...m,
          id: m.key,
          status: 'open',
          impactE4: toE4(m.impact),
          itemName: line?.name ?? null,
          itemCode: line?.sellerCode ?? null,
          supplier: { id: '', name: invoice.seller.name },
          invoice: { id, number: invoice.number, date: invoice.issueDate },
          claim: null,
          note: null,
          decidedBy: null,
          decidedAt: null,
        };
      }),
  }));

export const today = localToday();
export const set = sampleSet(today);

const filesOf = (key: SupplierKey) => set.files.filter((file) => file.supplier === key);
const invoicesRead = new Map<string, Invoice>();
function read(file: SampleFile): Invoice {
  const invoice = invoicesRead.get(file.name) ?? (readXmlInvoices(file.xml)[0] as Invoice);
  invoicesRead.set(file.name, invoice);
  return invoice;
}

type Audit = { checked: Checked[]; output: AuditOutput };
const audits = new Map<SupplierKey, Audit>();
export function sampleAudit(key: SupplierKey): Audit {
  const audit = audits.get(key) ?? check(key);
  audits.set(key, audit);
  return audit;
}

/** Reads and checks a sample in small steps, so that a slow phone can scroll and answer taps in between. */
export async function prepareSample(key: SupplierKey): Promise<void> {
  const pause = () => new Promise((resolve) => setTimeout(resolve));
  for (const [i, file] of filesOf(key).entries()) {
    read(file);
    if (i % 3 === 0) await pause();
  }
  sampleAudit(key);
  await pause();
}

function check(key: SupplierKey): Audit {
  const invoices = filesOf(key).map((file) => ({ id: file.name, invoice: read(file) }));
  let agreed: AgreedPrice[] = [];
  let terms: SupplierTerms = NO_TERMS;
  if (key === 'mill') {
    const rows = readWorkbook(new TextEncoder().encode(set.priceList.csv))[0]?.rows ?? [];
    const guess = guessColumns(rows, PRICE_LIST_FIELDS);
    agreed = readPriceList(rows, guess.header, guess.columns).entries.map((e, i) => ({ ...e, id: String(i), currency: 'EUR', validFrom: set.priceList.validFrom, validTo: null, source: set.priceList.name }));
    terms = { ...NO_TERMS, paymentDays: 30 };
  }
  const output = auditSupplier({ invoices, agreed, terms });
  return { checked: toRows(output, invoices), output };
}
