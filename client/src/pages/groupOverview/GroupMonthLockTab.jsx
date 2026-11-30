import { useCallback, useEffect, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { promptAction } from '../../lib/confirmAction.js';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const lastMonth = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

/**
 * Group Dashboard > Month lock. Locking a month freezes it and every month before it: attendance, timesheets and OT, leave and
 * balances, payroll and salary, reimbursements, group charges, invoices, vendor bills and payments, Book Keeping and the ledgers
 * of every company. Nothing can be added, changed or deleted there until the month is unlocked here.
 */
export default function GroupMonthLockTab() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ month: lastMonth(), org_id: '', reason: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => apiClient.get('/month-locks').then(({ data: res }) => setData(res.data)).catch((err) => {
    setData({ locks: [], companies: [] });
    pushError(apiErrorMessage(err, 'Could not load the month locks'), 'Load failed');
  }), [pushError]);
  useEffect(() => { load(); }, [load]);

  async function lock(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiClient.post('/month-locks', { month: form.month, org_id: form.org_id || null, reason: form.reason.trim() || undefined });
      pushSuccess('Month locked');
      setForm((f) => ({ ...f, reason: '' }));
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not lock the month'), 'Not locked');
    } finally {
      setBusy(false);
    }
  }

  async function unlock(row) {
    const reason = await promptAction(`Unlock ${row.label} (${row.company})? Changes in that month will be possible again. Reason:`, '');
    if (reason === null) return;
    try {
      await apiClient.delete(`/month-locks/${row.id}`, { data: { reason: reason.trim() || undefined } });
      pushSuccess('Month unlocked');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not unlock the month'), 'Not unlocked');
    }
  }

  const input = 'rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm';
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-tertiary-100 bg-white p-4">
        <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-tertiary-900"><Lock className="h-4 w-4" />Month lock</h2>
        <p className="mt-1 text-sm text-tertiary-600">
          A locked month, and every month before it, cannot be changed by anyone: attendance, timesheets and OT, leaves and leave balances,
          salary and payroll, reimbursement requests, group charges, sales, purchases, vendor bills and payments, expenses, Book Keeping and
          the ledgers of every company. Nothing can be added, edited or deleted there until you unlock it. Payments and follow-ups on old
          invoices can still be recorded.
        </p>
        <form onSubmit={lock} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium text-tertiary-500">Month
            <input type="month" required max={thisMonth()} value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} className={`mt-1 block ${input}`} data-testid="lock-month" />
          </label>
          <label className="text-xs font-medium text-tertiary-500">Company
            <select value={form.org_id} onChange={(e) => setForm({ ...form, org_id: e.target.value })} className={`mt-1 block ${input}`} data-testid="lock-company">
              <option value="">All companies</option>
              {(data?.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="min-w-[14rem] flex-1 text-xs font-medium text-tertiary-500">Note (optional)
            <input value={form.reason} maxLength={300} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={`mt-1 block w-full ${input}`} placeholder="e.g. November books closed" />
          </label>
          <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={busy || !form.month} data-testid="lock-submit"><Lock className="h-4 w-4" />{busy ? 'Locking...' : 'Lock month'}</button>
        </form>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500">
            <tr><th className="px-3 py-2">Month</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Locks</th><th className="px-3 py-2">Locked by</th><th className="px-3 py-2">Note</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody>
            {data === null && <tr><td colSpan={6} className="px-3 py-4 text-tertiary-500">Loading...</td></tr>}
            {data && !data.locks.length && <tr><td colSpan={6} className="px-3 py-4 text-tertiary-500">No month is locked yet.</td></tr>}
            {(data?.locks || []).map((r) => (
              <tr key={r.id} className="border-t border-tertiary-100" data-testid="lock-row">
                <td className="px-3 py-2 font-medium text-tertiary-900">{r.label}</td>
                <td className="px-3 py-2">{r.company}</td>
                <td className="px-3 py-2 text-xs text-tertiary-600">{r.label} and every month before it</td>
                <td className="px-3 py-2 text-xs">{r.locked_by?.name || '-'}<span className="block text-tertiary-400">{String(r.locked_at).slice(0, 10)}</span></td>
                <td className="px-3 py-2 text-xs text-tertiary-600">{r.reason || '-'}</td>
                <td className="px-3 py-2 text-right"><button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => unlock(r)}><Unlock className="h-3.5 w-3.5" />Unlock</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
