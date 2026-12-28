import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Eye, UsersRound } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import SectionTabs from '../../components/ui/SectionTabs.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { FIELD_INPUT } from '../../components/ui/formLayout.jsx';

// People > Employee projects. A VIEW-ONLY register: which employee is on which project, since when and until when, whether it runs now, and the
// employee's team and department; plus a by-team view. It shows no money, and a project is plain text (nothing opens it). The server reads the live
// allocations on every request, so every filter works on current data.

const STATUS_BUTTONS = [{ id: 'running', label: 'Running now' }, { id: 'upcoming', label: 'Starts later' }, { id: 'ended', label: 'Ended' }, { id: 'all', label: 'All' }];
const SHOW_BUTTONS = [{ id: 'with', label: 'With projects' }, { id: 'without', label: 'Without projects' }, { id: 'all', label: 'Everyone' }];
const STATUS_TONE = { running: 'bg-success-50 text-success-700', upcoming: 'bg-primary-50 text-primary-700', ended: 'bg-tertiary-100 text-tertiary-600' };
const STATUS_LABEL = { running: 'Running', upcoming: 'Starts later', ended: 'Ended' };
const DEFAULT_FILTERS = { q: '', team_ids: [], department_ids: [], account_id: '', client_account_id: '', status: 'running', from: '', to: '', include_left: false, show: 'with' };

