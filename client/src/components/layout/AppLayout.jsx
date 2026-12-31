import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { FestiveStripe, useFestive } from '../../pages/dashboard/ChristmasDecor.jsx';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, LayoutDashboard, LogOut, Menu, MoreVertical, Network, Settings, UserPlus, X, Building2, KeyRound, ClipboardCheck } from 'lucide-react';
import RouteFallback from '../ui/RouteFallback.jsx';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import SidebarCompanies from './SidebarCompanies.jsx';
import { orgLogo } from '../../lib/orgLogo.js';
import { watchScrollFades } from '../../lib/scrollFades.js';
import { useNotifications } from '../../lib/notifications/notificationsContext.jsx';
import { usePermissions } from '../../lib/permissions.js';
import { allowed, hasNeed, isAdminUser, isPermissionMode } from '../../lib/access.js';
import useSignDocuments from '../../pages/documents/useSignDocuments.js';
import { usePlatformAccess, useLockedMenu } from '../../lib/platform/usePlatformAccess.js';
import Avatar from '../ui/Avatar.jsx';
import NotificationBell from '../notifications/NotificationBell.jsx';
import ThemeSwitch from './ThemeSwitch.jsx';
import { headerSubtitleForPath, headerTitleForPath } from './headerTitle.js';
import { DB_SNAPSHOTS_NAV_ITEM, NAV_ITEMS, navSectionOf } from './navItems.js';
import { useSpeakUpSummary } from '../../pages/speakup/speakUp.js';
import { useEscalationSummary } from '../../lib/escalations.js';
import { usePaymentApprover } from '../../lib/paymentApprover.js';
import { isProductWorkspace } from '../../lib/productWorkspace.js';
import Drawer from '../ui/Drawer.jsx';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import ErrorBoundary from '../ErrorBoundary.jsx';

import { canSeeMeetingsCalendar } from '../../lib/departments.js';
import { isZephyrOrg, useZephyr, zxCan } from '../../lib/zephyr/useZephyr.js';
import { zephyrNavFor } from '../../lib/zephyr/sections.js';
import { gulatiNavFor } from '../../lib/gulati/sections.js';
import { isGulatiOrg, useGulati, gxCan } from '../../lib/gulati/useGulati.js';
import { acconcyNavFor } from '../../lib/acconcy/sections.js';
import { isAcconcyOrg, isAurenzaOrg, useAcconcy, axCan } from '../../lib/acconcy/useAcconcy.js';
import { foundationNavFor } from '../../lib/foundation/sections.js';
import { isFoundationOrg, useFoundation, fxCan } from '../../lib/foundation/useFoundation.js';
import { zklyreraNavFor } from '../../lib/zklyrera/sections.js';
import { isZklyreraOrg, useZklyrera, zkCan } from '../../lib/zklyrera/useZklyrera.js';
import { valterraNavFor } from '../../lib/valterra/sections.js';
import { novarexNavFor } from '../../lib/novarex/sections.js';
import { delphicOneNavFor } from '../../lib/delphicone/sections.js';
import { isDelphicOneOrg, useDelphicOne } from '../../lib/delphicone/useDelphicOne.js';
import { isValterraOrg, useValterra, vtCan } from '../../lib/valterra/useValterra.js';
import { isNovarexOrg, useNovarex, nxCan } from '../../lib/novarex/useNovarex.js';
import { trackScreen } from '../../lib/trackScreen.js';

const SIDEBAR_KEY = 'delphic_sidebar_collapsed';
const NAV_FOLD_KEY = 'delphic_sidebar_folded_sections';

function OrgCreateDrawer({ open, onClose }) {
  const { createOrganization } = useAuth();
  const { pushError, pushInfo } = useAlerts();
  const [fields, setFields] = useState({ name: '', slug: '', logo_url: '' });
  const [saving, setSaving] = useState(false);

  function updateField(key, value) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await createOrganization({
        name: fields.name.trim(),
        slug: fields.slug.trim(),
        logo_url: fields.logo_url.trim() || null,
      });
      setFields({ name: '', slug: '', logo_url: '' });
      onClose();
      pushInfo('Organization created and selected');
    } catch (error) {
      pushError(error.response?.data?.message || 'Failed to create organization', 'Organization onboarding failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title="Create organization" onClose={onClose} size="md" tone="create" footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="create-organization-form" className="btn-primary" disabled={saving || !fields.name.trim() || !fields.slug.trim()}>
          {saving ? 'Creating...' : 'Create organization'}
        </button>
      </>
    )}>
      <form id="create-organization-form" onSubmit={submit} className="space-y-4">
        <label className="block text-xs font-medium text-tertiary-600">Organization name<input required value={fields.name} onChange={(event) => updateField('name', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        <label className="block text-xs font-medium text-tertiary-600">Workspace slug<input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={fields.slug} onChange={(event) => updateField('slug', event.target.value.toLowerCase())} placeholder="acme-consulting" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        <label className="block text-xs font-medium text-tertiary-600">Logo URL <span className="font-normal text-tertiary-400">(optional)</span><input type="url" value={fields.logo_url} onChange={(event) => updateField('logo_url', event.target.value)} placeholder="https://..." className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
      </form>
    </Drawer>
  );
}

