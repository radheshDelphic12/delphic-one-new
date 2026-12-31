import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed, isAdminUser } from '../../lib/access.js';
import { promptAction } from '../../lib/confirmAction.js';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Badge from '../../components/ui/Badge.jsx';
import { EMPLOYMENT_STATUS_OPTIONS, WORKER_TYPE_OPTIONS, WORK_MODE_OPTIONS, employmentStatusLabel, workerTypeLabel } from '../../lib/employeeOptions.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import { PeekActions, PeekField } from '../../components/ui/PeekFields.jsx';
import EmailLink from '../../components/ui/EmailLink.jsx';
import PersonalEmailsModal from './PersonalEmailsModal.jsx';

function formatDate(value) {
  return value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set';
}

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

function Figure({ label, value }) {
  return (
    <div className="px-5 py-3 lg:flex-1">
      <p className="text-xs text-tertiary-500">{label}</p>
      <p className="mt-0.5 font-heading text-lg font-semibold tabular-nums text-tertiary-900">{value}</p>
    </div>
  );
}

const money = (value, currency) => `${currency || 'INR'} ${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/** What the contractors (vendor resources) in this list cost per month: their vendor rate, added up per currency and in rupees where a rate is set. */
function vendorCostSummary(rows, rates) {
  const contractors = rows.filter((r) => r.worker_type === 'contractor');
  const byCurrency = {};
  let withoutRate = 0;
  for (const r of contractors) {
    if (r.vendor_rate === null || r.vendor_rate === undefined) { withoutRate += 1; continue; }
    const cur = r.vendor_rate_currency || 'INR';
    byCurrency[cur] = (byCurrency[cur] || 0) + Number(r.vendor_rate);
  }
  let inr = 0;
  let unconverted = [];
  for (const [cur, amount] of Object.entries(byCurrency)) {
    const rate = cur === 'INR' ? 1 : Number(rates[cur]);
    if (rate) inr += amount * rate; else unconverted.push(cur);
  }
  return { count: contractors.length, withoutRate, byCurrency, inr, unconverted };
}

function EmployeePeek({ row, onClose, onDeleted }) {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [deleting, setDeleting] = useState(false);
  // Soft delete: the person is hidden everywhere and can be restored (Group Dashboard > Logs > Deleted records). Letting someone go is Terminate, not this.
  const canDelete = allowed(user, 'people.delete', isAdminUser(user)) && row.id !== user?.org_membership_id;

  async function remove() {
    const reason = await promptAction(`Delete ${row.person.name}? They are hidden from every list and report, and a Super Admin can restore them. To let someone go, set their status to Terminated instead.
Reason (required)`, '', { danger: true, confirmLabel: 'Delete' });
    if (reason === null) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/orgs/memberships/${row.id}`, { data: { reason: reason.trim() } });
      pushSuccess(`${row.person.name} deleted. A Super Admin can restore them from Group Dashboard > Logs > Deleted records.`, 'Employee deleted');
      onDeleted(row);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not delete this employee'), 'Not deleted');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 border-b border-tertiary-100 pb-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-tertiary-100 text-sm font-semibold text-tertiary-600">
          {initials(row.person.name)}
        </div>
        <div className="min-w-0">
          <h2 className="truncate font-heading text-base font-semibold text-tertiary-900">{row.person.name}</h2>
          <p className="truncate text-xs text-tertiary-500"><EmailLink email={row.person.email} /></p>
        </div>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <PeekField label="Role"><span className="capitalize">{row.role}</span></PeekField>
        <PeekField label="Status"><Badge value={row.employment_status} label={employmentStatusLabel(row.employment_status)} /></PeekField>
        <PeekField label="User type">{workerTypeLabel(row.worker_type)}</PeekField>
        <PeekField label="Department">{row.department?.name || 'Not assigned'}</PeekField>
        <PeekField label="Designation">{row.designation?.name || 'Not assigned'}</PeekField>
        <PeekField label="Location">{row.location?.name || 'Not assigned'}</PeekField>
        <PeekField label="Shift">{row.shift?.name || 'Not assigned'}</PeekField>
        <PeekField label="Manager">{row.manager?.person?.name || 'Not assigned'}</PeekField>
        <PeekField label="Joined">{formatDate(row.joined_at)}</PeekField>
        <PeekField label="Referred by">{row.referred_by || 'Not set'}</PeekField>
      </dl>
      <PeekActions>
        <Link to={`/people/${row.id}`} className="btn-primary" onClick={onClose}>Open profile</Link>
        {canDelete && (
          <button type="button" className="btn-secondary mr-auto border-danger-300 text-danger-700 hover:bg-danger-50" data-testid="employee-delete" disabled={deleting} onClick={remove}>
            <Trash2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{deleting ? 'Deleting...' : 'Delete'}
          </button>
        )}
        <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      </PeekActions>
    </div>
  );
}