const shortDate = (v) => (v ? new Date(`${v}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : null);
const Pill = ({ status }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>;
const Seg = ({ items, value, onChange, label }) => (
  <div className="inline-flex overflow-hidden rounded-xl border border-tertiary-200 text-sm" role="group" aria-label={label}>
    {items.map((it) => <button key={it.id} type="button" aria-pressed={value === it.id} onClick={() => onChange(it.id)} className={`px-3 py-1.5 ${value === it.id ? 'bg-primary-600 font-medium text-white' : 'bg-white text-tertiary-700 hover:bg-tertiary-50'}`}>{it.label}</button>)}
  </div>
);

function queryOf(f, view) {
  const out = {};
  if (f.q.trim()) out.q = f.q.trim();
  if (f.department_ids.length) out.department_ids = f.department_ids.join(',');
  if (view === 'employees' && f.team_ids.length) out.team_ids = f.team_ids.join(',');
  if (f.account_id) out.account_id = f.account_id;
  if (f.client_account_id) out.client_account_id = f.client_account_id;
  if (f.status) out.status = f.status;
  if (f.from) out.from = f.from;
  if (f.to) out.to = f.to;
  if (f.include_left) out.include_left = '1';
  if (view === 'employees') out.show = f.show;
  return out;
}

export default function EmployeeProjectsPage() {
  const { pushError } = useAlerts();
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);

  useEffect(() => {
    apiClient.get('/employee-projects/meta').then(({ data }) => setMeta(data.data)).catch((err) => pushError(apiErrorMessage(err, 'Could not open Employee projects'), 'Something went wrong'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs = useMemo(() => [{ key: 'employees', label: 'By employee', icon: UsersRound }, { key: 'teams', label: 'By team', icon: Eye }, ...(meta?.can_manage ? [{ key: 'viewers', label: 'Who can view', icon: Eye }] : [])], [meta]);
  const requested = params.get('view');
  const view = tabs.some((t) => t.key === requested) ? requested : 'employees';
  const go = (key) => { const next = new URLSearchParams(params); next.set('view', key); setParams(next); };

  if (!meta) return <Skeleton className="h-64" />;
  if (!meta.can_view) return <EmptyState icon={Eye} title="You do not have access to this register" description="Ask an admin to add you to the people who can view Employee projects." />;
  return (
    <div className="space-y-4" data-testid="employee-projects">
      <SectionTabs tabs={tabs} value={view} onChange={go} />
      {view === 'viewers' ? <Viewers /> : <Register key={view} view={view} meta={meta} filters={filters} setFilters={setFilters} />}
    </div>
  );
}

function Register({ view, meta, filters, setFilters }) {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [debounced, setDebounced] = useState(filters.q);
  useEffect(() => { const t = setTimeout(() => setDebounced(filters.q), 300); return () => clearTimeout(t); }, [filters.q]);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get(`/employee-projects/${view}`, { params: queryOf({ ...filters, q: debounced }, view) })
      .then(({ data: res }) => setData(res.data))
      .catch((err) => { setData(null); pushError(apiErrorMessage(err, 'Could not load the register'), 'Something went wrong'); })
      .finally(() => setLoading(false));
  }, [view, filters.team_ids, filters.department_ids, filters.account_id, filters.client_account_id, filters.status, filters.from, filters.to, filters.include_left, filters.show, debounced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const set = (patch) => setFilters((p) => ({ ...p, ...patch }));
  const dirty = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);
  const teamOptions = useMemo(() => [{ id: 'none', label: 'No team' }, ...meta.teams.map((t) => ({ id: t.id, label: t.name }))], [meta]);
  const deptOptions = useMemo(() => [{ id: 'none', label: 'No department' }, ...meta.departments.map((d) => ({ id: d.id, label: d.name }))], [meta]);
  const projectOptions = useMemo(() => meta.projects.map((p) => ({ value: p.id, label: p.code ? `${p.name} (${p.code})` : p.name })), [meta]);
  const clientOptions = useMemo(() => meta.clients.map((c) => ({ value: c.id, label: c.name })), [meta]);

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-2xl border border-tertiary-100 bg-white p-3" data-testid="employee-projects-filters">
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${FIELD_INPUT} !mt-0 h-9 w-56`} placeholder={view === 'teams' ? 'Search a team or project' : 'Search a name or employee code'} aria-label="Search" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
          {view === 'employees' && <div className="w-52"><MultiSelectDropdown size="toolbar" value={filters.team_ids} onChange={(v) => set({ team_ids: v })} options={teamOptions} placeholder="All teams" /></div>}
          <div className="w-52"><MultiSelectDropdown size="toolbar" value={filters.department_ids} onChange={(v) => set({ department_ids: v })} options={deptOptions} placeholder="All departments" /></div>
          <div className="w-56"><SearchableSelect value={filters.account_id} onChange={(v) => set({ account_id: v })} options={projectOptions} allowClear placeholder="All projects" ariaLabel="Project" /></div>
          <div className="w-48"><SearchableSelect value={filters.client_account_id} onChange={(v) => set({ client_account_id: v })} options={clientOptions} allowClear placeholder="All clients" ariaLabel="Client" /></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Seg label="Project status" items={STATUS_BUTTONS} value={filters.status} onChange={(v) => set({ status: v })} />
          {view === 'employees' && <Seg label="Show" items={SHOW_BUTTONS} value={filters.show} onChange={(v) => set({ show: v })} />}
          <label className="flex items-center gap-1.5 text-xs text-tertiary-600">Allocated from<input type="date" className="h-9 rounded-lg border border-tertiary-200 px-2 text-sm" value={filters.from} onChange={(e) => set({ from: e.target.value })} aria-label="Allocated from" /></label>
          <label className="flex items-center gap-1.5 text-xs text-tertiary-600">to<input type="date" className="h-9 rounded-lg border border-tertiary-200 px-2 text-sm" value={filters.to} onChange={(e) => set({ to: e.target.value })} aria-label="Allocated to" /></label>
          <label className="flex items-center gap-1.5 text-sm text-tertiary-700"><input type="checkbox" checked={filters.include_left} onChange={(e) => set({ include_left: e.target.checked })} />Include people who left</label>
          {dirty && <button type="button" className="text-sm text-primary-700 hover:underline" onClick={() => setFilters(DEFAULT_FILTERS)}>Clear all filters</button>}
        </div>
      </div>
      {!data ? <Skeleton className="h-48" /> : (
        <div className={loading ? 'opacity-60 transition-opacity' : ''}>
          {view === 'employees' ? <Employees data={data} /> : <Teams data={data} />}
        </div>
      )}
    </div>
  );
}