/**
 * App shell: collapsible icon sidebar with profile actions, canvas header title, and main outlet.
 */
// A contractor's whole app: the portal (projects, holiday calendar,
// timesheet) plus notifications and their own settings.
const CONTRACTOR_NAV = [{ to: '/', label: 'My Portal', end: true, icon: LayoutDashboard }];
const CONTRACTOR_PATHS = ['/', '/notifications', '/settings', '/password-vault'];

// Zephyr Infrastructure is a standalone workspace: its users see only the
// Zephyr sections plus their own notifications and personal settings.
const OUR_GROUP_NAV_ITEM = { to: '/our-group', label: 'Our Group', icon: Building2 };
const VAULT_NAV_ITEM = { to: '/password-vault', label: 'Password Logger', icon: KeyRound };
// only for a named payment approver who is not an admin (admins approve under Finance > Payments)
const APPROVALS_NAV_ITEM = { to: '/payment-approvals', label: 'Payment Approvals', icon: ClipboardCheck };
const ZEPHYR_EXTRA_NAV = [{ to: '/settings', label: 'Settings', icon: Settings }];
// Paths every company workspace shares: its own settings and notifications, and Hiring (the company's career page).
const SHARED_PATHS = ['/settings', '/notifications', '/hiring', '/platform', '/our-group', '/password-vault', '/payment-approvals'];
// SaaS platform administration: in the menu only for the platform administrators
const PLATFORM_NAV_ITEM = { to: '/platform', label: 'Platform', icon: Network };
const HIRING_NAV = [{ to: '/hiring', label: 'Hiring', icon: UserPlus }];
const isZephyrPath = (pathname) => pathname.startsWith('/zephyr') || SHARED_PATHS.includes(pathname);
// Gulati Industries is standalone in the same way.
const isGulatiPath = (pathname) => pathname.startsWith('/gulati') || SHARED_PATHS.includes(pathname);
// Acconcy Finance as well.
const isAcconcyPath = (pathname) => pathname.startsWith('/acconcy') || SHARED_PATHS.includes(pathname);
// Zklyrera Spirits as well.
const isZklyreraPath = (pathname) => pathname.startsWith('/zklyrera') || SHARED_PATHS.includes(pathname);
// Valterra Resources as well.
const isValterraPath = (pathname) => pathname.startsWith('/valterra') || SHARED_PATHS.includes(pathname);
// Novarex Pharmaceuticals as well.
const isNovarexPath = (pathname) => pathname.startsWith('/novarex') || SHARED_PATHS.includes(pathname);
// The Delphic One company (customers, leads, invoices) as well.
const isDelphicOnePath = (pathname) => pathname.startsWith('/delphic-one') || SHARED_PATHS.includes(pathname);
// Gulati Foundation as well.
const isFoundationPath = (pathname) => pathname.startsWith('/foundation') || SHARED_PATHS.includes(pathname);

const GROUP_NAV_ITEM = { to: '/group-overview', label: 'Group Dashboard', icon: Network, end: true };

