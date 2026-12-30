import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, CheckCircle2, ClipboardList, Clock, Download, Filter, ListChecks, Pencil, Plus, Ticket, Timer, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useLeaveDay } from '../../lib/useLeaveDay.js';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Badge from '../../components/ui/Badge.jsx';
import StatusBadge from '../../components/finance/StatusBadge.jsx';
import LeaveDayNotice from './LeaveDayNotice.jsx';
import ProjectDayHint from '../../components/finance/ProjectDayHint.jsx';
import RegularisationSection from './RegularisationSection.jsx';
import ProjectTimesheetDownload from './ProjectTimesheetDownload.jsx';
import NoteText, { MarkupPreview } from '../../components/NoteText.jsx';
import { monthWeeks } from '../../lib/timesheetWeeks.js';
import { confirmAction } from '../../lib/confirmAction.js';
import EditLogModal from './EditLogModal.jsx';
import TaskTagSelect from '../../components/finance/TaskTagSelect.jsx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS_LABEL = { submitted: 'Pending', approved: 'Approved', rejected: 'Rejected' };
const FIELD_LABEL = 'text-[11px] font-semibold uppercase tracking-wide text-tertiary-500';
const FIELD = 'h-10 w-full rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-900 placeholder:text-tertiary-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const FILTER_SELECT = 'h-9 rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-800 hover:border-tertiary-300 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// Last month stays open through the 5th. After that, only the current month.
function earliestLogIso() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - (now.getDate() <= 5 ? 1 : 0), 1);
  const month = String(start.getMonth() + 1).padStart(2, '0');
  const day = String(start.getDate()).padStart(2, '0');
  return `${start.getFullYear()}-${month}-${day}`;
}

// OT that is merely worked beyond the expected hours (derived per day / month) is not shown to the employee.
// OT the employee raised on purpose (OT ticket, the OT hrs box, holiday OT) stays visible.
const OT_HIDDEN = true; // derived OT only

const MARKUP_TOOLS = [
  { label: 'B', title: 'Bold', before: '**', after: '**', placeholder: 'bold text', className: 'font-bold' },
  { label: 'I', title: 'Italic', before: '*', after: '*', placeholder: 'italic text', className: 'italic' },
  { label: '• List', title: 'Bulleted list', prefix: '- ' },
  { label: 'Link', title: 'Link', before: '[', after: '](https://)', placeholder: 'link text' },
];

function blankRow() {
  return { key: Math.random().toString(36).slice(2), account_id: '', hours: '', overtime_hours: '', notes: '' };
}

function dateLabel(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
}

/**
 * IT timesheet: Date / Project / Hours / Description, one inline grid for the
 * whole day. Projects are limited to the ones the admin assigned to you. Each
 * row is an ordinary /timesheets/entries POST, so the 24h/day cap, weekly
 * auto-lock, leave-day block and manager approval all apply unchanged.
 */
