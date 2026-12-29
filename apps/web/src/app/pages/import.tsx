import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { Copy } from '@phosphor-icons/react/dist/csr/Copy';
import { FileArrowUp } from '@phosphor-icons/react/dist/csr/FileArrowUp';
import { WarningCircle } from '@phosphor-icons/react/dist/csr/WarningCircle';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { INVOICE_FIELDS, dataFirst } from '@obelus/engine';
import type { ImportResult, ImportRow, ImportedFile, InvoiceTablePreview, Overview } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, Field, Notice, PageHead, useFailToast, type Icon } from '../components/ui.tsx';
import { TableMapping, type Choice } from '../components/table-mapping.tsx';
import { ago, money } from '../format.ts';
import { asFailure, useChange, useCompanyData, useNewest } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { counted, say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

/** An area to drop files on. It is a file input at heart, so it works with the keyboard and on a phone. */
export function FileDrop({ title, children, accept, multiple = false, onFiles, busy = false, small = false, icon: IconPart = FileArrowUp }: { title: string; children: ReactNode; accept: string; multiple?: boolean; onFiles: (files: File[]) => void; busy?: boolean; small?: boolean; icon?: Icon }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`drop ${over ? 'over' : ''} ${small ? 'drop-small' : ''}`}
      onDragEnter={() => setOver(true)}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const files = [...event.dataTransfer.files];
        if (files.length > 0 && !busy) onFiles(files);
      }}
    >
      {busy ? <span className="spinner" /> : <IconPart size={34} weight="light" />}
      <h2>{title}</h2>
      <p>{children}</p>
      <span className="btn">{multiple ? say`Choose files` : say`Choose a file`}</span>
      <input
        type="file"
        aria-label={title}
        accept={accept}
        multiple={multiple}
        disabled={busy}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}

interface Run {
  total: number;
  done: number;
  results: ImportedFile[];
  /** PDF files that were not needed, because their data came as XML. */
  pictures: number;
  finished: boolean;
}

// Old and foreign formats are taken here too, because the answer says how to convert them.
const SHEET = /\.(xlsx|xlsm|xls|ods|csv|tsv)$/i;
const BATCH_FILES = 10;
const BATCH_BYTES = 15 * 1024 * 1024;

/** Groups files into requests that are large enough to be quick and small enough to show progress. */
function batches(files: File[]): File[][] {
  const result: File[][] = [];
  let current: File[] = [];
  let size = 0;
  for (const file of files) {
    if (current.length > 0 && (current.length >= BATCH_FILES || size + file.size > BATCH_BYTES)) {
      result.push(current);
      current = [];
      size = 0;
    }
    current.push(file);
    size += file.size;
  }
  if (current.length > 0) result.push(current);
  return result;
}

