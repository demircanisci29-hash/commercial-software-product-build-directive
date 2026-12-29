import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { Handshake } from '@phosphor-icons/react/dist/csr/Handshake';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import type { InvoiceDetail, InvoiceRow, Page } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, Dialog, Empty, InputWith, LoadProblem, Loading, Menu, Notice, PageHead, Segments, useFailToast, useToast } from '../components/ui.tsx';
import { Sign } from '../components/sign.tsx';
import { Working, explanationOf } from '../components/marks.tsx';
import { Paper } from '../components/paper.tsx';
import { ago, f, fileSize, money, plural } from '../format.ts';
import { useChange, useCompanyData } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { MarkActions } from './marks.tsx';
import { counted, say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

type Show = 'all' | 'marked' | 'clean' | 'credit_notes';

/** Waits until typing stops before searching. */
function useSettled<T>(value: T, delay = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export function InvoicesPage() {
  const { to, may } = useCompany();
  const [params, setParams] = useSearchParams();
  const show = (params.get('show') ?? 'all') as Show;
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useSettled(search.trim());
  return (
    <>
      <PageHead title={say`Invoices`} />
      <div className="toolbar">
        <Segments
          label={say`Show`}
          value={show}
          onChange={(value) => setParams(value === 'all' ? {} : { show: value }, { replace: true })}
          options={[
            { value: 'all', label: say`All` },
            { value: 'marked', label: say`With marks` },
            { value: 'clean', label: say`In order` },
            { value: 'credit_notes', label: say`Credit notes` },
          ]}
        />
        <div className="grow">
          <InputWith icon={MagnifyingGlass} type="search" placeholder={say`Number, supplier, product or code`} aria-label={say`Search invoices`} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {may('review') ? (
          <span className="push">
            <ButtonLink to={to('/import')} icon={Tray}>
              {say`Import`}
            </ButtonLink>
          </span>
        ) : null}
      </div>
      <InvoiceTable show={show} q={q} />
    </>
  );
}

export function InvoiceTable({ show, q, supplierId }: { show: Show; q: string; supplierId?: string }) {
  const { ws, to, may } = useCompany();
  const [, go] = useLocation();
  const [limit, setLimit] = useState(60);
  const query = new URLSearchParams({ limit: String(limit), ...(show === 'all' ? {} : { show }), ...(q ? { q } : {}), ...(supplierId ? { supplierId } : {}) });
  const { data, error, refetch } = useCompanyData<Page<InvoiceRow>>(ws, `/invoices?${query}`, { keep: true });
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading rows={8} />;
  if (data.rows.length === 0) {
    const filtered = q !== '' || show !== 'all';
    return (
      <Empty
        art={filtered ? 'missing' : 'waiting'}
        title={q ? say`Nothing found for “${q}”` : filtered ? say`No invoices with this filter` : say`No invoices yet`}
        actions={
          !filtered && may('review') ? (
            <ButtonLink to={to('/import')} look="primary" icon={Tray}>
              {say`Import invoices`}
            </ButtonLink>
          ) : null
        }
      >
        {filtered ? say`Try another word or filter.` : say`Import e-invoices as XML, PDF or ZIP files.`}
      </Empty>
    );
  }
  return (
    <>
      <div className="table-wrap">
        <table className="table table-stack">
          <thead>
            <tr>
              <th>{say`Date`}</th>
              {supplierId ? null : <th>{say`Supplier`}</th>}
              <th>{say`Number`}</th>
              <th className="right">{say`Lines`}</th>
              <th className="right">{say`Without VAT`}</th>
              <th className="right">{say`Marks`}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id} className="go" onClick={() => go(to(`/invoices/${row.id}`))}>
                <td className="wide-only num">{f.shortDate(row.issueDate)}</td>
                {supplierId ? null : <td className="strong">{row.supplier.name}</td>}
                <td>
                  <Link href={to(`/invoices/${row.id}`)} className="row-link" onClick={(e) => e.stopPropagation()}>
                    {row.number}
                  </Link>
                  {row.kind === 'credit_note' ? <span className="tag" style={{ marginLeft: '0.6rem' }}>{say`Credit note`}</span> : null}
                </td>
                <td className="right soft wide-only">{row.lineCount}</td>
                <td className="right">{money(row.netE4, row.currency)}</td>
                <td className="right">
                  {row.openMarks > 0 ? (
                    <span style={{ display: 'inline-flex', gap: '0.45rem', alignItems: 'center' }}>
                      <Sign weight={row.hasAlert ? 'alert' : 'claim'} />
                      {row.openE4 > 0 ? money(row.openE4, row.currency) : plural(row.openMarks, 'mark')}
                    </span>
                  ) : row.kind === 'invoice' ? (
                    <span className="soft" title={say`Nothing open`}>
                      <CheckCircle size={18} style={{ display: 'inline' }} aria-label={say`In order`} />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="more">
        {data.next && limit < 200 ? <Button onClick={() => setLimit((l) => Math.min(200, l + 70))}>{say`Show more`}</Button> : null}
        {data.rows.length < data.total ? [say`${data.rows.length} of ${data.total}.`, limit >= 200 ? say`Search to find older ones.` : ''].join(' ') : plural(data.total, 'invoice')}
      </div>
    </>
  );
}

export function InvoicePage({ id }: { id: string }) {
  const { ws, to, may } = useCompany();
  const [params, setParams] = useSearchParams();
  const { data, error, refetch } = useCompanyData<InvoiceDetail>(ws, `/invoices/${id}`);
  const [confirm, setConfirm] = useState<'agree' | 'delete' | null>(null);
  const active = params.get('mark');
  const loaded = data !== undefined;
  const opened = useRef(false);
  useEffect(() => {
    // Only when the page opens. Choosing a mark later should not make the paper jump.
    if (!loaded || opened.current) return;
    opened.current = true;
    if (active) document.querySelector('.paper .active')?.scrollIntoView({ block: 'center' });
  }, [loaded, active]);
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const { invoice, supplier } = data;
  const current = data.marks.filter((m) => m.status !== 'stands');
  const settled = data.marks.filter((m) => m.status === 'stands');
  const choose = (mark: string) => {
    setParams({ mark }, { replace: true });
    document.getElementById(`note-${mark}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  return (
    <>
      <Link href={to('/invoices')} className="crumb">
        <CaretLeft size={14} /> {say`Invoices`}
      </Link>
      <PageHead
        compact
        title={
          <>
            {invoice.kind === 'credit_note' ? say`Credit note` : say`Invoice`} {invoice.number}
          </>
        }
        actions={
          <>
            {data.previous ? <ButtonLink to={to(`/invoices/${data.previous}`)} look="quiet" icon={CaretLeft} aria-label={say`Earlier invoice from ${supplier.name}`} /> : null}
            {data.following ? <ButtonLink to={to(`/invoices/${data.following}`)} look="quiet" icon={CaretRight} aria-label={say`Later invoice from ${supplier.name}`} /> : null}
            <Menu label={say`More actions`} button={<button type="button" className="btn btn-icon" aria-label={say`More actions`}><DotsThree size={22} weight="bold" /></button>}>
              {(close) => (
                <>
                  {data.document ? (
                    <a href={`/api/w/${ws}/invoices/${id}/file`} download role="menuitem" onClick={close}>
                      <DownloadSimple size={18} />
                      {say`Original file (${fileSize(data.document.size)})`}
                    </a>
                  ) : null}
                  {may('review') && invoice.kind === 'invoice' && invoice.lines.length > 0 ? (
                    <button type="button" role="menuitem" onClick={() => { close(); setConfirm('agree'); }}>
                      <Handshake size={18} />
                      {say`Agree to these prices`}
                    </button>
                  ) : null}
                  {may('manage') ? (
                    <button type="button" role="menuitem" onClick={() => { close(); setConfirm('delete'); }}>
                      <Trash size={18} />
                      {say`Delete`}
                    </button>
                  ) : null}
                </>
              )}
            </Menu>
          </>
        }
      >
        {data.document
          ? rich`From ${<Link href={to(`/suppliers/${supplier.id}`)}>{supplier.name}</Link>}, imported ${ago(data.importedAt)} as ${data.document.filename}`
          : rich`From ${<Link href={to(`/suppliers/${supplier.id}`)}>{supplier.name}</Link>}, imported ${ago(data.importedAt)} from a spreadsheet`}
      </PageHead>

      <div className="reading">
        <Paper invoice={invoice} marks={data.marks} active={active} onSelect={choose} />
        <div className="beside">
          {data.creditedTo ? (
            <Notice tone="mint">
              {rich`Counted towards claim ${<Link href={to(`/claims/${data.creditedTo.id}`)}>{data.creditedTo.reference}</Link>}.`}
            </Notice>
          ) : null}
          {invoice.warnings.map((warning) => (
            <Notice key={warning}>{warning}</Notice>
          ))}
          {current.map((mark) => {
            const { title, detail } = explanationOf(mark);
            const open = mark.id === active || current.length === 1;
            return (
              <section key={mark.id} id={`note-${mark.id}`} className={`note-card ${mark.id === active ? 'active' : ''}`}>
                <button type="button" className="head" aria-expanded={open} onClick={() => setParams({ mark: mark.id }, { replace: true })}>
                  <Sign weight={mark.weight} />
                  <span className="title">
                    {title}
                    <span className="where">{mark.itemName ?? say`Whole invoice`}</span>
                  </span>
                  <span className="sum">{mark.impactE4 > 0 ? money(mark.impactE4, mark.currency) : ''}</span>
                </button>
                {open ? (
                  <>
                    <p className="soft">{detail}</p>
                    <Working mark={mark} />
                    <MarkActions mark={mark} compact />
                  </>
                ) : null}
              </section>
            );
          })}
          {current.length === 0 && invoice.kind === 'invoice' && invoice.lines.length > 0 ? (
            <Notice tone="mint">
              {rich`${<strong>{say`Nothing doubtful.`}</strong>} ${counted(invoice.lines.length, 'line')} checked against prices, sums, earlier invoices and bank details.`}
            </Notice>
          ) : null}
          {settled.length > 0 ? (
            <details>
              <summary className="soft">{say`${counted(settled.length, 'mark')} you let stand`}</summary>
              <ul className="mark-list">
                {settled.map((mark) => (
                  <li key={mark.id} style={{ paddingBlock: '0.8rem' }}>
                    <p>{explanationOf(mark).title}</p>
                    <MarkActions mark={mark} compact />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </div>
      {confirm === 'agree' ? <AgreePrices id={id} supplier={supplier.name} date={invoice.issueDate} onClose={() => setConfirm(null)} /> : null}
      {confirm === 'delete' ? <DeleteInvoice id={id} number={invoice.number} onClose={() => setConfirm(null)} /> : null}
    </>
  );
}

function AgreePrices({ id, supplier, date, onClose }: { id: string; supplier: string; date: string; onClose: () => void }) {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const agree = useChange(ws, () => api.post<{ supplierId: string; prices: number }>(`/w/${ws}/invoices/${id}/agree-prices`), {
    done: ({ supplierId, prices }) => {
      toast(say`${counted(prices, 'price')} agreed.`, { action: { label: say`See them`, run: () => go(to(`/suppliers/${supplierId}/agreement`)) } });
      onClose();
    },
  });
  return (
    <Dialog title={say`Agree to these prices`} onClose={onClose}>
      <p>
        {say`The prices on this invoice become the agreed prices for ${supplier} from ${f.date(date)}. Every invoice since then is checked against them.`}
      </p>
      {agree.error ? <Notice tone="rose">{agree.error.message}</Notice> : null}
      <div className="form-actions">
        <Button look="primary" busy={agree.isPending} onClick={() => agree.mutate()}>
          {say`Agree`}
        </Button>
        <Button look="quiet" onClick={onClose}>
          {say`Cancel`}
        </Button>
      </div>
    </Dialog>
  );
}

function DeleteInvoice({ id, number, onClose }: { id: string; number: string; onClose: () => void }) {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const fail = useFailToast();
  const remove = useChange(ws, () => api.delete(`/w/${ws}/invoices/${id}`), {
    done: () => {
      toast(say`Invoice ${number} was deleted.`);
      go(to('/invoices'));
    },
  });
  return (
    <Dialog title={say`Delete invoice ${number}?`} onClose={onClose}>
      <p>{say`The invoice, its original file and its marks are removed. This cannot be undone, but you can import the file again.`}</p>
      <div className="form-actions">
        <Button look="danger" icon={Trash} busy={remove.isPending} onClick={() => remove.mutate(undefined, { onError: (e) => { fail(e); onClose(); } })}>
          {say`Delete invoice`}
        </Button>
        <Button look="quiet" onClick={onClose}>
          {say`Cancel`}
        </Button>
      </div>
    </Dialog>
  );
}
