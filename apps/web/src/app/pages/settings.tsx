import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { UserPlus } from '@phosphor-icons/react/dist/csr/UserPlus';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'wouter';
import { RULES, RULE_IDS, type RuleId, type Weight } from '@obelus/engine';
import { CURRENCIES, countries, PLANS, PLAN_ORDER, type ActivityRow, type ApiTokenRow, type Billing, type BillingInterval, type InviteRow, type PlanId, type Role, type Team } from '@obelus/shared';
import { api, type Failure } from '../api.ts';
import { Button, Checkbox, CopyButton, DecimalInput, Dialog, DownloadLink, Empty, Field, FormProblem, LoadProblem, Loading, Notice, PageHead, Segments, useFailToast, useToast } from '../components/ui.tsx';
import { Sign, WEIGHT_NAMES } from '../components/sign.tsx';
import { ago, clock, f, plural, roundMoney } from '../format.ts';
import { asFailure, useChange, useCompanyData } from '../queries.ts';
import { useCompany, useLeaveCompany } from '../shell/shell.tsx';
import { counted, say, sayLater } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

const SECTIONS = [
  { key: 'company', label: say`Company` },
  { key: 'checks', label: say`Checks` },
  { key: 'team', label: say`Team` },
  { key: 'plan', label: say`Plan` },
  { key: 'keys', label: say`Automatic import` },
  { key: 'activity', label: say`Activity` },
  { key: 'data', label: say`Your data` },
] as const;
type Section = (typeof SECTIONS)[number]['key'];