export function ImportPage() {
  const { ws, workspace, to, may } = useCompany();
  const client = useQueryClient();
  const fail = useFailToast();
  const [run, setRun] = useState<Run | null>(null);
  const [sheet, setSheet] = useState<File | null>(null);
  const history = useCompanyData<ImportRow[]>(ws, '/imports');
  const { usage } = workspace;
  const working = run !== null && !run.finished;

  // Leaving now would stop the upload halfway.
  useEffect(() => {
    if (!working) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [working]);

  const start = async (files: File[]) => {
    const table = files.find((file) => SHEET.test(file.name));
    if (table && files.length === 1) {
      setRun(null);
      setSheet(table);
      return;
    }
    setSheet(null);
    const state: Run = { total: files.length, done: 0, results: [], pictures: 0, finished: false };
    setRun({ ...state });
    let importId = '';
    for (const batch of batches(dataFirst(files))) {
      try {
        const result = await api.upload<ImportResult>(`/w/${ws}/imports${importId ? `?importId=${importId}` : ''}`, batch);
        importId = result.importId;
        state.results = [...state.results, ...result.files];
        state.pictures += result.pictures;
      } catch (error) {
        const { message } = asFailure(error);
        state.results = [...state.results, ...batch.map((file): ImportedFile => ({ filename: file.name, outcome: 'failed', message, invoiceId: null, label: null }))];
      }
      state.done += batch.length;
      setRun({ ...state });
    }
    state.finished = true;
    setRun({ ...state });
    await client.invalidateQueries({ queryKey: ['w', ws] }).catch(fail);
  };

  if (!may('review')) return <Notice>{say`Your role lets you look at invoices, not import them. Ask an admin of this company.`}</Notice>;

  return (
    <>
      <PageHead title={say`Import invoices`}>
        {workspace.isSample
          ? say`You can add files to the sample company too.`
          : usage.starterLeft > 0
            ? say`${usage.starterLeft} of your first 300 free checks are left. Credit notes never count.`
            : say`${Math.max(0, usage.limit - usage.used)} of ${usage.limit} invoices left this month. Credit notes never count.`}
      </PageHead>
      {sheet ? (
        <SheetImport key={sheet.name + sheet.lastModified} file={sheet} onDone={(results) => { setSheet(null); setRun({ total: results.length, done: results.length, results, pictures: 0, finished: true }); }} onCancel={() => setSheet(null)} />
      ) : (
        <FileDrop multiple busy={working} accept=".xml,.pdf,.zip,.p7m,.xlsx,.xlsm,.xls,.ods,.csv,.tsv" title={working ? say`Reading your files` : say`Drop your invoices here`} onFiles={(files) => void start(files)}>
          {say`E-invoices as XML or PDF, many at once or in a ZIP. Peppol, XRechnung, ZUGFeRD, Factur-X, FatturaPA and e-Fatura. Lines from Excel or CSV work too.`}
        </FileDrop>
      )}
      {run ? <Results run={run} auditing={workspace.auditing} /> : null}

      <div className="two">
        <section className="section">
          <h2>{say`Where do I find my e-invoices?`}</h2>
          <ul style={{ display: 'grid', gap: '0.75rem', color: 'var(--text-2)' }}>
            <li>{say`In your bookkeeping program, look for an export of purchase invoices as XML or UBL.`}</li>
            <li>{say`In your mailbox, invoices from German and French suppliers are often PDF files with the data inside. Save the attachments.`}</li>
            <li>{say`In Turkey, the portal or program that brings you your e-Fatura lets you download them as XML, often many in one ZIP.`}</li>
            <li>
              {rich`To import new files by themselves, set up the ${<Link href={to('/settings/keys')}>{say`folder watcher`}</Link>}.`}
            </li>
          </ul>
        </section>
        <section className="section">
          <h2>{say`Earlier imports`}</h2>
          {history.data && history.data.length > 0 ? (
            <ul className="timeline" style={{ fontSize: 'inherit' }}>
              {history.data.slice(0, 8).map((row) => (
                <li key={row.id}>
                  <span>
                    {[row.imported > 0 && say`${counted(row.imported, 'invoice')} added`, row.duplicate > 0 && say`${row.duplicate} already there`, row.failed > 0 && say`${row.failed} not read`].filter(Boolean).join(', ')}
                  </span>
                  <small>
                    {row.source === 'api' ? say`By an access key` : row.source === 'sample' ? say`Sample data` : (row.by ?? say`A former colleague`)}, {ago(row.createdAt)}
                  </small>
                  {row.problems.length > 0 ? (
                    <details>
                      <summary className="soft">{say`What went wrong`}</summary>
                      <ul className="soft">
                        {row.problems.map((p) => (
                          <li key={p.filename + p.message}>
                            {p.filename}: {p.message}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="soft">{say`Nothing imported yet.`}</p>
          )}
        </section>
      </div>
    </>
  );
}

function Results({ run, auditing }: { run: Run; auditing: boolean }) {
  const { ws, to } = useCompany();
  const box = useRef<HTMLElement>(null);
  const overview = useCompanyData<Overview>(ws, '/overview', { enabled: run.finished && !auditing });
  const imported = run.results.filter((r) => r.outcome === 'imported');
  const duplicate = run.results.filter((r) => r.outcome === 'duplicate');
  const problems = run.results.filter((r) => r.outcome === 'failed' || r.outcome === 'limit');
  useEffect(() => {
    if (run.finished) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [run.finished]);
  const open = overview.data ? overview.data.counts.claim + overview.data.counts.ask + overview.data.counts.alert : 0;
  const main = overview.data?.money[0];
  return (
    <section ref={box} className="section" style={{ marginTop: '1.5rem' }} aria-live="polite">
      {run.finished ? null : (
        <div className="progress">
          <div className="bar">
            <i style={{ width: `${Math.max(3, (run.done / run.total) * 100)}%` }} />
          </div>
          <p className="soft num">
            {say`${run.done} of ${counted(run.total, 'file')}##progress`}
          </p>
        </div>
      )}
      {run.finished && imported.length > 0 ? (
        auditing || !overview.data ? (
          <Notice>
            {say`${counted(imported.length, 'invoice')} read. Checking every line now.`}
          </Notice>
        ) : (
          <div className="block">
            <h2>{say`${counted(imported.length, 'invoice')} read and checked`}</h2>
            <p>
              {open === 0
                ? say`Nothing doubtful was found. Every line matches what is known so far.`
                : main && main.toClaimE4 + main.toAskE4 > 0
                  ? say`${counted(open, 'mark')} are open, worth ${money(main.toClaimE4 + main.toAskE4, main.currency)}.`
                  : say`${counted(open, 'mark')} are open.`}
            </p>
            <div className="form-actions">
              {open > 0 ? (
                <ButtonLink to={to('/marks')} look="primary">
                  {say`Review marks`}
                </ButtonLink>
              ) : null}
              <ButtonLink to={to('/suppliers')}>{say`Enter agreed prices`}</ButtonLink>
            </div>
          </div>
        )
      ) : null}
      {problems.length > 0 ? <FileList icon={WarningCircle} colour="var(--rose)" title={say`${counted(problems.length, 'file')} not read`} files={problems} open /> : null}
      {duplicate.length > 0 ? <FileList icon={Copy} colour="var(--text-3)" title={say`${counted(duplicate.length, 'invoice')} you already had`} files={duplicate} /> : null}
      {imported.length > 0 && run.finished ? <FileList icon={CheckCircle} colour="var(--mint)" title={say`${counted(imported.length, 'invoice')} added`} files={imported} /> : null}
      {run.finished && run.pictures > 0 ? <p className="soft">{say`${counted(run.pictures, 'PDF file')} were left out, because the XML file of the same name holds the data.`}</p> : null}
    </section>
  );
}

function FileList({ icon: IconPart, colour, title, files, open = false }: { icon: Icon; colour: string; title: string; files: ImportedFile[]; open?: boolean }) {
  const { to } = useCompany();
  return (
    <details open={open}>
      <summary>
        <span style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'center', color: colour, verticalAlign: 'middle' }}>
          <IconPart size={18} weight="fill" />
        </span>{' '}
        {title}
      </summary>
      <ul className="timeline" style={{ padding: '0.75rem 0 0 1.5rem' }}>
        {files.slice(0, 200).map((file, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- the same file name can appear twice
          <li key={i}>
            <span>{file.invoiceId ? <Link href={to(`/invoices/${file.invoiceId}`)}>{file.label ?? file.filename}</Link> : file.filename}</span>
            {file.message ? <small>{file.message}</small> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function SheetImport({ file, onDone, onCancel }: { file: File; onDone: (results: ImportedFile[]) => void; onCancel: () => void }) {
  const { ws, workspace } = useCompany();
  const [supplierName, setSupplierName] = useState('');
  // Kept here, so that the table stays on screen while a changed choice is being read.
  const [data, setData] = useState<InvoiceTablePreview | null>(null);
  const { mutate, error, isPending } = useNewest(
    (input: { choice: Partial<Choice>; supplierName: string }) => api.upload<InvoiceTablePreview>(`/w/${ws}/imports/table/preview`, [file], { ...input.choice, supplierName: input.supplierName, currency: workspace.currency }),
    setData,
  );
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) mutate({ choice: {}, supplierName: '' });
    started.current = true;
  }, [mutate]);
  // Reads the file again once typing stops, not with every letter.
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [typed, setTyped] = useState(false);
  useEffect(() => () => clearTimeout(typing.current), []);
  const save = useChange(ws, () => api.upload<ImportResult>(`/w/${ws}/imports/table`, [file], { sheet: data?.sheet, header: data?.header, columns: data?.columns, supplierName, currency: workspace.currency }), {
    done: (result) => onDone(result.files),
  });
  if (error) {
    return (
      <Notice tone="rose" action={<Button size="small" onClick={onCancel}>{say`Choose another file`}</Button>}>
        {error.message}
      </Notice>
    );
  }
  if (!data) return <Notice>{say`Reading ${file.name}`}</Notice>;
  const missing = (['number', 'date'] as const).filter((field) => data.columns[field] === undefined);
  return (
    <section className="block">
      <h2>{file.name}</h2>
      <p className="soft">{say`One row per invoice line. Say what each column holds.`}</p>
      <TableMapping
        preview={data}
        fields={INVOICE_FIELDS}
        onChange={(choice) => mutate({ choice, supplierName })}
      />
      {data.columns.supplier === undefined ? (
        <Field label={say`Supplier`} hint={say`The file has no column with the supplier, so all invoices go to this one.`}>
          <input
            className="input"
            value={supplierName}
            onChange={(e) => {
              const name = e.target.value;
              setSupplierName(name);
              setTyped(true);
              clearTimeout(typing.current);
              typing.current = setTimeout(() => {
                setTyped(false);
                mutate({ choice: { sheet: data.sheet, header: data.header, columns: data.columns }, supplierName: name });
              }, 350);
            }}
          />
        </Field>
      ) : null}
      {missing.length > 0 ? (
        <Notice tone="canary">
          {missing.length > 1 ? say`Choose the columns with the invoice number and the invoice date.` : missing[0] === 'number' ? say`Choose the column with the invoice number.` : say`Choose the column with the invoice date.`}
        </Notice>
      ) : null}
      {data.problems.length > 0 && missing.length === 0 ? (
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
      {save.error ? <Notice tone="rose">{save.error.message}</Notice> : null}
      <div className="form-actions">
        <Button look="primary" disabled={data.invoiceCount === 0 || isPending || typed} busy={save.isPending} onClick={() => save.mutate()}>
          {data.invoiceCount > 0 ? say`Import ${counted(data.invoiceCount, 'invoice')} with ${counted(data.lineCount, 'line')}` : say`No invoices found yet`}
        </Button>
        <Button look="quiet" onClick={onCancel}>
          {say`Cancel`}
        </Button>
      </div>
    </section>
  );
}