// Department A→Z, then name A→Z within it; people with no department last.
/** The permission set a person holds now; the plain role they had before the move stays only as a read-only note while the restore window is open. */
function RoleCell({ row }) {
  const set = row.custom_role?.name;
  if (!set) return <span className="capitalize">{row.role}</span>;
  const until = row.legacy_locked_until && new Date(row.legacy_locked_until) > new Date() ? formatDate(row.legacy_locked_until) : null;
  return (
    <div>
      <span>{set}</span>
      {row.legacy_role && until && <div className="text-[11px] text-tertiary-400">Earlier role: <span className="capitalize">{row.legacy_role}</span> (kept read-only until {until})</div>}
    </div>
  );
}

function sortByDepartment(rows) {
  return [...rows].sort((a, b) => {
    const da = a.department?.name;
    const db = b.department?.name;
    if (da && !db) return -1;
    if (!da && db) return 1;
    return (da || '').localeCompare(db || '') || (a.person?.name || '').localeCompare(b.person?.name || '');
  });
}

const NONE = '__none__';
const EMPTY_FILTERS = { department: '', designation: '', role: '', location: '', status: '', userType: '', workMode: '', manager: '', clientSite: '', referredBy: '', joinedFrom: '', joinedTo: '' };
// Deployed at a client site today (Group Travel > Deployments: an approved / active deployment, at the client's office or hybrid)
// Always shown; the rest sit behind "More filters".
const PRIMARY_FILTERS = ['department', 'role', 'status', 'location'];
const CLIENT_SITE_OPTIONS = [{ value: 'yes', label: 'At a client site' }, { value: 'no', label: 'Not at a client site' }];

const FILTER_FIELDS = [
  { key: 'department', label: 'Department', get: (r) => r.department?.name },
  { key: 'designation', label: 'Designation', get: (r) => r.designation?.name },
  { key: 'role', label: 'Role', get: (r) => r.role },
  { key: 'location', label: 'Location', get: (r) => r.location?.name },
  // Status and work mode list every value the system knows (from one shared source), not just the ones in the loaded rows.
  { key: 'status', label: 'Status', get: (r) => r.employment_status, fixed: EMPLOYMENT_STATUS_OPTIONS },
  // User type: Full-Time Employee or Contractor. A row with no stored value counts as a full-time employee (the column default).
  { key: 'userType', label: 'User type', get: (r) => r.worker_type || 'full_time_employee', fixed: WORKER_TYPE_OPTIONS },
  { key: 'workMode', label: 'Work mode', get: (r) => r.work_mode, fixed: WORK_MODE_OPTIONS },
  { key: 'manager', label: 'Manager', get: (r) => r.manager?.person?.name },
  { key: 'referredBy', label: 'Referred by', get: (r) => r.referred_by },
  { key: 'clientSite', label: 'Client site', get: (r) => (r.client_site ? 'yes' : 'no'), fixed: CLIENT_SITE_OPTIONS },
];

const humanize = (v) => String(v).replace(/_/g, ' ');

function matchesFilters(row, filters) {
  for (const f of FILTER_FIELDS) {
    const wanted = filters[f.key];
    if (!wanted) continue;
    const value = f.get(row);
    if (wanted === NONE ? Boolean(value) : value !== wanted) return false;
  }
  if (filters.joinedFrom || filters.joinedTo) {
    if (!row.joined_at) return false;
    const day = new Date(row.joined_at).toISOString().slice(0, 10);
    if (filters.joinedFrom && day < filters.joinedFrom) return false;
    if (filters.joinedTo && day > filters.joinedTo) return false;
  }
  return true;
}

