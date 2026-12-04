import { useEffect, useMemo, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';

const num = (n) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(1));
const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const range = (e) => (e.to_date && e.to_date !== e.date ? `${fmt(e.date)} – ${fmt(e.to_date)}` : fmt(e.date));

const KIND_LABEL = { allotted: 'Allotted', adjusted: 'Allotment changed', credited: 'Credited', taken: 'Leave' };
const STATUS_TONE = { approved: 'text-tertiary-700', pending: 'text-amber-700', rejected: 'text-tertiary-400 line-through', cancelled: 'text-tertiary-400 line-through' };

/**
 * One employee's leave history for a year, in a right-side panel: the balance of each type, then every allotment, change,
 * comp off credit and leave (newest first) with the running balance. `membershipId` null = the signed-in employee's own.
 */
export default function LeaveHistoryDrawer({ open, membershipId = null, name = '', onClose }) {
  const { pushError } = useAlerts();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const url = membershipId ? `/leave/balances/${membershipId}/history` : '/leave/balances/history/me';
    apiClient.get(url, { params: { year } })
      .then(({ data: body }) => setData(body.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the leave history'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }, [open, membershipId, year, pushError]);

  useEffect(() => { if (!open) { setTypeFilter(''); setYear(thisYear); } }, [open, thisYear]);

  const entries = useMemo(() => (data?.entries || []).filter((e) => !typeFilter || e.leave_type_id === typeFilter), [data, typeFilter]);
  const balances = (data?.balances || []).filter((b) => !b.unlimited || b.used > 0);
  const emp = data?.employee;

  return (
    <Drawer open={open} title={`Leave history${name || emp?.name ? ` — ${name || emp.name}` : ''}`} onClose={onClose} size="lg" tone="info">
      <div className="space-y-5" data-testid="leave-history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {emp ? (
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-tertiary-500">
              <div><dt className="inline">Joined </dt><dd className="inline font-medium text-tertiary-800">{fmt(emp.joined_at)}</dd></div>
              {emp.appointment_date && emp.appointment_date !== emp.joined_at && <div><dt className="inline">Appointed </dt><dd className="inline font-medium text-tertiary-800">{fmt(emp.appointment_date)}</dd></div>}
              <div><dt className="inline">Probation </dt><dd className="inline font-medium text-tertiary-800">{emp.probation_end_date ? `until ${fmt(emp.probation_end_date)}` : 'none'}</dd></div>
            </dl>
          ) : <span />}
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" className="h-9 rounded-lg border border-tertiary-200 px-2 text-sm">
            {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>

        {balances.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-3">
            {balances.map((b) => (
              <button
                key={b.leave_type_id}
                type="button"
                onClick={() => setTypeFilter((cur) => (cur === b.leave_type_id ? '' : b.leave_type_id))}
                className={`rounded-lg border px-3 py-2 text-left transition ${typeFilter === b.leave_type_id ? 'border-primary-400 bg-primary-50/40' : 'border-tertiary-200 hover:border-tertiary-300'}`}
              >
                <p className="text-xs text-tertiary-500">{b.leave_type_name}</p>
                {b.unlimited ? (
                  <p className="text-sm font-semibold text-tertiary-900">{num(b.used)} <span className="text-xs font-normal text-tertiary-500">days taken</span></p>
                ) : (
                  <p className="text-sm font-semibold text-tertiary-900">{num(b.remaining)} <span className="text-xs font-normal text-tertiary-500">of {num(b.allocated)} left</span></p>
                )}
                {(b.upcoming > 0 || b.pending > 0) && <p className="text-[11px] text-tertiary-500">{b.upcoming > 0 ? `${num(b.upcoming)} booked ahead` : ''}{b.upcoming > 0 && b.pending > 0 ? ' · ' : ''}{b.pending > 0 ? `${num(b.pending)} waiting` : ''}</p>}
              </button>
            ))}
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">History {typeFilter ? `· ${balances.find((b) => b.leave_type_id === typeFilter)?.leave_type_name || ''}` : ''}</h4>
            {typeFilter && <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setTypeFilter('')}>Show all types</button>}
          </div>
          {loading && !data ? (
            <p className="text-sm text-tertiary-500">Loading…</p>
          ) : entries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-tertiary-200 px-3 py-6 text-center text-sm text-tertiary-500">Nothing recorded for {year}.</p>
          ) : (
            <div className="overflow-hidden rounded-lg border border-tertiary-200">
              <table className="min-w-full text-sm">
                <thead className="bg-tertiary-50 text-left text-xs text-tertiary-500">
                  <tr><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Leave type</th><th className="px-3 py-2 font-medium">What happened</th><th className="px-3 py-2 text-right font-medium">Days</th><th className="px-3 py-2 text-right font-medium">Balance</th></tr>
                </thead>
                <tbody className="divide-y divide-tertiary-100">
                  {entries.map((e, i) => (
                    <tr key={`${e.kind}-${e.date}-${i}`} data-testid="leave-history-row" className={e.counts ? '' : 'bg-tertiary-50/40'}>
                      <td className="whitespace-nowrap px-3 py-2 align-top text-tertiary-700">{range(e)}</td>
                      <td className="px-3 py-2 align-top text-tertiary-700">{e.leave_type}</td>
                      <td className="px-3 py-2 align-top">
                        <p className={e.kind === 'taken' ? STATUS_TONE[e.status] || 'text-tertiary-700' : 'text-tertiary-800'}><span className="font-medium">{KIND_LABEL[e.kind]}</span> · {e.text}</p>
                        <p className="text-[11px] text-tertiary-400">
                          {e.kind === 'taken' && `Applied ${fmt(e.applied_on)}${e.decided_on ? ` · ${e.status === 'approved' ? 'approved' : e.status} ${fmt(e.decided_on)}` : ''}${e.by ? ` by ${e.by}` : ''}`}
                          {e.kind === 'adjusted' && `${e.by ? `By ${e.by}` : ''}${e.note ? ` · ${e.note}` : ''}`}
                          {e.kind === 'taken' && e.decision_reason ? ` · ${e.decision_reason}` : ''}
                        </p>
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2 text-right align-top tabular-nums ${!e.counts ? 'text-tertiary-400' : e.days < 0 ? 'text-tertiary-900' : 'text-green-700'}`}>{e.days > 0 ? `+${num(e.days)}` : num(e.days)}</td>
                      <td className="px-3 py-2 text-right align-top tabular-nums text-tertiary-500">{e.balance_after === null ? '—' : num(e.balance_after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] text-tertiary-400">Only approved leave changes the balance; leave waiting for approval, rejected or cancelled is listed for the record. Unpaid leave has no balance.</p>
        </div>
      </div>
    </Drawer>
  );
}
