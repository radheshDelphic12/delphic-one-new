import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowRight, Loader2 } from 'lucide-react';
import { useAuth } from '../../lib/authContext.jsx';
import { DEFAULT_DEV_PASSWORD, isQuickLoginEnabled } from '../../lib/testAccounts.js';
import { detectWorkspaceSlug, getRecentWorkspaces, rememberWorkspace } from '../../lib/workspace.js';
import { forgetReturnTo, peekReturnTo, signedInAgain } from '../../lib/returnTo.js';
import PasswordInput from '../../components/ui/PasswordInput.jsx';
import WorkspaceLogo from '../../components/ui/WorkspaceLogo.jsx';
import { orgLogo } from '../../lib/orgLogo.js';
import DevQuickLogin from './DevQuickLogin.jsx';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INPUT_CLASS =
  'w-full rounded-xl border border-tertiary-200 bg-white px-3.5 py-3 text-sm text-tertiary-900 shadow-soft transition placeholder:text-tertiary-400 focus:border-primary-500 focus:outline-none focus:ring-4 focus:ring-primary-500/15';

export default function LoginPage() {
  const { user, login, switchOrg } = useAuth();
  const navigate = useNavigate();

  // A shared link (?workspace=acme) or tenant subdomain still signs straight
  // into that workspace; otherwise people with 2+ orgs pick one after sign-in.
  const [linkedSlug] = useState(detectWorkspaceSlug);
  // Kept for the life of this page: the path is removed from storage once it is used, but the sign-in flow may re-render several times.
  const [returnTo] = useState(peekReturnTo);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [pendingQuick, setPendingQuick] = useState('');
  const [pendingOrg, setPendingOrg] = useState('');
  // Set before login()'s network call, so it is committed before setUser.
  const [signedInHere, setSignedInHere] = useState(false);
  const formRef = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Just signed in with 2+ orgs: pick one here. Anyone else already signed in
  // (including a returning session) goes straight to the app.
  // A group superadmin never picks a company here: they land on the Group Dashboard and switch from the sidebar.
  const toGroupDashboard = Boolean(user?.is_group_superadmin) && signedInHere && !linkedSlug;
  const choosingOrg = Boolean(user) && signedInHere && !linkedSlug && !user.is_group_superadmin && (user.memberships?.length || 0) > 1;
  // A page the person was sent to before signing in (the link in an email): go back to it instead of the home page.
  if (user && !choosingOrg) return <Navigate to={returnTo || (toGroupDashboard ? '/group-overview' : '/')} replace />;

  // Restart the CSS shake without remounting the form (which would steal focus).
  function shake() {
    const node = formRef.current;
    if (!node) return;
    node.classList.remove('auth-shake');
    void node.offsetWidth; // force reflow so the animation can replay
    node.classList.add('auth-shake');
  }

  function failForm(message) {
    setErrors({ form: message });
    shake();
  }

  async function signIn(nextEmail, nextPassword, slug) {
    setSubmitting(true);
    setSignedInHere(true);
    try {
      const nextUser = await login(nextEmail, nextPassword, slug);
      signedInAgain();
      forgetReturnTo(); // this page already holds the path in `returnTo`
      if (nextUser?.is_group_superadmin && !slug) return; // redirected to the Group Dashboard above
      if ((nextUser?.memberships?.length || 0) > 1 && !slug) return; // org pills render next
      if (nextUser?.active_org) rememberWorkspace(nextUser.active_org);
      navigate(returnTo || '/');
    } catch (err) {
      if (mounted.current) setSignedInHere(false);
      const status = err.response?.status;
      failForm(
        status === 401
          ? 'Incorrect email or password.'
          : status === 403
            ? err.response?.data?.message || 'Your account does not have access to that workspace.'
            : status === 429
              ? 'Too many sign-in attempts. Please wait a minute and try again.'
              : err.response?.data?.message || 'Sign-in failed. Please try again.'
      );
    } finally {
      if (mounted.current) {
        setSubmitting(false);
        setPendingQuick('');
      }
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const nextErrors = {};
    if (!EMAIL_PATTERN.test(email.trim())) nextErrors.email = 'Enter a valid email address.';
    if (!password) nextErrors.password = 'Enter your password.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      shake();
      return;
    }
    await signIn(email.trim(), password, linkedSlug || undefined);
  }

  async function handleQuickLogin(account) {
    setPendingQuick(account.email);
    setEmail(account.email);
    setPassword(DEFAULT_DEV_PASSWORD);
    await signIn(account.email, DEFAULT_DEV_PASSWORD, undefined);
  }

  async function chooseOrg(membership) {
    setPendingOrg(membership.org_id);
    try {
      await switchOrg(membership.org_id);
      rememberWorkspace(membership.org);
      navigate('/');
    } catch (err) {
      if (mounted.current) {
        setErrors({ org: err.response?.data?.message || 'Could not open that company. Please try again.' });
        setPendingOrg('');
      }
    }
  }

  const showDevBar = isQuickLoginEnabled();
  const lastUsedSlug = getRecentWorkspaces()[0]?.slug;

  return (
    <div className={`flex min-h-screen flex-col lg:flex-row ${showDevBar ? 'pb-28 lg:pb-0' : ''}`}>
      {/* Brand column: light, so the logo sits on it as designed */}
      <section className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#E6F0FC] via-[#C6DDF7] to-[#93BDEC] px-6 pb-8 pt-9 sm:px-10 lg:min-h-screen lg:w-[52%] lg:px-14 lg:py-12 xl:px-20">
        <div className="pointer-events-none absolute -right-40 -top-40 h-[30rem] w-[30rem] rounded-full bg-[#0088E0]/20" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-52 -left-32 h-[28rem] w-[28rem] rounded-full bg-[#0048A8]/15" aria-hidden="true" />
        <svg className="pointer-events-none absolute inset-x-0 bottom-0 hidden w-full lg:block" viewBox="0 0 800 200" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 150 C 200 60, 420 190, 800 40 L800 200 L0 200 Z" fill="#0088E0" fillOpacity="0.12" />
          <path d="M0 175 C 240 110, 460 205, 800 100 L800 200 L0 200 Z" fill="#0048A8" fillOpacity="0.12" />
        </svg>

        <div className="relative">
          <img src="/delphic-one-logo.png" alt="Delphic One" className="h-12 w-auto sm:h-14 xl:h-16" />
        </div>

        <div className="relative mt-10 max-w-lg space-y-4 sm:mt-12 lg:mt-14">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#0048A8]/15 bg-white/80 px-3 py-1 text-xs font-semibold text-[#0048A8] shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0088E0]" aria-hidden="true" />
            One platform for every part of your business
          </span>
          <h1 className="font-login text-3xl font-extrabold leading-tight tracking-tight text-[#06306F] sm:text-4xl">
            Run your whole business{' '}
            <span className="bg-gradient-to-r from-[#0048A8] to-[#0088E0] bg-clip-text text-transparent">from one place.</span>
          </h1>
          <p className="max-w-md text-[15px] leading-relaxed text-slate-600">
            People, projects, finance and reporting for every company you run, with one secure sign-in.
          </p>
          <ul className="flex flex-wrap gap-2 pt-1" aria-label="What is included">
            {['People & HR', 'Projects', 'Finance', 'Reports', 'Multi-company'].map((t) => (
              <li key={t} className="rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-xs font-medium text-slate-700 shadow-sm">{t}</li>
            ))}
          </ul>
          <Link to="/product" className="mt-3 group relative inline-flex h-[52px] items-center gap-3 overflow-hidden rounded-full bg-[#0048A8] pl-7 pr-2 text-[15px] font-semibold tracking-tight text-white shadow-[0_10px_24px_-8px_rgba(0,72,168,0.75),inset_0_1px_0_rgba(255,255,255,0.28)] transition duration-300 hover:-translate-y-0.5 hover:bg-[#003d92] hover:shadow-[0_16px_32px_-10px_rgba(0,72,168,0.85),inset_0_1px_0_rgba(255,255,255,0.32)] active:translate-y-0 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0088E0]/40">
            <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent" aria-hidden="true" />
            <span className="relative">Explore Delphic One</span>
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0048A8] shadow-sm transition duration-300 group-hover:translate-x-0.5"><ArrowRight className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden="true" /></span>
          </Link>
        </div>

        <div className="pointer-events-none relative mt-12 hidden min-h-0 flex-1 items-end justify-center pt-4 lg:flex" aria-hidden="true">
          <img src="/undraw_dashboard_p93p.svg" alt="" className="max-h-[38vh] w-full max-w-md object-contain" />
        </div>

        <p className="relative mt-6 hidden text-xs text-slate-500 lg:mt-8 lg:block">© {new Date().getFullYear()} Delphic One</p>
      </section>

      {/* Sign-in */}
      <main className="flex flex-1 items-center justify-center bg-[#F4F8FD] px-4 py-10 sm:px-8 lg:px-12 xl:px-16">
        <div className="w-full max-w-[420px] rounded-3xl border border-slate-100 bg-white p-7 shadow-[0_20px_60px_-20px_rgba(0,72,168,0.25)] sm:p-9">
          {!choosingOrg ? (
            <>
              <h2 className="font-login text-2xl font-bold tracking-tight text-[#06306F]">Welcome back</h2>
              <p className="mt-1 text-sm leading-relaxed text-tertiary-500">Sign in with your work email to continue</p>

              <form ref={formRef} onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
                <div>
                  <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium text-tertiary-700">
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    autoFocus
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email || errors.form) setErrors({});
                    }}
                    className={INPUT_CLASS}
                    placeholder="you@company.com"
                  />
                  {errors.email ? <p className="mt-1.5 text-xs text-red-600">{errors.email}</p> : null}
                </div>

                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-sm font-medium text-tertiary-700">
                    Password
                  </label>
                  <PasswordInput
                    id="login-password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password || errors.form) setErrors({});
                    }}
                    className={INPUT_CLASS}
                    placeholder="••••••••"
                  />
                  {errors.password || errors.form ? (
                    <p className="mt-1.5 text-xs text-red-600">{errors.password || errors.form}</p>
                  ) : null}
                </div>

                <button type="submit" disabled={submitting} className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0048A8] py-3 text-sm font-semibold text-white shadow-lg shadow-[#0048A8]/25 transition hover:bg-[#003a8a] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0088E0]/40 disabled:opacity-60">
                  {submitting && !pendingQuick ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                  {submitting && !pendingQuick ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
              <p className="mt-6 text-center text-sm text-tertiary-500">
                New to Delphic One?{' '}
                <Link to="/product" className="font-semibold text-[#0048A8] hover:underline">See what it can do</Link>
              </p>
            </>
          ) : (
            <>
              <h2 className="font-login text-lg font-semibold tracking-tight text-tertiary-900 sm:text-xl">Choose a company</h2>
              <p className="mt-1 text-sm leading-relaxed text-tertiary-500">You can switch any time from the sidebar.</p>
              <div className="mt-5 flex flex-wrap gap-2" role="list">
                {user.memberships.map((membership) => (
                  <button
                    key={membership.org_id}
                    type="button"
                    role="listitem"
                    onClick={() => chooseOrg(membership)}
                    disabled={Boolean(pendingOrg)}
                    className={`inline-flex items-center gap-2 rounded-full border bg-white py-1.5 pl-1.5 pr-4 text-sm font-medium text-tertiary-900 transition hover:border-primary-600 hover:bg-primary-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-500/20 disabled:opacity-60 ${
                      membership.org.slug === lastUsedSlug ? 'border-primary-600' : 'border-tertiary-200'
                    }`}
                  >
                    {pendingOrg === membership.org_id ? (
                      <Loader2 className="m-1.5 h-4 w-4 animate-spin text-primary-600" aria-hidden="true" />
                    ) : (
                      <WorkspaceLogo name={membership.org.name} logoUrl={orgLogo(membership.org)} size="sm" className="rounded-full" />
                    )}
                    {membership.org.name}
                  </button>
                ))}
              </div>
              {errors.org ? <p className="mt-4 text-sm text-red-600">{errors.org}</p> : null}
            </>
          )}
        </div>
      </main>

      {showDevBar && <DevQuickLogin onPick={handleQuickLogin} pendingEmail={pendingQuick} disabled={submitting} />}
    </div>
  );
}