export default function PeopleListPage() {
  const { pushError } = useAlerts();
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [includeTerminated, setIncludeTerminated] = useState(false);
  const { user: viewer } = useAuth();
  const [emailsOpen, setEmailsOpen] = useState(false);
  const closeEmails = useCallback(() => setEmailsOpen(false), []);
  const [searchParams] = useSearchParams(); // the dashboard's Employees number: ?userType=full_time_employee
  const [filters, setFilters] = useState(() => ({ ...EMPTY_FILTERS, userType: searchParams.get('userType') || EMPTY_FILTERS.userType }));
  // Exited people are terminated memberships, which the list leaves out unless asked: choosing Status = Exited asks for them by itself.
  const exitedChosen = filters.status === 'terminated';
  const withTerminated = includeTerminated || exitedChosen;
  const [loading, setLoading] = useState(true);
  const [peek, setPeek] = useState(null);
  const [rates, setRates] = useState({});

  // Finance exchange rates (to INR), only used to turn a USD/AED... vendor rate into rupees for the total.
  useEffect(() => {
    apiClient.get('/billing/exchange-rates')
      .then(({ data }) => setRates(Object.fromEntries((data.data || []).map((x) => [x.currency, x.rate_to_inr ?? x.rate]))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiClient
      .get('/orgs/memberships', {
        params: { search: search.trim() || undefined, include_terminated: withTerminated },
      })
      .then(({ data }) => {
        if (!cancelled) setRows(sortByDepartment(data.data || []));
      })
      .catch((err) => {
        if (!cancelled) pushError(apiErrorMessage(err, 'Failed to load employee directory'), 'Something went wrong');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [withTerminated, pushError, search]);

  // Dropdown options come from the live rows (only values that really exist), except status and work mode,
  // which always list everything the system knows.
  const options = useMemo(() => {
    const out = {};
    for (const f of FILTER_FIELDS) {
      const values = new Set();
      let hasNone = false;
      for (const row of rows) {
        const v = f.get(row);
        if (v) values.add(v);
        else hasNone = true;
      }
      const items = f.fixed
        ? f.fixed
        : [...values].sort((a, b) => String(a).localeCompare(String(b))).map((v) => ({ value: v, label: f.key === 'role' ? humanize(v) : v }));
      out[f.key] = { items, hasNone: f.fixed ? f.key === 'workMode' && hasNone : hasNone };
    }
    return out;
  }, [rows]);

  const filteredRows = useMemo(() => rows.filter((row) => matchesFilters(row, filters)), [rows, filters]);
  const vendorCost = useMemo(() => vendorCostSummary(filteredRows, rates), [filteredRows, rates]);
  const activeCount = Object.values(filters).filter(Boolean).length;
  const setFilter = (key, value) => setFilters((prev) => ({ ...prev, [key]: value }));

  const contractorsShown = filteredRows.some((r) => r.worker_type === 'contractor');
  const counts = useMemo(() => ({
    active: filteredRows.filter((r) => r.employment_status === 'active').length,
    notice: filteredRows.filter((r) => r.employment_status === 'notice_period').length,
    contractors: filteredRows.filter((r) => r.worker_type === 'contractor').length,
    clientSite: filteredRows.filter((r) => r.client_site).length,
  }), [filteredRows]);
  const [moreFilters, setMoreFilters] = useState(false);
  const primaryFilters = FILTER_FIELDS.filter((f) => PRIMARY_FILTERS.includes(f.key));
  const extraFilters = FILTER_FIELDS.filter((f) => !PRIMARY_FILTERS.includes(f.key));
  const extraActive = extraFilters.filter((f) => filters[f.key]).length + (filters.joinedFrom ? 1 : 0) + (filters.joinedTo ? 1 : 0);
  const chipLabel = (f) => {
    const v = filters[f.key];
    if (v === NONE) return f.key === 'workMode' ? 'Not set' : 'Not assigned';
    return options[f.key].items.find((o) => o.value === v)?.label || v;
  };

  const columns = [
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => (
        <div className="flex min-w-48 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-tertiary-100 text-[11px] font-semibold text-tertiary-600">{initials(row.person.name)}</span>
          <div className="min-w-0">
            <div className="font-medium text-tertiary-900">{row.person.name}</div>
            <div className="text-xs text-tertiary-500"><EmailLink email={row.person.email} /></div>
          </div>
        </div>
      ),
    },
    { key: 'code', header: 'Employee code', hideOnCard: (row) => !row.employee_code, render: (row) => row.employee_code || <span className="text-tertiary-400">-</span> },
    { key: 'role', header: 'Role', render: (row) => <RoleCell row={row} /> },
    { key: 'department', header: 'Department', render: (row) => row.department?.name || <span className="text-tertiary-400">Not assigned</span> },
    { key: 'userType', header: 'User type', render: (row) => <span className="whitespace-nowrap">{workerTypeLabel(row.worker_type)}</span> },
    ...(contractorsShown ? [{
      key: 'vendorCost',
      header: 'Vendor cost / month',
      hideOnCard: (row) => row.worker_type !== 'contractor',
      render: (row) => (row.worker_type === 'contractor'
        ? (row.vendor_rate === null || row.vendor_rate === undefined ? <span className="text-warning-700">Not set</span> : <span className="whitespace-nowrap tabular-nums">{money(row.vendor_rate, row.vendor_rate_currency)}</span>)
        : <span className="text-tertiary-400">—</span>),
    }] : []),
    { key: 'location', header: 'Location', render: (row) => (row.location?.name ? <span className="whitespace-nowrap">{row.location.name}</span> : <span className="text-tertiary-400">Not assigned</span>) },
    { key: 'client_site', header: 'Client site', hideOnCard: (row) => !row.client_site, render: (row) => (row.client_site ? <span className="text-xs" data-testid="client-site-cell" title={`${row.client_site.code} ${row.client_site.title}${row.client_site.until ? ` until ${row.client_site.until}` : ''}`}><span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">At {row.client_site.client_name}</span>{row.client_site.location ? <span className="block text-tertiary-500">{row.client_site.location}</span> : null}</span> : <span className="text-tertiary-400">-</span>) },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span>
          <Badge value={row.employment_status} label={employmentStatusLabel(row.employment_status)} />
          {row.employment_status === 'notice_period' && row.notice_end_date && (
            <span className="mt-0.5 block text-xs text-warning-700">LWD {formatDate(row.notice_end_date)}</span>
          )}
        </span>
      ),
    },
    { key: 'referred_by', header: 'Referred by', hideOnCard: (row) => !row.referred_by, render: (row) => row.referred_by || <span className="text-tertiary-400">-</span> },
    { key: 'joined', header: 'Joined', render: (row) => <span className="whitespace-nowrap">{formatDate(row.joined_at)}</span> },
  ];

  const selectClass = (active) => `mt-1 h-9 w-full rounded-lg border bg-white px-2.5 text-sm text-tertiary-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 ${active ? 'border-primary-300' : 'border-tertiary-200'}`;
  const renderSelect = (f) => (
    <label key={f.key} className="block text-xs font-medium text-tertiary-600">
      {f.label}
      <select value={filters[f.key]} onChange={(event) => setFilter(f.key, event.target.value)} className={selectClass(Boolean(filters[f.key]))}>
        <option value="">All</option>
        {options[f.key].items.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
        {options[f.key].hasNone && <option value={NONE}>{f.key === 'workMode' ? 'Not set' : 'Not assigned'}</option>}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <div className="ta-head rounded-xl border border-tertiary-100 bg-white shadow-card">
        <div className="flex flex-col gap-3 border-b border-tertiary-100 px-4 py-3 md:flex-row md:items-center md:justify-between">
          <label className="relative block md:w-80">
            <span className="sr-only">Search employees</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or email"
              className="h-9 w-full rounded-lg border border-tertiary-200 pl-9 pr-3 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            {allowed(viewer, 'people.update', isAdminUser(viewer)) && (
              <button type="button" className="inline-flex h-9 items-center rounded-lg border border-tertiary-200 bg-white px-3 text-sm font-medium text-tertiary-700 hover:bg-tertiary-50" onClick={() => setEmailsOpen(true)} data-testid="personal-emails-from-profiles">Personal emails from Profiles</button>
            )}
            <label className="flex items-center gap-2 text-sm text-tertiary-700">
              <input type="checkbox" checked={withTerminated} disabled={exitedChosen} onChange={(event) => setIncludeTerminated(event.target.checked)} />
              <span title={exitedChosen ? 'Always on while Status is Exited' : undefined}>Include terminated</span>
            </label>
            <button type="button" aria-expanded={moreFilters} onClick={() => setMoreFilters((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-tertiary-200 bg-white px-3 text-sm font-medium text-tertiary-700 hover:bg-tertiary-50">
              <SlidersHorizontal className="h-4 w-4" /> {moreFilters ? 'Fewer filters' : 'More filters'}
              {extraActive > 0 && <span className="rounded-full bg-primary-600 px-1.5 text-[11px] font-semibold text-white">{extraActive}</span>}
            </button>
          </div>
        </div>
        <div className="space-y-3 px-4 py-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{primaryFilters.map(renderSelect)}</div>
          {moreFilters && (
            <div className="grid gap-3 border-t border-tertiary-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
              {extraFilters.map(renderSelect)}
              <label className="block text-xs font-medium text-tertiary-600">
                Joined from
                <input type="date" value={filters.joinedFrom} max={filters.joinedTo || undefined} onChange={(event) => setFilter('joinedFrom', event.target.value)} className={selectClass(Boolean(filters.joinedFrom))} />
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Joined to
                <input type="date" value={filters.joinedTo} min={filters.joinedFrom || undefined} onChange={(event) => setFilter('joinedTo', event.target.value)} className={selectClass(Boolean(filters.joinedTo))} />
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-tertiary-500">
            <span>Showing <span className="font-semibold text-tertiary-800">{filteredRows.length}</span> of {rows.length} employees</span>
            {FILTER_FIELDS.filter((f) => filters[f.key]).map((f) => (
              <span key={f.key} className="inline-flex items-center gap-1 rounded-full border border-tertiary-200 bg-tertiary-50 py-0.5 pl-2 pr-1 text-tertiary-700">
                {f.label}: <span className="font-medium">{chipLabel(f)}</span>
                <button type="button" aria-label={`Remove ${f.label} filter`} className="rounded-full p-0.5 hover:bg-tertiary-200" onClick={() => setFilter(f.key, '')}><X className="h-3 w-3" /></button>
              </span>
            ))}
            {(filters.joinedFrom || filters.joinedTo) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-tertiary-200 bg-tertiary-50 py-0.5 pl-2 pr-1 text-tertiary-700">
                Joined: <span className="font-medium">{filters.joinedFrom ? formatDate(filters.joinedFrom) : 'any'} - {filters.joinedTo ? formatDate(filters.joinedTo) : 'today'}</span>
                <button type="button" aria-label="Remove joined date filter" className="rounded-full p-0.5 hover:bg-tertiary-200" onClick={() => setFilters((prev) => ({ ...prev, joinedFrom: '', joinedTo: '' }))}><X className="h-3 w-3" /></button>
              </span>
            )}
            {activeCount > 0 && (
              <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setFilters(EMPTY_FILTERS)}>Clear all</button>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 divide-tertiary-100 rounded-xl border border-tertiary-100 bg-white shadow-card sm:grid-cols-3 lg:flex lg:divide-x">
        <Figure label="People shown" value={filteredRows.length} />
        <Figure label="Active" value={counts.active} />
        <Figure label="On notice" value={counts.notice} />
        <Figure label="Contractors" value={counts.contractors} />
        <Figure label="At a client site" value={counts.clientSite} />
        {vendorCost.count > 0 && (
          <div className="col-span-2 px-5 py-3 sm:col-span-3 lg:flex-[2]" data-testid="vendor-cost-summary">
            <p className="text-xs text-tertiary-500">Vendor (contractor) cost per month</p>
            <p className="mt-0.5 font-heading text-lg font-semibold tabular-nums text-tertiary-900">
              {money(vendorCost.inr, 'INR')}
              {vendorCost.unconverted.length > 0 && <span className="ml-1.5 text-xs font-normal text-warning-700">+ {vendorCost.unconverted.join(', ')} not converted (set Finance exchange rates)</span>}
            </p>
            <p className="text-[11px] text-tertiary-500">
              {vendorCost.count} contractor{vendorCost.count === 1 ? '' : 's'} in this list
              {vendorCost.withoutRate > 0 && <span className="text-warning-700"> · {vendorCost.withoutRate} with no vendor rate set</span>}
              {Object.keys(vendorCost.byCurrency).some((c) => c !== 'INR') && (
                <span> · {Object.entries(vendorCost.byCurrency).map(([c, a]) => money(a, c)).join(' + ')}</span>
              )}
            </p>
          </div>
        )}
      </div>

      <DataTable
        columns={columns}
        rows={filteredRows}
        loading={loading}
        maxHeight="calc(100dvh - 22rem)"
        emptyLabel="No employees match the current filters."
        onRowClick={setPeek}
      />
      <Drawer open={Boolean(peek)} title={peek?.person?.name || 'Employee'} onClose={() => setPeek(null)} size="md" tone="info">
        {peek && <EmployeePeek row={peek} onClose={() => setPeek(null)} onDeleted={(gone) => { setRows((prev) => prev.filter((r) => r.id !== gone.id)); setPeek(null); }} />}
      </Drawer>
      <PersonalEmailsModal open={emailsOpen} onClose={closeEmails} />
    </div>
  );
}
