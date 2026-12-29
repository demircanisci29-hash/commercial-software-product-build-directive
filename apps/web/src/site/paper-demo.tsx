import { FileArrowUp } from '@phosphor-icons/react/dist/csr/FileArrowUp';
import { useMemo, useState, type DragEvent } from 'react';
import { InvoiceReadError, auditSupplier, dataFirst, dataNameOf, fileKind, invoiceNumberKey, readInvoices, unpackArchive, type Invoice } from '@obelus/engine';
import type { SupplierKey } from '@obelus/samples';
import { Working, explanationOf } from '../app/components/marks.tsx';
import { Paper } from '../app/components/paper.tsx';
import { Sign } from '../app/components/sign.tsx';
import { plural } from '../app/format.ts';
import { sampleAudit, toRows, type Checked } from './sample.ts';
import { counted, say } from '@obelus/i18n';

const SAMPLES: { key: SupplierKey; label: string; pick: (c: Checked) => boolean }[] = [
  { key: 'mill', label: say`Flour`, pick: (c) => c.marks.length > 1 },
  { key: 'dairy', label: say`Milk and cream`, pick: (c) => c.marks.some((m) => m.rule === 'pack_shrink') },
  { key: 'packaging', label: say`Boxes`, pick: (c) => c.marks.some((m) => m.rule === 'duplicate_invoice') },
];

export function PaperDemo() {
  const [sample, setSample] = useState<SupplierKey | null>('mill');
  const [own, setOwn] = useState<Checked[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const shown = useMemo(() => {
    if (sample) {
      const { checked } = sampleAudit(sample);
      return checked.find(SAMPLES.find((s) => s.key === sample)?.pick ?? (() => false)) ?? checked[0];
    }
    return own.find((c) => c.id === chosen) ?? own[0];
  }, [sample, own, chosen]);

  const read = async (files: File[]) => {
    const invoices: { id: string; invoice: Invoice }[] = [];
    const problems: string[] = [];
    const names = new Set<string>();
    const known = new Set<string>();
    const attempt = (name: string, work: () => void) => {
      try {
        work();
      } catch (error) {
        // The picture of an invoice whose data was read is no problem.
        if (error instanceof InvoiceReadError && error.code === 'pdf_without_data' && names.has(dataNameOf(name).toLowerCase())) return;
        problems.push(`${name}: ${error instanceof InvoiceReadError ? error.message : say`This file could not be read.`}`);
      }
    };
    const add = (name: string, bytes: Uint8Array) =>
      attempt(name, () => {
        for (const invoice of readInvoices(bytes, name)) {
          names.add(name.toLowerCase());
          // The same invoice as XML and as PDF is one invoice.
          const key = [invoice.seller.vatId ?? invoice.seller.name, invoiceNumberKey(invoice.number), invoice.issueDate, invoice.totals.payable].join('|');
          if (!known.has(key)) invoices.push({ id: `${name}-${invoices.length}`, invoice });
          known.add(key);
        }
      });
    for (const file of dataFirst(files)) {
      const bytes = await file.arrayBuffer().then((content) => new Uint8Array(content), () => null);
      if (!bytes) problems.push(`${file.name}: ${say`This file could not be read.`}`);
      else if (fileKind(bytes, file.name) === 'zip') attempt(file.name, () => [...unpackArchive(bytes)].forEach((part) => add(part.name, part.bytes)));
      else add(file.name, bytes);
    }
    setProblem(problems[0] ?? null);
    if (invoices.length === 0) return;
    const bySupplier = new Map<string, typeof invoices>();
    for (const entry of invoices) {
      const key = entry.invoice.seller.vatId ?? entry.invoice.seller.name;
      bySupplier.set(key, [...(bySupplier.get(key) ?? []), entry]);
    }
    const checked = [...bySupplier.values()].flatMap((list) => toRows(auditSupplier({ invoices: list }), list)).sort((a, b) => b.marks.length - a.marks.length);
    setOwn(checked);
    setSample(null);
    setChosen(checked[0]?.id ?? null);
    setActive(null);
  };

  if (!shown) return null;
  const mark = shown.marks.find((m) => m.id === active) ?? shown.marks.find((m) => m.weight === 'claim') ?? shown.marks[0];
  const total = own.reduce((n, c) => n + c.marks.length, 0);
  return (
    <div
      className={`demo ${over ? 'over' : ''}`}
      onDragEnter={() => setOver(true)}
      onDragOver={(event: DragEvent) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void read([...event.dataTransfer.files]);
      }}
    >
      <div className="demo-bar">
        <div className="segments" role="group" aria-label={say`Choose an invoice`}>
          {SAMPLES.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={sample === s.key}
              onClick={() => {
                setSample(s.key);
                setActive(null);
                setProblem(null);
              }}
            >
              {s.label}
            </button>
          ))}
          {own.length > 0 ? (
            <button type="button" aria-pressed={sample === null} onClick={() => setSample(null)}>
              {say`Yours`}
            </button>
          ) : null}
        </div>
        <label className="btn btn-small own-file">
          <FileArrowUp size={17} />
          {say`Check one of yours`}
          <input
            type="file"
            multiple
            accept=".xml,.pdf,.zip,.p7m"
            onChange={(event) => {
              void read([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      {problem ? (
        <p className="demo-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {sample === null && own.length > 1 ? (
        <select className="input" aria-label={say`Your invoices`} value={shown.id} onChange={(e) => { setChosen(e.target.value); setActive(null); }}>
          {own.map((c) => (
            <option key={c.id} value={c.id}>
              {c.invoice.seller.name}, {c.invoice.number}
              {c.marks.length > 0 ? ` (${plural(c.marks.length, 'mark')})` : ''}
            </option>
          ))}
        </select>
      ) : null}
      <div className="demo-paper" key={shown.id}>
        <Paper invoice={shown.invoice} marks={shown.marks} active={mark?.id ?? null} onSelect={setActive} />
      </div>
      {mark ? (
        <section className="demo-note" aria-live="polite">
          <header>
            <Sign weight={mark.weight} />
            <h2>{explanationOf(mark).title}</h2>
          </header>
          <Working mark={mark} />
        </section>
      ) : (
        <section className="demo-note">
          <h2>{say`This invoice adds up`}</h2>
          <p>
            {say`${counted(shown.invoice.lines.length, 'line')}, the totals, the VAT and the bank account were checked. To check the prices too, Obelus needs a price list or earlier invoices from ${shown.invoice.seller.name}.`}
          </p>
        </section>
      )}
      <p className="demo-caption">
        {sample
          ? say`A made-up invoice, but a real check: it runs in your browser as you read this.`
          : say`${counted(own.length, 'invoice')} read, ${counted(total, 'mark')} found. Your files stayed on this computer.`}
      </p>
    </div>
  );
}
