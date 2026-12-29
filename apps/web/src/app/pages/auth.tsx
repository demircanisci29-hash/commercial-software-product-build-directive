import { ArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { EnvelopeSimple } from '@phosphor-icons/react/dist/csr/EnvelopeSimple';
import { Eye } from '@phosphor-icons/react/dist/csr/Eye';
import { EyeSlash } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import { auditSupplier, readXmlInvoices, toE4, type Invoice } from '@obelus/engine';
import { sampleSet } from '@obelus/samples';
import type { InviteInfo, MarkRow, Me, SignInResult } from '@obelus/shared';
import { api, type Failure } from '../api.ts';
import { Button, ButtonLink, Field, FormProblem, LoadProblem, Loading, Notice } from '../components/ui.tsx';
import { LanguagePicker } from '../components/language.tsx';
import { Logo } from '../components/sign.tsx';
import { Paper } from '../components/paper.tsx';
import { localToday } from '../format.ts';
import { useMe, usePublicInfo } from '../queries.ts';
import { lastCompany, useSignOut } from '../shell/shell.tsx';
import { say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

/** Two halves: the form, and a sheet of paper that shows what the product does. */
export function Entry({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="entry">
      <main className="entry-form">
        <a href="/" className="logo-link" aria-label={say`Obelus, home page`}>
          <Logo size={22} />
        </a>
        <div className={wide ? 'wide-form' : ''}>{children}</div>
        <LanguagePicker />
      </main>
      <aside className="entry-art" aria-hidden="true" inert>
        <ExamplePaper />
      </aside>
    </div>
  );
}

/** A made-up invoice, read and checked in the browser by the same code as every other one. */
function readExample(): { invoice: Invoice; rows: MarkRow[] } | null {
  const files = sampleSet(localToday()).files.filter((f) => f.supplier === 'dairy');
  const invoices = files.map((file) => ({ id: file.name, invoice: readXmlInvoices(file.xml)[0] as Invoice }));
  const { marks } = auditSupplier({ invoices });
  const best = marks.find((m) => m.rule === 'pack_shrink')?.invoiceId;
  const surcharge = marks.find((m) => m.rule === 'new_charge');
  const invoice = invoices.find((i) => i.id === surcharge?.invoiceId)?.invoice;
  if (!invoice || !best) return null;
  const rows = marks
    .filter((m) => m.invoiceId === surcharge?.invoiceId || m.invoiceId === best)
    .map((m, i): MarkRow => ({ ...m, id: String(i), status: 'open', impactE4: toE4(m.impact), itemName: null, itemCode: null, supplier: { id: '', name: '' }, invoice: { id: '', number: '', date: '' }, claim: null, note: null, decidedBy: null, decidedAt: null }));
  return { invoice, rows };
}

function ExamplePaper() {
  const [example] = useState(readExample);
  return example ? <Paper invoice={example.invoice} marks={example.rows} /> : null;
}

export function PasswordInput({ strength = false, ...props }: InputHTMLAttributes<HTMLInputElement> & { strength?: boolean }) {
  const [visible, setVisible] = useState(false);
  const value = String(props.value ?? '');
  const score = strength ? rate(value) : 0;
  return (
    <div style={{ display: 'grid', gap: '0.5rem' }}>
      <div className="input-group">
        <input className="input" {...props} type={visible ? 'text' : 'password'} style={{ paddingRight: '2.9rem' }} />
        <Button look="quiet" size="small" icon={visible ? EyeSlash : Eye} aria-label={visible ? say`Hide password` : say`Show password`} aria-pressed={visible} onClick={() => setVisible((v) => !v)} />
      </div>
      {strength && value ? (
        <div className="strength" style={{ ['--strength' as string]: score < 2 ? 'var(--rose)' : score < 4 ? 'var(--canary)' : 'var(--mint)' }} role="img" aria-label={say`Password strength ${score} of 4`}>
          {[1, 2, 3, 4].map((n) => (
            <i key={n} className={n <= score ? 'on' : ''} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A rough guide. Length counts most. The server has the last word. */
function rate(password: string): number {
  if (password.length < 10) return 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w]/].filter((r) => r.test(password)).length;
  return Math.min(4, 1 + (password.length >= 12 ? 1 : 0) + (password.length >= 16 ? 1 : 0) + (kinds >= 3 ? 1 : 0) || 1) as number;
}

/** Where to go after signing in: the page that was asked for, otherwise the last company. */
function useArrive(): (me: Me) => void {
  const [, go] = useLocation();
  const [params] = useSearchParams();
  return (me) => {
    const next = params.get('next');
    if (next && /^\/(w|account|invite)[/?]/.test(next)) go(next, { replace: true });
    else {
      const company = lastCompany(me);
      go(company ? `/w/${company}` : '/welcome', { replace: true });
    }
  };
}

function useSignedIn() {
  const client = useQueryClient();
  const arrive = useArrive();
  return async () => {
    const me = await api.get<Me>('/auth/me');
    client.setQueryData(['me'], me);
    arrive(me);
  };
}

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [secondStep, setSecondStep] = useState(false);
  const [params] = useSearchParams();
  const info = usePublicInfo();
  const signedIn = useSignedIn();
  const signIn = useMutation<SignInResult, Failure>({
    mutationFn: () => api.post<SignInResult>('/auth/signin', { email, password }),
    onSuccess: (result) => (result.stage === 'full' ? signedIn() : setSecondStep(true)),
  });
  if (secondStep) return <SecondStep onBack={() => setSecondStep(false)} />;
  return (
    <Entry>
      <div>
        <h1>{say`Sign in`}</h1>
        {params.get('ended') ? <p className="intro">{say`You were signed out. Sign in to continue where you left off.`}</p> : null}
      </div>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          signIn.mutate();
        }}
      >
        <FormProblem failure={signIn.error} />
        <Field label={say`Email address`} problem={signIn.error?.fields['email']}>
          <input className="input" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={say`Password`} problem={signIn.error?.fields['password']}>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={signIn.isPending}>
          {say`Sign in`}
        </Button>
      </form>
      <p className="below">
        <Link href="/forgot">{say`Forgot your password?`}</Link>
        {info.data?.signupsOpen === false ? null : (
          <>
            {' '}
            {rich`New here? ${<Link href="/signup">{say`Create an account`}</Link>}`}
          </>
        )}
      </p>
    </Entry>
  );
}

function SecondStep({ onBack }: { onBack: () => void }) {
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const signedIn = useSignedIn();
  const finish = useMutation<SignInResult, Failure, string>({ mutationFn: (value) => api.post<SignInResult>('/auth/signin/second-step', { code: value }), onSuccess: signedIn });
  return (
    <Entry>
      <div>
        <h1>{say`One more step`}</h1>
        <p className="intro">{recovery ? say`Enter one of the recovery codes you saved when you switched on two-factor sign-in.` : say`Enter the six digits from your authenticator app.`}</p>
      </div>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          finish.mutate(code);
        }}
      >
        <Field label={recovery ? say`Recovery code` : say`Code`} problem={finish.error?.fields['code'] ?? finish.error?.message}>
          <input
            key={String(recovery)}
            className="input num"
            autoFocus
            autoComplete="one-time-code"
            inputMode={recovery ? 'text' : 'numeric'}
            maxLength={recovery ? 9 : 7}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              // Six digits are complete, so there is nothing left to press.
              if (!recovery && /^\d{6}$/.test(e.target.value.replace(/\s/g, '')) && !finish.isPending) finish.mutate(e.target.value);
            }}
          />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={finish.isPending}>
          {say`Continue`}
        </Button>
      </form>
      <p className="below">
        {rich`${<button type="button" className="link" onClick={() => setRecovery((r) => !r)}>
          {recovery ? say`Use the app instead` : say`Use a recovery code`}
        </button>} or ${<button type="button" className="link" onClick={onBack}>
          {say`go back`}
        </button>}`}
      </p>
    </Entry>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const invite = params.get('invite');
  const [form, setForm] = useState({ name: '', email: params.get('email') ?? '', password: '' });
  const client = useQueryClient();
  const arrive = useArrive();
  const info = usePublicInfo();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((old) => ({ ...old, [key]: e.target.value }));
  const signUp = useMutation<Me, Failure>({
    mutationFn: () => api.post<Me>('/auth/signup', { ...form, ...(invite ? { invite } : {}) }),
    onSuccess: (me) => {
      client.setQueryData(['me'], me);
      arrive(me);
    },
  });
  if (info.data?.signupsOpen === false && !invite) {
    return (
      <Entry>
        <h1>{say`By invitation only`}</h1>
        <p className="intro">{say`New accounts on this server need an invitation from someone who already uses it.`}</p>
        <ButtonLink to="/login">{say`Sign in`}</ButtonLink>
      </Entry>
    );
  }
  return (
    <Entry>
      <div>
        <h1>{say`Create your account`}</h1>
        <p className="intro">{say`Your first 300 invoices are checked for free. No card needed.`}</p>
      </div>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          signUp.mutate();
        }}
      >
        <FormProblem failure={signUp.error} />
        <Field label={say`Your name`} problem={signUp.error?.fields['name']} hint={say`Suppliers see it under your claim letters.`}>
          <input className="input" autoComplete="name" autoFocus value={form.name} onChange={set('name')} />
        </Field>
        <Field label={say`Email address`} problem={signUp.error?.fields['email']}>
          <input className="input" type="email" autoComplete="username" value={form.email} readOnly={Boolean(invite && params.get('email'))} onChange={set('email')} />
        </Field>
        <Field label={say`Password`} problem={signUp.error?.fields['password']} hint={say`At least 10 characters. A few random words work well.`}>
          <PasswordInput autoComplete="new-password" strength value={form.password} onChange={set('password')} />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={signUp.isPending}>
          {say`Create account`}
        </Button>
        <p className="below">
          {rich`By creating an account you accept the ${<a href="/terms">{say`terms`}</a>} and the ${<a href="/privacy">{say`privacy policy`}</a>}.`}
        </p>
      </form>
      <p className="below">
        {rich`Already have an account? ${<Link href={invite ? `/login?next=${encodeURIComponent(`/invite?token=${invite}`)}` : '/login'}>{say`Sign in`}</Link>}`}
      </p>
    </Entry>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState('');
  const send = useMutation<unknown, Failure>({ mutationFn: () => api.post('/auth/forgot', { email }) });
  if (send.isSuccess) {
    return (
      <Entry>
        <EnvelopeSimple size={40} color="var(--canary)" />
        <div>
          <h1>{say`Look in your inbox`}</h1>
          <p className="intro">{say`If ${email} has an account, a link to choose a new password is on its way. It works for one hour.`}</p>
        </div>
        <p className="below">
          {rich`Nothing there? Check the spam folder or ${<button type="button" className="link" onClick={() => send.reset()}>{say`try another address`}</button>}.`}
        </p>
      </Entry>
    );
  }
  return (
    <Entry>
      <div>
        <h1>{say`Forgot your password?`}</h1>
        <p className="intro">{say`Enter your email address and we send you a link to choose a new one.`}</p>
      </div>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <FormProblem failure={send.error} />
        <Field label={say`Email address`} problem={send.error?.fields['email']}>
          <input className="input" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={send.isPending}>
          {say`Send the link`}
        </Button>
      </form>
      <p className="below">
        <Link href="/login">{say`Back to sign in`}</Link>
      </p>
    </Entry>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [, go] = useLocation();
  const signedIn = useSignedIn();
  const reset = useMutation<SignInResult, Failure>({
    mutationFn: () => api.post<SignInResult>('/auth/reset', { token: params.get('token') ?? '', password }),
    onSuccess: (result) => (result.stage === 'full' ? signedIn() : go('/login')),
  });
  if (reset.error?.code === 'link_expired' || !params.get('token')) return <ExpiredLink message={reset.error?.message ?? say`The link is incomplete.`} to="/forgot" label={say`Ask for a new link`} />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    reset.mutate();
  };
  return (
    <Entry>
      <div>
        <h1>{say`Choose a new password`}</h1>
        <p className="intro">{say`All other devices are signed out when you save it.`}</p>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <FormProblem failure={reset.error} />
        <Field label={say`New password`} problem={reset.error?.fields['password']} hint={say`At least 10 characters.`}>
          <PasswordInput autoComplete="new-password" autoFocus strength value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" look="primary" size="large" wide busy={reset.isPending}>
          {say`Save and sign in`}
        </Button>
      </form>
    </Entry>
  );
}

