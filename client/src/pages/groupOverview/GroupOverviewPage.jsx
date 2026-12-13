import GroupCrossTeamsTab from './GroupCrossTeamsTab.jsx';
import GroupReportStartBar from './GroupReportStartBar.jsx';
import GroupSeatingTab from './GroupSeatingTab.jsx';
import GroupMapTab from './GroupMapTab.jsx';
import GroupDirectoryTab from './GroupDirectoryTab.jsx';
import GroupMonthLockTab from './GroupMonthLockTab.jsx';
import GroupMarketingTab from './GroupMarketingTab.jsx';
import GroupExpensesTab from './GroupExpensesTab.jsx';
import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useSearchParams } from 'react-router-dom';
import { Armchair, Banknote, BarChart3, BookOpen, Building2, Landmark, Lock, Map as MapIcon, MapPin, Percent, PieChart, Users, ListChecks, Network, Plane, PiggyBank, Plus, Receipt, ScrollText, Settings, TrendingUp, Wallet } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import OrgChartPage from '../orgChart/OrgChartPage.jsx';
import ProjectionsTab from './ProjectionsTab.jsx';
import GroupFinanceTab from './GroupFinanceTab.jsx';
import GroupDashboardTab from './GroupDashboardTab.jsx';
import GroupSettingsTab from './GroupSettingsTab.jsx';
import GroupTasksTab from './GroupTasksTab.jsx';
import GroupNotebookTab from './GroupNotebookTab.jsx';
import GroupTravelHub from './GroupTravelHub.jsx';
import GroupCashTab from './GroupCashTab.jsx';
import GroupLogsTab from './GroupLogsTab.jsx';
import AdoptionTab from './adoption/AdoptionTab.jsx';
import GroupDebtTab from './GroupDebtTab.jsx';
import GroupHeadcountTab from './GroupHeadcountTab.jsx';
import GroupOfficesTab from './GroupOfficesTab.jsx';
import GroupCompaniesTab from './GroupCompaniesTab.jsx';
import GroupTaxTab from './GroupTaxTab.jsx';
import GroupInvoiceNumbersTab from './GroupInvoiceNumbersTab.jsx';
import { GroupHero, GroupTabs } from './groupUi.jsx';
import SectionHeading from '../../components/ui/SectionHeading.jsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];

function money(n) {
  return Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
}

function GroupOrgChartTab() {
  const { pushError } = useAlerts();
  const [orgs, setOrgs] = useState(null);

  useEffect(() => {
    apiClient.get('/org-chart/group').then(({ data }) => setOrgs(data.data)).catch((err) => pushError(apiErrorMessage(err, 'Failed to load the group org chart'), 'Something went wrong'));
  }, []);

  if (!orgs) return <Skeleton className="h-64 w-full" />;
  return <OrgChartPage groupOrgs={orgs} />;
}

