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
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white/10 px-3.5 py-2 text-sm text-white ring-1 ring-white/20" data-testid="group-report-start">
      <CalendarClock className="h-4 w-4 text-white/70" />
      <span className="text-white/75">Group reports from:</span>
      {!editing ? (
        <>
          <b>{month ? title(month) : 'All months'}</b>
          <button type="button" title={month ? 'Nothing before this month shows in the group reports' : 'Reports show every month'} className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-[#1f3a2c] hover:bg-white/90" onClick={() => { setValue(month || ''); setEditing(true); }}>{month ? 'Change' : 'Set start month'}</button>
        </>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (value) save(value); }}>
          <input type="month" value={value} onChange={(e) => setValue(e.target.value)} className="rounded-lg border px-2 py-1 text-sm text-tertiary-900" aria-label="Start month" required />
          <button type="submit" className="btn-primary px-3 py-1 text-xs" disabled={saving || !value}>{saving ? 'Saving...' : 'Save'}</button>
          {month && <button type="button" className="btn-secondary px-3 py-1 text-xs" disabled={saving} onClick={() => save(null)}>Show all months</button>}
          <button type="button" className="text-xs text-white/80 hover:underline" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
        </form>
      )}
    </div>
  );
}
