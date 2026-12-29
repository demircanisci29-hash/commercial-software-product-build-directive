import { ArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ClockCountdown } from '@phosphor-icons/react/dist/csr/ClockCountdown';
import { Receipt } from '@phosphor-icons/react/dist/csr/Receipt';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { Link, useLocation } from 'wouter';
import type { Attention, MoneyRow, Overview } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, Empty, LoadProblem, Loading, useFailToast, useToast } from '../components/ui.tsx';
import { Sign } from '../components/sign.tsx';
import { explanationOf } from '../components/marks.tsx';
import { Sparkline } from '../charts/line-chart.tsx';
import { change, f, money } from '../format.ts';
import { useChange, useCompanyData } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { counted, say } from '@obelus/i18n';

export function OverviewPage() {
  const { ws, to, may, workspace } = useCompany();
  const { data, error, refetch } = useCompanyData<Overview>(ws, '/overview');
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  if (data.invoiceCount === 0) {
    return (
      <Empty
        art="waiting"
        title={say`No invoices yet`}
        actions={
          may('review') ? (
            <ButtonLink to={to('/import')} look="primary" size="large" icon={Tray}>
              {say`Import invoices`}
            </ButtonLink>
          ) : null
        }
      >
        {say`Import the e-invoices you received over the last months. The more history there is, the easier it is to see what changed.`}
      </Empty>
    );
  }
  const main = data.money[0] as MoneyRow;
  const others = data.money.slice(1).filter((m) => m.toClaimE4 + m.toAskE4 + m.claimedE4 + m.recoveredE4 > 0);
  const { counts } = data;
  const nothingOpen = counts.claim + counts.ask + counts.alert === 0;

  return (
    <>
      <h1 className="sr-only">{say`Overview of ${workspace.name}`}</h1>
      <section className="lead" aria-label={say`Money`}>
        <div className="lead-figure">
          <p className="label">{main.toClaimE4 > 0 || main.toAskE4 === 0 ? say`To claim back` : say`Worth a question`}</p>
          <p className="amount">{money(main.toClaimE4 > 0 || main.toAskE4 === 0 ? main.toClaimE4 : main.toAskE4, main.currency)}</p>
          <p className="text">
            {nothingOpen
              ? say`Every line of ${counted(data.invoiceCount, 'invoice')} was checked, and nothing is waiting for you.`
              : counts.claim > 0
                ? [say`From ${counted(counts.claim, 'mark')} on invoices that contradict what was agreed or do not add up.`, main.toAskE4 > 0 ? say`Another ${money(main.toAskE4, main.currency)} is worth a question.` : ''].join(' ')
                : say`Prices or charges changed on ${counted(counts.ask, 'line')}, and nothing on file says that you agreed.`}
          </p>
          <div className="form-actions">
            {nothingOpen ? null : (
              <ButtonLink to={to('/marks')} look="primary" size="large">
                {say`Review ${counted(counts.claim + counts.ask + counts.alert, 'mark')}`}
              </ButtonLink>
            )}
            {may('review') ? (
              <ButtonLink to={to('/import')} size="large" icon={Tray}>
                {say`Import invoices`}
              </ButtonLink>
            ) : null}
          </div>
        </div>
        <MoneyTrack row={main} />
      </section>

      {others.length > 0 ? (
        <p className="soft">
          {say`In other currencies: ${others.map((m) => say`${money(m.toClaimE4 + m.toAskE4, m.currency)} open, ${money(m.claimedE4, m.currency)} in claims, ${money(m.recoveredE4, m.currency)} recovered`).join('; ')}.`}
        </p>
      ) : null}

      {data.attention.length > 0 ? (
        <section className="section" style={{ marginTop: '1rem' }}>
          <div className="section-head">
            <h2>{say`Look at this first`}</h2>
          </div>
          <ul className="attention">
            {data.attention.map((item) => (
              <AttentionRow key={item.kind === 'alert' ? item.mark.id : `${item.kind}-${item.claim.id}-${item.kind === 'credit' ? item.creditNote.id : ''}`} item={item} />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="two">
        <section className="section">
          <div className="section-head">
            <h2>{say`Largest marks`}</h2>
            {data.marks.length > 0 ? <Link href={to('/marks')}>{say`See all`}</Link> : null}
          </div>
          {data.marks.length > 0 ? (
            <ul className="mark-list">
              {data.marks.map(({ mark, count: invoices, totalE4 }) => (
                <li key={mark.id}>
                  <Link href={`${to('/marks')}?mark=${mark.id}`} className="mark-row">
                    <Sign weight={mark.weight} />
                    <span>
                      <span className="title">{explanationOf(mark).title}</span>
                      <span className="from">
                        {mark.supplier.name}, {invoices > 1 ? say`on ${invoices} invoices` : mark.invoice.number}
                      </span>
                    </span>
                    <span className="sum">{money(totalE4, mark.currency)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="soft">{say`Nothing is open. New marks appear here after the next import.`}</p>
          )}
        </section>

        <section className="section">
          <div className="section-head">
            <h2>{say`What the same basket costs now`}</h2>
            <p>{say`Prices since your first invoice, weighted by what you buy`}</p>
          </div>
          {data.drift.length > 0 ? (
            <div className="drift">
              {data.drift.map((row) => (
                <Link key={row.supplier.id} href={to(`/suppliers/${row.supplier.id}`)}>
                  <span className="name">{row.supplier.name}</span>
                  <Sparkline points={row.points} shared={[Math.min(98, ...data.drift.flatMap((d) => d.points.map((p) => p[1]))), Math.max(104, ...data.drift.flatMap((d) => d.points.map((p) => p[1])))]} />
                  <span className="value">{change(row.change)}</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="soft">{say`Prices can be compared once a supplier has sent more than one invoice.`}</p>
          )}
        </section>
      </div>

      <p className="soft" style={{ marginTop: '3rem' }}>
        {say`${counted(data.invoiceCount, 'invoice')} with ${counted(data.lineCount, 'line')} from ${counted(data.supplierCount, 'supplier')}, ${data.firstInvoice ? f.date(data.firstInvoice) : ''} to ${data.lastInvoice ? f.date(data.lastInvoice) : ''}.`}
      </p>
    </>
  );
}

/** Where the money is: still open, claimed, or back. */
function MoneyTrack({ row }: { row: MoneyRow }) {
  const open = row.toClaimE4 + row.toAskE4;
  const total = Math.max(1, open, row.claimedE4, row.recoveredE4);
  const rows = [
    { label: say`Found, not decided`, value: open, colour: 'var(--canary)', note: open > 0 && row.toAskE4 > 0 && row.toClaimE4 > 0 ? say`${money(row.toClaimE4, row.currency)} to claim and ${money(row.toAskE4, row.currency)} to ask about` : null },
    { label: say`Claimed, not credited`, value: row.claimedE4, colour: 'var(--text-2)', note: null },
    { label: say`Recovered`, value: row.recoveredE4, colour: 'var(--mint)', note: null },
  ];
  return (
    <dl className="track">
      {rows.map((r) => (
        <div key={r.label}>
          <dt>
            {r.label} <strong>{money(r.value, row.currency)}</strong>
          </dt>
          <dd>
            <span className="bar">{r.value > 0 ? <i style={{ width: `${(r.value / total) * 100}%`, background: r.colour }} /> : null}</span>
            {r.note ? <span className="note">{r.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AttentionRow({ item }: { item: Attention }) {
  const { ws, to, may } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const fail = useFailToast();
  const credit = useChange(ws, (input: { claimId: string; invoiceId: string; amount: string; creditedOn: string }) =>
    api.post(`/w/${ws}/claims/${input.claimId}/credits`, { amount: input.amount, invoiceId: input.invoiceId, creditedOn: input.creditedOn }),
  );
  if (item.kind === 'alert') {
    const { title } = explanationOf(item.mark);
    return (
      <li>
        <Sign weight="alert" />
        <div>
          <p className="what">
            {item.mark.supplier.name}: {title}
          </p>
          <p className="why">
            {say`Invoice ${item.mark.invoice.number} of ${f.date(item.mark.invoice.date)}`}
          </p>
        </div>
        <Button size="small" onClick={() => go(`${to('/marks')}?mark=${item.mark.id}`)}>
          {say`Check it`}
        </Button>
      </li>
    );
  }
  if (item.kind === 'credit') {
    const amount = money(item.creditNote.amountE4, item.creditNote.currency);
    return (
      <li>
        <Receipt size={22} color="var(--mint)" />
        <div>
          <p className="what">
            {say`${item.supplier.name} seems to have credited ${amount}`}
          </p>
          <p className="why">
            {say`Credit note ${item.creditNote.number} of ${f.date(item.creditNote.date)} fits claim ${item.claim.reference}`}
          </p>
        </div>
        {may('review') ? (
          <Button
            size="small"
            busy={credit.isPending}
            onClick={() =>
              credit.mutate(
                { claimId: item.claim.id, invoiceId: item.creditNote.id, amount: (item.creditNote.amountE4 / 10_000).toFixed(2), creditedOn: item.creditNote.date },
                { onSuccess: () => toast(say`${amount} counted towards ${item.claim.reference}.`), onError: fail },
              )
            }
          >
            {say`Count it`}
          </Button>
        ) : null}
      </li>
    );
  }
  return (
    <li>
      <ClockCountdown size={22} color="var(--rose)" />
      <div>
        <p className="what">
          {say`${item.supplier.name} has not answered claim ${item.claim.reference}`}
        </p>
        <p className="why">
          {say`${money(item.outstandingE4, item.currency)} open, deadline was ${f.date(item.deadline)}`}
        </p>
      </div>
      <Button size="small" icon={ArrowRight} onClick={() => go(to(`/claims/${item.claim.id}`))}>
        {say`Remind them`}
      </Button>
    </li>
  );
}
