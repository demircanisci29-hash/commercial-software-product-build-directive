import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Component, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { Redirect, Route, Router, Switch, useLocation } from 'wouter';
import type { Me } from '@obelus/shared';
import { Failure, whenSignedOut } from './api.ts';
import { Button, ButtonLink, Empty, Loading, ToastProvider } from './components/ui.tsx';
import { useAccountLanguage } from './components/language.tsx';
import { Logo } from './components/sign.tsx';
import { EntryProblem, ForgotPage, InvitePage, LoginPage, ResetPage, SignupPage, VerifyPage } from './pages/auth.tsx';
import { useMe } from './queries.ts';
import { Shell, lastCompany } from './shell/shell.tsx';
import { say } from '@obelus/i18n';

// Pages are loaded when they are first opened, which keeps the start fast.
const OverviewPage = lazy(() => import('./pages/overview.tsx').then((m) => ({ default: m.OverviewPage })));
const MarksPage = lazy(() => import('./pages/marks.tsx').then((m) => ({ default: m.MarksPage })));
const InvoicesPage = lazy(() => import('./pages/invoices.tsx').then((m) => ({ default: m.InvoicesPage })));
const InvoicePage = lazy(() => import('./pages/invoices.tsx').then((m) => ({ default: m.InvoicePage })));
const ClaimsPage = lazy(() => import('./pages/claims.tsx').then((m) => ({ default: m.ClaimsPage })));
const ClaimPage = lazy(() => import('./pages/claims.tsx').then((m) => ({ default: m.ClaimPage })));
const SuppliersPage = lazy(() => import('./pages/suppliers.tsx').then((m) => ({ default: m.SuppliersPage })));
const SupplierPage = lazy(() => import('./pages/suppliers.tsx').then((m) => ({ default: m.SupplierPage })));
const ImportPage = lazy(() => import('./pages/import.tsx').then((m) => ({ default: m.ImportPage })));
const SettingsPage = lazy(() => import('./pages/settings.tsx').then((m) => ({ default: m.SettingsPage })));
const AccountPage = lazy(() => import('./pages/account.tsx').then((m) => ({ default: m.AccountPage })));
const WelcomePage = lazy(() => import('./pages/welcome.tsx').then((m) => ({ default: m.WelcomePage })));
const NewCompanyPage = lazy(() => import('./pages/welcome.tsx').then((m) => ({ default: m.NewCompanyPage })));

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      // Asking again helps when the connection is bad, not when the answer is no.
      retry: (attempts, error) => attempts < 2 && error instanceof Failure && (error.status === 0 || error.status >= 502),
    },
  },
});

export function App() {
  return (
    <Crash>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Router base="/app">
            <Routes />
          </Router>
        </ToastProvider>
      </QueryClientProvider>
    </Crash>
  );
}

function Routes() {
  const [, go] = useLocation();
  useEffect(
    () =>
      whenSignedOut(() => {
        const here = window.location.pathname.replace(/^\/app/, '') + window.location.search;
        if (!/^\/(w|account)/.test(here)) return;
        client.clear();
        go(`/login?ended=1&next=${encodeURIComponent(here)}`, { replace: true });
      }),
    [go],
  );
  return (
    <Suspense fallback={<div className="lonely"><Loading rows={3} /></div>}>
      <Switch>
        <Route path="/login" component={LoginPage} />
        <Route path="/signup" component={SignupPage} />
        <Route path="/forgot" component={ForgotPage} />
        <Route path="/reset" component={ResetPage} />
        <Route path="/verify" component={VerifyPage} />
        <Route path="/invite" component={InvitePage} />
        <Route>
          <SignedIn>{(me) => <Inside me={me} />}</SignedIn>
        </Route>
      </Switch>
    </Suspense>
  );
}

function SignedIn({ children }: { children: (me: Me) => ReactNode }) {
  const me = useMe();
  const [location] = useLocation();
  const speaking = useAccountLanguage(me.data);
  if (me.data && speaking) return children(me.data);
  if (me.error) {
    if (me.error instanceof Failure && me.error.status === 401) return <Redirect to={location === '/' ? '/login' : `/login?next=${encodeURIComponent(location + window.location.search)}`} replace />;
    return <EntryProblem error={me.error} retry={() => void me.refetch()} />;
  }
  return (
    <div className="lonely">
      <Loading rows={3} />
    </div>
  );
}

function Inside({ me }: { me: Me }) {
  const company = lastCompany(me);
  return (
    <Switch>
      <Route path="/">
        <Redirect to={company ? `/w/${company}` : '/welcome'} replace />
      </Route>
      <Route path="/welcome">
        <WelcomePage me={me} />
      </Route>
      <Route path="/welcome/company">
        <NewCompanyPage me={me} />
      </Route>
      <Route path="/account">
        <AccountPage me={me} />
      </Route>
      <Route path="/w/:ws/*?">{({ ws }) => <Company key={ws} me={me} ws={ws ?? ''} />}</Route>
      <Route>
        <Lost to="/" />
      </Route>
    </Switch>
  );
}

function Company({ me, ws }: { me: Me; ws: string }) {
  const base = '/w/:ws';
  return (
    <Shell ws={ws} me={me}>
      <Suspense fallback={<Loading />}>
        <Switch>
          <Route path={base}>
            <OverviewPage />
          </Route>
          <Route path={`${base}/marks`}>
            <MarksPage />
          </Route>
          <Route path={`${base}/claims`}>
            <ClaimsPage />
          </Route>
          <Route path={`${base}/claims/:id`}>{({ id }) => <ClaimPage key={id} id={id ?? ''} />}</Route>
          <Route path={`${base}/invoices`}>
            <InvoicesPage />
          </Route>
          <Route path={`${base}/invoices/:id`}>{({ id }) => <InvoicePage key={id} id={id ?? ''} />}</Route>
          <Route path={`${base}/suppliers`}>
            <SuppliersPage />
          </Route>
          <Route path={`${base}/suppliers/:id/:tab?`}>{({ id, tab }) => <SupplierPage key={id} id={id ?? ''} tab={(['agreement', 'invoices', 'claims'] as const).find((t) => t === tab) ?? ''} />}</Route>
          <Route path={`${base}/import`}>
            <ImportPage />
          </Route>
          <Route path={`${base}/settings/:section?`}>{({ section }) => <SettingsPage section={section ?? 'company'} />}</Route>
          <Route>
            <Lost to={`/w/${ws}`} />
          </Route>
        </Switch>
      </Suspense>
    </Shell>
  );
}

const Lost = ({ to }: { to: string }) => (
  <div style={{ padding: '2rem 1.25rem' }}>
    <Empty art="missing" title={say`This page does not exist`} actions={<ButtonLink to={to}>{say`Go to the overview`}</ButtonLink>}>
      {say`The address may be mistyped, or what was here has been deleted.`}
    </Empty>
  </div>
);

/** The last safety net: a mistake in one page must not leave an empty screen. */
class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    console.error(error);
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="lonely">
        <Logo />
        <Empty art="broken" title={say`Something broke on this page`} actions={<Button onClick={() => window.location.reload()}>{say`Reload`}</Button>}>
          {say`Your data is safe. Reload the page to continue. If it happens again, tell us what you did just before.`}
        </Empty>
      </div>
    );
  }
}
