import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

const title = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Group Dashboard > "Group reports from": the month the group's reports start at. Nothing dated before it shows in the group's reports
 * (Financials, projections, drill-downs, GST & TDS, Book Keeping); each company's own workspace still has all its data.
 */
export default function GroupReportStartBar({ onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [month, setMonth] = useState(undefined);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    apiClient.get('/super-dashboard/group/report-start').then(({ data }) => setMonth(data.data.month)).catch(() => setMonth(null));
  }, []);
  async function save(next) {
    setSaving(true);
    try {
      const { data } = await apiClient.put('/super-dashboard/group/report-start', { month: next });
      setMonth(data.data.month);
      setEditing(false);
      pushSuccess(next ? `Group reports now start at ${title(next)}` : 'Group reports show every month again');
      onChanged?.();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the start month'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }
  if (month === undefined) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-tertiary-100 bg-white px-3 py-2 text-sm shadow-card" data-testid="group-report-start">
      <CalendarClock className="h-4 w-4 text-primary-600" />
      <span className="text-tertiary-600">Group reports from:</span>
      {!editing ? (
        <>
          <b className="text-tertiary-900">{month ? title(month) : 'All months'}</b>
          <span className="text-xs text-tertiary-400">{month ? 'nothing before this month shows in the group reports' : 'no start month set'}</span>
          <button type="button" className="ml-auto text-xs font-medium text-primary-700 hover:underline" onClick={() => { setValue(month || ''); setEditing(true); }}>{month ? 'Change' : 'Set start month'}</button>
        </>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (value) save(value); }}>
          <input type="month" value={value} onChange={(e) => setValue(e.target.value)} className="rounded-lg border px-2 py-1 text-sm" aria-label="Start month" required />
          <button type="submit" className="btn-primary px-3 py-1 text-xs" disabled={saving || !value}>{saving ? 'Saving...' : 'Save'}</button>
          {month && <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={saving} onClick={() => save(null)}>Show all months</button>}
          <button type="button" className="text-xs text-tertiary-500 hover:underline" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
        </form>
      )}
    </div>
  );
}
