import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useLocation } from 'wouter';
import type { Me, SessionInfo } from '@obelus/shared';
import { api, type Failure } from '../api.ts';
import { Button, CopyButton, Dialog, Field, FormProblem, LoadProblem, Loading, Notice, PageHead, useFailToast, useToast } from '../components/ui.tsx';
import { LanguageSelect } from '../components/language.tsx';
import { QrCode } from '../components/qr.tsx';
import { ago } from '../format.ts';
import { lastCompany, useSignOut } from '../shell/shell.tsx';
import { PasswordInput } from './auth.tsx';
import { Setting } from './settings.tsx';
import { say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

export function AccountPage({ me }: { me: Me }) {
  const signOut = useSignOut();
  const company = lastCompany(me);
  return (
    <main style={{ maxWidth: '48rem', marginInline: 'auto' }}>
      <Link href={company ? `/w/${company}` : '/welcome'} className="crumb">
        <CaretLeft size={14} /> {say`Back`}
      </Link>
      <PageHead
        title={say`Your account`}
        actions={
          <Button icon={SignOut} onClick={() => void signOut()}>
            {say`Sign out`}
          </Button>
        }
      >
        {me.user.email}
      </PageHead>
      <Profile me={me} />
      <Setting title={say`Language`} about={say`For the app and for emails to you. Each supplier gets letters in their own language.`}>
        <div style={{ maxWidth: '14rem' }}>
          <LanguageSelect aria-label={say`Language`} />
        </div>
      </Setting>
      <Email address={me.user.email} />
      <Password />
      <TwoFactor on={me.user.twoFactor} />
      <Devices />
      <DeleteAccount me={me} />
    </main>
  );
}

function Profile({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(me.user.name);
  const save = useMutation<Me, Failure>({
    mutationFn: () => api.patch<Me>('/auth/profile', { name }),
    onSuccess: (next) => {
      client.setQueryData(['me'], next);
      toast(say`Saved.`);
    },
  });
  return (
    <Setting title={say`Name`} about={say`Stands under your claim letters.`}>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <Field label={say`Your name`} problem={save.error?.fields['name'] ?? save.error?.message}>
          <input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" busy={save.isPending}>
            {say`Save name`}
          </Button>
        </div>
      </form>
    </Setting>
  );
}

function Email({ address }: { address: string }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [sentTo, setSentTo] = useState<string | null>(null);
  const change = useMutation<unknown, Failure>({
    mutationFn: () => api.post('/auth/email', form),
    onSuccess: () => {
      setSentTo(form.email);
      setForm({ email: '', password: '' });
    },
  });
  return (
    <Setting title={say`Email address`} about={say`You sign in with ${address}, and our messages go there.`}>
      {sentTo ? (
        <Notice tone="mint">
          {rich`We sent a link to ${<strong>{sentTo}</strong>}. Your address changes when you open it.`}
        </Notice>
      ) : null}
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          change.mutate();
        }}
      >
        <FormProblem failure={change.error} />
        <div className="form-row">
          <Field label={say`New email address`} problem={change.error?.fields['email']}>
            <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={say`Your password`} problem={change.error?.fields['password']}>
            <PasswordInput autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
        </div>
        <div>
          <Button type="submit" busy={change.isPending}>
            {say`Change address`}
          </Button>
        </div>
      </form>
    </Setting>
  );
}

