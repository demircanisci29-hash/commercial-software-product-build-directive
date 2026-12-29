import { ArrowCounterClockwise } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { EnvelopeSimple } from '@phosphor-icons/react/dist/csr/EnvelopeSimple';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { Receipt } from '@phosphor-icons/react/dist/csr/Receipt';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { LETTERS, LETTER_LANGUAGES, type LetterLanguage } from '@obelus/engine';
import type { ClaimDetail, ClaimRow, ClaimStatus } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, CopyButton, DecimalInput, Dialog, DownloadLink, Empty, Field, LoadProblem, Loading, Notice, PageHead, useFailToast, useToast } from '../components/ui.tsx';
import { LetterSheet } from '../components/letter.tsx';
import { ago, f, localToday, money } from '../format.ts';
import { asFailure, useChange, useCompanyData } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { counted, say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

const STATUS: Record<ClaimStatus, { label: string; tone: string }> = {
  draft: { label: say`Not sent`, tone: 'canary' },
  sent: { label: say`Waiting`, tone: 'sky' },
  settled: { label: say`Settled`, tone: 'mint' },
  withdrawn: { label: say`Withdrawn`, tone: '' },
};

function StatusTag({ claim }: { claim: ClaimRow }) {
  if (claim.overdue) return <span className="tag tag-rose">{say`Overdue`}</span>;
  const { label, tone } = STATUS[claim.status];
  return <span className={`tag ${tone ? `tag-${tone}` : ''}`}>{label}</span>;
}

export function ClaimsPage() {
  const { ws, to } = useCompany();
  const { data, error, refetch } = useCompanyData<ClaimRow[]>(ws, '/claims');
  return (
    <>
      <PageHead title={say`Claims`}>{say`Letters to suppliers, and what came back.`}</PageHead>
      {error ? (
        <LoadProblem error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty art="waiting" title={say`No claims yet`} actions={<ButtonLink to={to('/marks')}>{say`Go to marks`}</ButtonLink>}>
          {say`Choose the marks you want money back for and add them to a claim. Obelus writes the letter, and the claim stays open until the credit note arrives.`}
        </Empty>
      ) : (
        <ClaimTable claims={data} />
      )}
    </>
  );
}

export function ClaimTable({ claims, withSupplier = true }: { claims: ClaimRow[]; withSupplier?: boolean }) {
  const { to } = useCompany();
  const [, go] = useLocation();
  return (
    <div className="table-wrap">
      <table className="table table-stack">
        <thead>
          <tr>
            <th>{say`Claim`}</th>
            {withSupplier ? <th>{say`Supplier`}</th> : null}
            <th>{say`Status`}</th>
            <th>{say`Sent`}</th>
            <th className="right">{say`Claimed`}</th>
            <th className="right">{say`Credited`}</th>
          </tr>
        </thead>
        <tbody>
          {claims.map((c) => (
            <tr key={c.id} className="go" onClick={() => go(to(`/claims/${c.id}`))}>
              <td className="num">
                <Link href={to(`/claims/${c.id}`)} className="row-link" onClick={(e) => e.stopPropagation()}>
                  {c.reference}
                </Link>
              </td>
              {withSupplier ? <td className="strong">{c.supplier.name}</td> : null}
              <td>
                <StatusTag claim={c} />
              </td>
              <td className="soft num wide-only">{c.sentOn ? f.shortDate(c.sentOn) : ''}</td>
              <td className="right">{money(c.totalE4, c.currency)}</td>
              <td className="right wide-only">{c.creditedE4 > 0 ? money(c.creditedE4, c.currency) : <span className="soft">{say`None`}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ClaimPage({ id }: { id: string }) {
  const { ws, to, may, workspace } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const fail = useFailToast();
  const { data: claim, error, refetch } = useCompanyData<ClaimDetail>(ws, `/claims/${id}`, { keep: true });
  const [dialog, setDialog] = useState<'credit' | 'close' | 'discard' | null>(null);
  // While someone types into the letter, the copy to send is not up to date yet.
  const [writing, setWriting] = useState(false);

  const status = useChange(ws, (next: 'sent' | 'reminded' | 'settled' | 'withdrawn' | 'reopened') => api.post(`/w/${ws}/claims/${id}/status`, { to: next }));
  const removeMark = useChange(ws, (mark: string) => api.delete<{ deleted: boolean }>(`/w/${ws}/claims/${id}/marks/${mark}`), {
    done: ({ deleted }) => {
      if (!deleted) return;
      toast(say`The claim was empty, so it was removed.`, { tone: 'plain' });
      go(to('/claims'));
    },
  });
  const removeCredit = useChange(ws, (credit: string) => api.delete(`/w/${ws}/claims/${id}/credits/${credit}`));
  const count = useChange(ws, (s: ClaimDetail['suggestions'][number]) => api.post(`/w/${ws}/claims/${id}/credits`, { amount: (s.amountE4 / 10_000).toFixed(2), invoiceId: s.invoiceId, creditedOn: s.date }), {
    done: (_, s) => toast(say`${money(s.amountE4, claim?.currency ?? 'EUR')} counted.`),
  });

  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!claim) return <Loading />;
  const editable = may('review') && (claim.status === 'draft' || claim.status === 'sent');
  const outstanding = Math.max(0, claim.totalE4 - claim.creditedE4);
  const change = (next: Parameters<typeof status.mutate>[0], message: string) => status.mutate(next, { onSuccess: () => toast(message), onError: fail });
  const mail = `mailto:${encodeURIComponent(claim.supplierEmail ?? '')}?subject=${encodeURIComponent(claim.letter.subject)}&body=${encodeURIComponent(claim.letterText)}`;
  // Mail programs cut off long links, so a long letter is better copied.
  const mailFits = mail.length < 1900;
  const reminding = claim.status === 'sent' && (claim.overdue || claim.remindedOn !== null);

  return (
    <>
      <Link href={to('/claims')} className="crumb">
        <CaretLeft size={14} /> {say`Claims`}
      </Link>
      <PageHead
        title={say`${claim.reference} to ${claim.supplier.name}`}
        actions={
          claim.status === 'draft' && may('review') ? (
            <Button look="quiet" icon={Trash} onClick={() => setDialog('discard')}>
              {say`Discard`}
            </Button>
          ) : null
        }
      >
        {say`${money(claim.totalE4, claim.currency)} for ${counted(claim.markCount, 'mark')}.`} <StatusTag claim={claim} />
      </PageHead>

      <div className="reading">
        <div className="letter-frame">
          <LetterSheet letter={claim.letter} company={workspace.name} supplier={claim.supplier.name} />
        </div>
        <div className="beside">
          {claim.suggestions.map((s) => (
            <section key={s.invoiceId} className="block" style={{ background: 'var(--mint-wash)' }}>
              <div style={{ display: 'flex', gap: '0.8rem' }}>
                <Receipt size={22} color="var(--mint)" style={{ flex: 'none' }} />
                <div>
                  <p>
                    <strong>
                      {rich`Credit note ${<Link href={to(`/invoices/${s.invoiceId}`)}>{s.number}</Link>} for ${money(s.amountE4, claim.currency)}`}
                    </strong>
                  </p>
                  <p className="soft">{s.reason}.</p>
                </div>
              </div>
              {may('review') ? (
                <Button look="primary" busy={count.isPending} onClick={() => count.mutate(s, { onError: fail })}>
                  {say`Count it towards this claim`}
                </Button>
              ) : null}
            </section>
          ))}

          <section className="block">
            <Progress claim={claim} />
            {claim.status === 'draft' || reminding ? (
              <>
                <hr style={{ width: '100%', border: 0, borderTop: '1px solid var(--line)', margin: 0 }} />
                <p className="soft">{claim.status === 'draft' ? say`Send the letter from your own mailbox, so that the supplier can answer you.` : say`The letter is now a reminder that mentions the first one.`}</p>
                <div className="actions">
                  <DownloadLink href={`/api/w/${ws}/claims/${id}/letter.pdf`} icon={DownloadSimple} busy={writing}>
                    {say`Download as PDF`}
                  </DownloadLink>
                  <div className="pair">
                    <CopyButton text={claim.letterText} label={say`Copy text`} busy={writing} />
                    {mailFits && writing ? (
                      <Button busy>{say`Open mail`}</Button>
                    ) : mailFits ? (
                      <a className="btn" href={mail}>
                        <EnvelopeSimple size={18} />
                        {say`Open mail`}
                      </a>
                    ) : null}
                  </div>
                  {may('review') ? (
                    <Button look="primary" busy={status.isPending || writing} onClick={() => (claim.status === 'draft' ? change('sent', say`Good. The claim now waits for a credit note.`) : change('reminded', say`Reminder noted, with a new deadline.`))}>
                      {claim.status === 'draft' ? say`I have sent it` : say`I have sent the reminder`}
                    </Button>
                  ) : null}
                </div>
              </>
            ) : null}
            {claim.status === 'sent' && !reminding ? (
              <DownloadLink href={`/api/w/${ws}/claims/${id}/letter.pdf`} icon={DownloadSimple} busy={writing}>
                {say`Download the letter`}
              </DownloadLink>
            ) : null}
            {(claim.status === 'settled' || claim.status === 'withdrawn') && may('review') ? (
              <Button icon={ArrowCounterClockwise} busy={status.isPending} onClick={() => change('reopened', say`The claim is open again.`)}>
                {say`Open again`}
              </Button>
            ) : null}
          </section>

          <section className="block">
            <h2>{say`Credits`}</h2>
            <dl className="facts">
              <div>
                <dt>{say`Claimed`}</dt>
                <dd>{money(claim.totalE4, claim.currency)}</dd>
              </div>
              {claim.credits.map((credit) => (
                <div key={credit.id}>
                  <dt>
                    {credit.creditNote ? <Link href={to(`/invoices/${credit.creditNote.id}`)}>{credit.creditNote.number}</Link> : credit.note || say`Credit`}
                    <span className="soft"> {f.shortDate(credit.creditedOn)}</span>
                  </dt>
                  <dd>
                    −{money(credit.amountE4, claim.currency)}
                    {may('review') ? (
                      <button type="button" className="link" style={{ marginLeft: '0.5rem', verticalAlign: '-3px' }} aria-label={say`Remove this credit`} onClick={() => removeCredit.mutate(credit.id, { onError: fail })}>
                        <X size={15} />
                      </button>
                    ) : null}
                  </dd>
                </div>
              ))}
              <div className="result">
                <dt>{claim.status === 'settled' || claim.status === 'withdrawn' ? say`Not credited` : say`Still open`}</dt>
                <dd>{money(outstanding, claim.currency)}</dd>
              </div>
            </dl>
            {editable ? (
              <div className="pair actions">
                <Button icon={Plus} onClick={() => setDialog('credit')}>
                  {say`Enter a credit`}
                </Button>
                {claim.status === 'sent' ? (
                  <Button look="quiet" onClick={() => setDialog('close')}>
                    {say`Close the claim`}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>

          {editable ? <LetterSettings claim={claim} onWriting={setWriting} /> : null}

          <section className="block">
            <h2>{say`Marks in this claim`}</h2>
            <ul className="timeline">
              {claim.marks.map((mark) => (
                <li key={mark.id} style={{ gridTemplateColumns: 'minmax(0, 1fr) auto auto', gap: '0.75rem', alignItems: 'start' }}>
                  <span>
                    <Link href={to(`/invoices/${mark.invoice.id}?mark=${mark.id}`)}>{mark.invoice.number}</Link>
                    <small style={{ display: 'block' }}>{mark.itemName ?? say`Whole invoice`}</small>
                  </span>
                  <span className="num">{money(mark.impactE4, mark.currency)}</span>
                  {claim.status === 'draft' && may('review') ? (
                    <button type="button" className="link" aria-label={say`Remove ${mark.invoice.number} from the claim`} disabled={removeMark.isPending} onClick={() => removeMark.mutate(mark.id, { onError: fail })}>
                      <X size={15} />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          <section className="block">
            <h2>{say`History`}</h2>
            <ul className="timeline">
              {claim.history.map((h) => (
                <li key={h.id}>
                  {historyText(h.action, h.details, claim.currency)}
                  <small>
                    {h.by ? `${h.by}, ` : ''}
                    {ago(h.at)}
                  </small>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {dialog === 'credit' ? <AddCredit claim={claim} outstanding={outstanding} onClose={() => setDialog(null)} /> : null}
      {dialog === 'close' ? (
        <Dialog title={say`Close this claim`} onClose={() => setDialog(null)}>
          <p>{say`${money(outstanding, claim.currency)} was not credited.`}</p>
          <div className="actions">
            <Button look="primary" busy={status.isPending} onClick={() => status.mutate('settled', { onSuccess: () => setDialog(null), onError: fail })}>
              {say`Accept what was credited`}
            </Button>
            <Button busy={status.isPending} onClick={() => status.mutate('withdrawn', { onSuccess: () => setDialog(null), onError: fail })}>
              {say`Withdraw the claim`}
            </Button>
          </div>
        </Dialog>
      ) : null}
      {dialog === 'discard' ? <Discard id={id} reference={claim.reference} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function historyText(action: string, details: Record<string, string>, currency: string): string {
  switch (action) {
    case 'claim_created':
      return say`Started`;
    case 'claim_sent':
      return say`Sent to the supplier`;
    case 'claim_reminded':
      return say`Reminder sent`;
    case 'claim_credited':
      return say`${f.money(details['amount'] ?? '0', details['currency'] ?? currency)} credited`;
    case 'claim_credit_removed':
      return say`A credit was removed`;
    case 'claim_settled':
      return say`Closed with what was credited`;
    case 'claim_withdrawn':
      return say`Withdrawn`;
    case 'claim_reopened':
      return say`Opened again`;
    default:
      return action;
  }
}

function Progress({ claim }: { claim: ClaimDetail }) {
  const done = claim.status === 'settled';
  const gone = claim.status === 'withdrawn';
  const steps = [
    { label: say`Letter ready`, note: say`Answer expected by ${f.date(claim.deadline)}`, state: claim.status === 'draft' ? 'now' : 'done', hideNote: claim.status !== 'draft' },
    { label: claim.sentOn ? say`Sent` : say`Send it`, note: claim.sentOn ? f.date(claim.sentOn) : null, state: claim.sentOn ? 'done' : '' },
    ...(claim.remindedOn ? [{ label: say`Reminded`, note: f.date(claim.remindedOn), state: 'done' }] : []),
    {
      label: done ? say`Settled` : gone ? say`Withdrawn` : claim.overdue ? say`No answer yet` : say`Credit note`,
      note: done ? say`${money(claim.creditedE4, claim.currency)} credited` : gone ? null : claim.status === 'sent' ? claim.overdue ? say`Deadline was ${f.date(claim.deadline)}` : say`Expected by ${f.date(claim.deadline)}` : null,
      state: done ? 'done' : claim.overdue ? 'late' : claim.status === 'sent' ? 'now' : '',
    },
  ];
  return (
    <ol className="steps">
      {steps.map((s) => (
        <li key={s.label} className={s.state} aria-current={s.state === 'now' || s.state === 'late' ? 'step' : undefined}>
          <span>
            {s.label}
            {s.note && !('hideNote' in s && s.hideNote) ? <small>{s.note}</small> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

function LetterSettings({ claim, onWriting }: { claim: ClaimDetail; onWriting: (writing: boolean) => void }) {
  const { ws } = useCompany();
  const fail = useFailToast();
  // Only what is being typed is kept here. Otherwise the field shows what is saved.
  const [typed, setTyped] = useState<string | null>(null);
  const save = useChange(ws, (input: { language?: LetterLanguage; message?: string; deadline?: string }) => api.patch(`/w/${ws}/claims/${claim.id}`, input));
  const { mutateAsync } = save;
  const waiting = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flush = useCallback(() => {
    const next = waiting.current;
    if (!next) return;
    clearTimeout(next.timer);
    waiting.current = null;
    // The letter counts as up to date only when nothing newer was typed meanwhile.
    mutateAsync({ message: next.text })
      .then(() => waiting.current === null && setTyped(null))
      .catch(fail)
      .finally(() => waiting.current === null && onWriting(false));
  }, [mutateAsync, fail, onWriting]);
  // Leaving the page saves what was typed last.
  useEffect(() => () => flush(), [flush]);
  return (
    <section className="block">
      <h2>{say`Letter`}</h2>
      <Field label={say`Language`}>
        <select className="input" value={claim.language} onChange={(e) => save.mutate({ language: e.target.value as LetterLanguage }, { onError: fail })}>
          {LETTER_LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {LETTERS[code].languageName}
            </option>
          ))}
        </select>
      </Field>
      <Field label={say`Answer by`} problem={save.error?.fields['deadline']}>
        <input className="input" type="date" min={localToday()} value={claim.deadline} onChange={(e) => e.target.value && save.mutate({ deadline: e.target.value })} />
      </Field>
      <Field label={say`Your own words`} optional hint={save.isPending ? say`Saving` : say`Appears before the request. Saved as you type.`}>
        <textarea
          className="input"
          maxLength={2000}
          value={typed ?? claim.message}
          onBlur={flush}
          onChange={(e) => {
            const text = e.target.value;
            setTyped(text);
            onWriting(true);
            if (waiting.current) clearTimeout(waiting.current.timer);
            waiting.current = { text, timer: setTimeout(flush, 600) };
          }}
        />
      </Field>
    </section>
  );
}

function AddCredit({ claim, outstanding, onClose }: { claim: ClaimDetail; outstanding: number; onClose: () => void }) {
  const { ws } = useCompany();
  const toast = useToast();
  const [form, setForm] = useState({ amount: (outstanding / 10_000).toFixed(2), creditedOn: localToday(), note: '' });
  const add = useChange(ws, () => api.post(`/w/${ws}/claims/${claim.id}/credits`, form), {
    done: () => {
      toast(say`Credit recorded.`);
      onClose();
    },
  });
  const failure = add.error ? asFailure(add.error) : null;
  return (
    <Dialog title={say`Enter a credit`} onClose={onClose}>
      <p>{say`For money that came back without an electronic credit note. E-credit notes are recognised when you import them.`}</p>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate();
        }}
      >
        {failure && Object.keys(failure.fields).length === 0 ? <Notice tone="rose">{failure.message}</Notice> : null}
        <div className="form-row">
          <Field label={say`Amount without VAT`} problem={failure?.fields['amount']}>
            <DecimalInput autoFocus suffix={claim.currency} value={form.amount} onValue={(amount) => setForm({ ...form, amount })} />
          </Field>
          <Field label={say`Date`} problem={failure?.fields['creditedOn']}>
            <input className="input" type="date" value={form.creditedOn} onChange={(e) => setForm({ ...form, creditedOn: e.target.value })} />
          </Field>
        </div>
        <Field label={say`Note`} optional>
          <input className="input" maxLength={200} placeholder={say`Credit note number, or how it was agreed`} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Field>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={add.isPending}>
            {say`Record credit`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Discard({ id, reference, onClose }: { id: string; reference: string; onClose: () => void }) {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const fail = useFailToast();
  const discard = useChange(ws, () => api.delete(`/w/${ws}/claims/${id}`), {
    done: () => {
      toast(say`Draft discarded. Its marks are open again.`, { tone: 'plain' });
      go(to('/claims'));
    },
  });
  return (
    <Dialog title={say`Discard ${reference}?`} onClose={onClose}>
      <p>{say`The letter is deleted, and its marks go back to the list.`}</p>
      <div className="form-actions">
        <Button look="danger" busy={discard.isPending} onClick={() => discard.mutate(undefined, { onError: fail })}>
          {say`Discard draft`}
        </Button>
        <Button look="quiet" onClick={onClose}>
          {say`Cancel`}
        </Button>
      </div>
    </Dialog>
  );
}