function ExpiredLink({ message, to, label }: { message: string; to: string; label: string }) {
  return (
    <Entry>
      <div>
        <h1>{say`This link no longer works`}</h1>
        <p className="intro">{message}</p>
      </div>
      <ButtonLink to={to} look="primary">
        {label}
      </ButtonLink>
    </Entry>
  );
}

export function VerifyPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const client = useQueryClient();
  const { mutate, ...verify } = useMutation<{ email: string }, Failure>({
    mutationFn: () => api.post('/auth/verify', { token }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['me'] }),
  });
  const started = useRef(false);
  useEffect(() => {
    // The link works once, so it must not be used twice when the page renders again.
    if (!started.current) mutate();
    started.current = true;
  }, [mutate]);
  if (verify.error) return <ExpiredLink message={verify.error.message} to="/" label={say`Go to Obelus`} />;
  return (
    <Entry>
      {verify.data ? (
        <>
          <div>
            <h1>{say`Address confirmed`}</h1>
            <p className="intro">{say`${verify.data.email} now belongs to your account.`}</p>
          </div>
          <ButtonLink to="/" look="primary" icon={ArrowRight}>
            {say`Continue`}
          </ButtonLink>
        </>
      ) : (
        <Loading rows={3} />
      )}
    </Entry>
  );
}