function Password() {
  const toast = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState({ current: '', password: '' });
  const save = useMutation<unknown, Failure>({
    mutationFn: () => api.post('/auth/password', form),
    onSuccess: async () => {
      setForm({ current: '', password: '' });
      toast(say`Password changed. All other devices were signed out.`);
      await client.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
  return (
    <Setting title={say`Password`}>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <FormProblem failure={save.error} />
        <div className="form-row">
          <Field label={say`Current password`} problem={save.error?.fields['current']}>
            <PasswordInput autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
          </Field>
          <Field label={say`New password`} problem={save.error?.fields['password']}>
            <PasswordInput autoComplete="new-password" strength value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
        </div>
        <div>
          <Button type="submit" busy={save.isPending}>
            {say`Change password`}
          </Button>
        </div>
      </form>
    </Setting>
  );
}

function TwoFactor({ on }: { on: boolean }) {
  const [dialog, setDialog] = useState<'on' | 'off' | null>(null);
  return (
    <Setting title={say`Two-factor sign-in`} about={say`A code from an app on your phone in addition to your password. Even someone who knows the password cannot get in.`}>
      {on ? <Notice tone="mint">{say`Two-factor sign-in is on.`}</Notice> : null}
      <div>
        <Button look={on ? 'normal' : 'primary'} onClick={() => setDialog(on ? 'off' : 'on')}>
          {on ? say`Switch off` : say`Set up`}
        </Button>
      </div>
      {dialog === 'on' ? <SwitchOn onClose={() => setDialog(null)} /> : null}
      {dialog === 'off' ? <SwitchOff onClose={() => setDialog(null)} /> : null}
    </Setting>
  );
}

function SwitchOn({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const start = useMutation<{ secret: string; uri: string }, Failure>({ mutationFn: () => api.post('/auth/two-factor/start', { password }) });
  const finish = useMutation<{ recoveryCodes: string[] }, Failure, string>({ mutationFn: (value) => api.post('/auth/two-factor/finish', { code: value }) });
  const done = async () => {
    onClose();
    await client.invalidateQueries({ queryKey: ['me'] });
  };
  if (finish.data) {
    const codes = finish.data.recoveryCodes;
    return (
      <Dialog title={say`Save your recovery codes`} onClose={() => void done()}>
        <p>{say`If you lose your phone, each of these codes lets you in once. Keep them somewhere safe, but not on the phone.`}</p>
        <div className="codes">
          {codes.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="form-actions">
          <CopyButton text={codes.join('\n')} label={say`Copy codes`} />
          <Button look="primary" onClick={() => void done()}>
            {say`I have saved them`}
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={say`Set up two-factor sign-in`} onClose={onClose}>
      {start.data ? (
        <form
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            finish.mutate(code);
          }}
        >
          <p>{say`Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password.`}</p>
          <QrCode text={start.data.uri} />
          <details>
            <summary>{say`Enter the key by hand`}</summary>
            <div className="secret" style={{ marginTop: '0.75rem' }}>
              <code>{start.data.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
              <CopyButton text={start.data.secret} />
            </div>
          </details>
          <Field label={say`Code from the app`} problem={finish.error?.fields['code'] ?? finish.error?.message}>
            <input className="input num" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={7} style={{ maxWidth: '10rem' }} value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <div className="form-actions">
            <Button type="submit" look="primary" busy={finish.isPending}>
              {say`Switch on`}
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            start.mutate();
          }}
        >
          <Field label={say`First, confirm your password`} problem={start.error?.fields['password'] ?? start.error?.message}>
            <PasswordInput autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <div className="form-actions">
            <Button type="submit" look="primary" busy={start.isPending}>
              {say`Continue`}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function SwitchOff({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const off = useMutation<unknown, Failure>({
    mutationFn: () => api.post('/auth/two-factor/off', { password }),
    onSuccess: async () => {
      toast(say`Two-factor sign-in is off.`, { tone: 'plain' });
      onClose();
      await client.invalidateQueries({ queryKey: ['me'] });
    },
  });
  return (
    <Dialog title={say`Switch off two-factor sign-in?`} onClose={onClose}>
      <p>{say`After that, your password alone is enough to sign in. Your recovery codes stop working.`}</p>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          off.mutate();
        }}
      >
        <Field label={say`Your password`} problem={off.error?.fields['password'] ?? off.error?.message}>
          <PasswordInput autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Button type="submit" look="danger" busy={off.isPending}>
            {say`Switch off`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Devices() {
  const client = useQueryClient();
  const fail = useFailToast();
  const { data, error, refetch } = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<SessionInfo[]>('/auth/sessions') });
  const end = useMutation<unknown, Failure, string>({ mutationFn: (id) => api.delete(`/auth/sessions/${id}`), onSuccess: () => client.invalidateQueries({ queryKey: ['sessions'] }), onError: fail });
  return (
    <Setting title={say`Where you are signed in`}>
      {error ? <LoadProblem error={error} retry={() => void refetch()} /> : null}
      {!data && !error ? <Loading rows={2} /> : null}
      <dl className="facts">
        {data?.map((s) => (
          <div key={s.id}>
            <dt style={{ color: 'var(--text)' }}>{s.device}</dt>
            <dd>
              {s.current ? (
                <span className="tag tag-mint">{say`This device`}</span>
              ) : (
                <Button look="quiet" size="small" busy={end.isPending && end.variables === s.id} onClick={() => end.mutate(s.id)}>
                  {say`Sign out`}
                </Button>
              )}
            </dd>
            <dd className="note">
              {s.ip ? say`Signed in ${ago(s.createdAt)} from ${s.ip}, last used ${ago(s.lastSeenAt)}` : say`Signed in ${ago(s.createdAt)}, last used ${ago(s.lastSeenAt)}`}
            </dd>
          </div>
        ))}
      </dl>
    </Setting>
  );
}

function DeleteAccount({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const owned = me.workspaces.filter((w) => w.role === 'owner' && !w.isSample);
  const ownedLinks = owned.map((w, i) => (
    <Fragment key={w.id}>
      {i > 0 ? ', ' : ''}
      <Link href={`/w/${w.id}/settings/data`}>{w.name}</Link>
    </Fragment>
  ));
  return (
    <Setting title={say`Delete your account`} about={say`Removes your name, your address and your sign-in details for good.`}>
      {owned.length > 0 ? (
        <p>
          {owned.length === 1 ? rich`You own ${ownedLinks}. Delete this company first, so that no invoices are lost by accident.` : rich`You own ${ownedLinks}. Delete these companies first, so that no invoices are lost by accident.`}
        </p>
      ) : (
        <div>
          <Button look="danger" icon={Trash} onClick={() => setOpen(true)}>
            {say`Delete account`}
          </Button>
        </div>
      )}
      {open ? <ConfirmDeletion onClose={() => setOpen(false)} /> : null}
    </Setting>
  );
}

function ConfirmDeletion({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [, go] = useLocation();
  const [password, setPassword] = useState('');
  const remove = useMutation<unknown, Failure>({
    mutationFn: () => api.delete('/auth/account', { password }),
    onSuccess: () => {
      client.clear();
      toast(say`Your account was deleted.`, { tone: 'plain' });
      go('/login');
    },
  });
  return (
    <Dialog title={say`Delete your account?`} onClose={onClose}>
      <p>{say`You lose access to every company you were invited to. What you decided there stays, but without your name. This cannot be undone.`}</p>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          remove.mutate();
        }}
      >
        <Field label={say`Your password`} problem={remove.error?.fields['password'] ?? remove.error?.message}>
          <PasswordInput autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Button type="submit" look="danger" busy={remove.isPending}>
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