export default function AppLayout() {
  const { user, logout, isGroupSuperadmin, memberships, switchOrg } = useAuth();
  const { pushInfo } = useAlerts();
  const christmas = useFestive(); // Delphic Global, 20 December to 4 January: a slim festive line along the top of every page
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  // Adoption dashboard: every screen the person opens is counted once (path and tab only)
  useEffect(() => { if (user) trackScreen(pathname + search); }, [pathname, search, user?.id, user?.active_org?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const { can } = usePermissions(user);
  const { interviewUnread } = useNotifications();
  const isContractor = user?.worker_type === 'contractor';
  const speakUp = useSpeakUpSummary(isProductWorkspace(user) && !isContractor, user?.active_org?.id);
  const escalations = useEscalationSummary(Boolean(user?.active_org) && !isContractor, user?.active_org?.id);
  const approvesPayments = usePaymentApprover(Boolean(user?.active_org) && !isContractor, user?.active_org?.id);
  const hasDocuments = allowed(user, 'documents.view', isAdminUser(user)) || allowed(user, 'documents.sign', isAdminUser(user));
  const signDocuments = useSignDocuments(Boolean(user) && !isContractor && !hasDocuments, user?.active_org?.id);
  const isZephyr = isZephyrOrg(user);
  const { me: zxMe } = useZephyr();
  const isGulati = isGulatiOrg(user);
  // The group superadmin's Group Dashboard is reachable from inside any company workspace.
  const isGroupPath = isGroupSuperadmin && pathname.startsWith('/group-overview');
  const { me: gxMe } = useGulati();
  const isAcconcy = isAcconcyOrg(user);
  const isAurenza = isAurenzaOrg(user);
  const { me: axMe } = useAcconcy();
  const isFoundation = isFoundationOrg(user);
  const { me: fxMe } = useFoundation();
  const isZklyrera = isZklyreraOrg(user);
  const { me: zkMe } = useZklyrera();
  const isValterra = isValterraOrg(user);
  const { me: vtMe } = useValterra();
  const isNovarex = isNovarexOrg(user);
  const { me: nxMe } = useNovarex();
  const isDelphicOne = isDelphicOneOrg(user);
  const { me: doxMe } = useDelphicOne();
  const platformAdmin = usePlatformAccess();
  const lockedMenu = useLockedMenu();
  const navBase = useMemo(
    () => {
      if (isDelphicOne) return [...delphicOneNavFor(doxMe), ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      if (isNovarex) {
        const setup = nxCan(nxMe, 'settings') ? [{ to: '/novarex/settings', label: 'Novarex setup', icon: Settings }] : [];
        return [...novarexNavFor(nxMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isValterra) {
        const setup = vtCan(vtMe, 'settings') ? [{ to: '/valterra/settings', label: 'Valterra setup', icon: Settings }] : [];
        return [...valterraNavFor(vtMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isZklyrera) {
        const setup = zkCan(zkMe, 'settings') ? [{ to: '/zklyrera/settings', label: 'Zklyrera setup', icon: Settings }] : [];
        return [...zklyreraNavFor(zkMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isFoundation) {
        const setup = fxCan(fxMe, 'settings') ? [{ to: '/foundation/settings', label: 'Foundation setup', icon: Settings }] : [];
        return [...foundationNavFor(fxMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isAcconcy) {
        const setup = axCan(axMe, 'settings') ? [{ to: '/acconcy/settings', label: 'Company setup', icon: Settings }] : [];
        return [...acconcyNavFor(axMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isGulati) {
        const setup = gxCan(gxMe, 'settings') ? [{ to: '/gulati/settings', label: 'Gulati setup', icon: Settings }] : [];
        return [...gulatiNavFor(gxMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      if (isZephyr) {
        const setup = zxCan(zxMe, 'settings') ? [{ to: '/zephyr/settings', label: 'Zephyr setup', icon: Settings }] : [];
        return [...zephyrNavFor(zxMe), ...setup, ...(isAdminUser(user) ? HIRING_NAV : []), ...ZEPHYR_EXTRA_NAV];
      }
      return isContractor ? CONTRACTOR_NAV : NAV_ITEMS.filter((item) => {
        if (item.hiddenForAdmin && isAdminUser(user) && !user?.active_org?.is_master_workspace) return false;
        if (item.groupSuperadminOnly) return isGroupSuperadmin;
        if (item.meetingsCalendar && !canSeeMeetingsCalendar(user)) return false;
        // product modules: the master workspace, and a Delphic One customer workspace (the SaaS lock below then hides what its plan lacks);
        // masterStrict: Delphic's own (our website), never a customer's
        if (item.masterOnly && !isProductWorkspace(user, item.masterStrict)) return false;
        if (item.speakUp && !(speakUp && (speakUp.enabled || speakUp.can_manage))) return false;
        if (item.escalations && !(escalations && (escalations.enabled || escalations.can_manage))) return false;
        if (item.signDocuments && !signDocuments) return false;
        if (item.module && !user?.active_org?.enabled_modules?.includes(item.module)) return false;
        // A company on permissions: a menu item shows only when the person holds View on that module (no empty pages).
        if (isPermissionMode(user) && item.need) return hasNeed(user, item.need);
        return !item.capability || can(item.capability);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- can is derived from user.role
    [user?.role, user?.access, speakUp, escalations, signDocuments, user?.department?.name, user?.active_org?.enabled_modules, user?.active_org?.is_master_workspace, user?.active_org?.is_customer_workspace, isGroupSuperadmin, isContractor, isZephyr, zxMe, isGulati, gxMe, isAcconcy, axMe, isFoundation, fxMe, isZklyrera, zkMe, isValterra, vtMe, isNovarex, nxMe, isDelphicOne, doxMe]
  );

  // The group superadmin always has the Group Dashboard pinned at the top, inside every company workspace.
  const navItems = useMemo(
    () => {
      // The database snapshot viewer is a separate app (/dbviewer/), shown to a super admin in every workspace view.
      const viewer = [...(user?.is_superadmin && !isContractor ? [DB_SNAPSHOTS_NAV_ITEM] : []), ...(platformAdmin && !isContractor ? [PLATFORM_NAV_ITEM] : [])];
      // customer plan: menu entries of modules without days are hidden (empty list for every company that is not a customer)
      const unlocked = (item) => !lockedMenu.some((p) => item.to === p || item.to.startsWith(`${p}/`));
      // a company with its own menu (Zephyr, Gulati, ...) gets Escalations added once it is on there (or for its admin, to switch it on)
      const withEscalations = (list) => (escalations && (escalations.enabled || escalations.can_manage) && !list.some((i) => i.to === '/escalations') ? [...list, ...NAV_ITEMS.filter((i) => i.escalations)] : list);
      // Our Group (the companies of the group and their shared documents): every employee, in every company's menu; never a customer's.
      const shared = !isContractor && !user?.active_org?.is_customer_workspace ? [OUR_GROUP_NAV_ITEM, VAULT_NAV_ITEM] : [VAULT_NAV_ITEM];
      const ourGroup = approvesPayments ? [...shared, APPROVALS_NAV_ITEM] : shared;
      // Our Group sits inside the Workspace section (after its last entry), not as a second "Workspace" heading at the very end.
      const withOurGroup = (list) => {
        if (!ourGroup.length) return list;
        let at = -1;
        list.forEach((item, i) => { if (navSectionOf(item.to) === 'Workspace') at = i; });
        return at < 0 ? [...list, ...ourGroup] : [...list.slice(0, at + 1), ...ourGroup, ...list.slice(at + 1)];
      };
      if (!isGroupSuperadmin || isContractor) return [...withOurGroup(withEscalations(navBase.filter(unlocked))), ...viewer];
      // In group view the sidebar is the group's, not whichever company happens to be active underneath.
      if (isGroupPath) return [GROUP_NAV_ITEM, OUR_GROUP_NAV_ITEM, VAULT_NAV_ITEM, { to: '/group-overview/settings', label: 'Settings', icon: Settings }, ...viewer];
      return [GROUP_NAV_ITEM, ...withOurGroup(withEscalations(navBase.filter((item) => item.to !== '/group-overview'))), ...viewer];
    },
    [navBase, isGroupSuperadmin, isContractor, isGroupPath, user?.is_superadmin, user?.active_org?.is_customer_workspace, platformAdmin, lockedMenu, escalations, approvesPayments]
  );

  const showNavSections = !isGroupPath && new Set(navItems.map((item) => navSectionOf(item.to)).filter(Boolean)).size > 1;

  // Tab strips that scroll sideways on a phone show a soft fade where there is more.
  useEffect(() => watchScrollFades(), []);

  // Re-skin the whole app (drawers and modals included) with the Zephyr palette.
  useEffect(() => {
    if (!isZephyr || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-zephyr');
    return () => document.documentElement.classList.remove('theme-zephyr');
  }, [isZephyr, isGroupPath]);

  // Group view gets the light green of the Gulati Industries logo, not the company's palette underneath.
  useEffect(() => {
    if (!isGroupPath) return undefined;
    document.documentElement.classList.add('theme-group');
    return () => document.documentElement.classList.remove('theme-group');
  }, [isGroupPath]);

  // Zklyrera Spirits gets the ink and brass of its logo.
  useEffect(() => {
    if (!isZklyrera || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-zklyrera');
    return () => document.documentElement.classList.remove('theme-zklyrera');
  }, [isZklyrera, isGroupPath]);

  // Valterra Resources gets the maroon and gold of its logo.
  useEffect(() => {
    if (!isValterra || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-valterra');
    return () => document.documentElement.classList.remove('theme-valterra');
  }, [isValterra, isGroupPath]);

  // Novarex Pharmaceuticals gets the teal and medical blue of its logo.
  useEffect(() => {
    if (!isNovarex || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-novarex');
    return () => document.documentElement.classList.remove('theme-novarex');
  }, [isNovarex, isGroupPath]);

  // Gulati Foundation gets the calm green of its logo.
  useEffect(() => {
    if (!isFoundation || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-foundation');
    return () => document.documentElement.classList.remove('theme-foundation');
  }, [isFoundation, isGroupPath]);

  // Acconcy gets the plum palette of its logo; Aurenza Advisory (same workspace) its navy and teal.
  useEffect(() => {
    if (!isAcconcy || isGroupPath) return undefined;
    const theme = isAurenza ? 'theme-aurenza' : 'theme-acconcy';
    document.documentElement.classList.add(theme);
    return () => document.documentElement.classList.remove(theme);
  }, [isAcconcy, isAurenza, isGroupPath]);

  // Gulati gets its own calm green palette from the logo.
  useEffect(() => {
    if (!isGulati || isGroupPath) return undefined;
    document.documentElement.classList.add('theme-gulati');
    return () => document.documentElement.classList.remove('theme-gulati');
  }, [isGulati, isGroupPath]);

  const [collapsedPref, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) === '1');
  // Sidebar sections the user has folded away (remembered per browser). The section holding the current page is never hidden.
  const [foldedSections, setFoldedSections] = useState(() => { try { return JSON.parse(localStorage.getItem(NAV_FOLD_KEY) || "[]"); } catch { return []; } });
  const toggleSection = (name) => setFoldedSections((cur) => { const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]; try { localStorage.setItem(NAV_FOLD_KEY, JSON.stringify(next)); } catch { /* storage blocked */ } return next; });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);
  const [orgCreateOpen, setOrgCreateOpen] = useState(false);
  const sidebarMenuRef = useRef(null);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, collapsedPref ? '1' : '0');
  }, [collapsedPref]);

  useEffect(() => {
    function onDocClick(event) {
      if (!sidebarMenuRef.current?.contains(event.target)) setSidebarMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  function toggleCollapsed() {
    setCollapsed((v) => !v);
  }

  const sidebarWidth = collapsedPref ? 64 : 224;
  const headerTitle = headerTitleForPath(pathname, user);
  const headerSubtitle = headerSubtitleForPath(pathname, user);
  const role = user?.role;
  const needsExtraSubtitleGap =
    (role === 'bda' &&
      (pathname === '/' || pathname.startsWith('/requirements') || pathname.startsWith('/submissions'))) ||
    (role === 'sales' &&
      (pathname.startsWith('/accounts') ||
        pathname.startsWith('/profiles') ||
        pathname.startsWith('/submissions'))) ||
    (role === 'recruiter' &&
      (pathname === '/' || pathname.startsWith('/accounts') || pathname.startsWith('/requirements')));

  // The phone drawer is always the full menu (labels shown); only the desktop sidebar can be folded to icons.
  const renderNav = (collapsed, inDrawer = false) => (
    <>
      <div className={inDrawer ? "mb-1 border-b border-tertiary-100 bg-gradient-to-b from-white/70 to-transparent px-3 pb-3 pt-4 pr-12" : "px-2 py-3"}>
        <WorkspaceSwitcher collapsed={collapsed} onCreate={() => setOrgCreateOpen(true)} />
      </div>
      {isZephyr && !isGroupPath && !collapsed && (
        <Link
          to="/zephyr"
          onClick={() => setMobileOpen(false)}
          aria-label="Zephyr Infrastructure home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-gradient-to-b from-white to-primary-50 shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-3 pb-1 pt-2.5">
            <img src={user?.active_org?.logo_url || '/zephyr-logo.png'} alt={user?.active_org?.name || 'Zephyr Infrastructure'} className="h-14 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="flex items-center gap-2 px-4 pb-2">
            <span className="h-px flex-1 bg-primary-200" />
            <span className="text-[9px] font-semibold uppercase tracking-[0.2em] text-primary-500">Infrastructure</span>
            <span className="h-px flex-1 bg-primary-200" />
          </div>
          <div className="h-0.5 bg-[rgb(var(--zx-earth))]" />
        </Link>
      )}
      {isValterra && !isGroupPath && !collapsed && (
        <Link
          to="/valterra"
          onClick={() => setMobileOpen(false)}
          aria-label="Valterra Resources home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-white shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-4 py-3">
            <img src={user?.active_org?.logo_url || '/valterra-logo.png'} alt={user?.active_org?.name || 'Valterra Resources'} className="h-24 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="h-0.5 bg-[rgb(var(--vt-gold))]" />
        </Link>
      )}
      {isNovarex && !isGroupPath && !collapsed && (
        <Link
          to="/novarex"
          onClick={() => setMobileOpen(false)}
          aria-label="Novarex Pharmaceuticals home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-white shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-4 py-3">
            <img src={user?.active_org?.logo_url || '/novarex-logo.svg'} alt={user?.active_org?.name || 'Novarex Pharmaceuticals'} className="h-24 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="h-0.5 bg-[rgb(var(--nx-accent))]" />
        </Link>
      )}
      {isZklyrera && !isGroupPath && !collapsed && (
        <Link
          to="/zklyrera"
          onClick={() => setMobileOpen(false)}
          aria-label="Zklyrera Spirits home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-white shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-4 py-3">
            <img src={user?.active_org?.logo_url || '/zklyrera-logo.png'} alt={user?.active_org?.name || 'Zklyrera Spirits'} className="h-24 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="h-0.5 bg-[rgb(var(--zk-brass))]" />
        </Link>
      )}
      {isFoundation && !isGroupPath && !collapsed && (
        <Link
          to="/foundation"
          onClick={() => setMobileOpen(false)}
          aria-label="Gulati Foundation home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-gradient-to-b from-white to-primary-50 shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-4 py-3">
            <img src={user?.active_org?.logo_url || '/foundation-logo.svg'} alt={user?.active_org?.name || 'Gulati Foundation'} className="h-24 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="h-0.5 bg-primary-400" />
        </Link>
      )}
      {isAcconcy && !isGroupPath && !collapsed && (
        <Link
          to="/acconcy"
          onClick={() => setMobileOpen(false)}
          aria-label={`${user?.active_org?.name || 'Acconcy Finance'} home`}
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-gradient-to-b from-white to-primary-50 shadow-soft transition hover:shadow-card"
        >
          <div className="flex justify-center px-3 py-3">
            <img src={user?.active_org?.logo_url || (isAurenza ? '/aurenza-logo.svg' : '/acconcy-logo.png')} alt={user?.active_org?.name || 'Acconcy Finance'} className="h-9 w-auto max-w-full object-contain transition group-hover:scale-105" />
          </div>
          <div className="flex items-center gap-2 px-4 pb-2">
            <span className="h-px flex-1 bg-primary-200" />
            <span className="text-[9px] font-semibold uppercase tracking-[0.2em] text-primary-600">{isAurenza ? 'Consulting' : 'Finance'}</span>
            <span className="h-px flex-1 bg-primary-200" />
          </div>
          <div className="h-0.5 bg-[rgb(var(--ax-gold))]" />
        </Link>
      )}
      {isGulati && !isGroupPath && !collapsed && (
        <Link
          to="/gulati"
          onClick={() => setMobileOpen(false)}
          aria-label="Gulati Industries home"
          className="group mx-3 mb-2 block overflow-hidden rounded-xl border border-primary-200 bg-gradient-to-b from-white to-primary-50 shadow-soft transition hover:shadow-card"
        >
          <div className="flex items-center gap-3 px-3 py-2.5">
            <img src={user?.active_org?.logo_url || '/gulati-logo.svg'} alt={user?.active_org?.name || 'Gulati Industries'} className="h-11 w-11 shrink-0 object-contain transition group-hover:rotate-12" />
            <div className="min-w-0 leading-tight">
              <div className="truncate font-heading text-[13px] font-semibold uppercase tracking-wide text-primary-900">Gulati</div>
              <div className="text-[9px] font-semibold uppercase tracking-[0.22em] text-primary-600">Industries</div>
            </div>
          </div>
          <div className="h-0.5 bg-[rgb(var(--gx-copper))]" />
        </Link>
      )}
      <nav className={`space-y-1 overflow-y-auto px-2 ${inDrawer ? 'px-3 pb-3' : ''} ${isGroupSuperadmin && isGroupPath && !collapsed && memberships?.length > 0 ? 'pb-2' : 'flex-1'}`}>
        {navItems.map((item, navIndex) => {
          const section = showNavSections ? navSectionOf(item.to) : null;
          const showHeading = Boolean(section) && section !== navSectionOf(navItems[navIndex - 1]?.to);
          const sectionFolded = !collapsed && Boolean(section) && foldedSections.includes(section) && !navItems.some((x) => navSectionOf(x.to) === section && (x.to !== "/" && (pathname === x.to || pathname.startsWith(x.to + "/"))));
          const heading = showHeading ? (collapsed ? <div key={`h-${item.to}`} className="mx-3 my-2 border-t border-tertiary-100" aria-hidden /> : <button key={`h-${item.to}`} type="button" onClick={() => toggleSection(section)} aria-expanded={!sectionFolded} className={`flex w-full items-center justify-between rounded-md px-3 pb-1.5 pt-5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-tertiary-400 transition-colors hover:text-primary-700 ${inDrawer ? "!pt-3 tracking-[0.14em]" : ""}`}>{section}<ChevronDown className={`h-3.5 w-3.5 transition-transform ${sectionFolded ? "-rotate-90" : ""}`} aria-hidden /></button>) : null;
          const renderItem = () => {
          const Icon = item.icon;
          const showInterviewDot = item.to === '/calendar' && interviewUnread > 0;
          if (item.external) {
            return (
              <a
                key={item.to}
                href={item.to}
                target="_blank"
                rel="noreferrer"
                title={collapsed ? item.label : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-tertiary-600 transition-colors hover:bg-tertiary-50 hover:text-tertiary-900 ${collapsed ? 'justify-center px-2' : ''}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </a>
            );
          }
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 ${
                  isActive
                    ? 'bg-gradient-to-r from-primary-600 to-primary-700 text-white shadow-md shadow-primary-700/25'
                    : 'text-tertiary-600 hover:bg-white hover:text-tertiary-900 hover:shadow-soft'
                } ${collapsed ? 'justify-center px-2' : ''} ${inDrawer ? 'rounded-xl !py-1.5 text-[15px] active:scale-[0.99]' : ''}`
              }
            >
              {({ isActive }) => (<>
              {isActive && !inDrawer && <span className="absolute -left-2 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-primary-300" aria-hidden="true" />}
              <span className={`relative shrink-0 ${inDrawer ? `flex h-8 w-8 items-center justify-center rounded-lg ${isActive ? 'bg-white/20' : 'bg-white text-primary-700 shadow-soft ring-1 ring-tertiary-100'}` : `flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${isActive ? 'bg-white/15' : 'bg-tertiary-50 text-tertiary-500 group-hover:bg-primary-50 group-hover:text-primary-700'}`}`}>
                <Icon className="h-4 w-4" />
                {showInterviewDot && collapsed && (
                  <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-danger-600 ring-2 ring-canvas-sidebar" />
                )}
              </span>
              {!collapsed && (
                <span className="flex flex-1 items-center justify-between gap-2">
                  <span>{item.label}</span>
                  {showInterviewDot && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white">
                      {interviewUnread > 9 ? '9+' : interviewUnread}
                    </span>
                  )}
                </span>
              )}
              </>)}
            </NavLink>
          );
          };
          return (<Fragment key={item.to}>{heading}{sectionFolded ? null : renderItem()}</Fragment>);
        })}
      </nav>
      {isGroupSuperadmin && isGroupPath && !collapsed && memberships?.length > 0 && (
        <SidebarCompanies
          memberships={memberships}
          onOpen={async (org) => {
            if (org.enabled_modules?.includes('coming_soon')) {
              pushInfo(`${org.name} is coming soon. It will appear here once it is ready.`);
              return;
            }
            setMobileOpen(false);
            await switchOrg(org.id);
            navigate('/');
          }}
        />
      )}
      <div className={`mt-auto space-y-2 border-t border-tertiary-100 p-2 ${inDrawer ? "p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" : ""}`}>
        {!inDrawer && (
        <button
          type="button"
          className="btn-ghost hidden w-full items-center justify-center gap-2 rounded-xl px-3 py-2 md:flex"
          onClick={toggleCollapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          {!collapsed && <span className="text-xs">Collapse</span>}
        </button>
        )}
        {user && !collapsed && (
          <div className="relative" ref={sidebarMenuRef}>
            <div className="flex items-center gap-2 rounded-xl border border-tertiary-100 bg-white/70 px-2.5 py-2 shadow-soft">
              <Avatar name={user.name} size="sm" userId={user.id} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-tertiary-900">{user.name}</div>
                <div className="truncate text-xs text-tertiary-500">{user.email}</div>
              </div>
              <button
                type="button"
                className={`rounded-lg p-1 text-tertiary-400 transition-colors hover:bg-tertiary-50 hover:text-tertiary-700 ${inDrawer ? 'hidden' : ''}`}
                aria-label="Account options"
                aria-expanded={sidebarMenuOpen}
                aria-haspopup="menu"
                onClick={() => setSidebarMenuOpen((open) => !open)}
              >
                <MoreVertical className="h-4 w-4" />
              </button>
            </div>
            {inDrawer && (
              (() => { const hasSettings = navItems.some((x) => x.to === '/settings'); return (<div className={`mt-2 grid gap-2 ${hasSettings ? '' : 'grid-cols-2'}`}>
                {!hasSettings && <Link to="/settings" onClick={() => setMobileOpen(false)} className="flex items-center justify-center gap-2 rounded-xl border border-tertiary-200 bg-white py-2.5 text-sm font-medium text-tertiary-700 shadow-soft active:bg-tertiary-50"><Settings className="h-4 w-4" aria-hidden="true" />Settings</Link>}
                <button type="button" onClick={() => { setMobileOpen(false); logout(); }} className="flex items-center justify-center gap-2 rounded-xl border border-red-100 bg-red-50/60 py-2.5 text-sm font-medium text-red-700 active:bg-red-50"><LogOut className="h-4 w-4" aria-hidden="true" />Log out</button>
              </div>); })()
            )}
            <AnimatePresence>
              {sidebarMenuOpen && !inDrawer && (
                <motion.div
                  role="menu"
                  className="absolute bottom-full left-0 right-0 z-20 mb-1 overflow-hidden rounded-xl border border-tertiary-200 bg-white py-1 shadow-card"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.15 }}
                >
                  <Link
                    to="/settings"
                    role="menuitem"
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-tertiary-700 transition-colors hover:bg-tertiary-50"
                    onClick={() => setSidebarMenuOpen(false)}
                  >
                    <Settings className="h-3.5 w-3.5" />
                    Settings
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-tertiary-700 transition-colors hover:bg-tertiary-50"
                    onClick={() => {
                      setSidebarMenuOpen(false);
                      logout();
                    }}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Logout
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="flex h-screen h-[100dvh] overflow-hidden bg-canvas">
      {christmas && <FestiveStripe />}
      {/* Desktop sidebar */}
      <motion.aside
        className="relative z-20 hidden shrink-0 flex-col border-r border-tertiary-100 bg-canvas-sidebar shadow-[1px_0_12px_rgba(15,23,42,0.04)] md:flex"
        animate={{ width: sidebarWidth }}
        transition={{ type: 'tween', duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        initial={false}
      >
        {renderNav(collapsedPref)}
      </motion.aside>

      {/* Mobile overlay sidebar */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <motion.button
              type="button"
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
              aria-label="Close menu"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              className="relative z-10 flex h-full w-[300px] max-w-[88vw] flex-col rounded-r-3xl border-r border-tertiary-100 bg-canvas-sidebar pt-[env(safe-area-inset-top)] shadow-drawer"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'tween', duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            >
              <button
                type="button"
                className="absolute right-3 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-tertiary-200 bg-white text-tertiary-500 shadow-soft hover:bg-tertiary-50"
                aria-label="Close"
                onClick={() => setMobileOpen(false)}
              >
                <X className="h-4 w-4" />
              </button>
              {renderNav(false, true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="dashboard-canvas-glow flex-1 overflow-auto bg-canvas">
          <header className={`sticky top-0 z-30 bg-canvas/95 px-4 pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm md:static md:bg-transparent md:px-6 md:pt-5 md:backdrop-blur-none ${needsExtraSubtitleGap ? 'pb-3' : 'pb-2 md:pb-0'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <button
                  type="button"
                  className="mt-0.5 rounded-lg p-2 text-tertiary-600 hover:bg-tertiary-50 md:hidden"
                  aria-label="Open menu"
                  onClick={() => setMobileOpen(true)}
                >
                  <Menu className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <h1 className="truncate font-heading text-lg font-bold tracking-tight text-tertiary-900 md:text-xl">
                    {headerTitle}
                  </h1>
                  {headerSubtitle && (
                    <p className="mt-0.5 text-sm text-tertiary-500 max-md:truncate">{headerSubtitle}</p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {user?.active_org?.is_master_workspace && !isGroupPath && <ThemeSwitch />}
                <NotificationBell />
              </div>
            </div>
          </header>

          <div className="px-4 pb-6 pt-2 md:px-6 md:pt-0">
            {isGroupSuperadmin && !isGroupPath && user?.active_org && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary-200 bg-primary-50 px-4 py-2 text-sm text-primary-900">
                <span>
                  Group admin view - you are working in <b>{user.active_org.name}</b>. Changes here affect only this company.
                </span>
                <Link to="/group-overview" className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-primary-700 shadow-soft hover:bg-primary-100">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Back to Group Dashboard
                </Link>
              </div>
            )}
            {/* A crash in one page shows an error card here instead of blanking the app; a new route resets it. */}
            <ErrorBoundary resetKey={`${pathname}${search}`}>
              <div key={pathname} className="page-enter">
              {isContractor && !CONTRACTOR_PATHS.includes(pathname) ? <Navigate to="/" replace /> : isZephyr && !isZephyrPath(pathname) && !isGroupPath ? <Navigate to="/zephyr" replace /> : isGulati && !isGulatiPath(pathname) && !isGroupPath ? <Navigate to="/gulati" replace /> : isAcconcy && !isAcconcyPath(pathname) && !isGroupPath ? <Navigate to="/acconcy" replace /> : isFoundation && !isFoundationPath(pathname) && !isGroupPath ? <Navigate to="/foundation" replace /> : isZklyrera && !isZklyreraPath(pathname) && !isGroupPath ? <Navigate to="/zklyrera" replace /> : isValterra && !isValterraPath(pathname) && !isGroupPath ? <Navigate to="/valterra" replace /> : isNovarex && !isNovarexPath(pathname) && !isGroupPath ? <Navigate to="/novarex" replace /> : isDelphicOne && !isDelphicOnePath(pathname) && !isGroupPath ? <Navigate to="/delphic-one" replace /> : <Suspense fallback={<RouteFallback />}><Outlet /></Suspense>}
              </div>
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <OrgCreateDrawer open={orgCreateOpen} onClose={() => setOrgCreateOpen(false)} />
    </div>
  );
}
