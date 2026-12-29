import { ArrowSquareOut } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import { ChartLineUp } from '@phosphor-icons/react/dist/csr/ChartLineUp';
import { Check } from '@phosphor-icons/react/dist/csr/Check';
import { HandPalm } from '@phosphor-icons/react/dist/csr/HandPalm';
import { PaperPlaneTilt } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { Phone } from '@phosphor-icons/react/dist/csr/Phone';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import { problemKey, type MarkAction, type MarkRow, type Page, type SupplierRow } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, Checkbox, DecimalInput, Dialog, Empty, Field, LoadProblem, Loading, PageHead, Segments, useFailToast, useToast } from '../components/ui.tsx';
import { RuleTag, Sign, WEIGHT_NAMES } from '../components/sign.tsx';
import { Working, explanationOf } from '../components/marks.tsx';
import { f, money } from '../format.ts';
import { asFailure, useChange, useCompanyData } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { counted, say, sayLater } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

type Filter = 'all' | 'claim' | 'ask' | 'alert' | 'stands';
const wideEnough = () => window.matchMedia('(min-width: 1081px)').matches;

export function MarksPage() {
  const { ws, workspace, to, may } = useCompany();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('show') ?? 'all') as Filter;
  const supplierId = params.get('supplier') ?? '';
  const selectedId = params.get('mark');
  const [limit, setLimit] = useState(100);
  const query = new URLSearchParams({ status: filter === 'stands' ? 'stands' : 'open', limit: String(limit), ...(filter === 'claim' || filter === 'ask' || filter === 'alert' ? { weight: filter } : {}), ...(supplierId ? { supplierId } : {}) });
  const { data, error, refetch } = useCompanyData<Page<MarkRow>>(ws, `/marks?${query}`, { keep: true });
  const suppliers = useCompanyData<SupplierRow[]>(ws, '/suppliers');
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [, go] = useLocation();

  const update = useCallback(
    (changes: Record<string, string | null>, replace = true) =>
      setParams(
        (old) => {
          const next = new URLSearchParams(old);
          for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace },
      ),
    [setParams],
  );

  const rows = useMemo(() => data?.rows ?? [], [data]);
  // On a wide screen something is always open on the right. On a phone the list comes first.
  const selected = rows.find((m) => m.id === selectedId) ?? (wideEnough() ? rows[0] : undefined);
  const select = useCallback((id: string | null) => update({ mark: id }), [update]);

  const claims = useClaimMarks();
  const act = useMarkAction();
  const ready = may('review') && !claims.isPending && !act.isPending;

  // The first undecided mark after the ones that were just decided comes next.
  const advance = useCallback(
    (ids: string[]) => {
      const index = rows.findIndex((m) => m.id === ids[0]);
      const left = (m: MarkRow | undefined) => m !== undefined && !ids.includes(m.id);
      const next = rows.slice(index + 1).find(left) ?? rows.slice(0, Math.max(0, index)).reverse().find(left);
      update({ mark: wideEnough() ? (next?.id ?? null) : null });
    },
    [rows, update],
  );
  // The same problem on other invoices, so that one decision is enough.
  const alike = useMemo(() => (selected ? rows.filter((m) => m.id !== selected.id && m.status === 'open' && problemKey(m) === problemKey(selected)) : []), [rows, selected]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || target.closest('input, textarea, select, dialog, .menu')) return;
      const index = rows.findIndex((m) => m.id === selected?.id);
      if (event.key === 'j' || event.key === 'k') {
        const next = rows[index + (event.key === 'j' ? 1 : -1)];
        if (next) {
          select(next.id);
          document.getElementById(`mark-${next.id}`)?.scrollIntoView({ block: 'nearest' });
        }
      } else if (event.key === 'o' && selected) go(to(`/invoices/${selected.invoice.id}?mark=${selected.id}`));
      else if (event.key === 'c' && selected && ready && selected.status === 'open' && selected.weight !== 'alert' && selected.impactE4 > 0) {
        advance([selected.id]);
        claims.mutate([selected.id]);
      } else if (event.key === 's' && selected && ready && selected.status === 'open' && selected.weight !== 'alert') {
        advance([selected.id]);
        act.mutate({ mark: selected, action: 'stand' });
      } else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [rows, selected, select, go, to, ready, claims, act, advance]);

  const { queue } = workspace;
  const total = queue.claim + queue.ask + queue.alert;
  const chosen = rows.filter((m) => checked.has(m.id));
  const claimable = chosen.filter((m) => m.weight !== 'alert' && m.impactE4 > 0);
  const toggle = (id: string) =>
    setChecked((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <PageHead title={say`Marks`}>{say`Everything doubtful on your invoices. Claim it, ask about it, or let it stand.`}</PageHead>
      <div className="toolbar">
        <Segments
          label={say`Show`}
          value={filter}
          onChange={(show) => {
            setChecked(new Set());
            update({ show: show === 'all' ? null : show, mark: null });
          }}
          options={[
            { value: 'all', label: say`Open`, count: total },
            { value: 'claim', label: say`To claim`, count: queue.claim },
            { value: 'ask', label: say`To ask`, count: queue.ask },
            { value: 'alert', label: say`Alerts`, count: queue.alert },
            { value: 'stands', label: say`Let stand##filter` },
          ]}
        />
        <select className="input" style={{ width: 'auto', maxWidth: '16rem' }} aria-label={say`Supplier`} value={supplierId} onChange={(e) => update({ supplier: e.target.value || null, mark: null })}>
          <option value="">{say`All suppliers`}</option>
          {suppliers.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <LoadProblem error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty
          title={filter === 'stands' ? say`Nothing here yet` : total === 0 ? say`Nothing is waiting` : say`No marks with this filter`}
          actions={
            filter !== 'all' || supplierId ? (
              <Button onClick={() => update({ show: null, supplier: null })}>{say`Show all open marks`}</Button>
            ) : may('review') ? (
              <ButtonLink to={to('/import')} icon={Tray}>
                {say`Import invoices`}
              </ButtonLink>
            ) : null
          }
        >
          {filter === 'stands' ? say`Marks you let stand are kept here, with your reason. You can open them again.` : say`Every invoice you imported matches what was agreed, or you already decided on it.`}
        </Empty>
      ) : (
        <div className="desk">
          <div>
            <ul className="mark-list queue">
              {rows.map((mark) => (
                <li key={mark.id} id={`mark-${mark.id}`} className={mark.id === selected?.id ? 'selected' : ''}>
                  {may('review') && filter !== 'stands' ? (
                    <span className="check">
                      <input type="checkbox" aria-label={say`Choose ${explanationOf(mark).title}`} checked={checked.has(mark.id)} onChange={() => toggle(mark.id)} />
                    </span>
                  ) : (
                    <span />
                  )}
                  <button type="button" className="mark-row" onClick={() => select(mark.id)} aria-current={mark.id === selected?.id ? 'true' : undefined}>
                    <Sign weight={mark.weight} title={WEIGHT_NAMES[mark.weight].short} />
                    <span>
                      <span className="title">{explanationOf(mark).title}</span>
                      <span className="from">
                        {mark.supplier.name}
                        {mark.itemName ? `, ${mark.itemName}` : ''}, {f.shortDate(mark.invoice.date)}
                      </span>
                    </span>
                    <span className="sum">{mark.impactE4 > 0 ? money(mark.impactE4, mark.currency) : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
            {data.next ? (
              <div className="more">
                <Button onClick={() => setLimit((l) => Math.min(200, l + 100))} disabled={limit >= 200}>
                  {say`Show more`}
                </Button>
                {[say`${rows.length} of ${data.total}.`, limit >= 200 ? say`Decide on some of these, or filter by supplier, to see the rest.` : ''].join(' ')}
              </div>
            ) : null}
            {chosen.length > 0 ? (
              <section className="bulk" aria-label={say`Chosen marks`}>
                <p>
                  {claimable.length > 0 && new Set(claimable.map((m) => m.currency)).size === 1
                    ? say`${counted(chosen.length, 'mark')} chosen, ${money(claimable.reduce((n, m) => n + m.impactE4, 0), claimable[0]?.currency ?? 'EUR')}`
                    : say`${counted(chosen.length, 'mark')} chosen`}
                </p>
                <Button look="quiet" size="small" onClick={() => setChecked(new Set())}>
                  {say`Clear`}
                </Button>
                <BulkStand ids={chosen.map((m) => m.id)} done={() => setChecked(new Set())} />
                <Button look="primary" size="small" icon={PaperPlaneTilt} disabled={claimable.length === 0} busy={claims.isPending} onClick={() => claims.mutate(claimable.map((m) => m.id), { onSuccess: () => setChecked(new Set()) })}>
                  {say`Add to claim`}
                </Button>
              </section>
            ) : null}
          </div>
          {selected ? <MarkDetail key={selected.id} mark={selected} alike={alike} onDecided={advance} /> : null}
        </div>
      )}
      {selected && selectedId && !wideEnough() ? (
        <Dialog title={WEIGHT_NAMES[selected.weight].short} onClose={() => select(null)}>
          <div className="mark-sheet">
            <MarkBody mark={selected} alike={alike} onDecided={advance} />
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function BulkStand({ ids, done }: { ids: string[]; done: () => void }) {
  const { ws } = useCompany();
  const toast = useToast();
  const fail = useFailToast();
  const stand = useChange(ws, () => api.post<{ changed: number }>(`/w/${ws}/marks/stand`, { ids }), {
    done: ({ changed }) => {
      toast(say`${counted(changed, 'mark')} left as they are.`);
      done();
    },
  });
  return (
    <Button size="small" icon={Check} busy={stand.isPending} onClick={() => stand.mutate(undefined, { onError: fail })}>
      {say`Let stand`}
    </Button>
  );
}

export function useClaimMarks() {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const fail = useFailToast();
  const change = useChange(ws, (ids: string[]) => api.post<{ claimIds: string[] }>(`/w/${ws}/claims`, { ids }), {
    done: ({ claimIds }, ids) => {
      const [first] = claimIds;
      toast(claimIds.length > 1 ? say`Added to ${claimIds.length} claims, one per supplier.` : ids.length === 1 ? say`Added to a claim.` : say`${counted(ids.length, 'mark')} added to a claim.`, {
        action: { label: claimIds.length === 1 ? say`Open claim` : say`See claims`, run: () => go(claimIds.length === 1 ? to(`/claims/${first}`) : to('/claims')) },
      });
    },
  });
  return { ...change, mutate: (ids: string[], options: Parameters<typeof change.mutate>[1] = {}) => change.mutate(ids, { onError: fail, ...options }) };
}

const DONE: Record<MarkAction, string> = {
  stand: say`Left as it is.`,
  reopen: say`Open again.`,
  accept_price: say`New price accepted. The next increase is measured from here.`,
  hold_price: say`Old price kept. Every invoice above it is now a claim.`,
  float_price: say`This product is no longer watched.`,
  allow_charge: say`Surcharge allowed.`,
  confirm_account: say`Account confirmed.`,
};

export function useMarkAction() {
  const { ws } = useCompany();
  const toast = useToast();
  const fail = useFailToast();
  const change = useChange(ws, ({ mark, action, ...more }: { mark: MarkRow; action: MarkAction; note?: string; maxAmount?: string; maxPercent?: string }) => api.post(`/w/${ws}/marks/${mark.id}/act`, { action, ...more }), {
    done: (_, { action }) => toast(DONE[action]),
  });
  return { ...change, mutate: (input: Parameters<typeof change.mutate>[0], options: Parameters<typeof change.mutate>[1] = {}) => change.mutate(input, { onError: fail, ...options }) };
}

interface Deciding {
  mark: MarkRow;
  /** Other open marks about the same problem. */
  alike?: MarkRow[];
  onDecided?: (ids: string[]) => void;
}

function MarkDetail({ mark, alike, onDecided }: Required<Deciding>) {
  return (
    <aside className="detail" aria-label={say`Chosen mark`}>
      <MarkBody mark={mark} alike={alike} onDecided={onDecided} heading />
      <p className="keys" aria-hidden="true">
        <span>
          {rich`${<span className="kbd">J</span>}${<span className="kbd">K</span>} move`}
        </span>
        <span>
          {rich`${<span className="kbd">C</span>} claim`}
        </span>
        <span>
          {rich`${<span className="kbd">S</span>} let stand`}
        </span>
        <span>
          {rich`${<span className="kbd">O</span>} open invoice`}
        </span>
      </p>
    </aside>
  );
}

function MarkBody({ mark, alike, onDecided, heading = false }: Required<Deciding> & { heading?: boolean }) {
  const { to } = useCompany();
  const { title, detail } = explanationOf(mark);
  return (
    <>
      <header style={{ display: 'grid', gap: '0.75rem', justifyItems: 'start' }}>
        <RuleTag rule={mark.rule} weight={mark.weight} />
        {heading ? <h2>{title}</h2> : <h3>{title}</h3>}
        <p className="detail-text">{detail}</p>
      </header>
      <Working mark={mark} />
      <p className="context">
        <span>
          {rich`${<Link href={to(`/suppliers/${mark.supplier.id}`)}>{mark.supplier.name}</Link>}, ${<Link href={to(`/invoices/${mark.invoice.id}?mark=${mark.id}`)}>{say`invoice ${mark.invoice.number}`}</Link>} of ${f.date(mark.invoice.date)}`}
        </span>
        {mark.itemName ? (
          <span>
            {mark.itemName}
            {mark.itemCode ? ` (${mark.itemCode})` : ''}
          </span>
        ) : null}
      </p>
      <MarkActions mark={mark} alike={alike} onDecided={onDecided} />
    </>
  );
}

const NONE: MarkRow[] = [];

/** Everything that can be decided about a mark. Also used next to the invoice. */
export function MarkActions({ mark, alike = NONE, onDecided, compact = false }: Deciding & { compact?: boolean }) {
  const { ws, to, may } = useCompany();
  const claims = useClaimMarks();
  const act = useMarkAction();
  const toast = useToast();
  const fail = useFailToast();
  const standAll = useChange(ws, (input: { ids: string[]; note: string }) => api.post<{ changed: number }>(`/w/${ws}/marks/stand`, input), { done: ({ changed }) => toast(say`${counted(changed, 'mark')} left as they are.`) });
  const [together, setTogether] = useState(true);
  const [dialog, setDialog] = useState<'charge' | 'stand' | null>(null);
  const busy = claims.isPending || act.isPending || standAll.isPending;
  const all = together ? [mark, ...alike] : [mark];
  const ids = all.map((m) => m.id);
  const run = (action: MarkAction, more: { note?: string; maxAmount?: string; maxPercent?: string } = {}) =>
    act.mutate(
      { mark, action, ...more },
      {
        onSuccess: () => {
          setDialog(null);
          if (action !== 'reopen') onDecided?.([mark.id]);
        },
      },
    );
  const stand = (note: string) => {
    if (ids.length === 1) return run('stand', { note });
    standAll.mutate({ ids, note }, { onError: fail, onSuccess: () => { setDialog(null); onDecided?.(ids); } });
  };
  const openInvoice = compact ? null : (
    <ButtonLink to={to(`/invoices/${mark.invoice.id}?mark=${mark.id}`)} look="quiet" icon={ArrowSquareOut}>
      {say`Open invoice`}
    </ButtonLink>
  );

  if (mark.status !== 'open') {
    return (
      <div className="actions">
        <p className="soft">
          {mark.status === 'claimed' && mark.claim ? (
            <>
              {rich`In claim ${<Link href={to(`/claims/${mark.claim.id}`)}>{mark.claim.reference}</Link>}`}
            </>
          ) : (
            <>
              {mark.note ? sayLater(mark.note) : say`Left as it is`}
              {mark.decidedBy && mark.decidedAt ? `. ${mark.decidedBy}, ${f.date(mark.decidedAt)}` : ''}
            </>
          )}
        </p>
        <div className="pair">
          {mark.status === 'stands' && may('review') ? (
            <Button busy={busy} onClick={() => run('reopen')}>
              {say`Open again`}
            </Button>
          ) : null}
          {openInvoice}
        </div>
      </div>
    );
  }
  if (!may('review')) return <div className="actions">{openInvoice}</div>;

  const price = mark.rule === 'price_increase' || mark.rule === 'pack_shrink';
  const claimable = mark.weight !== 'alert' && mark.impactE4 > 0;
  const others = alike.reduce((n, m) => n + m.impactE4, 0);
  return (
    <div className="actions">
      {alike.length > 0 ? (
        <div style={{ marginBottom: '0.5rem' }}>
          <Checkbox
            checked={together}
            onChange={(e) => setTogether(e.target.checked)}
            label={alike.length === 1 ? say`Decide on the other one like this too` : say`Decide on the ${alike.length} others like this too`}
            hint={`${others > 0 ? `${money(others, mark.currency)} more, on` : 'On'} ${alike.slice(0, 4).map((m) => m.invoice.number).join(', ')}${alike.length > 4 ? ` and ${alike.length - 4} more` : ''}`}
          />
        </div>
      ) : null}
      {mark.rule === 'bank_changed' ? (
        <Button look="primary" icon={Phone} busy={busy} onClick={() => run('confirm_account')}>
          {say`I called them, the account is right`}
        </Button>
      ) : null}
      {price ? (
        <div className="pair">
          <Button look="primary" icon={HandPalm} busy={busy} onClick={() => run('hold_price')}>
            {say`Hold ${f.price(mark.facts['fair'] ?? mark.facts['before'] ?? '0', mark.currency)}`}
          </Button>
          <Button icon={Check} disabled={busy} onClick={() => run('accept_price')}>
            {say`Accept ${f.price(mark.facts['price'] ?? '0', mark.currency)}`}
          </Button>
        </div>
      ) : null}
      {mark.rule === 'new_charge' ? (
        <Button icon={Check} disabled={busy} onClick={() => setDialog('charge')}>
          {say`Allow this surcharge`}
        </Button>
      ) : null}
      {claimable ? (
        <Button look={price ? 'normal' : 'primary'} icon={PaperPlaneTilt} busy={claims.isPending} disabled={busy} onClick={() => claims.mutate(ids, { onSuccess: () => onDecided?.(ids) })}>
          {price ? say`Ask the supplier in a claim` : ids.length > 1 ? say`Add all ${ids.length} to a claim` : say`Add to claim`}
        </Button>
      ) : null}
      <div className="pair">
        {price ? (
          <Button look="quiet" icon={ChartLineUp} disabled={busy} onClick={() => run('float_price')}>
            {say`Market price`}
          </Button>
        ) : (
          <Button look="quiet" icon={Check} disabled={busy} onClick={() => setDialog('stand')}>
            {mark.weight === 'alert' ? say`Dismiss` : ids.length > 1 ? say`Let them stand` : say`Let it stand`}
          </Button>
        )}
        {openInvoice}
      </div>
      {dialog === 'charge' ? <AllowCharge mark={mark} busy={busy} error={act.error} onClose={() => setDialog(null)} onSave={(limits) => run('allow_charge', limits)} /> : null}
      {dialog === 'stand' ? <LetStand mark={mark} number={ids.length} busy={busy} onClose={() => setDialog(null)} onSave={stand} /> : null}
    </div>
  );
}

function LetStand({ mark, number, busy, onClose, onSave }: { mark: MarkRow; number: number; busy: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState('');
  const alert = mark.weight === 'alert';
  const title = alert ? say`Dismiss this alert` : number > 1 ? say`Let ${counted(number, 'mark')} stand` : say`Let it stand`;
  return (
    <Dialog title={title} onClose={onClose}>
      <p>
        {alert
          ? say`Dismissing does not confirm anything. If the supplier uses this account again, you will not be warned.`
          : number > 1
            ? say`The invoices are right as they are. These marks leave the list and do not come back.`
            : say`The invoice is right as it is. This mark leaves the list and does not come back.`}
      </p>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(note);
        }}
      >
        <Field label={say`Reason`} optional hint={say`Helps when someone asks in half a year.`}>
          <input className="input" autoFocus maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={busy}>
            {alert ? say`Dismiss` : number > 1 ? say`Let them stand` : say`Let it stand`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function AllowCharge({ mark, busy, error, onClose, onSave }: { mark: MarkRow; busy: boolean; error: unknown; onClose: () => void; onSave: (limits: { maxAmount?: string; maxPercent?: string }) => void }) {
  const [amount, setAmount] = useState(mark.facts['amount'] ?? '');
  const [percent, setPercent] = useState('');
  const fields = error ? asFailure(error).fields : {};
  return (
    <Dialog title={say`Allow “${mark.facts['label']}”`} onClose={onClose}>
      <p>{say`It will not be marked again as long as it stays within the limit you agreed. Leave both empty to allow any amount.`}</p>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ ...(amount.trim() ? { maxAmount: amount } : {}), ...(percent.trim() ? { maxPercent: percent } : {}) });
        }}
      >
        <div className="form-row">
          <Field label={say`At most per invoice`} optional problem={fields['maxAmount']}>
            <DecimalInput autoFocus suffix={mark.currency} value={amount} onValue={setAmount} />
          </Field>
          <Field label={say`Or share of the goods`} optional problem={fields['maxPercent']}>
            <DecimalInput suffix="%" value={percent} onValue={setPercent} />
          </Field>
        </div>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={busy}>
            {say`Allow`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
