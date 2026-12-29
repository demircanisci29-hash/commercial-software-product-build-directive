import { FileXls } from '@phosphor-icons/react/dist/csr/FileXls';
import { useState } from 'react';
import { PRICE_LIST_FIELDS, type PriceChange } from '@obelus/engine';
import type { PriceListPreview, SupplierDetail } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, Checkbox, Dialog, Field, FormProblem, Notice, useToast } from '../components/ui.tsx';
import { TableMapping, type Choice } from '../components/table-mapping.tsx';
import { change, f, localToday } from '../format.ts';
import { asFailure, useChange, useNewest } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { FileDrop } from './import.tsx';
import { counted, say } from '@obelus/i18n';

/** Reads a supplier's price list, shows what would change, and saves it from a chosen day. */
export function PriceListImport({ supplier, onClose }: { supplier: SupplierDetail; onClose: () => void }) {
  const { ws } = useCompany();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  // Kept here, so that the table stays on screen while a changed choice is being read.
  const [data, setData] = useState<PriceListPreview | null>(null);
  const [form, setForm] = useState({ name: '', validFrom: supplier.priceLists.length === 0 ? (supplier.firstInvoice ?? localToday()) : localToday(), mode: 'replace' as 'replace' | 'update' });
  const base = `/w/${ws}/suppliers/${supplier.id}/price-lists`;

  const preview = useNewest(
    ({ file: source, choice }: { file: File; choice: Partial<Choice> }) => api.upload<PriceListPreview>(`${base}/preview`, [source], choice),
    (next, { choice }) => {
      setData(next);
      if (Object.keys(choice).length === 0) setForm((old) => ({ ...old, name: next.suggestedName }));
    },
  );
  const save = useChange(
    ws,
    (chosen: PriceListPreview) => api.upload<{ prices: number }>(base, [file as File], { sheet: chosen.sheet, header: chosen.header, columns: chosen.columns, currency: chosen.currency, ...form }),
    {
      done: ({ prices }) => {
        toast(say`${counted(prices, 'price')} agreed. All invoices since ${f.date(form.validFrom)} were checked again.`);
        onClose();
      },
    },
  );
  const choose = (source: File | undefined) => {
    if (!source) return;
    setFile(source);
    preview.mutate({ file: source, choice: {} });
  };

  const refused = preview.error;
  const problems = save.error ? asFailure(save.error).fields : {};
  return (
    <Dialog title={say`Price list of ${supplier.name}`} onClose={onClose} wide>
      {!data ? (
        <>
          <p>{say`An Excel or CSV file with at least a price and a code, barcode or name in each row.`}</p>
          {refused ? <Notice tone="rose">{refused.message}</Notice> : null}
          <FileDrop small accept=".xlsx,.xlsm,.xls,.ods,.csv,.txt,.tsv" title={say`Drop the price list here`} busy={preview.isPending} icon={FileXls} onFiles={(files) => choose(files[0])}>
            {say`Excel or CSV`}
          </FileDrop>
        </>
      ) : (
        <>
          <TableMapping preview={data} fields={PRICE_LIST_FIELDS} onChange={(choice) => file && preview.mutate({ file, choice })} />
          {refused ? <Notice tone="rose">{refused.message}</Notice> : null}
          {data.columns.price === undefined ? (
            <Notice tone="canary">{say`Choose which column holds the price you pay.`}</Notice>
          ) : (
            <Changes data={data} hadPrices={supplier.priceLists.length > 0} />
          )}
          {data.problems.length > 0 ? (
            <details>
              <summary>{say`${counted(data.problems.length, 'row')} cannot be used`}</summary>
              <ul className="soft">
                {data.problems.slice(0, 30).map((p) => (
                  <li key={`${p.row}${p.message}`}>
                    {say`Row ${p.row}: ${p.message}`}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <form
            className="form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate(data);
            }}
          >
            <FormProblem failure={save.error} />
            <div className="form-row">
              <Field label={say`Name`} problem={problems['name']}>
                <input className="input" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label={say`Valid from`} problem={problems['validFrom']} hint={say`Invoices from this day on are checked against it.`}>
                <input className="input" type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
              </Field>
            </div>
            {supplier.priceLists.length > 0 ? (
              <div className="form" style={{ gap: '0.6rem' }}>
                <Checkbox kind="radio" name="mode" checked={form.mode === 'replace'} onChange={() => setForm({ ...form, mode: 'replace' })} label={say`This is the complete list`} hint={say`Earlier prices end the day before.`} />
                <Checkbox kind="radio" name="mode" checked={form.mode === 'update'} onChange={() => setForm({ ...form, mode: 'update' })} label={say`These are changes only`} hint={say`Prices that are not in the file stay valid.`} />
              </div>
            ) : null}
            <div className="form-actions">
              <Button type="submit" look="primary" busy={save.isPending} disabled={data.priceCount === 0 || preview.isPending}>
                {say`Agree to ${counted(data.priceCount, 'price')}`}
              </Button>
              <Button
                look="quiet"
                onClick={() => {
                  preview.reset();
                  setData(null);
                  setFile(null);
                }}
              >
                {say`Choose another file`}
              </Button>
            </div>
          </form>
        </>
      )}
    </Dialog>
  );
}

function Changes({ data, hadPrices }: { data: PriceListPreview; hadPrices: boolean }) {
  const [showAll, setShowAll] = useState(false);
  if (!hadPrices) return <p>{say`${counted(data.priceCount, 'price')} found. These are the first agreed prices for this supplier.`}</p>;
  const of = (kind: PriceChange['kind']) => data.changes.filter((c) => c.kind === kind);
  const raised = of('raised').sort((a, b) => Number(b.percent) - Number(a.percent));
  const listed = [...raised, ...of('lowered'), ...of('unit_changed')];
  const parts = [
    raised.length > 0 && say`${raised.length} go up`,
    of('lowered').length > 0 && say`${of('lowered').length} go down`,
    of('same').length > 0 && say`${of('same').length} stay the same`,
    of('added').length > 0 && say`${of('added').length} are new`,
    of('removed').length > 0 && say`${of('removed').length} are missing`,
    of('unit_changed').length > 0 && say`${of('unit_changed').length} changed their unit`,
  ].filter(Boolean);
  const price = (e: PriceChange['before']) => (e ? `${f.price(e.price, e.currency ?? data.currency)} / ${e.per === '1' ? '' : `${f.number(e.per)} `}${f.unit(e.unit)}` : '');
  return (
    <div style={{ display: 'grid', gap: '0.75rem' }}>
      <p>
        <strong style={{ color: 'var(--text)' }}>{say`Compared with the prices you have:`}</strong> {parts.join(', ')}.
      </p>
      {listed.length > 0 ? (
        <div className="table-wrap" style={{ maxHeight: '16rem', overflowY: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>{say`Product`}</th>
                <th className="right">{say`Before`}</th>
                <th className="right">{say`After`}</th>
                <th className="right">{say`Change`}</th>
              </tr>
            </thead>
            <tbody>
              {listed.slice(0, showAll ? 500 : 12).map((c) => (
                <tr key={`${c.after?.code}${c.after?.name}${c.after?.minQuantity}`}>
                  <td>{c.after?.name}</td>
                  <td className="right soft">{price(c.before)}</td>
                  <td className="right">{price(c.after)}</td>
                  <td className="right strong">{c.percent ? change(Number(c.percent)) : say`Unit`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {listed.length > 12 && !showAll ? (
        <button type="button" className="link" style={{ justifySelf: 'start' }} onClick={() => setShowAll(true)}>
          {say`Show all ${listed.length} changes`}
        </button>
      ) : null}
    </div>
  );
}
