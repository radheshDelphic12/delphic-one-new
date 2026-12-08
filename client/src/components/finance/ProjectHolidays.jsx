import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed, isAdminUser } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';

// The public holidays of one project for a month: the ones from the calendar it follows, plus the ones marked on the project here.
// Marking one changes only this project. Whether holidays are billed is set in Finance > Projects (the project's settings).

const RULE_TEXT = {
  true: 'Billed to the client on this project.',
  false: 'Not billed to the client on this project.',
  null: 'Not set: a holiday is simply not a working day (a monthly rate is spread over the other days; hourly bills logged hours).',
};
const dayText = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });

/** `accountId` fixes the project; without it the person picks one. */
export default function ProjectHolidays({ accountId, month, year }) {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const canEdit = allowed(user, 'project_calendar.update', isAdminUser(user));
  const [projects, setProjects] = useState([]);
  const [picked, setPicked] = useState('');
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ date: '', label: '' });
  const [busy, setBusy] = useState(false);
  const id = accountId || picked;
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

  useEffect(() => {
    if (accountId) return undefined;
    let alive = true;
    apiClient.get('/timesheets/project-team/projects', { params: { year, month } })
      .then(({ data: res }) => { if (alive) setProjects(res.data || []); })
      .catch(() => { if (alive) setProjects([]); });
    return () => { alive = false; };
  }, [accountId, month, year]);

  const load = useCallback(() => {
    if (!id) { setData(null); return Promise.resolve(); }
    return apiClient.get(`/calendars/projects/${id}/holidays`, { params: { year, month } })
      .then(({ data: res }) => setData(res.data))
      .catch(() => setData(null));
  }, [id, month, year]);
  useEffect(() => { setData(null); setForm({ date: '', label: '' }); load(); }, [load]);

  async function mark(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiClient.post(`/calendars/projects/${id}/holidays`, { date: form.date, ...(form.label.trim() ? { label: form.label.trim() } : {}) });
      pushSuccess('Public holiday marked.', 'Saved');
      setForm({ date: '', label: '' });
      await load();
    } catch (err) { pushError(apiErrorMessage(err, 'Failed to mark the holiday'), 'Could not save'); } finally { setBusy(false); }
  }
  async function unmark(h) {
    if (!await confirmAction(`Remove the public holiday on ${dayText(h.date)} from this project?`)) return;
    try {
      await apiClient.delete(`/calendars/projects/${id}/holidays/${h.id}`);
      await load();
    } catch (err) { pushError(apiErrorMessage(err, 'Failed to remove the holiday'), 'Something went wrong'); }
  }

  return (
    <section className="rounded-xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="project-holidays">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-heading text-sm font-semibold text-tertiary-900"><CalendarDays className="h-4 w-4 text-primary-600" /> Public holidays on a project</h3>
        {!accountId && (
          <select aria-label="Holiday project" value={picked} onChange={(e) => setPicked(e.target.value)} className="h-9 max-w-full rounded-lg border border-tertiary-200 bg-white px-3 text-sm">
            <option value="">Choose a project…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>

      {!id ? <p className="mt-2 text-xs text-tertiary-500">Choose a project to see or mark its public holidays for this month.</p>
        : !data ? <p className="mt-2 text-xs text-tertiary-500">Loading…</p>
          : (
            <>
              <p className="mt-1 text-xs text-tertiary-500" data-testid="holiday-rule">{RULE_TEXT[String(data.billable)]} Change this in Finance &gt; Projects.</p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {data.holidays.map((h) => (
                  <li key={h.date} className="inline-flex items-center gap-2 rounded-lg border border-tertiary-100 bg-canvas-muted px-2.5 py-1.5 text-xs" data-testid="project-holiday">
                    <span className="font-medium text-tertiary-900">{dayText(h.date)}</span>
                    <span className="text-tertiary-600">{h.label}</span>
                    <span className="text-[11px] text-tertiary-400">{h.source === 'project' ? 'this project' : 'calendar'}</span>
                    {canEdit && h.source === 'project' && <button type="button" aria-label={`Remove the holiday on ${h.date}`} className="text-danger-600 hover:text-danger-700" onClick={() => unmark(h)}><Trash2 className="h-3.5 w-3.5" /></button>}
                  </li>
                ))}
                {!data.holidays.length && <li className="text-xs text-tertiary-400">No public holiday this month.</li>}
              </ul>
              {canEdit && (
                <form onSubmit={mark} className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="text-xs font-medium text-tertiary-600">Date
                    <input type="date" required aria-label="Holiday date" min={first} max={last} value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} className="mt-1 block h-9 rounded-lg border border-tertiary-200 px-2 text-sm" />
                  </label>
                  <label className="text-xs font-medium text-tertiary-600">Name
                    <input aria-label="Holiday name" maxLength={80} placeholder="Public holiday" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} className="mt-1 block h-9 w-56 rounded-lg border border-tertiary-200 px-3 text-sm" />
                  </label>
                  <button type="submit" className="btn-secondary h-9 text-xs" disabled={busy || !form.date} data-testid="mark-holiday">{busy ? 'Saving…' : 'Mark public holiday'}</button>
                </form>
              )}
            </>
          )}
    </section>
  );
}