export function SettingsPage({ section }: { section: string }) {
  const { to } = useCompany();
  const current = SECTIONS.find((s) => s.key === section)?.key ?? 'company';
  const pages: Record<Section, () => ReactNode> = { company: Company, checks: Checks, team: TeamSection, plan: PlanSection, keys: Keys, activity: Activity, data: YourData };
  const Current = pages[current];
  return (
    <>
      <PageHead title={say`Settings`} />
      <div className="settings">
        <nav aria-label={say`Settings sections`}>
          {SECTIONS.map((s) => (
            <Link key={s.key} href={to(`/settings/${s.key}`)} aria-current={s.key === current ? 'page' : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
        <div>
          <Current />
        </div>
      </div>
    </>
  );
}

export function Setting({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  return (
    <section className="setting">
      <header>
        <h2>{title}</h2>
        {about ? <p>{about}</p> : null}
      </header>
      {children}
    </section>
  );
}

// --- Company ---------------------------------------------------------------------------------------------------------

function Company() {
  const { ws, workspace, may } = useCompany();
  const toast = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState({ name: workspace.name, country: workspace.country, currency: workspace.currency, vatId: workspace.vatId ?? '' });
  const save = useChange(ws, () => api.patch(`/w/${ws}`, form), {
    done: () => {
      toast(say`Saved.`);
      void client.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const digest = useChange(ws, (on: boolean) => api.put(`/w/${ws}/digest`, { on }));
  const fail = useFailToast();
  const problems = save.error ? asFailure(save.error).fields : {};
  return (
    <>
      <Setting title={say`Company`}>
        <form
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <fieldset disabled={!may('manage')} style={{ display: 'contents' }}>
            <FormProblem failure={save.error} />
            <Field label={say`Name`} hint={say`Suppliers see it on claim letters.`} problem={problems['name']}>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <div className="form-row">
              <Field label={say`Country`} problem={problems['country']}>
                <select className="input" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })}>
                  {countries().map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={say`Main currency`} problem={problems['currency']}>
                <select className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label={say`VAT number`} optional hint={say`An invoice made out to another VAT number raises an alert.`} problem={problems['vatId']}>
              <input className="input" value={form.vatId} onChange={(e) => setForm({ ...form, vatId: e.target.value })} />
            </Field>
            {may('manage') ? (
              <div className="form-actions">
                <Button type="submit" look="primary" busy={save.isPending}>
                  {say`Save`}
                </Button>
              </div>
            ) : (
              <p className="soft">{say`Only admins can change this.`}</p>
            )}
          </fieldset>
        </form>
      </Setting>
      <Setting title={say`Email to you`} about={say`Only about this company, and only to you.`}>
        <Checkbox
          toggle
          checked={workspace.digest}
          disabled={digest.isPending || workspace.isSample}
          onChange={(e) => digest.mutate(e.target.checked, { onError: fail })}
          label={say`Weekly summary`}
          hint={workspace.isSample ? say`Not for the sample company.` : say`On Monday morning, when something new was found. A changed bank account is always reported right away.`}
        />
      </Setting>
    </>
  );
}

// --- Checks ----------------------------------------------------------------------------------------------------------

const RULE_ABOUT: Record<RuleId, string> = {
  above_agreed: say`The price is higher than the one in the price list.`,
  tier_missed: say`You ordered enough for the lower price but were billed the normal one.`,
  discount_missing: say`The discount from the supplier’s terms was not taken off.`,
  line_math: say`Quantity times price is less than the line total.`,
  total_math: say`Lines, charges and VAT come to less than the amount to pay.`,
  duplicate_invoice: say`The same goods were billed before, or a number was used twice.`,
  repeated_line: say`One line appears twice on the same invoice.`,
  price_increase: say`A price went up since you last accepted it, also in small steps.`,
  pack_shrink: say`There is less in the pack, but the price stayed.`,
  new_charge: say`A fee appears for the first time, or grew.`,
  short_terms: say`You have fewer days to pay than agreed or usual.`,
  bank_changed: say`The invoice names an account you have not paid before.`,
  bank_invalid: say`The check digits of the IBAN are wrong.`,
  wrong_buyer: say`The invoice is made out to another VAT number.`,
};

function Checks() {
  const { ws, workspace, may } = useCompany();
  const toast = useToast();
  const [form, setForm] = useState(workspace.settings);
  const save = useChange(ws, () => api.patch(`/w/${ws}/settings`, form), { done: () => toast(say`Saved. All invoices are checked again.`) });
  const problems = save.error ? asFailure(save.error).fields : {};
  const toggle = (rule: RuleId, on: boolean) => setForm({ ...form, disabledRules: on ? form.disabledRules.filter((r) => r !== rule) : [...form.disabledRules, rule] });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <fieldset disabled={!may('manage')} style={{ display: 'contents' }}>
        <Setting title={say`How strict`} about={say`Small differences are often rounding. Changes apply to all invoices, also earlier ones. Your decisions are kept.`}>
          <FormProblem failure={save.error} />
          <div className="form">
            <Field label={say`Ignore overcharges up to`} hint={say`Compared with an agreed price.`} problem={problems['pricePercent']}>
              <DecimalInput suffix="%" maxWidth="10rem" value={form.pricePercent} onValue={(pricePercent) => setForm({ ...form, pricePercent })} />
            </Field>
            <Field label={say`Mark increases from`} hint={say`Without an agreed price, compared with the last price you accepted.`} problem={problems['increasePercent']}>
              <DecimalInput suffix="%" maxWidth="10rem" value={form.increasePercent} onValue={(increasePercent) => setForm({ ...form, increasePercent })} />
            </Field>
            <Field label={say`Ignore anything worth less than`} problem={problems['minImpact']}>
              <DecimalInput suffix={workspace.currency} maxWidth="10rem" value={form.minImpact} onValue={(minImpact) => setForm({ ...form, minImpact })} />
            </Field>
          </div>
        </Setting>
        {(['claim', 'ask', 'alert'] as Weight[]).map((weight) => (
          <Setting
            key={weight}
            title={weight === 'claim' ? say`Checks that lead to a claim` : weight === 'ask' ? say`Checks that lead to a question` : say`Alerts`}
            about={
              <span style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'start' }}>
                <Sign weight={weight} /> {WEIGHT_NAMES[weight].about}
              </span>
            }
          >
            <div className="form" style={{ gap: '0.9rem' }}>
              {RULE_IDS.filter((r) => RULES[r].weight === weight).map((rule) => (
                <Checkbox key={rule} toggle checked={!form.disabledRules.includes(rule)} onChange={(e) => toggle(rule, e.target.checked)} label={sayLater(RULES[rule].label)} hint={RULE_ABOUT[rule]} />
              ))}
            </div>
          </Setting>
        ))}
        {may('manage') ? (
          <div className="form-actions">
            <Button type="submit" look="primary" busy={save.isPending}>
              {say`Save and check again`}
            </Button>
          </div>
        ) : (
          <p className="soft">{say`Only admins can change this.`}</p>
        )}
      </fieldset>
    </form>
  );
}

// --- Team ------------------------------------------------------------------------------------------------------------

const ROLE_ABOUT: Record<Role, { label: string; about: string }> = {
  owner: { label: say`Owner`, about: say`Everything, including deleting the company.` },
  admin: { label: say`Admin`, about: say`Everything except deleting the company.` },
  reviewer: { label: say`Reviewer`, about: say`Imports invoices, decides on marks and writes claims.` },
  viewer: { label: say`Viewer`, about: say`Looks, but changes nothing.` },
};
const INVITABLE = ['admin', 'reviewer', 'viewer'] as const;

function TeamSection() {
  const { ws, may } = useCompany();
  const leaveCompany = useLeaveCompany();
  const toast = useToast();
  const fail = useFailToast();
  const { data, error, refetch } = useCompanyData<Team>(ws, '/team');
  const [inviting, setInviting] = useState(false);
  const role = useChange(ws, ({ id, to }: { id: string; to: string }) => api.patch(`/w/${ws}/team/members/${id}`, { role: to }), { done: () => toast(say`Role changed.`) });
  const remove = useChange(ws, (id: string) => api.delete(`/w/${ws}/team/members/${id}`));
  const leave = useMutation<unknown, Failure, string>({ mutationFn: (id) => api.delete(`/w/${ws}/team/members/${id}`), onSuccess: () => leaveCompany(ws), onError: fail });
  const withdraw = useChange(ws, (id: string) => api.delete(`/w/${ws}/team/invites/${id}`), { done: () => toast(say`Invitation withdrawn.`) });
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  return (
    <Setting title={say`Team`} about={say`Everyone who works with this company’s invoices. There is no limit, on any plan.`}>
      <div className="table-wrap">
        <table className="table table-stack">
          <thead>
            <tr>
              <th>{say`Name`}</th>
              <th>{say`Role`}</th>
              <th>
                <span className="sr-only">{say`Actions`}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.userId}>
                <td>
                  <span className="strong">{m.name}</span> {m.you ? <span className="soft">{say`(you)`}</span> : null}
                  <br />
                  <span className="soft">{m.email}</span>
                </td>
                <td>
                  {m.role === 'owner' || !may('manage') ? (
                    ROLE_ABOUT[m.role].label
                  ) : (
                    <select className="input" style={{ width: '9rem' }} aria-label={say`Role of ${m.name}`} value={m.role} onChange={(e) => role.mutate({ id: m.userId, to: e.target.value }, { onError: fail })}>
                      {INVITABLE.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_ABOUT[r].label}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="right">
                  {m.role !== 'owner' && (may('manage') || m.you) ? (
                    <Button
                      look="quiet"
                      size="small"
                      busy={leave.isPending || (remove.isPending && remove.variables === m.userId)}
                      onClick={() => (m.you ? leave.mutate(m.userId) : remove.mutate(m.userId, { onError: fail }))}
                    >
                      {m.you ? say`Leave` : say`Remove`}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
            {data.invites.map((i) => (
              <tr key={i.id}>
                <td>
                  <span className="soft">{i.email}</span>
                  <br />
                  <span className="soft">{say`Invited by ${i.invitedBy}, until ${f.shortDate(i.expiresAt)}`}</span>
                </td>
                <td className="soft">{ROLE_ABOUT[i.role].label}</td>
                <td className="right">
                  {may('manage') ? (
                    <Button look="quiet" size="small" onClick={() => withdraw.mutate(i.id, { onError: fail })}>
                      {say`Withdraw`}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {may('manage') ? (
        <div>
          <Button icon={UserPlus} onClick={() => setInviting(true)}>
            {say`Invite someone`}
          </Button>
        </div>
      ) : null}
      {inviting ? <Invite onClose={() => setInviting(false)} /> : null}
    </Setting>
  );
}

function Invite({ onClose }: { onClose: () => void }) {
  const { ws } = useCompany();
  const toast = useToast();
  const [form, setForm] = useState<{ email: string; role: InviteRow['role'] }>({ email: '', role: 'reviewer' });
  const invite = useChange(ws, () => api.post(`/w/${ws}/team/invites`, form), {
    done: () => {
      toast(say`Invitation sent to ${form.email}.`);
      onClose();
    },
  });
  const problems = invite.error ? asFailure(invite.error).fields : {};
  return (
    <Dialog title={say`Invite someone`} onClose={onClose}>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          invite.mutate();
        }}
      >
        <FormProblem failure={invite.error} />
        <Field label={say`Email address`} problem={problems['email']}>
          <input className="input" type="email" autoFocus autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <div className="form" style={{ gap: '0.7rem' }} role="radiogroup" aria-label={say`Role`}>
          {INVITABLE.map((r) => (
            <Checkbox key={r} kind="radio" name="role" checked={form.role === r} onChange={() => setForm({ ...form, role: r })} label={ROLE_ABOUT[r].label} hint={ROLE_ABOUT[r].about} />
          ))}
        </div>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={invite.isPending}>
            {say`Send invitation`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// --- Plan ------------------------------------------------------------------------------------------------------------

function PlanSection() {
  const { ws } = useCompany();
  const [params] = useSearchParams();
  const fail = useFailToast();
  const { data, error, refetch } = useCompanyData<Billing>(ws, '/billing');
  const [chosen, setInterval] = useState<BillingInterval | null>(null);
  const leave = { onSuccess: ({ url }: { url: string }) => window.location.assign(url), onError: fail };
  const checkout = useMutation<{ url: string }, Failure, { plan: PlanId; interval: BillingInterval }>({ mutationFn: (input) => api.post(`/w/${ws}/billing/checkout`, input) });
  const portal = useMutation<{ url: string }, Failure>({ mutationFn: () => api.post(`/w/${ws}/billing/portal`) });
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const { usage } = data;
  const plan = PLANS[usage.plan];
  const interval = chosen ?? data.interval ?? 'year';
  const subscribed = usage.plan !== 'free';
  const used = Math.min(usage.used, usage.limit);
  const outcome = params.get('checkout');
  return (
    <>
      <Setting
        title={say`Plan`}
        about={
          subscribed
            ? [
                data.interval === 'year' ? say`${plan.name}, paid by the year.` : say`${plan.name}, paid by the month.`,
                !data.periodEnd ? '' : data.cancelAtPeriodEnd ? say`Ends on ${f.date(data.periodEnd)}.` : say`Renews on ${f.date(data.periodEnd)}.`,
              ].join(' ')
            : say`You are on the free plan. Every check, letter and colleague is included in every plan. You only pay for how many invoices are checked.`
        }
      >
        {outcome === 'done' && !subscribed ? (
          <Notice tone="mint" action={<Button size="small" onClick={() => void refetch()}>{say`Refresh`}</Button>}>
            {rich`${<strong>{say`Thank you.`}</strong>} Your payment is being confirmed. That usually takes a few seconds.`}
          </Notice>
        ) : outcome === 'done' ? (
          <Notice tone="mint">
            {rich`${<strong>{say`Thank you.`}</strong>} You are on the ${plan.name} plan now.`}
          </Notice>
        ) : null}
        {data.status === 'past_due' ? <Notice tone="rose">{say`The last payment did not go through. Please check your card, so that the plan is not interrupted.`}</Notice> : null}
        {usage.starterLeft > 0 ? (
          <div className="meter">
            <div>
              <span>{say`Free starter checks`}</span>
              <span className="num">{say`${usage.starterLeft} of 300 left`}</span>
            </div>
            <div className="bar">
              <i style={{ width: `${(usage.starterLeft / 300) * 100}%` }} />
            </div>
          </div>
        ) : null}
        <div className={`meter ${usage.used >= usage.limit ? 'full' : ''}`}>
          <div>
            <span>{say`Invoices this month`}</span>
            <span className="num">
              {say`${used} of ${usage.limit}##used up`}
            </span>
          </div>
          <div className="bar">{used > 0 ? <i style={{ width: `${(used / usage.limit) * 100}%` }} /> : null}</div>
        </div>
        {subscribed && data.canManage && data.enabled ? (
          <div>
            <Button busy={portal.isPending} onClick={() => portal.mutate(undefined, leave)}>
              {say`Manage subscription`}
            </Button>
          </div>
        ) : null}
      </Setting>

      <Setting title={say`All plans`} about={say`Prices without VAT. Change or cancel whenever you like.`}>
        <Segments
          label={say`Billing period`}
          value={interval}
          onChange={setInterval}
          options={[
            { value: 'month', label: say`Monthly` },
            { value: 'year', label: say`Yearly, two months free` },
          ]}
        />
        <div className="plans">
          {PLAN_ORDER.map((id) => {
            const p = PLANS[id];
            const current = id === usage.plan;
            return (
              <section key={id} className={current ? 'current' : ''}>
                <h3>
                  {sayLater(p.name)} {current ? <span className="tag tag-canary">{say`Yours##the current plan`}</span> : null}
                </h3>
                <p className="price">
                  {roundMoney(p.price[interval] * 10_000, 'EUR')} <small>{id === 'free' ? say`for good` : interval === 'year' ? say`a year` : say`a month`}</small>
                </p>
                <ul>
                  <li>{say`${p.invoicesPerMonth} invoices a month`}</li>
                  <li>{p.companies === null ? say`Any number of companies` : plural(p.companies, 'company', 'companies')}</li>
                  {id === 'free' ? <li>{say`First 300 invoices on top`}</li> : null}
                </ul>
                {id === 'free' || current || !data.canManage ? (
                  <span />
                ) : (
                  <Button
                    size="small"
                    look={id === 'business' && !subscribed ? 'primary' : 'normal'}
                    disabled={!data.enabled}
                    busy={checkout.isPending && checkout.variables?.plan === id}
                    onClick={() => (subscribed ? portal.mutate(undefined, leave) : checkout.mutate({ plan: id, interval }, leave))}
                  >
                    {subscribed ? say`Switch` : say`Choose`}
                  </Button>
                )}
              </section>
            );
          })}
        </div>
        {data.enabled ? null : <Notice>{say`Payments are not set up on this server yet, so plans cannot be bought. See the deployment guide.`}</Notice>}
        {data.canManage ? null : <p className="soft">{say`Only the owner of the account can change the plan.`}</p>}
        <p className="soft">{say`Payments are handled by Stripe. Card details never reach Obelus.`}</p>
      </Setting>
    </>
  );
}

// --- Automatic import ------------------------------------------------------------------------------------------------

function Keys() {
  const { ws, may } = useCompany();
  const fail = useFailToast();
  const { data, error, refetch } = useCompanyData<ApiTokenRow[]>(ws, '/keys', { enabled: may('manage') });
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const create = useChange(ws, () => api.post<{ key: string }>(`/w/${ws}/keys`, { name }), {
    done: ({ key }) => {
      setFresh(key);
      setName('');
    },
  });
  const remove = useChange(ws, (id: string) => api.delete(`/w/${ws}/keys/${id}`));
  if (!may('manage')) return <Notice>{say`Only admins can set up automatic import.`}</Notice>;
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  const command = `node obelus-courier.mjs --server ${window.location.origin} --folder "C:\\Invoices"`;
  return (
    <>
      <Setting title={say`Access keys`} about={say`With a key, another program can add invoices to this company and read its marks and claims. It cannot change prices, decide on marks or send anything.`}>
        {fresh ? (
          <Notice tone="canary">
            {rich`${<strong>{say`Copy this key now.`}</strong>} It is shown only once.`}
            <div className="secret" style={{ marginTop: '0.75rem' }}>
              <code>{fresh}</code>
              <CopyButton text={fresh} />
            </div>
          </Notice>
        ) : null}
        {data && data.length > 0 ? (
          <dl className="facts">
            {data.map((key) => (
              <div key={key.id}>
                <dt style={{ color: 'var(--text)' }}>
                  {key.name} <span className="soft">{say`ends in ${key.hint}`}</span>
                </dt>
                <dd>
                  <Button look="quiet" size="small" icon={Trash} aria-label={say`Delete ${key.name}`} onClick={() => remove.mutate(key.id, { onError: fail })} />
                </dd>
                <dd className="note">
                  {say`Created by ${key.createdBy} ${ago(key.createdAt)}.`} {key.lastUsedAt ? say`Last used ${ago(key.lastUsedAt)}.` : say`Never used.`}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <form
          className="form-actions"
          style={{ alignItems: 'end' }}
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div style={{ flex: '1 1 14rem' }}>
            <Field label={say`New key`} problem={create.error ? (asFailure(create.error).fields['name'] ?? asFailure(create.error).message) : undefined}>
              <input className="input" placeholder={say`Where it is used, such as Office PC`} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" icon={Plus} busy={create.isPending}>
            {say`Create key`}
          </Button>
        </form>
      </Setting>
      <Setting title={say`Folder watcher`} about={say`A small program that watches a folder on your computer and imports every new invoice you save there. It needs Node.js 22 or newer and a key from above.`}>
        <ol className="todo">
          <li>
            <a className="btn btn-small" href="/api/courier" download>
              <DownloadSimple size={17} />
              {say`Download the folder watcher`}
            </a>
          </li>
          <li>
            {say`Open a terminal where you saved it, put in the folder you want to watch, and run this:`}
            <div className="secret">
              <code>{command}</code>
              <CopyButton text={command} />
            </div>
          </li>
          <li>{say`Paste a key when it asks for one. It remembers the key for next time.`}</li>
        </ol>
        <p className="soft">{say`Your files are only read. They are never changed, moved or deleted.`}</p>
      </Setting>
    </>
  );
}

// --- Activity --------------------------------------------------------------------------------------------------------

function Activity() {
  const { ws } = useCompany();
  const [older, setOlder] = useState<ActivityRow[]>([]);
  const { data, error, refetch } = useCompanyData<ActivityRow[]>(ws, '/activity');
  const load = useMutation<ActivityRow[], Failure, number>({ mutationFn: (before) => api.get(`/w/${ws}/activity?before=${before}`), onSuccess: (rows) => setOlder((old) => [...old, ...rows]) });
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const rows = [...data, ...older];
  const last = rows[rows.length - 1];
  const more = (load.data ?? data).length >= 60;
  return (
    <Setting title={say`Activity`} about={say`Who did what, newest first.`}>
      {rows.length === 0 ? <Empty title={say`Nothing yet`} /> : null}
      <ul className="timeline" style={{ fontSize: 'inherit' }}>
        {rows.map((a) => (
          <li key={a.id}>
            <span>
              {a.by ?? say`Someone who left`} {activityText(a)}
            </span>
            <small>
              {f.date(a.at)}, {clock(a.at)}
            </small>
          </li>
        ))}
      </ul>
      {more && last ? (
        <div>
          <Button busy={load.isPending} onClick={() => load.mutate(last.id)}>
            {say`Show older`}
          </Button>
        </div>
      ) : null}
    </Setting>
  );
}

/** What someone did, as it reads after their name. */
function activityText({ action, details: d }: ActivityRow): string {
  const text = (key: string, otherwise = '') => d[key] ?? otherwise;
  const invoice = text('invoice', say`an invoice`);
  const supplier = text('supplier', say`a supplier`);
  const item = text('item', say`a product`);
  const role = d['role'] && d['role'] in ROLE_ABOUT ? ROLE_ABOUT[d['role'] as Role].label : text('role');
  const claim = text('reference');
  const texts: Record<string, () => string> = {
    company_created: () => say`set up the company`,
    company_updated: () => say`changed the company details`,
    checks_updated: () => say`changed how strict the checks are`,
    member_invited: () => say`invited ${text('email')} as ${role}`,
    member_joined: () => say`joined`,
    member_left: () => say`left`,
    member_removed: () => say`removed ${text('name')}`,
    member_role_changed: () => say`changed the role of ${text('name')} to ${role}`,
    key_created: () => say`created the access key “${text('name')}”`,
    key_deleted: () => say`deleted the access key “${text('name')}”`,
    prices_agreed: () => say`agreed to ${counted(Number(text('count', '0')), 'price')} of ${supplier} (${text('list')})`,
    price_list_deleted: () => say`deleted the price list “${text('list')}” of ${supplier}`,
    charge_allowed: () => say`allowed “${text('charge')}” for ${supplier}`,
    supplier_updated: () => say`changed the terms of ${supplier}`,
    suppliers_merged: () => say`joined ${text('other')} with ${supplier}`,
    supplier_deleted: () => say`deleted the supplier ${supplier}`,
    invoice_deleted: () => say`deleted invoice ${invoice} from ${supplier}`,
    mark_stand: () => say`let a mark stand on ${invoice} from ${supplier}`,
    marks_stand: () => say`let ${counted(Number(text('count', '0')), 'mark')} stand`,
    mark_reopen: () => say`opened a mark again on ${invoice} from ${supplier}`,
    mark_accept_price: () => say`accepted a new price for ${item} on ${invoice} from ${supplier}`,
    mark_hold_price: () => say`held the old price of ${item} on ${invoice} from ${supplier}`,
    mark_float_price: () => say`stopped watching the price of ${item} from ${supplier}`,
    mark_allow_charge: () => say`allowed a surcharge on ${invoice} from ${supplier}`,
    mark_confirm_account: () => say`confirmed the bank account ${text('account')} of ${supplier}`,
    claim_created: () => say`started claim ${claim} to ${supplier}`,
    claim_sent: () => say`sent claim ${claim} to ${supplier}`,
    claim_reminded: () => say`reminded ${supplier} about claim ${claim}`,
    claim_credited: () => (d['amount'] ? say`recorded ${f.money(d['amount'], d['currency'] ?? 'EUR')} for claim ${claim}` : say`recorded a credit for claim ${claim}`),
    claim_credit_removed: () => say`removed a credit from claim ${claim}`,
    claim_settled: () => say`closed claim ${claim}`,
    claim_withdrawn: () => say`withdrew claim ${claim}`,
    claim_reopened: () => say`opened claim ${claim} again`,
  };
  return texts[action]?.() ?? action.replaceAll('_', ' ');
}

// --- Data ------------------------------------------------------------------------------------------------------------

function YourData() {
  const { ws, workspace, may } = useCompany();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <Setting title={say`Take it with you`} about={say`A ZIP with all invoices, marks, claims, prices and suppliers as tables, plus the original files.`}>
        {may('manage') ? (
          <div>
            <DownloadLink href={`/api/w/${ws}/export`} icon={DownloadSimple}>
              {say`Download everything`}
            </DownloadLink>
          </div>
        ) : (
          <p className="soft">{say`Only admins can export.`}</p>
        )}
      </Setting>
      {may('own') ? (
        <Setting title={workspace.isSample ? say`Remove the sample company` : say`Delete this company`} about={say`All invoices, claims and prices are deleted for everyone, right away and for good.`}>
          <div>
            <Button look="danger" icon={Trash} onClick={() => setDeleting(true)}>
              {say`Delete ${workspace.name}`}
            </Button>
          </div>
        </Setting>
      ) : null}
      {deleting ? <DeleteCompany onClose={() => setDeleting(false)} /> : null}
    </>
  );
}

function DeleteCompany({ onClose }: { onClose: () => void }) {
  const { ws, workspace } = useCompany();
  const [confirm, setConfirm] = useState('');
  const leave = useLeaveCompany();
  const toast = useToast();
  const remove = useMutation<unknown, Failure>({
    mutationFn: () => api.delete(`/w/${ws}`, { confirm }),
    onSuccess: () => {
      leave(ws);
      toast(say`${workspace.name} was deleted.`, { tone: 'plain' });
    },
  });
  return (
    <Dialog title={say`Delete this company?`} onClose={onClose}>
      <p>
        {rich`This removes every invoice, claim and price of ${<strong style={{ color: 'var(--text)' }}>{workspace.name}</strong>}. It cannot be undone. Download your data first if you may need it.`}
      </p>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          remove.mutate();
        }}
      >
        <Field label={say`Type the name of the company to confirm`} problem={remove.error?.fields['confirm'] ?? remove.error?.message}>
          <input className="input" autoFocus autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Button type="submit" look="danger" busy={remove.isPending} disabled={confirm.trim() !== workspace.name}>
            {say`Delete for good`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
