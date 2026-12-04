import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { adminFor } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { localToday } from '../attendance/AttendanceBackfill.jsx';
import AdminEntryDrawer, { adminDeleteEntry } from './AdminEntryDrawer.jsx';
import { AddTimesheetEntryDrawer } from './TimesheetBackfill.jsx';
import { CONTRACT_FILTERS, FilterPills } from '../finance/projectFilters.jsx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const hoursLabel = (n) => `${Number(n || 0)}h`;

const ENTRY_STATUS = {
  approved: { label: 'Approved', cls: 'text-green-700' },
  submitted: { label: 'Pending approval', cls: 'text-amber-700' },
  rejected: { label: 'Rejected', cls: 'text-red-600' },
};
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const dayTypeLabel = (day) => (day.day_type === 'holiday' ? `Holiday${day.day_label ? ` - ${day.day_label}` : ''}` : day.day_type === 'weekend' ? 'Weekend' : 'Working day');

function DayCell({ day, selected, isToday, onSelect }) {
  const off = day.day_type !== 'working';
  const people = new Set(day.entries.map((e) => e.person)).size;
  return (
    <button
      type="button"
      onClick={() => onSelect(day)}
      aria-pressed={selected}
      aria-label={`${day.date}: ${hoursLabel(day.hours)} logged${day.on_leave.length ? `, ${day.on_leave.length} on leave` : ''}${day.day_type === 'holiday' ? `, ${day.day_label || 'holiday'}` : ''}`}
      className={`flex min-h-[88px] flex-col rounded-lg border p-2 text-left text-xs transition-colors ${selected ? 'border-primary-500 bg-primary-50/50' : 'border-tertiary-100 hover:border-tertiary-300'} ${!selected && off ? 'bg-tertiary-50/70' : !selected ? 'bg-white' : ''}`}
    >
      <span className={`text-xs ${isToday ? 'font-bold text-primary-700' : off ? 'text-tertiary-400' : 'font-medium text-tertiary-700'}`}>
        {Number(day.date.slice(8))}{isToday && <span className="ml-1 font-medium">Today</span>}
      </span>
      {day.day_type === 'holiday' && <span className="mt-0.5 truncate text-[11px] text-amber-700">{day.day_label || 'Holiday'}</span>}
      <span className="mt-auto space-y-0.5">
        {day.hours > 0 && <span className="block text-sm font-semibold tabular-nums text-tertiary-900">{hoursLabel(day.hours)}</span>}
        {day.hours > 0 && <span className="block truncate text-[11px] text-tertiary-500">{people} {people === 1 ? 'person' : 'people'}</span>}
        {day.on_leave.length > 0 && <span className="block truncate text-[11px] text-blue-700">{day.on_leave.length} on leave</span>}
      </span>
    </button>
  );
}

