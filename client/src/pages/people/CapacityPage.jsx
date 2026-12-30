import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Gauge, History, Save, Search, Users, UserX } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useDepartmentOptions, useLeadClientOptions, useOrgMembershipOptions, useTeamOptions } from '../../lib/lookups.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import SectionTabs from '../../components/ui/SectionTabs.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import ProjectsHover from './ProjectsHover.jsx';

const TABS = [
  { key: 'capacity', label: 'Team Capacity', icon: Gauge },
  { key: 'employees', label: 'Employees & Projects', icon: Users },
  { key: 'period', label: 'Allocation by Period', icon: CalendarClock },
  { key: 'ending', label: 'Projects Ending Soon', icon: CalendarClock },
  { key: 'unallocated', label: 'Projects Without Resources', icon: UserX },
  { key: 'movements', label: 'Movement History', icon: History },
];

const CAPACITY_STATUS = {
  available: ['Available', 'green'],
  near_capacity: ['Near capacity', 'amber'],
  at_capacity: ['At capacity', 'blue'],
  over_capacity: ['Over capacity', 'red'],
  no_members: ['No members', 'gray'],
  unassigned: ['No team', 'gray'],
};

const CHANGE_TYPE = {
  team_and_project: 'Team + project',
  team: 'Team',
  project: 'Project',
  joined_project: 'Joined project',
  left_project: 'Left project',
};

// Local calendar day `offset` days from today, as YYYY-MM-DD.
function localToday(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const formatDay = (ymd) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const num = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const clean = (params) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined));

function Filter({ label, children }) {
  return <label className="block text-xs font-medium text-tertiary-600">{label}<div className="mt-1">{children}</div></label>;
}

const dateInput = 'w-full rounded-xl border px-3 py-1.5 text-sm';

/** Department multi-select shared by the reports: only the people of the picked departments (and their projects) are counted. */
function DepartmentFilter({ value, onChange }) {
  const departments = useDepartmentOptions(true);
  return (
    <Filter label="Departments">
      <MultiSelectDropdown value={value} onChange={onChange} options={departments.map((d) => ({ id: d.value, label: d.label }))} placeholder="All departments" searchPlaceholder="Search departments…" emptyMessage="No departments yet" />
    </Filter>
  );
}