export function InvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [, go] = useLocation();
  const me = useMe();
  const client = useQueryClient();
  const signOut = useSignOut();
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => api.get<InviteInfo>(`/auth/invite?token=${encodeURIComponent(token)}`), retry: false });
  const accept = useMutation<{ workspaceId: string }, Failure>({
    mutationFn: () => api.post('/auth/invite/accept', { token }),
    onSuccess: async ({ workspaceId }) => {
      await client.invalidateQueries({ queryKey: ['me'] });
      go(`/w/${workspaceId}`);
    },
  });
  if (invite.error) return <ExpiredLink message={invite.error.message} to="/login" label={say`Go to sign in`} />;
  if (!invite.data || me.isPending) {
    return (
      <Entry>
        <Loading rows={3} />
      </Entry>
    );
  }
  const { company, invitedBy, email, hasAccount } = invite.data;
  const here = encodeURIComponent(`/invite?token=${token}`);
  const signedInAs = me.data?.user.email;
  const wrongPerson = signedInAs && signedInAs.toLowerCase() !== email.toLowerCase();
  return (
    <Entry>
      <div>
        <h1>{say`Join ${company}`}</h1>
        <p className="intro">
          {say`${invitedBy} invited ${email} to check supplier invoices together.`}
        </p>
      </div>
      {accept.error ? <Notice tone="rose">{accept.error.message}</Notice> : null}
      {wrongPerson ? (
        <>
          <Notice tone="canary">{say`You are signed in as ${signedInAs}. This invitation is for ${email}.`}</Notice>
          <Button onClick={() => void signOut().then(() => go(`/login?next=${here}`))}>{say`Sign in as someone else`}</Button>
        </>
      ) : signedInAs ? (
        <Button look="primary" size="large" busy={accept.isPending} onClick={() => accept.mutate()}>
          {say`Accept the invitation`}
        </Button>
      ) : hasAccount ? (
        <ButtonLink to={`/login?next=${here}`} look="primary" size="large">
          {say`Sign in to accept`}
        </ButtonLink>
      ) : (
        <ButtonLink to={`/signup?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`} look="primary" size="large">
          {say`Create an account`}
        </ButtonLink>
      )}
    </Entry>
  );
}

export function EntryProblem({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="lonely">
      <Logo />
      <LoadProblem error={error} retry={retry} />
    </div>
  );
}