function DayPanel({ day, canEdit, today, onAdd, onEdit, onDelete }) {
  if (!day) {
    return (
      <div className="px-2 py-10 text-center">
        <CalendarDays className="mx-auto h-8 w-8 text-tertiary-300" />
        <p className="mt-3 text-sm font-medium text-tertiary-800">No day selected</p>
        <p className="mt-1 text-xs text-tertiary-500">Select a date in the calendar to see the hours, the tasks behind them and who was on leave.</p>
      </div>
    );
  }
  const people = new Set(day.entries.map((e) => e.person)).size;
  return (
    <div className="text-sm">
      <div className="border-b border-tertiary-100 pb-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">{dayTypeLabel(day)}</p>
        <h3 className="mt-0.5 font-heading text-base font-semibold text-tertiary-900">{new Date(`${day.date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</h3>
        <dl className="mt-3 grid grid-cols-3 divide-x divide-tertiary-100 rounded-lg border border-tertiary-100 text-center">
          <div className="px-2 py-2"><dt className="text-[11px] text-tertiary-500">Hours</dt><dd className="font-semibold tabular-nums text-tertiary-900">{hoursLabel(day.hours)}</dd></div>
          <div className="px-2 py-2"><dt className="text-[11px] text-tertiary-500">People</dt><dd className="font-semibold tabular-nums text-tertiary-900">{people}</dd></div>
          <div className="px-2 py-2"><dt className="text-[11px] text-tertiary-500">On leave</dt><dd className="font-semibold tabular-nums text-tertiary-900">{day.on_leave.length}</dd></div>
        </dl>
      </div>
      <div className="pt-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">Entries ({day.entries.length})</h4>
          {canEdit && day.date <= today && (
            <button type="button" data-testid="project-day-add" className="inline-flex items-center gap-1 rounded-md border border-tertiary-200 px-2 py-1 text-xs font-medium text-tertiary-700 hover:bg-tertiary-50" onClick={() => onAdd(day)}><Plus className="h-3.5 w-3.5" /> Add hours</button>
          )}
        </div>
        {day.entries.length === 0 ? <p className="mt-2 text-xs text-tertiary-400">Nothing logged on this day.</p> : (
          <ul className="mt-1 divide-y divide-tertiary-100">
            {day.entries.map((e) => {
              const st = ENTRY_STATUS[e.status] || { label: e.status, cls: 'text-tertiary-600' };
              return (
                <li key={e.id} className="py-2.5">
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-tertiary-100 text-[10px] font-semibold text-tertiary-600">{initials(e.person)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium text-tertiary-900">{e.person}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-tertiary-900">{hoursLabel(e.hours)}{e.overtime_hours ? <span className="ml-1 text-xs font-normal text-warning-700">+{e.overtime_hours}h OT</span> : null}</span>
                      </div>
                      <p className="text-xs"><span className={st.cls}>{st.label}</span>{e.task && <span className="text-tertiary-500"> · {e.task}</span>}</p>
                      {e.notes && <p className="mt-1 text-xs leading-relaxed text-tertiary-600">{e.notes}</p>}
                      {canEdit && (
                        <span className="mt-1.5 flex gap-3 text-xs">
                          <button type="button" data-testid="project-entry-edit" className="inline-flex items-center gap-1 text-primary-700 hover:underline" onClick={() => onEdit(day, e)}><Pencil className="h-3 w-3" /> Edit</button>
                          <button type="button" data-testid="project-entry-delete" className="inline-flex items-center gap-1 text-danger-600 hover:underline" onClick={() => onDelete(day, e)}><Trash2 className="h-3 w-3" /> Delete</button>
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="mt-2 border-t border-tertiary-100 pt-3">
        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">On leave</h4>
        {day.on_leave.length === 0 ? <p className="mt-1 text-xs text-tertiary-400">Nobody on this project.</p> : (
          <ul className="mt-1 space-y-1 text-xs text-tertiary-700">{day.on_leave.map((l, i) => <li key={`${l.person}-${i}`}><span className="font-medium text-tertiary-900">{l.person}</span> · {l.leave}{l.is_half_day ? ' (half day)' : ''}</li>)}</ul>
        )}
      </div>
    </div>
  );
}

/** Project Calendar: pick a project, see its month as a calendar; click a day for the tasks, hours and leave. */
export default function ProjectCalendarDashboard() {
  const { pushError, pushSuccess } = useAlerts();
  const { user } = useAuth();
  // the same people who can correct timesheet entries elsewhere (admin, or a person holding Timesheets update)
  const canEdit = adminFor(user, 'timesheets.update');
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [projects, setProjects] = useState(null);
  const [projectId, setProjectId] = useState('');
  const [data, setData] = useState(null);
  const [selectedDate, setSelectedDate] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [adding, setAdding] = useState(null); // { date } while the Add hours drawer is open
  const [correcting, setCorrecting] = useState(null); // an entry being corrected
  const selected = data?.days.find((d) => d.date === selectedDate) || null;
  const today = localToday();
  const [status, setStatus] = useState('all');
  const visible = useMemo(() => (projects || []).filter((p) => status === 'all' || p.status === status), [projects, status]);

  useEffect(() => {
    let alive = true;
    apiClient.get('/attendance-dashboard/projects', { params: { year, month } })
      .then(({ data: res }) => { if (alive) setProjects(res.data); })
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load projects'), 'Something went wrong'));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month]);

  // the open project follows the filter: when it drops out of the list, the first match opens
  useEffect(() => {
    if (visible.length && !visible.some((p) => p.id === projectId)) setProjectId(visible[0].id);
  }, [visible, projectId]);

  useEffect(() => {
    if (!projectId) return undefined;
    let alive = true;
    apiClient.get(`/attendance-dashboard/projects/${projectId}/calendar`, { params: { year, month } })
      .then(({ data: res }) => { if (alive) setData(res.data); })
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the project calendar'), 'Something went wrong'));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, year, month, reloadKey]);

  // another project or month starts with nothing selected (a reload after an edit keeps the day open)
  useEffect(() => { setSelectedDate(null); setData(null); }, [projectId, year, month]);

  const reload = () => setReloadKey((k) => k + 1);
  // the shape the correction drawer and the delete prompt expect
  const entryFor = (day, e) => ({ ...e, date: day.date, account_id: data.project.id, org_membership: { person: { name: e.person } } });

  const step = (delta) => {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  };
  const cells = useMemo(() => (data ? [...Array(data.days[0]?.weekday || 0).fill(null), ...data.days] : []), [data]);
  const stats = useMemo(() => {
    if (!data) return null;
    const people = new Set();
    let logs = 0;
    let leaveDays = 0;
    for (const d of data.days) {
      for (const e of d.entries) people.add(e.person);
      logs += d.entries.length;
      leaveDays += d.on_leave.length;
    }
    return { people: people.size, logs, leaveDays };
  }, [data]);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;

  return (
    <div className="space-y-4">
      <div className="ta-head overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-primary-50/70 via-white to-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><CalendarRange className="h-5 w-5" /></span>
            <div>
              <h2 className="font-heading text-base font-semibold text-tertiary-900">Project Calendar</h2>
              <p className="text-xs text-tertiary-500">Every project as a calendar: hours logged, the tasks behind them, leave and holidays.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg border border-tertiary-200 bg-white p-0.5">
              <button type="button" className="rounded-md p-1.5 text-tertiary-600 hover:bg-tertiary-50" aria-label="Previous month" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></button>
              <select aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))} className="h-8 rounded-md border-0 bg-transparent px-2 text-sm font-medium text-tertiary-800 focus:outline-none focus:ring-2 focus:ring-primary-100">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
              <select aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-8 rounded-md border-0 bg-transparent px-2 text-sm font-medium text-tertiary-800 focus:outline-none focus:ring-2 focus:ring-primary-100">{[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => <option key={y} value={y}>{y}</option>)}</select>
              <button type="button" className="rounded-md p-1.5 text-tertiary-600 hover:bg-tertiary-50" aria-label="Next month" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></button>
            </div>
            <button type="button" className="btn-secondary h-9 text-sm" disabled={isCurrentMonth} onClick={() => { setYear(now.getFullYear()); setMonth(now.getMonth() + 1); }}>This month</button>
          </div>
        </div>
      </div>

      {projects && projects.length > 0 && (
        <FilterPills label="Status" options={CONTRACT_FILTERS} rows={projects} matches={(p, key) => key === 'all' || p.status === key} value={status} onChange={setStatus} />
      )}

      {canEdit && <p className="rounded-xl bg-primary-50 px-3 py-2 text-xs text-primary-800" data-testid="project-calendar-edit-hint">Admin: pick a day, then add hours, edit or delete an entry of this project. A reason is asked and saved with every change, locked days included.</p>}
      {projects && !projects.length ? <p className="rounded-2xl border border-dashed border-tertiary-200 p-4 text-sm text-tertiary-500">No projects to show.</p> : (
        <div className="grid items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)_20rem] xl:grid-cols-[14rem_minmax(0,1fr)_22rem]">
          <nav className="max-h-[70vh] overflow-y-auto rounded-xl border border-tertiary-100 bg-white py-2 shadow-card" aria-label="Projects">
            <p className="px-4 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">Projects ({visible.length})</p>
            {visible.map((p) => (
              <button key={p.id} type="button" onClick={() => setProjectId(p.id)} aria-current={p.id === projectId ? 'true' : undefined} className={`block w-full truncate border-l-2 px-4 py-2 text-left text-sm transition-colors ${p.id === projectId ? 'border-primary-600 bg-primary-50/60 font-medium text-primary-700' : 'border-transparent text-tertiary-700 hover:bg-tertiary-50'}`}>{p.name}</button>
            ))}
            {projects && !visible.length && <p className="px-4 py-2 text-xs text-tertiary-500">No projects with this status.</p>}
          </nav>
          {!data || !visible.length ? <div className="rounded-xl border border-tertiary-100 bg-white p-6 text-sm text-tertiary-500 shadow-card">{visible.length || !projects ? 'Loading...' : ''}</div> : (
            <div className="rounded-xl border border-tertiary-100 bg-white p-4 shadow-card">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="font-heading text-base font-semibold text-tertiary-900">{data.project.name} <span className="font-normal text-tertiary-500">· {MONTHS[month - 1]} {year}</span></h3>
                <p className="text-xs text-tertiary-500"><span className="font-semibold text-tertiary-900">{hoursLabel(data.total_hours)}</span> logged · {stats.people} {stats.people === 1 ? 'person' : 'people'} · {stats.logs} entries{stats.leaveDays ? ` · ${stats.leaveDays} leave days` : ''}{data.project.calendar ? ` · ${data.project.calendar}` : ''}</p>
              </div>
              <div className="mb-1.5 mt-4 grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
              <div className="grid grid-cols-7 gap-1.5">
                {cells.map((day, i) => (day ? <DayCell key={day.date} day={day} isToday={day.date === today} selected={selected?.date === day.date} onSelect={(d) => setSelectedDate(d.date)} /> : <span key={`pad-${i}`} />))}
              </div>
            </div>
          )}
          <aside className="rounded-xl border border-tertiary-100 bg-white p-4 shadow-card lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto" aria-label="Day details">
            <DayPanel
              day={selected}
              canEdit={canEdit}
              today={today}
              onAdd={(day) => setAdding({ date: day.date })}
              onEdit={(day, e) => setCorrecting(entryFor(day, e))}
              onDelete={(day, e) => adminDeleteEntry(entryFor(day, e), { pushError, pushSuccess, onDone: reload })}
            />
          </aside>
        </div>
      )}
      <AddTimesheetEntryDrawer
        open={Boolean(adding)}
        initial={adding ? { date: adding.date, account_id: projectId } : null}
        onClose={() => setAdding(null)}
        onSaved={reload}
      />
      <AdminEntryDrawer entry={correcting} onClose={() => setCorrecting(null)} onSaved={reload} />
    </div>
  );
}
