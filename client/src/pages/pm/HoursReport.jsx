import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { pmError } from '../../lib/pm/api.js';
import Skeleton from '../../components/ui/Skeleton.jsx';

const INPUT = 'mt-1 block rounded-xl border px-3 py-2 text-sm';
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const csvCell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;

function downloadCsv(report, range) {
  const lines = [['Project', 'Code', 'Task', 'Task status', 'Ideal hours', 'Logged hours', 'Approved hours', 'Pending hours']];
  for (const p of report.projects) {
    lines.push([p.name, p.code, 'All work', '', p.ideal_hours, p.total_hours, p.approved_hours, p.pending_hours]);
    for (const t of p.tasks) lines.push([p.name, p.code, `#${t.number} ${t.title}`, t.status, t.ideal_hours, t.logged_hours, '', '']);
    if (p.untagged_hours) lines.push([p.name, p.code, 'No task tagged', '', '', p.untagged_hours, '', '']);
  }
  const url = URL.createObjectURL(new Blob([`\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `project-hours-${range.from || 'start'}-to-${range.to || 'today'}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Project Management > Hours report: timesheet hours against each project, by task and by person. */
export default function HoursReport() {
  const { pushError } = useAlerts();
  const [range, setRange] = useState(() => { const now = new Date(); return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) }; });
  const [report, setReport] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    setReport(null);
    apiClient
      .get('/pm/reports/hours', { params: Object.fromEntries(Object.entries(range).filter(([, v]) => v)) })
      .then(({ data }) => setReport(data.data))
      .catch((e) => { pushError(pmError(e, 'Could not load the hours report'), 'Load failed'); setReport({ projects: [], total_hours: 0 }); });
  }, [range, pushError]);

  const num = 'px-3 py-2 text-right tabular-nums';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-tertiary-500">From<input type="date" className={INPUT} value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label className="text-xs text-tertiary-500">To<input type="date" className={INPUT} value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <button type="button" className="btn-ghost text-xs" onClick={() => setRange({ from: '', to: '' })}>All time</button>
        <div className="ml-auto flex items-center gap-3">
          {report && <span className="text-sm text-tertiary-600">Total <b className="tabular-nums">{report.total_hours}h</b></span>}
          <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={!report?.projects.length} onClick={() => downloadCsv(report, range)}><Download className="h-4 w-4" />Download CSV</button>
        </div>
      </div>
      <p className="text-xs text-tertiary-500">Hours come from timesheets on the Finance projects linked to each project (its Contracts tab). Rejected logs are left out; overtime is included. Ideal hours are the total set on the project&apos;s tasks, for all dates.</p>
      {report === null ? <Skeleton className="h-40" /> : report.projects.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-tertiary-500">No projects to report on. Admins see every project; others see the projects they own or lead.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full min-w-[52rem] text-sm" data-testid="pm-hours-report">
            <thead className="bg-primary-50/60 text-xs text-tertiary-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Project</th><th className="px-3 py-2 text-left font-medium">Linked contract</th>
                <th className="px-3 py-2 text-right font-medium">Logged</th><th className="px-3 py-2 text-right font-medium">Approved</th><th className="px-3 py-2 text-right font-medium">Pending</th>
                <th className="px-3 py-2 text-right font-medium">On tasks</th><th className="px-3 py-2 text-right font-medium">No task</th><th className="px-3 py-2 text-right font-medium">Ideal</th>
              </tr>
            </thead>
            <tbody>
              {report.projects.map((p) => (
                <Fragment key={p.id}>
                  <tr className="border-t hover:bg-primary-50/30">
                    <td className="px-3 py-2">
                      <button type="button" className="inline-flex items-center gap-1 text-left font-medium text-primary-700 disabled:text-tertiary-700" disabled={!p.total_hours} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                        {open === p.id ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className={`h-4 w-4 shrink-0 ${p.total_hours ? '' : 'opacity-0'}`} />}{p.name}
                      </button>
                      <div className="pl-5 text-xs text-tertiary-400">{p.code}</div>
                    </td>
                    <td className="px-3 py-2 text-xs">{p.finance_projects.length ? p.finance_projects.join(', ') : <span className="text-tertiary-400">Not linked</span>}</td>
                    <td className={`${num} font-semibold`}>{p.total_hours}</td>
                    <td className={num}>{p.approved_hours}</td>
                    <td className={num}>{p.pending_hours}</td>
                    <td className={num}>{p.tagged_hours}</td>
                    <td className={num}>{p.untagged_hours}</td>
                    <td className={num}>{p.ideal_hours}</td>
                  </tr>
                  {open === p.id && (
                    <tr className="border-t bg-tertiary-50/50">
                      <td colSpan={8} className="px-4 py-3">
                        <div className="grid gap-4 lg:grid-cols-3">
                          <div className="lg:col-span-2">
                            <p className="mb-1 text-xs font-semibold text-tertiary-700">By task</p>
                            {p.tasks.length === 0 ? <p className="text-xs text-tertiary-500">No hours tagged to a task in this period.</p> : (
                              <table className="w-full text-xs">
                                <thead className="text-tertiary-500"><tr><th className="py-1 text-left font-medium">Task</th><th className="py-1 text-left font-medium">Status</th><th className="py-1 text-right font-medium">Ideal</th><th className="py-1 text-right font-medium">Logged</th></tr></thead>
                                <tbody>
                                  {p.tasks.map((t) => (
                                    <tr key={t.id} className="border-t border-tertiary-100">
                                      <td className="py-1 pr-2">#{t.number} {t.title}</td><td className="py-1">{t.status}</td>
                                      <td className="py-1 text-right tabular-nums">{t.ideal_hours ?? '-'}</td>
                                      <td className={`py-1 text-right tabular-nums ${t.ideal_hours != null && t.logged_hours > t.ideal_hours ? 'font-semibold text-amber-700' : ''}`}>{t.logged_hours}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                          <div>
                            <p className="mb-1 text-xs font-semibold text-tertiary-700">By person</p>
                            <ul className="text-xs">
                              {p.people.map((x) => <li key={x.name} className="flex justify-between border-t border-tertiary-100 py-1"><span>{x.name}</span><span className="tabular-nums">{x.hours}h</span></li>)}
                            </ul>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
