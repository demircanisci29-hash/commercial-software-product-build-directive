import { Buildings } from '@phosphor-icons/react/dist/csr/Buildings';
import { CaretUpDown } from '@phosphor-icons/react/dist/csr/CaretUpDown';
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree';
import { FileText } from '@phosphor-icons/react/dist/csr/FileText';
import { Flask } from '@phosphor-icons/react/dist/csr/Flask';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { House } from '@phosphor-icons/react/dist/csr/House';
import { PaperPlaneTilt } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { SignOut } from '@phosphor-icons/react/dist/csr/SignOut';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { Truck } from '@phosphor-icons/react/dist/csr/Truck';
import { User } from '@phosphor-icons/react/dist/csr/User';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, use, useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { can, type Me, type Permission, type Workspace } from '@obelus/shared';
import { api } from '../api.ts';
import { Loading, LoadProblem, Menu, Notice, useFailToast, useToast } from '../components/ui.tsx';
import { Logo, LogoMark } from '../components/sign.tsx';
import { count } from '../format.ts';
import { asFailure, useWorkspace } from '../queries.ts';
import { say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

interface Current {
  ws: string;
  workspace: Workspace;
  me: Me;
  /** Address inside this company: to('/marks') */
  to: (path: string) => string;
  may: (permission: Permission) => boolean;
}
const CompanyContext = createContext<Current | null>(null);
export function useCompany(): Current {
  const value = use(CompanyContext);
  if (!value) throw new Error('This page needs a company.');
  return value;
}

/** The obelus as a navigation icon, in the same line weight as the others. */
const MarksIcon = ({ size = 20 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M3.200 10h13.600" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="10" cy="5" r="1.600" fill="currentColor" />
    <circle cx="10" cy="15" r="1.600" fill="currentColor" />
  </svg>
);

const LAST_COMPANY = 'obelus.company';
export const rememberCompany = (id: string): void => localStorage.setItem(LAST_COMPANY, id);
export const lastCompany = (me: Me): string | null => {
  const saved = localStorage.getItem(LAST_COMPANY);
  return me.workspaces.find((w) => w.id === saved)?.id ?? me.workspaces.find((w) => !w.isSample)?.id ?? me.workspaces[0]?.id ?? null;
};

/** Moves on to another company, because this one was deleted or is out of reach now. */
export function useLeaveCompany(): (ws: string) => void {
  const client = useQueryClient();
  const [, go] = useLocation();
  return (ws) => {
    // The start page picks a company from this list, so the one that is gone has to leave it first.
    client.setQueryData<Me>(['me'], (me) => me && { ...me, workspaces: me.workspaces.filter((w) => w.id !== ws) });
    go('/');
    client.removeQueries({ queryKey: ['w', ws] });
  };
}

export function useSignOut(): () => Promise<void> {
  const client = useQueryClient();
  const [, go] = useLocation();
  const toast = useToast();
  return async () => {
    try {
      await api.post('/auth/signout');
    } catch (error) {
      // Whoever thinks they are signed out walks away from an open account.
      toast(say`You are still signed in. ${asFailure(error).message}`, { tone: 'rose' });
      return;
    }
    client.clear();
    go('/login');
  };
}

export function Shell({ ws, me, children }: { ws: string; me: Me; children: ReactNode }) {
  const { data: workspace, error, refetch } = useWorkspace(ws);
  const [location] = useLocation();
  const main = useRef<HTMLElement>(null);
  const to = (path: string) => `/w/${ws}${path}`;

  useEffect(() => rememberCompany(ws), [ws]);
  // Moving to another page starts at the top, and screen readers start with the new content.
  const page = location.split('/').slice(0, 5).join('/');
  const previous = useRef(page);
  useEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [page]);

  if (error) {
    return (
      <div className="lonely">
        <Logo />
        <LoadProblem error={error} retry={() => void refetch()} />
        {me.workspaces.length > 0 ? <Link href={`/w/${me.workspaces[0]?.id}`}>{say`Go to ${me.workspaces[0]?.name}`}</Link> : null}
      </div>
    );
  }

  const queue = workspace?.queue;
  const waiting = queue ? queue.claim + queue.ask + queue.alert : 0;
  const items = [
    { path: '', label: say`Overview`, icon: House },
    { path: '/marks', label: say`Marks`, icon: MarksIcon, badge: waiting },
    { path: '/claims', label: say`Claims`, icon: PaperPlaneTilt },
    { path: '/invoices', label: say`Invoices`, icon: FileText },
    { path: '/suppliers', label: say`Suppliers`, icon: Truck },
  ];
  const isCurrent = (path: string) => (path === '' ? location === to('') : location.startsWith(to(path)));
  const link = ({ path, label, icon: IconPart, badge }: (typeof items)[number]) => (
    <Link key={path} href={to(path)} aria-current={isCurrent(path) ? 'page' : undefined}>
      <IconPart size={20} />
      <span>{label}</span>
      {badge ? (
        <span className="badge" title={say`${badge} waiting`}>
          {count(badge)}
        </span>
      ) : null}
    </Link>
  );

  return (
    <div className="shell">
      <a className="skip" href="#content">
        {say`Skip to content`}
      </a>
      <aside className="side">
        <Link href={to('')} className="side-logo" aria-label={say`Obelus, overview`}>
          <Logo size={21} />
        </Link>
        <CompanySwitch me={me} ws={ws} name={workspace?.name ?? me.workspaces.find((w) => w.id === ws)?.name ?? ''} />
        <nav aria-label={say`Main`}>{items.map(link)}</nav>
        <div className="side-foot">
          {workspace && can(workspace.role, 'review') ? (
            <Link href={to('/import')} className="btn btn-wide" aria-current={isCurrent('/import') ? 'page' : undefined}>
              <Tray size={18} />
              {say`Import invoices`}
            </Link>
          ) : null}
          <nav aria-label={say`Settings`}>
            <Link href={to('/settings/company')} aria-current={isCurrent('/settings') ? 'page' : undefined}>
              <GearSix size={20} />
              <span>{say`Settings`}</span>
            </Link>
            <Link href="/account" aria-current={location.startsWith('/account') ? 'page' : undefined}>
              <User size={20} />
              <span>{me.user.name}</span>
            </Link>
          </nav>
        </div>
      </aside>

      <header className="top">
        <Link href={to('')} aria-label={say`Obelus, overview`}>
          <LogoMark />
        </Link>
        <CompanySwitch me={me} ws={ws} name={workspace?.name ?? ''} />
        <MoreMenu to={to} mayImport={workspace ? can(workspace.role, 'review') : false} />
      </header>

      <main id="content" ref={main} tabIndex={-1}>
        {workspace ? (
          <CompanyContext value={{ ws, workspace, me, to, may: (permission) => can(workspace.role, permission) }}>
            <Banners me={me} workspace={workspace} />
            {children}
          </CompanyContext>
        ) : (
          <Loading />
        )}
      </main>

      <nav className="tabbar" aria-label={say`Main`}>
        {items.map(link)}
      </nav>
    </div>
  );
}

function CompanySwitch({ me, ws, name }: { me: Me; ws: string; name: string }) {
  return (
    <Menu
      label={say`Companies`}
      align="left"
      button={
        <button type="button" className="company-switch">
          <span>{name}</span>
          <CaretUpDown size={16} />
        </button>
      }
    >
      {(close) => (
        <>
          {me.workspaces.map((w) => (
            <Link key={w.id} href={`/w/${w.id}`} onClick={close} role="menuitem" aria-current={w.id === ws ? 'true' : undefined}>
              {w.isSample ? <Flask size={18} /> : <Buildings size={18} />}
              {w.name}
            </Link>
          ))}
          <hr />
          <Link href="/welcome/company" onClick={close} role="menuitem">
            <Plus size={18} />
            {say`Add a company`}
          </Link>
        </>
      )}
    </Menu>
  );
}

function MoreMenu({ to, mayImport }: { to: (path: string) => string; mayImport: boolean }) {
  const signOut = useSignOut();
  return (
    <Menu
      label={say`More`}
      button={
        <button type="button" className="btn btn-quiet btn-icon" aria-label={say`More`}>
          <DotsThree size={24} weight="bold" />
        </button>
      }
    >
      {(close) => (
        <>
          {mayImport ? (
            <Link href={to('/import')} onClick={close} role="menuitem">
              <Tray size={18} />
              {say`Import invoices`}
            </Link>
          ) : null}
          <Link href={to('/settings/company')} onClick={close} role="menuitem">
            <GearSix size={18} />
            {say`Settings`}
          </Link>
          <Link href="/account" onClick={close} role="menuitem">
            <User size={18} />
            {say`Your account`}
          </Link>
          <hr />
          <button type="button" role="menuitem" onClick={() => void signOut()}>
            <SignOut size={18} />
            {say`Sign out`}
          </button>
        </>
      )}
    </Menu>
  );
}

function Banners({ me, workspace }: { me: Me; workspace: Workspace }) {
  const toast = useToast();
  const fail = useFailToast();
  const [, go] = useLocation();
  const { usage } = workspace;
  const left = usage.starterLeft + Math.max(0, usage.limit - usage.used);
  return (
    <div className="banners">
      {workspace.isSample ? (
        <Notice
          tone="canary"
          icon={Flask}
          className="sample"
          action={
            <Link href={me.workspaces.some((w) => !w.isSample) ? `/w/${me.workspaces.find((w) => !w.isSample)?.id}/import` : '/welcome/company'} className="btn btn-small">
              {say`Check my own`}
            </Link>
          }
        >
          <strong>{say`Sample invoices.`}</strong>
          <span className="longer"> {say`The companies are made up. Try anything, nothing is sent to anyone.`}</span>
        </Notice>
      ) : !me.user.emailVerified ? (
        <Notice
          action={
            <button type="button" className="link" onClick={() => api.post('/auth/verify/send').then(() => toast(say`A new link is on its way to ${me.user.email}.`), fail)}>
              {say`Send again`}
            </button>
          }
        >
          {rich`Confirm your email address with the link we sent to ${<strong>{me.user.email}</strong>}.`}
        </Notice>
      ) : null}
      {!workspace.isSample && left === 0 ? (
        <Notice
          tone="canary"
          action={
            <button type="button" className="btn btn-small" onClick={() => go(`/w/${workspace.id}/settings/plan`)}>
              {say`See plans`}
            </button>
          }
        >
          {rich`${<strong>{say`This month’s invoices are used up.`}</strong>} New invoices can be checked again next month, or right away with a larger plan.`}
        </Notice>
      ) : null}
      {workspace.auditing ? (
        <p className="auditing" role="status">
          <span className="spinner" /> {say`Checking invoices`}
        </p>
      ) : null}
    </div>
  );
}