function useReport(path, params) {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(params);
  const load = useCallback(() => {
    setLoading(true);
    apiClient
      .get(path, { params: clean(JSON.parse(key)) })
      .then(({ data: body }) => setData(body.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the report'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }, [path, key, pushError]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, reload: load };
}

/** Team → projects & members on the chosen date. */
function TeamDetailDrawer({ row, date, onClose }) {
  return (
    <Drawer open={Boolean(row)} title={row ? `${row.team?.name || 'No team'} · ${formatDay(date)}` : ''} onClose={onClose} size="lg">
      {row && (
        <div className="space-y-5 text-sm">
          <p className="text-tertiary-600">
            {row.members} member{row.members === 1 ? '' : 's'} × {num(row.capacity_per_resource)} = <b>{num(row.total_capacity)}</b> project capacity · <b>{row.current_allocation}</b> allocated · <b>{num(row.available_capability)}</b> available
            {row.over_capacity_by > 0 && <span className="text-danger-700"> · over by {num(row.over_capacity_by)}</span>}
          </p>
          <section>
            <h3 className="mb-2 font-semibold text-tertiary-900">Projects (counted once per team)</h3>
            {row.projects.length === 0 ? <p className="text-tertiary-500">No running project allocations on this date.</p> : (
              <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100">
                {row.projects.map((p) => (
                  <li key={p.id} className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-tertiary-900">{p.name}<span className="ml-2 text-xs font-normal text-tertiary-500">{[p.code, p.client_name].filter(Boolean).join(' · ')}</span></span>
                      <span className="text-xs text-tertiary-500">
                        {p.agreement_end_date ? `Ends ${formatDay(p.agreement_end_date)}` : 'No end date'}
                        {p.not_started && <span className="ml-2"><Pill tone="blue">Not started · starts in {p.starts_in_days}d</Pill></span>}
                        {p.ending_soon &&<span className="ml-2"><Pill tone="amber">Ending soon · {p.days_remaining}d</Pill></span>}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-tertiary-600">{p.resources.map((r) => `${r.name}${r.allocation_percent != null ? ` (${r.allocation_percent}%)` : ''}`).join(', ')}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {row.team && (
            <section>
              <h3 className="mb-2 font-semibold text-tertiary-900">Members on {formatDay(date)}</h3>
              <p className="text-tertiary-600">{row.member_list.map((m) => m.name).join(', ') || '—'}</p>
              {(row.joining_list?.length > 0 || row.leaving_list?.length > 0) && (
                <ul className="mt-2 space-y-0.5 text-xs text-tertiary-600">
                  {row.joining_list.map((m) => <li key={`j${m.id}`}>{m.name} joins on {m.date}</li>)}
                  {row.leaving_list.map((m) => <li key={`l${m.id}`}>{m.name} last working day {m.date}</li>)}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

function TeamCapacityReport() {
  const { pushError, pushInfo } = useAlerts();
  const teams = useTeamOptions(true);
  const [filters, setFilters] = useState(() => ({ date: localToday(), team_ids: [], department_ids: [], window_days: 30, billable: true, non_billable: true, include_excluded: false }));
  // Several teams at once — sent as one comma-separated team_ids.
  const query = useMemo(() => ({ ...filters, team_ids: filters.team_ids.join(','), department_ids: filters.department_ids.join(','), billable: filters.billable ? '1' : '0', non_billable: filters.non_billable ? '1' : '0', include_excluded: filters.include_excluded ? '1' : '0' }), [filters]);
  const { data, loading, reload } = useReport('/allocations/reports/team-capacity', query);
  const [perResource, setPerResource] = useState('');
  const [open, setOpen] = useState(null);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));

  useEffect(() => { if (data) setPerResource(String(data.projects_per_resource)); }, [data]);

  async function saveDefault() {
    try {
      await apiClient.put('/allocations/settings', { projects_per_resource: Number(perResource) });
      pushInfo('Capacity per resource updated');
      reload();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to save the capacity setting'), 'Something went wrong');
    }
  }

  const rows = (data?.teams || []).map((r) => ({ ...r, id: r.team?.id || 'none' }));
  const columns = [
    { key: 'team', header: 'Team', render: (r) => (
      <span>
        <span className="font-medium text-primary-700">{r.team?.name || 'No team'}</span>
        {r.lead && <span className="block text-xs text-tertiary-500">Lead: {r.lead.name}</span>}
      </span>
    ) },
    { key: 'members', header: 'Team members', render: (r) => (r.team ? <CountButton label={`${r.team.name}: ${r.members} members`} onClick={() => setOpen(r)}>{r.members}</CountButton> : '—') },
    { key: 'per', header: 'Capacity / person', render: (r) => (r.team ? <span title={r.uses_org_default ? 'Company default' : 'Team override'}>{num(r.capacity_per_resource)}{r.uses_org_default ? '' : ' *'}</span> : '—') },
    { key: 'max', header: 'Max possible allocation', render: (r) => (r.team ? num(r.total_capacity) : '—') },
    { key: 'current', header: 'Current allocation', render: (r) => (
      <ProjectsHover projects={r.projects} title={`${r.team?.name || 'No team'} · running projects`} onOpen={() => setOpen(r)}>
        <span className={r.over_capacity_by > 0 ? 'font-medium text-danger-700' : ''}>{r.current_allocation}</span>
      </ProjectsHover>
    ) },
    { key: 'available', header: 'Current capability', render: (r) => (r.team ? num(r.available_capability) : '—') },
    { key: 'ending', header: "Projects ending soon", render: (r) => (
      <ProjectsHover projects={(r.projects || []).filter((p) => p.ending_soon)} title={`${r.team?.name || 'No team'} · ending soon`} onOpen={() => setOpen(r)}>
        {r.projects_ending_soon}
      </ProjectsHover>
    ) },
    { key: 'moves', header: 'Joining / leaving', render: (r) => (r.team ? (
      <span title={[...(r.joining_list || []).map((m) => `${m.name} joins ${m.date}`), ...(r.leaving_list || []).map((m) => `${m.name} last day ${m.date}`)].join('\n')}>
        <span className="text-success-700">+{r.members_joining || 0}</span> / <span className="text-danger-700">−{r.members_leaving || 0}</span>
      </span>
    ) : '—') },
    { key: 'can', header: 'Can allocate', render: (r) => (r.team ? <span className="font-semibold">{num(r.can_allocate)}</span> : '—') },
    { key: 'billing', header: 'Total monthly billing', render: (r) => (r.team ? inr(r.monthly_billing) : '—') },
    { key: 'salary', header: 'Total team salary', render: (r) => (r.team ? inr(r.team_salary) : '—') },
    { key: 'vendor', header: 'Total vendor cost', render: (r) => (r.team ? inr(r.vendor_cost) : '—') },
    { key: 'profit', header: 'Profit', render: (r) => (r.team ? <span className={`font-semibold ${r.profit < 0 ? 'text-danger-700' : 'text-success-700'}`}>{inr(r.profit)}</span> : '—') },
    { key: 'status', header: 'Status', render: (r) => { const [label, tone] = CAPACITY_STATUS[r.status] || [r.status, 'gray']; return <Pill tone={tone}>{label}</Pill>; } },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-6">
        <Filter label="As of date"><input type="date" value={filters.date} onChange={(e) => set('date', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Projects counted">
          <div className="flex items-center gap-4 pt-2 text-sm text-tertiary-700" data-testid="capacity-billing-filter">
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={filters.billable} onChange={(e) => set('billable', e.target.checked)} />Billable</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={filters.non_billable} onChange={(e) => set('non_billable', e.target.checked)} />Non-billable</label>
          </div>
          <label className="mt-1 inline-flex items-center gap-1.5 text-sm text-tertiary-700" title="Projects tagged 'Not counted in capacity' in Finance > Projects" data-testid="capacity-include-excluded"><input type="checkbox" checked={filters.include_excluded} onChange={(e) => set('include_excluded', e.target.checked)} />Tagged &quot;not counted&quot;</label>
        </Filter>
        <Filter label="Teams">
          <MultiSelectDropdown value={filters.team_ids} onChange={(ids) => set('team_ids', ids)} options={teams.map((t) => ({ id: t.value, label: t.label }))} placeholder="All teams" searchPlaceholder="Search teams…" emptyMessage="No teams yet" />
        </Filter>
        <DepartmentFilter value={filters.department_ids} onChange={(ids) => set('department_ids', ids)} />
        <Filter label="Ending soon window (days)"><input type="number" min="1" max="365" value={filters.window_days} onChange={(e) => set('window_days', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Projects per resource (company default)">
          <div className="flex gap-2">
            <input type="number" min="0.1" max="20" step="0.1" value={perResource} onChange={(e) => setPerResource(e.target.value)} className={dateInput} />
            <button type="button" className="btn-secondary inline-flex items-center gap-1 px-3 text-xs" onClick={saveDefault} disabled={!perResource || Number(perResource) === data?.projects_per_resource}><Save className="h-3.5 w-3.5" /> Save</button>
          </div>
        </Filter>
      </div>
      <DataTable columns={columns} rows={rows} loading={loading} onRowClick={setOpen} emptyLabel="No teams yet — add them under HR Settings → Teams." />
      {data?.excluded_projects?.length > 0 && (
        <p className="rounded-xl border border-tertiary-100 bg-tertiary-50 px-3 py-2 text-xs text-tertiary-600" data-testid="capacity-excluded-note">
          {data.include_excluded ? 'Counted although tagged "not counted in capacity": ' : 'Not counted (tagged "not counted in capacity" in Finance > Projects): '}
          {data.excluded_projects.map((p) => p.name).join(', ')}
        </p>
      )}
      {data && (
        <p className="text-xs text-tertiary-500">
          Max possible allocation = team members × projects per person (* = team override, set under HR Settings → Teams). Current allocation counts each running project once per team, however many of its members work on it. Current capability = max − current, rounded up to a whole number (0.5 → 1, 2.5 → 3), never below 0. Team members are counted by joining date and last working day on the as-of date. Can allocate = current capability + projects ending within {data.window_days} days, after adding people who join and removing people whose last working day falls in those days (Joining / leaving column).
          {' '}Totals: {data.totals.members} people · capacity {num(data.totals.total_capacity)} · allocated {data.totals.current_allocation} · can allocate {num(data.totals.can_allocate)} · monthly billing {inr(data.totals.monthly_billing)} · team salary {inr(data.totals.team_salary)} · vendor cost {inr(data.totals.vendor_cost)} · profit {inr(data.totals.profit)}.
          {' '}Monthly billing = the contract monthly value of the team&apos;s running Managed Services projects (Fixed cost and Recruitment projects count as 0). Team salary = monthly CTC of employees; vendor cost = monthly vendor rate of contractors. Profit = total monthly billing − total team salary − total vendor cost.
        </p>
      )}
      <TeamDetailDrawer row={open} date={data?.date} onClose={() => setOpen(null)} />
    </div>
  );
}

/** Every employee with the projects they are allocated to; empty = no project. */
/** A number that opens the records behind it. */
function CountButton({ children, onClick, label }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={label} className="rounded px-1 font-medium text-primary-700 underline decoration-dotted underline-offset-4 hover:bg-primary-50 focus-visible:ring-2 focus-visible:ring-primary-300">
      {children}
    </button>
  );
}

/** One employee's projects on the chosen date: each project with its client, share, status and dates. */
function EmployeeProjectsDrawer({ row, date, onClose }) {
  return (
    <Drawer open={Boolean(row)} title={row ? `${row.name} · projects on ${formatDay(date)}` : ''} onClose={onClose} size="lg">
      {row && (
        <div className="space-y-3 text-sm">
          <p className="text-tertiary-600">{row.team?.name || 'No team'} · {row.project_count} project{row.project_count === 1 ? '' : 's'}</p>
          {row.projects.length === 0 ? <p className="text-tertiary-500">No running or upcoming project allocation on this date.</p> : (
            <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100">
              {row.projects.map((p) => (
                <li key={p.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-tertiary-900">{p.name}<span className="ml-2 text-xs font-normal text-tertiary-500">{[p.code, p.client_name].filter(Boolean).join(' · ')}</span></span>
                    <Pill tone={p.status === 'upcoming' ? 'blue' : 'green'}>{p.status === 'upcoming' ? 'Upcoming' : 'Running'}{p.allocation_percent != null ? ` · ${p.allocation_percent}%` : ''}</Pill>
                  </div>
                  <p className="mt-1 text-xs text-tertiary-600">{p.agreement_start_date ? `Starts ${formatDay(p.agreement_start_date)}` : 'No start date'} · {p.agreement_end_date ? `Ends ${formatDay(p.agreement_end_date)}` : 'No end date'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Drawer>
  );
}

function EmployeeProjectsReport() {
  const [openRow, setOpenRow] = useState(null);
  const teams = useTeamOptions(true);
  const [filters, setFilters] = useState(() => ({ date: localToday(), team_ids: [], department_ids: [] }));
  const [assignment, setAssignment] = useState('all'); // all | with | without
  const [projectCount, setProjectCount] = useState(''); // '' = any number of assigned projects
  const [search, setSearch] = useState('');
  const query = useMemo(() => ({ ...filters, team_ids: filters.team_ids.join(','), department_ids: filters.department_ids.join(',') }), [filters]);
  const { data, loading } = useReport('/allocations/reports/employee-projects', query);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));

  const all = useMemo(() => data?.rows || [], [data]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (assignment === 'with' && !r.project_count) return false;
      if (assignment === 'without' && r.project_count) return false;
      if (projectCount !== '' && r.project_count !== Number(projectCount)) return false;
      if (!q) return true;
      return [r.name, r.employee_code, r.team?.name, ...r.projects.map((p) => p.name)].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [all, assignment, projectCount, search]);
  // The numbers that really occur, each with how many people have it (the chosen one stays listed if a date change empties it).
  const countOptions = useMemo(() => {
    const byCount = new Map();
    for (const r of all) byCount.set(r.project_count, (byCount.get(r.project_count) || 0) + 1);
    if (projectCount !== '' && !byCount.has(Number(projectCount))) byCount.set(Number(projectCount), 0);
    return [...byCount.entries()].sort((a, b) => a[0] - b[0]);
  }, [all, projectCount]);

  const columns = [
    { key: 'name', header: 'Employee', render: (r) => <span><span className="font-medium text-tertiary-900">{r.name}</span>{r.employee_code && <span className="block text-xs text-tertiary-500">{r.employee_code}</span>}</span> },
    { key: 'team', header: 'Team', render: (r) => r.team?.name || <span className="text-tertiary-400">No team</span> },
    { key: 'count', header: 'Projects', render: (r) => <CountButton label={`${r.name}: ${r.project_count} projects`} onClick={() => setOpenRow(r)}>{r.project_count}</CountButton> },
    { key: 'projects', header: 'Assigned projects', render: (r) => (r.projects.length === 0 ? <Pill tone="gray">No project assigned</Pill> : (
      <div className="flex flex-wrap gap-1.5">
        {r.projects.map((p) => (
          <span key={p.id} title={[p.code, p.client_name, p.agreement_end_date ? `Ends ${formatDay(p.agreement_end_date)}` : 'No end date'].filter(Boolean).join(' · ')}>
            <Pill tone={p.status === 'upcoming' ? 'blue' : 'green'}>{p.name}{p.allocation_percent != null ? ` (${p.allocation_percent}%)` : ''}{p.status === 'upcoming' ? ' · upcoming' : ''}</Pill>
          </span>
        ))}
      </div>
    )) },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter label="As of date"><input type="date" value={filters.date} onChange={(e) => set('date', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Teams">
          <MultiSelectDropdown value={filters.team_ids} onChange={(ids) => set('team_ids', ids)} options={teams.map((t) => ({ id: t.value, label: t.label }))} placeholder="All teams" searchPlaceholder="Search teams…" emptyMessage="No teams yet" />
        </Filter>
        <DepartmentFilter value={filters.department_ids} onChange={(ids) => set('department_ids', ids)} />
        <Filter label="Project status">
          <select value={assignment} onChange={(e) => setAssignment(e.target.value)} className={dateInput}>
            <option value="all">All employees</option>
            <option value="with">With a project</option>
            <option value="without">No project assigned</option>
          </select>
        </Filter>
        <Filter label="No. of assigned projects">
          <select value={projectCount} onChange={(e) => setProjectCount(e.target.value)} className={dateInput} data-testid="project-count-filter">
            <option value="">Any number</option>
            {countOptions.map(([count, people]) => <option key={count} value={count}>{count} project{count === 1 ? '' : 's'} ({people} employee{people === 1 ? '' : 's'})</option>)}
          </select>
        </Filter>
        <Filter label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-tertiary-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Employee, team or project" className={`${dateInput} pl-9`} />
          </div>
        </Filter>
      </div>
      <DataTable columns={columns} rows={rows} loading={loading} onRowClick={setOpenRow} emptyLabel="No employees match the current filters." />
      {data && <p className="text-xs text-tertiary-500">Showing {rows.length} of {all.length} employees · <CountButton label="Show employees with no project" onClick={() => setAssignment('without')}>{data.unassigned} with no project</CountButton> on {formatDay(data.date)}. Team and projects are as of the chosen date.</p>}
      <EmployeeProjectsDrawer row={openRow} date={data?.date} onClose={() => setOpenRow(null)} />
    </div>
  );
}

const PERIODS = [['week', 'Week (Mon-Sun)'], ['month', 'Month'], ['quarter', 'Quarter']];

/** Allocation by period: which projects each person was on across a week, month or quarter, and who was on each project. */
function PeriodReport() {
  const teams = useTeamOptions(true);
  const [filters, setFilters] = useState(() => ({ date: localToday(), period: 'month', team_ids: [], department_ids: [] }));
  const [view, setView] = useState('people'); // people | projects
  const [search, setSearch] = useState('');
  const [openProject, setOpenProject] = useState(null);
  const [openPerson, setOpenPerson] = useState(null);
  const query = useMemo(() => ({ ...filters, team_ids: filters.team_ids.join(','), department_ids: filters.department_ids.join(',') }), [filters]);
  const { data, loading } = useReport('/allocations/reports/period-projects', query);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const q = search.trim().toLowerCase();
  const people = useMemo(() => (data?.rows || []).filter((r) => !q || [r.name, r.employee_code, ...r.projects.map((p) => p.name)].some((v) => String(v || '').toLowerCase().includes(q))), [data, q]);
  const projects = useMemo(() => (data?.projects || []).filter((p) => !q || [p.name, p.code, p.client_name, ...p.people.map((x) => x.name)].some((v) => String(v || '').toLowerCase().includes(q))), [data, q]);

  const personColumns = [
    { key: 'name', header: 'Employee', render: (r) => <span><span className="font-medium text-tertiary-900">{r.name}</span>{r.employee_code && <span className="block text-xs text-tertiary-500">{r.employee_code}</span>}</span> },
    { key: 'team', header: 'Team', render: (r) => r.team?.name || <span className="text-tertiary-400">No team</span> },
    { key: 'count', header: 'Projects', render: (r) => <CountButton label={`${r.name}: ${r.project_count} projects`} onClick={() => setOpenPerson(r)}>{r.project_count}</CountButton> },
    { key: 'projects', header: `Projects in the period (${data?.working_days ?? '…'} working days)`, render: (r) => (r.projects.length === 0 ? <Pill tone="gray">No project in this period</Pill> : (
      <div className="flex flex-wrap gap-1.5">
        {r.projects.map((p) => <span key={p.id} title={[p.code, p.client_name].filter(Boolean).join(' · ')}><Pill tone="green">{p.name} · {p.days}d</Pill></span>)}
      </div>
    )) },
  ];
  const projectColumns = [
    { key: 'name', header: 'Project', render: (p) => <span><span className="font-medium text-tertiary-900">{p.name}</span><span className="block text-xs text-tertiary-500">{[p.code, p.client_name].filter(Boolean).join(' · ')}</span></span> },
    { key: 'people', header: 'People', render: (p) => <CountButton label={`${p.name}: ${p.people_count} people`} onClick={() => setOpenProject(p)}>{p.people_count}</CountButton> },
    { key: 'days', header: 'Person-days', render: (p) => p.person_days },
    { key: 'who', header: 'Who', render: (p) => <span className="text-xs text-tertiary-600">{p.people.slice(0, 6).map((x) => `${x.name} (${x.days}d)`).join(', ')}{p.people.length > 6 ? ` +${p.people.length - 6} more` : ''}</span> },
  ];

  return (
    <div className="space-y-4" data-testid="period-report">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter label="Period">
          <select value={filters.period} onChange={(e) => set('period', e.target.value)} className={dateInput} aria-label="Period">{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Filter>
        <Filter label="Any day inside the period"><input type="date" value={filters.date} onChange={(e) => set('date', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Teams">
          <MultiSelectDropdown value={filters.team_ids} onChange={(ids) => set('team_ids', ids)} options={teams.map((t) => ({ id: t.value, label: t.label }))} placeholder="All teams" searchPlaceholder="Search teams…" emptyMessage="No teams" />
        </Filter>
        <DepartmentFilter value={filters.department_ids} onChange={(ids) => set('department_ids', ids)} />
        <Filter label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-tertiary-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Employee or project" className={`${dateInput} pl-9`} />
          </div>
        </Filter>
      </div>
      {data && <p className="text-sm text-tertiary-700">{formatDay(data.from)} → {formatDay(data.to)} · {data.working_days} working days · {data.rows.length} people · {data.projects.length} projects · <CountButton label="People with no project in this period" onClick={() => { setView('people'); setSearch(''); }}>{data.unassigned} with no project</CountButton></p>}
      <div className="flex gap-2">
        {[['people', 'By employee'], ['projects', 'By project']].map(([k, l]) => <button key={k} type="button" onClick={() => setView(k)} className={view === k ? 'btn-primary' : 'btn-secondary'}>{l}</button>)}
      </div>
      {view === 'people'
        ? <DataTable columns={personColumns} rows={people} loading={loading} onRowClick={setOpenPerson} emptyLabel="Nobody on the chosen team(s) in this period." />
        : <DataTable columns={projectColumns} rows={projects} loading={loading} onRowClick={setOpenProject} emptyLabel="No project allocations in this period." />}
      <Drawer open={Boolean(openProject)} title={openProject ? `${openProject.name} · people in the period` : ''} onClose={() => setOpenProject(null)} size="lg">
        {openProject && (
          <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 text-sm">
            {openProject.people.map((x) => <li key={x.id} className="flex justify-between px-4 py-2"><span>{x.name}{x.employee_code ? <span className="ml-2 text-xs text-tertiary-500">{x.employee_code}</span> : null}</span><Pill tone="green">{x.days} day{x.days === 1 ? '' : 's'}</Pill></li>)}
          </ul>
        )}
      </Drawer>
      <Drawer open={Boolean(openPerson)} title={openPerson ? `${openPerson.name} · projects in the period` : ''} onClose={() => setOpenPerson(null)} size="lg">
        {openPerson && (openPerson.projects.length === 0 ? <p className="text-sm text-tertiary-500">No running project allocation in this period.</p> : (
          <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 text-sm">
            {openPerson.projects.map((p) => <li key={p.id} className="flex justify-between px-4 py-2"><span>{p.name}<span className="ml-2 text-xs text-tertiary-500">{[p.code, p.client_name].filter(Boolean).join(' · ')}</span></span><Pill tone="green">{p.days} of {openPerson.team_days} days</Pill></li>)}
          </ul>
        ))}
      </Drawer>
    </div>
  );
}

/** One ending project: its dates, client and the people on it. */
function EndingProjectDrawer({ row, onClose }) {
  return (
    <Drawer open={Boolean(row)} title={row ? `${row.project.name}${row.project.code ? ` · ${row.project.code}` : ''}` : ''} onClose={onClose} size="lg">
      {row && (
        <div className="space-y-3 text-sm">
          <p className="text-tertiary-600">Client: {row.project.client_name || '—'} · Ends {formatDay(row.end_date)} ({row.days_remaining} days left)</p>
          <h3 className="font-semibold text-tertiary-900">People on it ({row.resource_count})</h3>
          {row.resources.length === 0 ? <p className="text-tertiary-500">Nobody is allocated.</p> : (
            <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100">
              {row.resources.map((x) => <li key={x.id || x.name} className="px-4 py-2">{x.name}{x.allocation_percent != null ? <span className="ml-2 text-xs text-tertiary-500">{x.allocation_percent}%</span> : null}</li>)}
            </ul>
          )}
        </div>
      )}
    </Drawer>
  );
}

function EndingSoonReport() {
  const [openRow, setOpenRow] = useState(null);
  const teams = useTeamOptions(true);
  const clients = useLeadClientOptions(true);
  const [filters, setFilters] = useState(() => ({ from: localToday(), to: localToday(30), team_id: '', client_account_id: '' }));
  const { data, loading } = useReport('/allocations/reports/ending-soon', filters);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const rows = (data?.projects || []).map((r) => ({ ...r, id: r.project.id }));
  const columns = [
    { key: 'project', header: 'Project', render: (r) => <span><span className="font-medium text-tertiary-900">{r.project.name}</span><span className="block text-xs text-tertiary-500">{r.project.code}</span></span> },
    { key: 'client', header: 'Client', render: (r) => r.project.client_name || '—' },
    { key: 'team', header: 'Team', render: (r) => (r.teams.length ? r.teams.map((t) => t.name).join(', ') : <span className="text-tertiary-400">No team</span>) },
    { key: 'end', header: 'End date', render: (r) => formatDay(r.end_date) },
    { key: 'days', header: 'Days remaining', render: (r) => <Pill tone={r.days_remaining <= 7 ? 'red' : r.days_remaining <= 15 ? 'amber' : 'blue'}>{r.days_remaining} days</Pill> },
    { key: 'resources', header: 'Resources', render: (r) => <span title={r.resources.map((x) => x.name).join(', ')}><CountButton label={`${r.project.name}: ${r.resource_count} resources`} onClick={() => setOpenRow(r)}>{r.resource_count}</CountButton>{r.resource_count ? <span className="block text-xs text-tertiary-500">{r.resources.map((x) => x.name).join(', ')}</span> : null}</span> },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter label="End date from"><input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} className={dateInput} /></Filter>
        <Filter label="End date to"><input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Team"><SearchableSelect value={filters.team_id} onChange={(v) => set('team_id', v)} options={teams} placeholder="All teams" allowClear /></Filter>
        <Filter label="Client"><SearchableSelect value={filters.client_account_id} onChange={(v) => set('client_account_id', v)} options={clients} placeholder="All clients" allowClear /></Filter>
      </div>
      <DataTable columns={columns} rows={rows} loading={loading} onRowClick={setOpenRow} emptyLabel="No running project/contract ends in this window." />
      <EndingProjectDrawer row={openRow} onClose={() => setOpenRow(null)} />
      <p className="text-xs text-tertiary-500">Uses each project&apos;s agreement end date (Finance → Projects). Team = the teams of the people allocated to it.</p>
    </div>
  );
}

/** Open projects / contracts with nobody allocated on the chosen date. */
function UnallocatedReport() {
  const clients = useLeadClientOptions(true);
  const [filters, setFilters] = useState(() => ({ date: localToday(), client_account_id: '' }));
  const [search, setSearch] = useState('');
  const { data, loading } = useReport('/allocations/reports/unallocated-projects', filters);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const q = search.trim().toLowerCase();
  const rows = (data?.projects || []).filter((p) => !q || [p.name, p.code, p.client_name].some((v) => String(v || '').toLowerCase().includes(q)));
  const columns = [
    { key: 'name', header: 'Project', render: (p) => <span><span className="font-medium text-tertiary-900">{p.name}</span>{p.code && <span className="block text-xs text-tertiary-500">{p.code}</span>}</span> },
    { key: 'client', header: 'Client', render: (p) => p.client_name || '—' },
    { key: 'dates', header: 'Agreement', render: (p) => <span className="text-xs">{p.agreement_start_date ? formatDay(p.agreement_start_date) : 'No start date'} → {p.agreement_end_date ? formatDay(p.agreement_end_date) : 'No end date'}</span> },
    { key: 'state', header: 'Status', render: (p) => <span className="flex flex-wrap gap-1">{p.not_started ? <Pill tone="blue">Not started</Pill> : <Pill tone="amber">Running, no one on it</Pill>}{p.excluded_from_capacity && <Pill tone="gray">Not counted in capacity</Pill>}</span> },
    { key: 'last', header: 'Last resource', render: (p) => (p.last_allocation ? <span className="text-xs">{p.last_allocation.name}<span className="block text-tertiary-500">until {formatDay(p.last_allocation.date)}</span></span> : <span className="text-tertiary-400">Never allocated</span>) },
    { key: 'next', header: 'Next resource', render: (p) => (p.next_allocation ? <span className="text-xs">{p.next_allocation.name}<span className="block text-tertiary-500">from {formatDay(p.next_allocation.date)}</span></span> : <span className="text-tertiary-400">None booked</span>) },
  ];
  return (
    <div className="space-y-4" data-testid="unallocated-report">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter label="As of date"><input type="date" value={filters.date} onChange={(e) => set('date', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Client"><SearchableSelect value={filters.client_account_id} onChange={(v) => set('client_account_id', v)} options={clients} placeholder="All clients" allowClear /></Filter>
        <Filter label="Search">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-tertiary-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Project, code or client" className={`${dateInput} pl-9`} />
          </div>
        </Filter>
      </div>
      {data && <p className="text-sm text-tertiary-700"><b>{data.projects.length}</b> of {data.total_open} open projects have no resource on {formatDay(data.date)}.</p>}
      <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="Every open project has someone allocated." />
      <p className="text-xs text-tertiary-500">Open = not marked completed and the agreement has not ended. Allocate people under Finance → Projects.</p>
    </div>
  );
}

function MovementReport() {
  const teams = useTeamOptions(true);
  const people = useOrgMembershipOptions(true);
  const [filters, setFilters] = useState({ from: '', to: '', team_id: '', org_membership_id: '' });
  const { data, loading } = useReport('/allocations/reports/movements', filters);
  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const projectNames = (list) => (list.length ? list.map((p) => p.name).join(', ') : '—');
  const rows = (data?.rows || []).map((r, i) => ({ ...r, id: `${r.resource.id}-${r.effective_date}-${i}` }));
  const columns = [
    { key: 'resource', header: 'Resource', render: (r) => <span className="font-medium text-tertiary-900">{r.resource.name}</span> },
    { key: 'date', header: 'Effective date', render: (r) => formatDay(r.effective_date) },
    { key: 'type', header: 'Change', render: (r) => <Pill tone={r.change_type.includes('team') ? 'purple' : 'blue'}>{CHANGE_TYPE[r.change_type] || r.change_type}</Pill> },
    { key: 'from', header: 'From team', render: (r) => r.from_team?.name || '—' },
    { key: 'to', header: 'To team', render: (r) => r.to_team?.name || '—' },
    { key: 'prev', header: 'Previous project', render: (r) => projectNames(r.previous_projects) },
    { key: 'next', header: 'New project', render: (r) => projectNames(r.new_projects) },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Filter label="From"><input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} className={dateInput} /></Filter>
        <Filter label="To"><input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} className={dateInput} /></Filter>
        <Filter label="Team"><SearchableSelect value={filters.team_id} onChange={(v) => set('team_id', v)} options={teams} placeholder="All teams" allowClear /></Filter>
        <Filter label="Resource"><SearchableSelect value={filters.org_membership_id} onChange={(v) => set('org_membership_id', v)} options={people} placeholder="All resources" allowClear /></Filter>
      </div>
      <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No team or project changes in this period." />
      {data && <p className="text-xs text-tertiary-500">Showing {formatDay(data.from)} → {formatDay(data.to)} (default: last 90 days to 30 days ahead).</p>}
    </div>
  );
}

/**
 * People → Capacity & Allocation. Built on effective-dated data: team
 * membership periods and project allocation spans, so any date shows what
 * applied then — current state for today, history for the past.
 */
export default function CapacityPage() {
  // ?view=period opens a sub-tab directly (the dashboard's Team allocations card links here)
  const [tab, setTab] = useState(() => { const v = new URLSearchParams(window.location.search).get('view'); return TABS.some((t) => t.key === v) ? v : 'capacity'; });
  return (
    <div className="space-y-4">
      <SectionTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'capacity' && <TeamCapacityReport />}
      {tab === 'employees' && <EmployeeProjectsReport />}
      {tab === 'period' && <PeriodReport />}
      {tab === 'ending' && <EndingSoonReport />}
      {tab === 'unallocated' && <UnallocatedReport />}
      {tab === 'movements' && <MovementReport />}
    </div>
  );
}