function Employees({ data }) {
  const [openIds, setOpenIds] = useState(new Set());
  const toggle = (id) => setOpenIds((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const cards = [{ label: 'Employees shown', value: data.summary.employees }, { label: 'On a running project', value: data.summary.with_running }, { label: 'On no running project', value: data.summary.without_running }, { label: 'Allocations', value: data.summary.assignments }];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="employee-projects-summary">
        {cards.map((c) => <div key={c.label} className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3"><span className="block text-xs text-tertiary-500">{c.label}</span><span className="block text-2xl font-semibold text-tertiary-900">{c.value}</span></div>)}
      </div>
      {!data.rows.length ? <EmptyState icon={UsersRound} title="Nobody matches these filters" description="Change or clear a filter to see more people." /> : (
        <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
          <table className="w-full text-sm" data-testid="employee-projects-table">
            <thead className="bg-tertiary-50 text-left text-xs uppercase text-tertiary-500">
              <tr><th className="w-8 px-2 py-2.5" /><th className="px-3 py-2.5 font-medium">Employee</th><th className="px-3 py-2.5 font-medium">Department</th><th className="px-3 py-2.5 font-medium">Team</th><th className="px-3 py-2.5 text-right font-medium">Running</th><th className="px-3 py-2.5 text-right font-medium">Later</th><th className="px-3 py-2.5 text-right font-medium">Ended</th><th className="px-3 py-2.5 font-medium">Projects</th></tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const open = openIds.has(r.id);
                return (
                  <FragmentRows key={r.id}>
                    <tr className="border-t align-top hover:bg-tertiary-50/50" data-testid="employee-row">
                      <td className="px-2 py-2.5">{r.projects.length > 0 && <button type="button" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} projects of ${r.name}`} className="rounded p-1 text-tertiary-500 hover:bg-tertiary-100" onClick={() => toggle(r.id)}>{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>}</td>
                      <td className="px-3 py-2.5"><span className="font-medium text-tertiary-900">{r.name}</span>{!r.current && <span className="ml-1.5 rounded-full bg-tertiary-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-tertiary-600">Left</span>}<span className="block text-xs text-tertiary-500">{r.employee_code || '-'}</span></td>
                      <td className="px-3 py-2.5 text-tertiary-700">{r.department?.name || '—'}</td>
                      <td className="px-3 py-2.5 text-tertiary-700">{r.team?.name || '—'}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-tertiary-900">{r.running_count}</td>
                      <td className="px-3 py-2.5 text-right text-tertiary-700">{r.upcoming_count}</td>
                      <td className="px-3 py-2.5 text-right text-tertiary-700">{r.ended_count}</td>
                      <td className="px-3 py-2.5 text-xs text-tertiary-700">{r.projects.length ? <>{r.projects.slice(0, 3).map((p) => p.project.name).filter((n, i, a) => a.indexOf(n) === i).join(', ')}{r.projects.length > 3 ? ` +${r.projects.length - 3} more` : ''}</> : <span className="text-tertiary-400">No project</span>}</td>
                    </tr>
                    {open && (
                      <tr className="bg-tertiary-50/40" data-testid="employee-projects-detail">
                        <td />
                        <td colSpan={7} className="px-3 py-2">
                          <table className="w-full text-xs">
                            <thead className="text-left text-tertiary-500"><tr><th className="py-1 font-medium">Project</th><th className="py-1 font-medium">Client</th><th className="py-1 font-medium">Started</th><th className="py-1 font-medium">Ends</th><th className="py-1 font-medium">Status</th></tr></thead>
                            <tbody>
                              {r.projects.map((p) => (
                                <tr key={p.assignment_id} className="border-t border-tertiary-100">
                                  <td className="py-1.5 text-tertiary-900">{p.project.name}{p.project.code && <span className="ml-1 text-tertiary-500">({p.project.code})</span>}</td>
                                  <td className="py-1.5 text-tertiary-700">{p.project.client_name || '—'}</td>
                                  <td className="py-1.5 text-tertiary-700">{shortDate(p.start_date) || 'From the start'}</td>
                                  <td className="py-1.5 text-tertiary-700">{shortDate(p.end_date) || 'Ongoing'}</td>
                                  <td className="py-1.5"><Pill status={p.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </FragmentRows>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// a keyed group of two table rows
function FragmentRows({ children }) { return children; }

function Teams({ data }) {
  if (!data.teams.length) return <EmptyState icon={Eye} title="No team matches these filters" description="Change or clear a filter to see more teams." />;
  return (
    <div className="grid gap-3 lg:grid-cols-2" data-testid="employee-projects-teams">
      {data.teams.map((t) => (
        <section key={t.id || 'none'} className="rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="team-block">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold text-tertiary-900">{t.name}</h3>
            <span className="text-xs text-tertiary-500">{[t.department?.name, t.lead ? `Lead: ${t.lead}` : null].filter(Boolean).join(' · ') || 'No department'}</span>
          </div>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-medium uppercase text-tertiary-500">Projects ({t.project_count})</p>
              {t.projects.length ? <ul className="space-y-1 text-sm">{t.projects.map((p) => <li key={p.id} className="flex justify-between gap-2"><span className="text-tertiary-900">{p.name}{p.client_name && <span className="block text-xs text-tertiary-500">{p.client_name}</span>}</span><span className="shrink-0 text-xs text-tertiary-600">{p.people_count} {p.people_count === 1 ? 'person' : 'people'}</span></li>)}</ul> : <p className="text-sm text-tertiary-400">No project for these filters</p>}
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase text-tertiary-500">Members ({t.member_count})</p>
              {t.members.length ? <ul className="space-y-1 text-sm">{t.members.map((m) => <li key={m.id} className="flex justify-between gap-2"><span className="text-tertiary-900">{m.name}</span><span className="shrink-0 text-xs text-tertiary-600">{m.project_count} {m.project_count === 1 ? 'project' : 'projects'}</span></li>)}</ul> : <p className="text-sm text-tertiary-400">No members</p>}
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

function Viewers() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get('/employee-projects/viewers').then(({ data: res }) => { setData(res.data); setPicked(new Set(res.data.members.map((m) => m.org_membership_id))); }).catch((err) => pushError(apiErrorMessage(err, 'Could not load the list'), 'Something went wrong'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const people = useMemo(() => (data?.people || []).filter((p) => !query.trim() || p.name.toLowerCase().includes(query.trim().toLowerCase())), [data, query]);
  const toggle = (id) => setPicked((p) => { const next = new Set(p); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  async function save() {
    setBusy(true);
    try {
      await apiClient.put('/employee-projects/viewers', { membership_ids: [...picked] });
      pushSuccess('The list is updated.', 'Saved');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the list'), 'Could not save');
    } finally {
      setBusy(false);
    }
  }
  if (!data) return <Skeleton className="h-40" />;
  return (
    <div className="max-w-2xl space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="employee-projects-viewers">
      <p className="text-sm text-tertiary-600">Pick the people who can view this register. It is view only: they see which employee is on which project, the team, the department and the dates. They see no salary, cost, profit or billing, and cannot open a project. Admins can always view it.</p>
      <input className={FIELD_INPUT} placeholder="Search a person" aria-label="Search a person" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {people.map((p) => <label key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-tertiary-50"><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /> {p.name}</label>)}
      </div>
      <div className="flex items-center justify-between">
        <span className="text-xs text-tertiary-500">{picked.size} can view it</span>
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
