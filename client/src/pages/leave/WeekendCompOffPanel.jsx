import { useCallback, useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';

const fmt = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS = { pending: ['Waiting', 'bg-amber-50 text-amber-800'], approved: ['Approved', 'bg-green-50 text-green-800'], rejected: ['Rejected', 'bg-tertiary-100 text-tertiary-600'] };

function StatusPill({ status }) {
  const [label, tone] = STATUS[status] || STATUS.pending;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

/**
 * Admin / HR: public holidays that fall on a Saturday or Sunday. Each one is a comp off for the employees on that calendar,
 * credited to their Comp Off balance only once approved here (never automatically). Click a holiday to decide per person.
 */
export default function WeekendCompOffPanel() {
  const { pushError, pushInfo } = useAlerts();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [openDate, setOpenDate] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get('/leave/comp-off/weekend-holidays', { params: { year } })
      .then(({ data: body }) => setData(body.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the weekend holidays'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }, [year, pushError]);
  useEffect(load, [load]);

  async function decide(date, status, ids) {
    setBusy(true);
    try {
      const { data: body } = await apiClient.post('/leave/comp-off/weekend-holidays/decide', { date, status, ...(ids ? { org_membership_ids: ids } : {}) });
      pushInfo(`${body.data.decided} comp off${body.data.decided === 1 ? '' : 's'} ${status}`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to save the decision'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const holidays = data?.holidays || [];
  const open = holidays.find((h) => h.date === openDate) || null;
  const pendingIds = (h) => h.employees.filter((e) => e.status === 'pending').map((e) => e.org_membership_id);

  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="weekend-comp-off">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-sm font-semibold text-tertiary-900">Holidays on a weekend</h2>
          <p className="text-xs text-tertiary-500">A holiday that falls on a Saturday or Sunday can be given as a comp off. Nothing is added to anyone&apos;s balance until you approve it.</p>
        </div>
        <div className="flex items-center gap-3">
          {data && <span className="text-xs text-tertiary-500"><span className="font-semibold text-tertiary-900">{data.totals.pending}</span> waiting · <span className="font-semibold text-tertiary-900">{data.totals.approved}</span> approved</span>}
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" className="h-9 rounded-lg border border-tertiary-200 px-2 text-sm">
            {[thisYear + 1, thisYear, thisYear - 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-3">
        {loading && !data ? (
          <p className="text-sm text-tertiary-500">Loading…</p>
        ) : holidays.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No holidays on a weekend" description={`No holiday on the company calendars falls on a Saturday or Sunday in ${year}.`} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-tertiary-200">
            <table className="min-w-full text-sm">
              <thead className="bg-tertiary-50 text-left text-xs text-tertiary-500">
                <tr><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Holiday</th><th className="px-3 py-2 font-medium">Calendar</th><th className="px-3 py-2 text-right font-medium">Employees</th><th className="px-3 py-2 font-medium">Comp off</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody className="divide-y divide-tertiary-100">
                {holidays.map((h) => (
                  <tr key={h.date} className="cursor-pointer hover:bg-tertiary-50/60" onClick={() => setOpenDate(h.date)} data-testid="weekend-holiday-row">
                    <td className="whitespace-nowrap px-3 py-2 text-tertiary-800">{fmt(h.date)} <span className="text-xs text-tertiary-500">{h.weekday}</span></td>
                    <td className="px-3 py-2 font-medium text-tertiary-900">{h.holiday_name}</td>
                    <td className="px-3 py-2 text-tertiary-600">{h.calendars.join(', ')}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-tertiary-800">{h.employees.length}</td>
                    <td className="px-3 py-2 text-xs text-tertiary-600">
                      {h.counts.pending > 0 && <span className="mr-2 text-amber-700">{h.counts.pending} waiting</span>}
                      {h.counts.approved > 0 && <span className="mr-2 text-green-700">{h.counts.approved} approved</span>}
                      {h.counts.rejected > 0 && <span className="text-tertiary-500">{h.counts.rejected} rejected</span>}
                    </td>
                    <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                      {h.counts.pending > 0 && <button type="button" className="btn-secondary h-8 px-3 text-xs" disabled={busy} onClick={() => decide(h.date, 'approved', pendingIds(h))}>Approve {h.counts.pending} waiting</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Drawer open={Boolean(open)} title={open ? `${open.holiday_name} — ${fmt(open.date)} (${open.weekday})` : 'Comp off'} onClose={() => setOpenDate(null)} size="md" tone="info"
        footer={open && pendingIds(open).length > 0 && (
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => decide(open.date, 'rejected', pendingIds(open))}>Reject waiting</button>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => decide(open.date, 'approved', pendingIds(open))}>Approve {pendingIds(open).length} waiting</button>
          </>
        )}>
        {open && (
          <div className="space-y-3">
            <p className="text-xs text-tertiary-500">Approving gives each person one Comp Off day for {open.date.slice(0, 4)}. A decision can be changed later; rejecting an approved one takes the day back.</p>
            <ul className="divide-y divide-tertiary-100 rounded-lg border border-tertiary-200">
              {open.employees.map((e) => (
                <li key={e.org_membership_id} className="flex items-center justify-between gap-3 px-3 py-2" data-testid="weekend-holiday-employee">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-tertiary-900">{e.name}</p>
                    <p className="text-[11px] text-tertiary-400">{e.department || 'No department'}{e.decided_at ? ` · decided ${new Date(e.decided_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusPill status={e.status} />
                    {e.status !== 'approved' && <button type="button" className="text-xs font-medium text-primary-700 hover:underline disabled:opacity-50" disabled={busy} onClick={() => decide(open.date, 'approved', [e.org_membership_id])}>Approve</button>}
                    {e.status !== 'rejected' && <button type="button" className="text-xs font-medium text-tertiary-500 hover:underline disabled:opacity-50" disabled={busy} onClick={() => decide(open.date, 'rejected', [e.org_membership_id])}>Reject</button>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Drawer>
    </section>
  );
}
