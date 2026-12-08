import { useEffect, useMemo, useState } from 'react';
import { Search, Users } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import ProjectHolidays from '../../components/finance/ProjectHolidays.jsx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const round = (n) => Math.round(Number(n || 0) * 100) / 100;
const hoursLabel = (n) => `${round(n)} hrs`;
const SELECT = 'h-9 rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

function Figure({ label, value, hint }) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs text-tertiary-500">{label}</p>
      <p className="mt-0.5 font-heading text-xl font-semibold tabular-nums text-tertiary-900">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-tertiary-500">{hint}</p>}
    </div>
  );
}

/**
 * Project team timesheet: for a project you are allocated to, who is on the team, who has logged,
 * and how many hours (per person, per date, total). For tracking and transparency only - it never
 * limits anyone's hours. You can only open projects you are assigned to.
 */
export default function ProjectTeamTimesheet() {
  const { pushError } = useAlerts();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [projects, setProjects] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [team, setTeam] = useState(null);
  const [query, setQuery] = useState('');
  const [onlyLogged, setOnlyLogged] = useState(false);

  // Admin: every project. Everyone else: projects they were allocated to during the chosen month.
  useEffect(() => {
    let alive = true;
    apiClient.get('/timesheets/project-team/projects', { params: { year, month } })
      .then(({ data }) => {
        if (!alive) return;
        const rows = data.data || [];
        setProjects(rows);
        setAccountId((current) => (rows.some((p) => p.id === current) ? current : rows[0]?.id || ''));
      })
      .catch(() => { if (alive) setProjects([]); });
    return () => { alive = false; };
  }, [year, month]);

  useEffect(() => {
    if (!accountId) { setTeam(null); return undefined; }
    let alive = true;
    setTeam(null);
    apiClient.get('/timesheets/project-team', { params: { account_id: accountId, year, month } })
      .then(({ data }) => { if (alive) setTeam(data.data); })
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the project timesheet'), 'Something went wrong'));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, year, month]);

  const members = useMemo(() => team?.members || [], [team]);
  const approvedTotal = useMemo(() => members.reduce((s, m) => s + (m.approved_hours || 0), 0), [members]);
  const loggedCount = members.filter((m) => m.has_logged).length;
  const approvedPct = team?.total_hours ? Math.round((approvedTotal / team.total_hours) * 100) : 0;
  // Who logged most first, then everyone else by name.
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...members]
      .filter((m) => (!onlyLogged || m.has_logged) && (!q || m.name.toLowerCase().includes(q)))
      .sort((a, b) => (b.total_hours || 0) - (a.total_hours || 0) || a.name.localeCompare(b.name));
  }, [members, query, onlyLogged]);
  const projectName = projects.find((p) => p.id === accountId)?.name;

  return (
    <div className="space-y-4">
      <div className="ta-head overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-primary-50/70 via-white to-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><Users className="h-5 w-5" /></span>
            <div>
              <h2 className="font-heading text-base font-semibold text-tertiary-900">Project team timesheet</h2>
              <p className="text-xs text-tertiary-500">Hours logged by everyone on a project you are assigned to. For tracking only - there is no hour limit.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Project" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={`${SELECT} min-w-[12rem] font-medium`}>
              {projects.length === 0 && <option value="">No assigned projects</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))} className={SELECT}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
            <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className={SELECT}>{[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => <option key={y} value={y}>{y}</option>)}</select>
          </div>
        </div>
      </div>

      {!accountId ? (
        <div className="rounded-2xl border border-tertiary-100 bg-white shadow-card"><EmptyState icon={Users} title="No assigned projects" description="Once you are assigned to a project, its team's hours show up here." /></div>
      ) : (
        <>
          <div className="grid grid-cols-2 divide-tertiary-100 rounded-xl border border-tertiary-100 bg-white shadow-card lg:grid-cols-4 lg:divide-x">
            <Figure label="Team members" value={team ? members.length : '…'} hint={projectName ? `${projectName} · ${MONTHS[month - 1]} ${year}` : null} />
            <Figure label="Logged this month" value={team ? `${loggedCount} of ${members.length}` : '…'} hint={team && members.length > loggedCount ? `${members.length - loggedCount} not logged yet` : null} />
            <Figure label="Total hours" value={team ? hoursLabel(team.total_hours) : '…'} hint={team && loggedCount ? `${round(team.total_hours / loggedCount)} hrs per person who logged` : null} />
            <Figure label="Approved" value={team ? hoursLabel(approvedTotal) : '…'} hint={team ? `${approvedPct}% of logged hours` : null} />
          </div>

          <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-tertiary-100 px-5 py-3">
              <h3 className="font-heading text-sm font-semibold text-tertiary-900">Team members</h3>
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative">
                  <span className="sr-only">Find a team member</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a team member" className="h-9 w-52 rounded-lg border border-tertiary-200 bg-white pl-9 pr-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" />
                </label>
                <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-700 hover:bg-tertiary-50">
                  <input type="checkbox" checked={onlyLogged} onChange={(e) => setOnlyLogged(e.target.checked)} className="rounded border-tertiary-300" /> Only who logged
                </label>
              </div>
            </div>
            {!team ? (
              <p className="p-6 text-sm text-tertiary-500">Loading...</p>
            ) : members.length === 0 ? (
              <EmptyState icon={Users} title="Nobody on this project" description="Nobody is assigned to this project in the selected month." />
            ) : shown.length === 0 ? (
              <EmptyState icon={Search} title="No match" description="Nobody matches this search." />
            ) : (
              <div className="max-h-[40rem] overflow-auto">
                <table className="min-w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-tertiary-50 text-left text-[11px] uppercase tracking-wide text-tertiary-500">
                    <tr>
                      <th className="px-5 py-2.5 font-semibold">Team member</th>
                      <th className="px-3 py-2.5 font-semibold">Assigned</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Logged hours</th>
                      <th className="px-5 py-2.5 text-right font-semibold">Approved</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tertiary-100">
                    {shown.map((m) => (
                      <tr key={m.org_membership_id} className="hover:bg-tertiary-50/50">
                        <td className="px-5 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-tertiary-100 text-[10px] font-semibold text-tertiary-600">{initials(m.name)}</span>
                            <span className="font-medium text-tertiary-900">{m.name}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5"><span className="text-tertiary-700">{m.assigned ? 'Yes' : <span className="text-tertiary-500">No (team mate)</span>}</span></td>
                        <td className="px-3 py-2.5 text-right">
                          {m.has_logged ? (
                            <span className="font-medium tabular-nums text-tertiary-900">{hoursLabel(m.total_hours)}</span>
                          ) : <span className="text-xs text-tertiary-400">Not logged</span>}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums">
                          {m.has_logged ? (
                            <span className="text-tertiary-800">
                              {hoursLabel(m.approved_hours)}
                              {m.approved_hours < m.total_hours && <span className="block text-[11px] text-tertiary-500">{round(m.total_hours - m.approved_hours)} hrs pending</span>}
                            </span>
                          ) : <span className="text-tertiary-300">-</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="sticky bottom-0 bg-white">
                    <tr className="border-t-2 border-tertiary-200 font-semibold text-tertiary-900">
                      <td className="px-5 py-2.5" colSpan={2}>Project total</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{hoursLabel(team.total_hours)}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums">{hoursLabel(approvedTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <ProjectHolidays accountId={accountId} month={month} year={year} />

          {team && team.dates.length > 0 && (
            <section className="rounded-xl border border-tertiary-100 bg-white p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-heading text-sm font-semibold text-tertiary-900">Date-wise hours</h3>
                  <p className="text-xs text-tertiary-500">Hours each person logged on each date of the month.</p>
                </div>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="text-tertiary-500">
                      <th className="sticky left-0 z-10 bg-white pb-1.5 pr-3 text-left font-semibold">Team member</th>
                      {team.dates.map((d) => (
                        <th key={d.date} className="min-w-[2.25rem] pb-1.5 text-center font-medium tabular-nums">
                          <span className="block text-[10px] text-tertiary-400">{WEEKDAY_LETTER[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}</span>
                          {Number(d.date.slice(8))}
                        </th>
                      ))}
                      <th className="pl-2 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.filter((m) => m.has_logged).sort((a, b) => b.total_hours - a.total_hours).map((m) => (
                      <tr key={m.org_membership_id}>
                        <td className="sticky left-0 z-10 whitespace-nowrap border-b border-tertiary-100 bg-white py-1.5 pr-3 font-medium text-tertiary-800">{m.name}</td>
                        {team.dates.map((d) => {
                          const h = m.days[d.date] || 0;
                          return <td key={d.date} title={`${m.name} · ${d.date}: ${h ? hoursLabel(h) : 'nothing logged'}`} className={`h-8 border-b border-tertiary-100 px-1.5 text-center tabular-nums ${h ? 'bg-green-50/70 text-tertiary-900' : 'text-tertiary-300'}`}>{h ? round(h) : '-'}</td>;
                        })}
                        <td className="border-b border-tertiary-100 pl-3 text-right font-semibold tabular-nums text-tertiary-900">{round(m.total_hours)}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold text-tertiary-900">
                      <td className="sticky left-0 z-10 bg-white pr-3 pt-2">Total</td>
                      {team.dates.map((d) => <td key={d.date} className="pt-2 text-center tabular-nums">{round(d.hours)}</td>)}
                      <td className="pl-3 pt-2 text-right tabular-nums">{round(team.total_hours)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
