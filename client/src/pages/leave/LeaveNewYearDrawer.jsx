import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';

// Leave > Balances > New year: add the yearly leave balance of a new year in one step - the days per paid leave type, for every active
// employee. Someone who joined during the year gets the joiner rule of the balances (pro-rata) unless that is switched off; a balance admin
// already set by hand for that year stays unless "replace" is ticked. Days carried forward from the year before are added on top by themselves.

const field = 'w-24 rounded-lg border border-tertiary-200 px-2 py-1.5 text-right text-sm tabular-nums focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

export default function LeaveNewYearDrawer({ open, onClose, onDone, types }) {
  const { pushError, pushInfo } = useAlerts();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear + 1);
  const [days, setDays] = useState({});
  const [proRata, setProRata] = useState(true);
  const [overwrite, setOverwrite] = useState(false);
  const [setQuota, setSetQuota] = useState(false);
  const [busy, setBusy] = useState(false);

  // paid leave types that have a balance (not Unpaid, not Comp Off, not switched off)
  const eligible = (types || []).filter((t) => t.paid && t.counts_in_balance && String(t.name).trim().toLowerCase() !== 'comp off');

  useEffect(() => {
    if (!open) return;
    setYear(thisYear + 1);
    setDays(Object.fromEntries(eligible.map((t) => [t.id, t.annual_quota !== null && t.annual_quota !== undefined ? String(t.annual_quota) : ''])));
    setProRata(true); setOverwrite(false); setSetQuota(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = eligible.filter((t) => days[t.id] !== '' && days[t.id] !== undefined).map((t) => ({ leave_type_id: t.id, days: Number(days[t.id]) }));
  const invalid = chosen.some((c) => !(c.days >= 0) || Math.abs(c.days * 2 - Math.round(c.days * 2)) > 1e-9);

  async function apply() {
    setBusy(true);
    try {
      const body = { year, types: chosen, pro_rata: proRata, overwrite, set_quota: setQuota };
      const { data: dry } = await apiClient.post('/leave/new-year', { ...body, dry_run: true });
      const d = dry.data;
      if (d.balances_to_set === 0) { pushInfo(`Nothing to add: all ${d.skipped_already_set} balances for ${year} are already set.`); return; }
      const ok = await confirmAction(`Add the ${year} leave balance? ${d.balances_to_set} balance${d.balances_to_set === 1 ? '' : 's'} will be set for ${d.employees} employee${d.employees === 1 ? '' : 's'}${d.skipped_already_set ? `; ${d.skipped_already_set} already set by hand stay as they are` : ''}. Each one is written to the person's leave history.`);
      if (!ok) return;
      const { data } = await apiClient.post('/leave/new-year', body);
      pushInfo(`${year} leave balance added: ${data.data.set} set`);
      onDone?.(year);
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not add the balances'), 'Not saved');
    } finally { setBusy(false); }
  }

  return (
    <Drawer open={open} onClose={onClose} title="Add the yearly leave balance" size="md">
      <div className="space-y-4 text-sm" data-testid="leave-new-year">
        <p className="text-xs text-tertiary-500">Set each person&apos;s leave for a new year in one step. Days carried forward from the year before are added on top by themselves. Each balance can still be changed for one person later (Edit on the balances list).</p>
        <label className="block text-xs font-medium text-tertiary-600">Year
          <select className="mt-1 block rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
            {[thisYear + 1, thisYear, thisYear - 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <div className="overflow-hidden rounded-xl border border-tertiary-100">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-tertiary-50 text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2 font-medium">Leave type</th><th className="px-3 py-2 text-right font-medium">Days for the year</th></tr></thead>
            <tbody className="divide-y divide-tertiary-100">
              {eligible.map((t) => (
                <tr key={t.id}>
                  <td className="px-3 py-2 font-medium text-tertiary-900">{t.name}<span className="ml-2 text-xs font-normal text-tertiary-400">now {t.annual_quota ?? 'no'} a year</span></td>
                  <td className="px-3 py-2 text-right"><input type="number" min="0" max="366" step="0.5" className={field} value={days[t.id] ?? ''} onChange={(e) => setDays((cur) => ({ ...cur, [t.id]: e.target.value }))} placeholder="skip" aria-label={`${t.name} days`} /></td>
                </tr>
              ))}
              {eligible.length === 0 && <tr><td colSpan={2} className="px-3 py-6 text-center text-tertiary-500">No paid leave type with a yearly balance.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 rounded-xl border border-tertiary-100 p-3">
          <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-0.5" checked={proRata} onChange={(e) => setProRata(e.target.checked)} /><span><span className="font-medium text-tertiary-800">New joiners pro-rata</span><span className="block text-xs text-tertiary-500">Someone who joined during {year} gets the joiner rule (one leave for every month left, shared by the types) instead of the full days. Off: everyone gets the full days.</span></span></label>
          <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-0.5" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /><span><span className="font-medium text-tertiary-800">Replace balances already set by hand</span><span className="block text-xs text-tertiary-500">Off (usual): anyone whose {year} balance was already set keeps it.</span></span></label>
          <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-0.5" checked={setQuota} onChange={(e) => setSetQuota(e.target.checked)} /><span><span className="font-medium text-tertiary-800">Also make these days the yearly quota of each type</span><span className="block text-xs text-tertiary-500">So later years start from the same days (Leave types).</span></span></label>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={busy || chosen.length === 0 || invalid} onClick={apply} data-testid="new-year-apply">{busy ? 'Working…' : `Add ${year} balances`}</button>
        </div>
        {invalid && <p className="text-xs text-danger-600">Days go in halves (for example 12 or 7.5).</p>}
      </div>
    </Drawer>
  );
}