function NewChargeDrawer({ open, orgs, onClose, onSubmit }) {
  const now = new Date();
  const [fields, setFields] = useState({ org_id: '', period_month: now.getMonth() + 1, period_year: now.getFullYear(), kind: '', amount: '', currency: 'INR' });
  const [saving, setSaving] = useState(false);
  const orgOptions = orgs.map((o) => ({ value: o.id, label: o.name }));

  useEffect(() => {
    if (open) setFields({ org_id: '', period_month: now.getMonth() + 1, period_year: now.getFullYear(), kind: '', amount: '', currency: 'INR' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function set(key, value) { setFields((current) => ({ ...current, [key]: value })); }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ ...fields, period_month: Number(fields.period_month), period_year: Number(fields.period_year), amount: Number(fields.amount) });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title="Raise intra-group charge" onClose={onClose} size="sm" tone="create" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="group-charge-form" className="btn-primary" disabled={saving || !fields.org_id || !fields.kind.trim() || !fields.amount}>{saving ? 'Raising…' : 'Raise charge'}</button>
      </>
    }>
      <form id="group-charge-form" onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Charge to company</label>
          <SearchableSelect value={fields.org_id} onChange={(v) => set('org_id', v)} options={orgOptions} placeholder="Select subsidiary" searchPlaceholder="Search companies…" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">Month<input required type="number" min="1" max="12" value={fields.period_month} onChange={(e) => set('period_month', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">Year<input required type="number" value={fields.period_year} onChange={(e) => set('period_year', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        </div>
        <label className="block text-xs font-medium text-tertiary-600">Kind<input required value={fields.kind} onChange={(e) => set('kind', e.target.value)} placeholder="e.g. Shared infrastructure, seconded staff" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">Amount<input required type="number" min="0" step="0.01" value={fields.amount} onChange={(e) => set('amount', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">Currency
            <select value={fields.currency} onChange={(e) => set('currency', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <p className="text-xs text-tertiary-500">Records a cross-company service transfer for the group&apos;s books — e.g. a shared office or a seconded employee&apos;s cost passed through to the company that used it.</p>
      </form>
    </Drawer>
  );
}

/** Intra-group billing charges — raise a cross-company charge and see every charge raised across the group. Group-superadmin only. */
function GroupChargesTab() {
  const { pushError, pushInfo } = useAlerts();
  const [orgs, setOrgs] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  function load() {
    setLoading(true);
    apiClient.get('/billing/group-charges/all').then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load group charges'), 'Something went wrong')).finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => {
    apiClient.get('/orgs').then(({ data }) => setOrgs(data.data || [])).catch(() => setOrgs([]));
  }, []);

  async function create(payload) {
    try {
      await apiClient.post('/billing/group-charges', payload);
      pushInfo('Charge raised');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to raise charge'), 'Something went wrong');
      throw err;
    }
  }

  const columns = [
    { key: 'org', header: 'Company', render: (row) => row.org?.name || '—' },
    { key: 'period', header: 'Period', render: (row) => `${MONTHS[row.period_month - 1] || row.period_month} ${row.period_year}` },
    { key: 'kind', header: 'Kind' },
    { key: 'amount', header: 'Amount', render: (row) => `${row.currency} ${money(row.amount)}` },
    { key: 'raised', header: 'Raised', render: (row) => new Date(row.created_at).toLocaleDateString() },
  ];

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setDrawerOpen(true)}><Plus className="h-4 w-4" /> Raise charge</button>
      </div>
      {!loading && rows.length === 0 ? (
        <EmptyState icon={Receipt} title="No intra-group charges yet" description="Raise a charge to pass a shared cost through to the company that used it." />
      ) : (
        <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No group charges." />
      )}
      <NewChargeDrawer open={drawerOpen} orgs={orgs} onClose={() => setDrawerOpen(false)} onSubmit={create} />
    </div>
  );
}

const TABS = [
  { key: 'finance', label: 'Group Finance', icon: PiggyBank, description: 'Revenue, profit, assets and valuation of every company, side by side.' },
  { key: 'dashboard', label: 'Dashboard', icon: Building2, description: 'Live figures for every company in the group, across locked and unlocked months.' },
  { key: 'cash', label: 'Book Keeping', icon: Banknote },
  { key: 'group-expenses', label: 'Group Expenses', icon: Wallet, description: 'What the group itself spends (group marketing, travel, salary withdrawal), in categories you set, with caps, daily targets and a check of where the money is.' },
  { key: 'taxes', label: 'GST & TDS', icon: Percent, description: 'Invoice-wise GST and TDS across the group: TDS receivable, GST payable and vendor TDS.' },
  { key: 'invoice-numbers', label: 'Invoice numbers', icon: Receipt, description: 'The latest invoice number of every company, by invoice date.' },
  { key: 'projections', label: 'Projections & Valuation', icon: TrendingUp, description: 'Where each company is heading: projections from recent history, and the valuation of the group.' },
  { key: 'tasks', label: 'Tasks & Weekly plan', icon: ListChecks },
  { key: 'notebook', label: 'Notebook', icon: BookOpen, description: 'Your own notebook with as many pages as you need. Only you can see it.' },
  { key: 'travel', label: 'Travel', icon: Plane, description: 'Group trips and client deployments, linked to the calendar.' },
  { key: 'org-chart', label: 'Org Chart', icon: Network },
  { key: 'marketing', label: 'Marketing', icon: TrendingUp, description: 'Campaigns across the group: budget, spend, leads, deals won and the return on the spend.' },
  { key: 'directory', label: 'Directory', icon: Users, description: 'Everyone the group knows across its companies: status, source, follow-ups, and new people to add.' },
  { key: 'cross-teams', label: 'Cross-functional teams', icon: Users, description: 'Teams that span the companies of the group: description, companies and members from any of them.' },
  { key: 'headcount', label: 'Headcount & Hiring', icon: Users },
  { key: 'companies', label: 'Companies & Stakes', icon: PieChart, description: 'Every business in the group: its status, owners and stakes.' },
  { key: 'offices', label: 'Offices', icon: MapPin, description: 'Offices of every company: headcount, employees and locations.' },
  { key: 'map', label: 'Map', icon: MapIcon, description: 'Offices, properties, client offices, projects, sites and outlets of every company on one map.' },
  { key: 'seating', label: 'Seating', icon: Armchair, description: 'One seating plan for every office of the group: seat people of any company at any office, free places and room for hiring.' },
  { key: 'group-charges', label: 'Billing Charges', icon: Receipt, description: 'Charges the group raises on its companies, such as office rent.' },
  { key: 'month-lock', label: 'Month lock', icon: Lock, description: 'Lock a month: nothing in it, or in any month before it, can be changed by anyone.' },
  { key: 'adoption', label: 'Adoption', icon: BarChart3, description: 'How much of Delphic One each company and person uses, which features are under-used and why, tickets that are stuck, and who is not checking in.' },
  { key: 'logs', label: 'Logs', icon: ScrollText },
  { key: 'debt', label: 'Debt Management', icon: Landmark },
  { key: 'settings', label: 'Settings', icon: Settings },
];

// The sections in four families, so the menu is one short row instead of three wrapped lines.
const FAMILIES = [
  ['Finance', PiggyBank, ['finance', 'dashboard', 'cash', 'group-expenses', 'taxes', 'invoice-numbers', 'projections', 'group-charges', 'debt']],
  ['People & places', Users, ['org-chart', 'directory', 'cross-teams', 'headcount', 'companies', 'offices', 'map', 'seating']],
  ['Work', ListChecks, ['tasks', 'notebook', 'travel', 'marketing']],
  ['Admin', Settings, ['month-lock', 'adoption', 'logs', 'settings']],
];

/** Group Overview — visible only to org-group superadmins (gated in navItems.js / AppLayout). */
export default function GroupOverviewPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const requested = pathname === '/group-overview/settings' ? 'settings' : params.get('section') || 'finance';
  const section = TABS.some((t) => t.key === requested) ? requested : 'finance';
  // a new "Group reports from" month reloads the open section
  const [startKey, setStartKey] = useState(0);
  const open = (key) => navigate(key === 'settings' ? '/group-overview/settings' : `/group-overview?section=${key}`);
  const family = FAMILIES.find(([, , keys]) => keys.includes(section)) || FAMILIES[0];
  // The title of the open section is drawn under the header card (Group Finance needs none: its tab says it).
  const familyTabs = family[2].map((key) => ({ ...TABS.find((t) => t.key === key), description: undefined }));
  const current = TABS.find((t) => t.key === section);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-tertiary-200 bg-white shadow-card">
        <GroupHero aside={<GroupReportStartBar onChanged={() => setStartKey((k) => k + 1)} />}>
          <div className="flex gap-1 overflow-x-auto overflow-y-hidden" role="group" aria-label="Group dashboard areas">
            {FAMILIES.map(([label, Icon, keys]) => (
              <button key={label} type="button" aria-pressed={family[0] === label} onClick={() => family[0] !== label && open(keys[0])}
                className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl px-5 py-2.5 text-sm font-semibold transition-colors ${family[0] === label ? 'bg-white text-primary-800' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}>
                <Icon className="h-4 w-4" aria-hidden="true" />{label}
              </button>
            ))}
          </div>
        </GroupHero>
        <div className="px-3 py-3">
          <GroupTabs tabs={familyTabs} value={section} onChange={open} />
        </div>
      </div>
      {section !== 'finance' && current.description && <SectionHeading icon={current.icon} title={current.heading || current.label} description={current.description} />}
      <div key={startKey} className="space-y-4">
      {section === 'finance' && <GroupFinanceTab />}
      {section === 'dashboard' && <GroupDashboardTab />}
      {section === 'cash' && <GroupCashTab />}
      {section === 'group-expenses' && <GroupExpensesTab />}
      {section === 'taxes' && <GroupTaxTab />}
      {section === 'invoice-numbers' && <GroupInvoiceNumbersTab />}
      {section === 'cross-teams' && <GroupCrossTeamsTab />}
      {section === 'directory' && <GroupDirectoryTab />}
      {section === 'marketing' && <GroupMarketingTab />}
      {section === 'projections' && <ProjectionsTab />}
      {section === 'tasks' && <GroupTasksTab />}
      {section === 'notebook' && <GroupNotebookTab />}
      {section === 'travel' && <GroupTravelHub />}
      {section === 'org-chart' && <GroupOrgChartTab />}
      {section === 'headcount' && <GroupHeadcountTab />}
      {section === 'offices' && <GroupOfficesTab />}
      {section === 'seating' && <GroupSeatingTab />}
      {section === 'map' && <GroupMapTab />}
      {section === 'companies' && <GroupCompaniesTab />}
      {section === 'group-charges' && <GroupChargesTab />}
      {section === 'month-lock' && <GroupMonthLockTab />}
      {section === 'adoption' && <AdoptionTab />}
      {section === 'logs' && <GroupLogsTab />}
      {section === 'debt' && <GroupDebtTab />}
      {section === 'settings' && <GroupSettingsTab />}
      </div>
    </div>
  );
}