export default function ItTimesheetPage() {
  const { pushError, pushSuccess } = useAlerts();
  const now = new Date();
  const [period, setPeriod] = useState({ month: now.getMonth() + 1, year: now.getFullYear() });
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(todayIso());
  const [rows, setRows] = useState([blankRow()]);
  const [saving, setSaving] = useState(false);
  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState(null);
  // Attendance-paid people raise overtime as a ticket (OT Tickets tab) instead of logging OT hours here.
  const [usesTickets, setUsesTickets] = useState(false);
  const leave = useLeaveDay(date);
  const [editing, setEditing] = useState(null); // { entry, date } of the pending log being edited

  const projectOptions = useMemo(() => (projects || []).map((p) => ({ value: p.id, label: p.name })), [projects]);

  useEffect(() => {
    apiClient.get('/timesheets/my-projects').then(({ data }) => setProjects(data.data || [])).catch(() => setProjects([]));
    apiClient.get('/timesheets/overtime-tickets', { params: { scope: 'mine' } }).then(({ data }) => setUsesTickets(Boolean(data.data?.uses_tickets))).catch(() => setUsesTickets(false));
  }, []);

  function loadTasks() {
    apiClient.get('/tasks/mine').then(({ data }) => setTasks(data.data || [])).catch(() => setTasks([]));
  }
  useEffect(() => { loadTasks(); }, []);

  // Prefills a blank (or the first still-blank) row from an assigned task.
  function logThisTask(task) {
    setRows((current) => {
      const blankIndex = current.findIndex((r) => !r.account_id && !r.hours);
      const filled = { ...blankRow(), account_id: task.account.id, notes: task.title };
      if (blankIndex >= 0) {
        const next = [...current];
        next[blankIndex] = { ...filled, key: current[blankIndex].key };
        return next;
      }
      return [...current, filled];
    });
  }

  async function completeTask(task) {
    try {
      await apiClient.patch(`/tasks/${task.id}`, { status: 'completed' });
      pushSuccess(`Marked "${task.title}" complete`);
      loadTasks();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the task'), 'Something went wrong');
    }
  }

  const [weekKey, setWeekKey] = useState(0);

  async function load() {
    setLoading(true);
    setWeekKey((k) => k + 1);
    try {
      const { data } = await apiClient.get('/timesheets/my-log', { params: period });
      setDays(data.data || []);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load your timesheet'), 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [period.month, period.year]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filters on the month's log: a Sunday–Saturday week and/or one project.
  const [weekFilter, setWeekFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  useEffect(() => { setWeekFilter(''); }, [period.month, period.year]);
  const weeks = useMemo(() => monthWeeks(period), [period]);
  const logProjects = useMemo(() => {
    const byId = new Map();
    for (const d of days) for (const e of d.entries) if (e.account?.id) byId.set(e.account.id, e.account.name);
    return [...byId].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [days]);
  const shownDays = useMemo(() => {
    const week = weeks.find((w) => w.key === weekFilter);
    return [...days]
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter((d) => !week || (d.date >= week.from && d.date <= week.to))
      .map((d) => {
        if (!projectFilter) return d;
        const entries = d.entries.filter((e) => e.account?.id === projectFilter);
        return { ...d, entries, total_hours: Math.round(entries.reduce((s, e) => s + e.hours + (e.overtime_hours || 0), 0) * 100) / 100 };
      })
      .filter((d) => d.entries.length > 0);
  }, [days, weeks, weekFilter, projectFilter]);
  const filtered = Boolean(weekFilter || projectFilter);

  const monthTotal = useMemo(() => shownDays.reduce((sum, d) => sum + d.total_hours, 0), [shownDays]);

  // Overtime is per day (beyond the shift), so it follows the week filter, not a project.
  const monthOt = useMemo(() => (projectFilter ? 0 : shownDays.reduce((sum, d) => sum + (d.ot_hours || 0), 0)), [shownDays, projectFilter]);
  const draftTotal = useMemo(() => rows.reduce((sum, r) => sum + (Number(r.hours) || 0) + (Number(r.overtime_hours) || 0), 0), [rows]);
  const readyCount = rows.filter((r) => r.account_id && r.hours).length;
  const openTasks = tasks.filter((t) => t.status !== 'completed');

  function setRow(key, field, value) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  }
  // Wraps the selected text (or inserts the markers) in the description box.
  function applyMarkup(key, tool) {
    const el = document.getElementById(`desc-${key}`);
    if (!el) return;
    const { selectionStart: start, selectionEnd: end, value } = el;
    let next;
    let selStart;
    let selEnd;
    if (tool.prefix) {
      // Bullets apply to every line the selection touches; applying again removes them.
      const from = value.lastIndexOf('\n', start - 1) + 1;
      const toIdx = value.indexOf('\n', end);
      const to = toIdx === -1 ? value.length : toIdx;
      const lines = value.slice(from, to).split('\n');
      const allBulleted = lines.every((l) => l.startsWith(tool.prefix));
      const block = lines.map((l) => (allBulleted ? l.slice(tool.prefix.length) : `${tool.prefix}${l}`)).join('\n');
      next = value.slice(0, from) + block + value.slice(to);
      selStart = from;
      selEnd = from + block.length;
    } else {
      const { before, after } = tool;
      const selected = value.slice(start, end);
      const wrapped = value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after;
      if (wrapped) {
        next = value.slice(0, start - before.length) + selected + value.slice(end + after.length);
        selStart = start - before.length;
        selEnd = selStart + selected.length;
      } else {
        const inner = selected || tool.placeholder;
        next = value.slice(0, start) + before + inner + after + value.slice(end);
        selStart = start + before.length;
        selEnd = selStart + inner.length;
      }
    }
    setRow(key, 'notes', next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(selStart, selEnd); });
  }

  function descriptionKeyDown(event, key) {
    if (!(event.ctrlKey || event.metaKey)) return;
    const tool = event.key === 'b' ? MARKUP_TOOLS[0] : event.key === 'i' ? MARKUP_TOOLS[1] : null;
    if (!tool) return;
    event.preventDefault();
    applyMarkup(key, tool);
  }
  function addRow() {
    setRows((current) => [...current, blankRow()]);
  }
  function removeRow(key) {
    setRows((current) => (current.length > 1 ? current.filter((r) => r.key !== key) : current));
  }

  async function saveDay(event) {
    event.preventDefault();
    const ready = rows.filter((r) => r.account_id && r.hours);
    if (ready.length === 0) return;
    setSaving(true);
    try {
      for (const row of ready) {
        // Sequential, not Promise.all: entries share the same day's 24h cap,
        // so the server needs to see each one land before checking the next.
        await apiClient.post('/timesheets/entries', {
          date,
          account_id: row.account_id,
          pm_ticket_id: row.pm_ticket_id || undefined,
          hours: Number(row.hours),
          overtime_hours: Number(row.overtime_hours) || 0,
          notes: row.notes.trim() || undefined,
        });
      }
      pushSuccess(`Logged ${ready.length} task${ready.length === 1 ? '' : 's'} for ${dateLabel(date)} — sent to your reporting manager`);
      setRows([blankRow()]);
      if (period.month === Number(date.slice(5, 7)) && period.year === Number(date.slice(0, 4))) load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to log time'), 'Some rows may not have saved');
      load();
    } finally {
      setSaving(false);
    }
  }

  async function deleteLog(entry, day) {
    const ok = await confirmAction(`Delete the ${entry.hours} hr log for ${entry.account?.name || 'this project'} on ${dateLabel(day)}?`);
    if (!ok) return;
    try {
      await apiClient.delete(`/timesheets/entries/${entry.id}`);
      pushSuccess('Log deleted');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete the log'), 'Not deleted');
    }
    load();
  }

  async function exportExcel() {
    try {
      const { data: blob } = await apiClient.get('/timesheets/export/excel', { params: period, responseType: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `timesheet-${period.year}-${String(period.month).padStart(2, '0')}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to export the timesheet'), 'Export failed');
    }
  }

  const noProjects = projects !== null && projects.length === 0;

  return (
    <div className="space-y-5">
      {openTasks.length > 0 && (
        <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
          <h2 className="flex items-center gap-2 font-heading text-sm font-semibold text-tertiary-900">
            <ClipboardList className="h-4 w-4 text-primary-600" /> Assigned items
          </h2>
          <ul className="mt-3 divide-y divide-tertiary-100">
            {openTasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-tertiary-900">{task.title}</span>
                    <Badge value={task.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-tertiary-500">
                    {task.account?.name}
                    {task.due_date ? ` · due ${task.due_date.slice(0, 10)}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="btn-secondary text-xs" onClick={() => logThisTask(task)}>Log this</button>
                  <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => completeTask(task)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark complete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tertiary-100 bg-gradient-to-r from-primary-50/70 via-white to-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm">
              <Clock className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-heading text-base font-semibold text-tertiary-900">Log a day</h2>
              <p className="text-xs text-tertiary-500">Add one row for each project you worked on. Saved hours go to your reporting manager for approval.</p>
            </div>
          </div>
          <div className="rounded-xl border border-primary-100 bg-white px-4 py-1.5 text-right shadow-sm">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-tertiary-500">Day total</p>
            <p className="font-heading text-lg font-semibold leading-tight tabular-nums text-primary-700">{draftTotal.toFixed(1)}<span className="ml-1 text-xs font-medium text-tertiary-500">hrs</span></p>
          </div>
        </div>
        <form onSubmit={saveDay} className="space-y-4 p-5">
          <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="log-date" className={FIELD_LABEL}>Date</label>
              <input id="log-date" required type="date" min={earliestLogIso()} max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={`${FIELD} w-48 font-medium`} />
            </div>
            <div className="flex min-w-0 flex-1 items-center gap-2 pb-2.5 text-xs leading-snug text-tertiary-500">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary-500" />
              <span><span className="font-semibold text-tertiary-800">{dateLabel(date)}</span> selected · last month can be filled until the 5th of this month.</span>
            </div>
          </div>
          <LeaveDayNotice leave={leave} />
          {noProjects && (
            <p className="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-700">
              No projects are assigned to you yet. Ask your admin to assign you to a project before logging hours.
            </p>
          )}
          <div className="space-y-3">
            {rows.map((row, index) => (
              <div key={row.key} className="rounded-xl border border-tertiary-200/80 bg-tertiary-50/40 transition-colors focus-within:border-primary-200 focus-within:bg-white focus-within:shadow-sm">
                <div className="flex items-center justify-between px-4 pt-3">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-tertiary-700">
                    <span className="flex h-5 min-w-[1.25rem] items-center justify-center rounded-md bg-primary-100 px-1 text-[11px] font-bold text-primary-700">{index + 1}</span>
                    Task
                  </span>
                  <button type="button" aria-label="Remove row" title={rows.length > 1 ? 'Remove this task' : 'At least one task is needed'} disabled={rows.length === 1} className="rounded-lg p-1.5 text-tertiary-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-40" onClick={() => removeRow(row.key)}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-4 p-4 pt-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,0.55fr)_minmax(0,0.75fr)]">
                  <div className="flex flex-col gap-1.5">
                    <span className={FIELD_LABEL}>Project</span>
                    <SearchableSelect value={row.account_id} onChange={(v) => setRows((current) => current.map((r) => (r.key === row.key ? { ...r, account_id: v, pm_ticket_id: '' } : r)))} options={projectOptions} placeholder="Select a project" ariaLabel="Project" searchPlaceholder="Search your projects…" className="[&>button]:h-10 [&>button]:rounded-lg [&>button]:px-3" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`hrs-${row.key}`} className={FIELD_LABEL}>Hours</label>
                    <input id={`hrs-${row.key}`} required type="number" min="0.25" max="24" step="0.25" placeholder="0.0" aria-label="Hours worked" value={row.hours} onChange={(e) => setRow(row.key, 'hours', e.target.value)} className={`${FIELD} tabular-nums`} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className={FIELD_LABEL}>Overtime</span>
                    {usesTickets ? (
                      <span className="flex h-10 items-center gap-1.5 rounded-lg border border-dashed border-tertiary-200 bg-white/60 px-3 text-xs text-tertiary-500" title="Overtime is raised as a ticket and approved by your manager">
                        <Ticket className="h-3.5 w-3.5 shrink-0 text-tertiary-400" /> Raise in OT Tickets
                      </span>
                    ) : (
                      <input type="number" min="0" max="24" step="0.25" placeholder="0.0" aria-label="Overtime hours" title="Overtime beyond your regular hours — billed only on projects that pay overtime" value={row.overtime_hours} onChange={(e) => setRow(row.key, 'overtime_hours', e.target.value)} className={`${FIELD} tabular-nums`} />
                    )}
                  </div>
                  <TaskTagSelect accountId={row.account_id} date={date} value={row.pm_ticket_id || ''} onChange={(v) => setRow(row.key, 'pm_ticket_id', v)} className="flex flex-col gap-1.5 sm:col-span-3" labelClass={FIELD_LABEL} />
                  <div className="flex flex-col gap-1.5 sm:col-span-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor={`desc-${row.key}`} className={FIELD_LABEL}>Description</label>
                      <div className="flex gap-1 rounded-lg border border-tertiary-200 bg-white p-0.5">
                        {MARKUP_TOOLS.map((tool) => (
                          <button key={tool.label} type="button" title={tool.title} aria-label={tool.title} onMouseDown={(e) => e.preventDefault()} onClick={() => applyMarkup(row.key, tool)} className={`min-w-[1.75rem] rounded-md px-2 py-0.5 text-xs text-tertiary-600 transition-colors hover:bg-primary-50 hover:text-primary-700 ${tool.className || ''}`}>
                            {tool.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea id={`desc-${row.key}`} placeholder="What did you work on? Supports **bold**, *italic*, - bullets and links." rows={2} maxLength={5000} value={row.notes} onChange={(e) => setRow(row.key, 'notes', e.target.value)} onKeyDown={(e) => descriptionKeyDown(e, row.key)} className="min-h-[4rem] w-full resize-y rounded-lg border border-tertiary-200 bg-white px-3 py-2 text-sm text-tertiary-900 placeholder:text-tertiary-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" />
                    {/(\*|`|\[.+\]\(|https?:\/\/|^\s*-\s)/m.test(row.notes) && (
                      <div className="rounded-lg border border-dashed border-primary-200 bg-white px-3 py-2 text-sm text-tertiary-700">
                        <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-primary-600">Preview</span>
                        <MarkupPreview text={row.notes} />
                      </div>
                    )}
                  </div>
                  {row.account_id && (
                    <div className="sm:col-span-3"><ProjectDayHint accountId={row.account_id} date={date} reloadKey={weekKey} /></div>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-tertiary-100 pt-4">
            <button type="button" className="btn-secondary inline-flex items-center gap-1.5 border-dashed hover:border-primary-300 hover:text-primary-700" onClick={addRow}>
              <Plus className="h-4 w-4" /> Add another task
            </button>
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-tertiary-500 sm:inline">
                {readyCount} task{readyCount === 1 ? '' : 's'} ready · <span className="font-semibold tabular-nums text-tertiary-800">{draftTotal.toFixed(1)} hrs</span>
              </span>
              <button type="submit" className="btn-primary inline-flex items-center gap-1.5 px-5 shadow-sm" disabled={saving || noProjects}>
                <Check className="h-4 w-4" /> {saving ? 'Saving…' : 'Save day'}
              </button>
            </div>
          </div>
        </form>
      </section>

      <ProjectTimesheetDownload month={period.month} year={period.year} />

      <section className="space-y-3">
        <div className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
                <ListChecks className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-heading text-sm font-semibold text-tertiary-900">My logged hours</h2>
                <p className="text-xs text-tertiary-500">{MONTHS[period.month - 1]} {period.year}{filtered ? ' · filtered' : ''} · a pending log can be edited or deleted for up to 7 days, until it is locked</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-tertiary-50 px-3 py-1.5 text-right ring-1 ring-tertiary-100">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-tertiary-500">{filtered ? 'Filtered total' : 'Month total'}</p>
                <p className="text-sm font-semibold tabular-nums text-tertiary-900">{monthTotal.toFixed(1)} hrs{!OT_HIDDEN && monthOt > 0 ? ` · ${monthOt.toFixed(1)}h OT` : ''}</p>
              </div>
              <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={exportExcel}>
                <Download className="h-4 w-4" /> Export to Excel
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-tertiary-100 pt-3">
            <Filter className="h-3.5 w-3.5 text-tertiary-400" aria-hidden="true" />
            <select value={period.month} onChange={(e) => setPeriod((p) => ({ ...p, month: Number(e.target.value) }))} aria-label="Month" className={FILTER_SELECT}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <select value={period.year} onChange={(e) => setPeriod((p) => ({ ...p, year: Number(e.target.value) }))} aria-label="Year" className={FILTER_SELECT}>
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <select value={weekFilter} onChange={(e) => setWeekFilter(e.target.value)} aria-label="Week" className={FILTER_SELECT}>
              <option value="">Whole month</option>
              {weeks.map((w) => <option key={w.key} value={w.key}>Week {w.label}</option>)}
            </select>
            <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Project" className={`${FILTER_SELECT} max-w-[14rem]`}>
              <option value="">All projects</option>
              {logProjects.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            {filtered && (
              <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => { setWeekFilter(''); setProjectFilter(''); }}>Clear filters</button>
            )}
          </div>
        </div>

        {!loading && shownDays.length === 0 ? (
          filtered
            ? <EmptyState icon={Timer} title="Nothing matches these filters" description="Try another week or project." />
            : <EmptyState icon={Timer} title="Nothing logged this month yet" description="Log a day above to see it here." />
        ) : (
          <div className="space-y-4">
            {shownDays.map((day) => (
              <div key={day.date} className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
                <div className="flex items-center justify-between border-b border-tertiary-100 bg-tertiary-50 px-5 py-3">
                  <span className="text-sm font-semibold text-tertiary-900">{dateLabel(day.date)}</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold tabular-nums text-tertiary-700 ring-1 ring-tertiary-200">
                    {day.total_hours} hrs
                    {!OT_HIDDEN && day.ot_hours > 0 && <span className="ml-1.5 font-semibold text-purple-700" title={`Beyond your ${day.expected_hours || 0}h expected for this day — goes to your manager for OT approval`}>· {day.ot_hours}h OT</span>}
                  </span>
                </div>
                <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] table-fixed text-sm">
                  <colgroup>
                    <col className="w-[18%]" />
                    <col className="w-[9%]" />
                    <col />
                    <col className="w-[25%]" />
                  </colgroup>
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-tertiary-500">
                      <th className="px-5 py-2.5 font-semibold">Project</th>
                      <th className="px-3 py-2.5 font-semibold">Hours</th>
                      <th className="px-3 py-2.5 font-semibold">Description</th>
                      <th className="px-5 py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tertiary-100 border-t border-tertiary-100">
                    {day.entries.map((entry) => (
                      <tr key={entry.id} className="align-top">
                        <td className="px-5 py-3.5 font-medium text-tertiary-800">
                          {entry.account?.name || '—'}
                          {entry.is_holiday_overtime && (
                            <span title={entry.holiday_label || 'Project holiday'} className="ml-1.5 inline-block rounded-full bg-warning-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-warning-700">
                              Holiday OT
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3.5 tabular-nums text-tertiary-800">{entry.hours}{entry.overtime_hours ? <span className="ml-1 text-xs text-warning-700">+{entry.overtime_hours} OT</span> : null}</td>
                        <td className="px-3 py-3.5 text-tertiary-600">
                          {entry.pm_ticket && <p className="mb-1 text-xs font-medium text-primary-700" data-testid="log-task">{entry.pm_ticket.project.code} #{entry.pm_ticket.number} · {entry.pm_ticket.title}</p>}
                          <NoteText text={entry.notes} />
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <StatusBadge status={entry.status} label={STATUS_LABEL[entry.status]} size="xs" />
                            {entry.can_change && (
                              <div className="-my-1.5 flex shrink-0 gap-1">
                                <button type="button" title="Edit" aria-label="Edit log" className="rounded-lg p-1.5 text-tertiary-500 transition-colors hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditing({ entry, date: day.date })}>
                                  <Pencil className="h-5 w-5" />
                                </button>
                                <button type="button" title="Delete" aria-label="Delete log" className="rounded-lg p-1.5 text-red-600 transition-colors hover:bg-red-50 hover:text-red-700" onClick={() => deleteLog(entry, day.date)}>
                                  <Trash2 className="h-5 w-5" />
                                </button>
                              </div>
                            )}
                          </div>
                          {entry.status === 'approved' && entry.approved_by && (
                            <p className="mt-1 text-[11px] leading-snug text-tertiary-500">by {entry.approved_by.name}{entry.approved_at ? ` · ${new Date(entry.approved_at).toLocaleString()}` : ''}</p>
                          )}
                          {entry.status === 'rejected' && entry.decision_reason && (
                            <p className="mt-1 text-xs leading-snug text-danger-600">Manager: {entry.decision_reason}</p>
                          )}
                          {entry.regularisation && <p className="mt-1 text-[11px] leading-snug text-tertiary-500">Regularisation request{entry.manager_approved ? ' · manager approved, waiting for admin' : ' · waiting for approval'}</p>}
                          {entry.manager_approved && !entry.regularisation && <p className="mt-1 text-[11px] leading-snug text-tertiary-500">Manager approved · waiting for admin</p>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editing && (
        <EditLogModal
          entry={editing.entry}
          dayLabel={dateLabel(editing.date)}
          usesTickets={usesTickets}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}

      <RegularisationSection requireProject projectOptions={projectOptions} onChanged={load} />
    </div>
  );
}
