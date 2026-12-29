import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { Flask } from '@phosphor-icons/react/dist/csr/Flask';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { COUNTRIES, CURRENCIES, countries, type Me } from '@obelus/shared';
import { api, type Failure } from '../api.ts';
import { Button, Field, FormProblem, Notice } from '../components/ui.tsx';
import { rememberCompany, useSignOut } from '../shell/shell.tsx';
import { Entry } from './auth.tsx';
import { say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

/** The first page after signing up: start with real invoices, or look around first. */
export function WelcomePage({ me }: { me: Me }) {
  const [, go] = useLocation();
  const client = useQueryClient();
  const signOut = useSignOut();
  const sample = useMutation<{ id: string }, Failure>({
    mutationFn: () => api.post('/workspaces/sample'),
    onSuccess: async ({ id }) => {
      rememberCompany(id);
      await client.invalidateQueries({ queryKey: ['me'] });
      go(`/w/${id}`);
    },
  });
  return (
    <Entry wide>
      <div>
        <h1>{say`Welcome, ${me.user.name.split(' ')[0]}`}</h1>
        <p className="intro">{say`How would you like to start?`}</p>
      </div>
      {sample.error ? <Notice tone="rose">{sample.error.message}</Notice> : null}
      <div className="choices">
        <button type="button" onClick={() => go('/welcome/company')}>
          <Tray size={28} />
          <span>
            <strong>{say`Check my own invoices`}</strong>
            <span>{say`Set up your company, then drop in the e-invoices you have. Takes about two minutes.`}</span>
          </span>
          <CaretRight size={18} />
        </button>
        <button type="button" onClick={() => sample.mutate()} disabled={sample.isPending}>
          <Flask size={28} />
          <span>
            <strong>{sample.isPending ? say`Checking 87 sample invoices` : say`Look around with sample invoices`}</strong>
            <span>{say`A small bakery, six suppliers and a year of invoices. Does not use up your free checks.`}</span>
          </span>
          {sample.isPending ? <span className="spinner" /> : <CaretRight size={18} />}
        </button>
      </div>
      <p className="below">
        {rich`Signed in as ${me.user.email}. ${<button type="button" className="link" onClick={() => void signOut()}>
          {say`Sign out`}
        </button>}`}
      </p>
    </Entry>
  );
}

/** The country that goes with the language of the browser. English is used everywhere, so it says nothing. */
function likelyCountry(): (typeof COUNTRIES)[number] | undefined {
  for (const tag of navigator.languages) {
    const { language, region } = new Intl.Locale(tag).maximize();
    const country = language === 'en' ? undefined : COUNTRIES.find((c) => c.code === region);
    if (country) return country;
  }
  return undefined;
}

export function NewCompanyPage({ me }: { me: Me }) {
  const [, go] = useLocation();
  const client = useQueryClient();
  const [form, setForm] = useState(() => {
    const country = likelyCountry();
    return { name: '', country: country?.code ?? '', currency: country?.currency ?? 'EUR', vatId: '' };
  });
  const create = useMutation<{ id: string }, Failure>({
    mutationFn: () => api.post('/workspaces', form),
    onSuccess: async ({ id }) => {
      rememberCompany(id);
      await client.invalidateQueries({ queryKey: ['me'] });
      go(`/w/${id}/import`);
    },
  });
  return (
    <Entry wide>
      <div>
        <h1>{say`Your company`}</h1>
        <p className="intro">{say`The company that receives the invoices.`}</p>
      </div>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        {create.error?.code === 'company_limit' ? (
          <Notice tone="canary" action={<Link href={`/w/${me.workspaces.find((w) => !w.isSample && w.role === 'owner')?.id}/settings/plan`} className="btn btn-small">{say`See plans`}</Link>}>
            {create.error.message}
          </Notice>
        ) : (
          <FormProblem failure={create.error} />
        )}
        <Field label={say`Company name`} problem={create.error?.fields['name']}>
          <input className="input" autoComplete="organization" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <div className="form-row">
          <Field label={say`Country`} problem={create.error?.fields['country']}>
            <select
              className="input"
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value, currency: COUNTRIES.find((c) => c.code === e.target.value)?.currency ?? form.currency })}
            >
              <option value="" disabled>
                {say`Choose`}
              </option>
              {countries().map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={say`Currency`} problem={create.error?.fields['currency']}>
            <select className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={say`VAT number`} optional problem={create.error?.fields['vatId']} hint={say`Lets us warn you when an invoice is addressed to someone else.`}>
          <input className="input" autoComplete="off" value={form.vatId} onChange={(e) => setForm({ ...form, vatId: e.target.value })} />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={create.isPending}>
          {say`Continue`}
        </Button>
      </form>
      <p className="below">
        <Link href={me.workspaces[0] ? `/w/${me.workspaces[0].id}` : '/welcome'}>{say`Go back`}</Link>
      </p>
    </Entry>
  );
}
