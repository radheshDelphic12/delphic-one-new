import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';

// Leave > Balances > Year-end: for every employee and paid leave type, what happens to the days left unused when the year ends -
// carried into the next year's balance, paid in salary (a salary addition in the month chosen here), or neither (they lapse).
// Nothing happens by itself: admin decides, here, and can change a decision later.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const num = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const keyOf = (membershipId, typeId) => `${membershipId}|${typeId}`;
const field = 'w-20 rounded-lg border border-tertiary-200 px-2 py-1 text-right text-sm tabular-nums focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

export default function LeaveYearEndDrawer({ open, onClose, onSaved, initialYear }) {
  const { pushError, pushInfo } = useAlerts();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(initialYear || thisYear);
  const [view, setView] = useState(null);
  const [edits, setEdits] = useState({}); // key -> { carry, pay, amount } as typed (strings)
  const [pay, setPay] = useState({ month: 1, year: thisYear + 1 });
  const [bulk, setBulk] = useState({ mode: 'carry', limit: '', rest: 'lapse' });
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await apiClient.get('/leave/year-end', { params: { year } });
      setView(data.data);
      setEdits({});
      setPay({ month: data.data.pay_month, year: data.data.pay_year });
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not load the year-end figures'));
    } finally { setLoading(false); }
  }, [year, pushError]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const rows = useMemo(() => {
    if (!view) return [];
    const needle = search.trim().toLowerCase();
    return view.employees
      .filter((e) => !needle || e.name.toLowerCase().includes(needle))
      .flatMap((e) => e.items.map((i, idx) => ({ e, i, first: idx === 0 })));
  }, [view, search]);

  const current = (e, i) => {
    const ed = edits[keyOf(e.org_membership_id, i.leave_type_id)];
    const carry = ed && ed.carry !== undefined ? ed.carry : String(i.carry_days || '');
    const payDays = ed && ed.pay !== undefined ? ed.pay : String(i.pay_days || '');
    const amount = ed && ed.amount !== undefined ? ed.amount : i.pay_amount && !ed ? String(i.pay_amount) : '';
    return { carry, pay: payDays, amount };
  };
  const setEdit = (e, i, patch) => setEdits((cur) => {
    const k = keyOf(e.org_membership_id, i.leave_type_id);
    const base = cur[k] || {};
    const next = { ...base, ...patch };
    // changing the days works the amount out again (unless a typed amount is kept)
    if (patch.pay !== undefined && patch.amount === undefined && !base.amountTyped) next.amount = undefined;
    return { ...cur, [k]: next };
  });
  const autoAmount = (e, days) => (e.daily_rate && Number(days) > 0 ? Math.round(Number(days) * e.daily_rate * 100) / 100 : 0);

  // fill the undecided rows by the rule chosen above (decided rows are left as they are)
  function fill() {
    const next = { ...edits };
    for (const e of view.employees) {
      for (const i of e.items) {
        if (i.decided) continue;
        const unused = i.unused;
        const limit = bulk.limit === '' ? null : Math.max(0, Number(bulk.limit));
        let carry = 0; let payDays = 0;
        if (bulk.mode === 'carry') {
          carry = limit === null ? unused : Math.min(unused, limit);
          if (bulk.rest === 'pay') payDays = unused - carry;
        } else if (bulk.mode === 'pay') {
          payDays = limit === null ? unused : Math.min(unused, limit);
          if (bulk.rest === 'carry') carry = unused - payDays;
        }
        next[keyOf(e.org_membership_id, i.leave_type_id)] = { carry: String(carry || ''), pay: String(payDays || ''), amount: undefined, touched: true };
      }
    }
    setEdits(next);
  }

  const touched = Object.entries(edits).filter(([, v]) => v.touched || v.carry !== undefined || v.pay !== undefined || v.amount !== undefined);

  async function save() {
    const byKey = new Map(view.employees.flatMap((e) => e.items.map((i) => [keyOf(e.org_membership_id, i.leave_type_id), { e, i }])));
    const decisions = touched.map(([k]) => {
      const { e, i } = byKey.get(k);
      const c = current(e, i);
      const typed = edits[k]?.amount;
      return {
        org_membership_id: e.org_membership_id, leave_type_id: i.leave_type_id,
        carry_days: Number(c.carry) || 0, pay_days: Number(c.pay) || 0,
        ...(Number(c.pay) > 0 && typed !== undefined && typed !== '' ? { pay_amount: Number(typed) } : {}),
      };
    });
    if (!decisions.length) return;
    setSaving(true);
    try {
      const { data } = await apiClient.put('/leave/year-end', { year, pay_month: pay.month, pay_year: pay.year, decisions });
      pushInfo(`Saved ${data.data.saved} decision${data.data.saved === 1 ? '' : 's'}`);
      setView(data.data.view);
      setEdits({});
      onSaved?.();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the decisions'), 'Not saved');
    } finally { setSaving(false); }
  }

  const s = view?.summary;
  return (
    <Drawer open={open} onClose={onClose} title={`Year-end ${year}: unused leave`} size="xl">
      <div className="space-y-4 text-sm" data-testid="leave-year-end">
        <p className="text-xs text-tertiary-500">
          For every person and paid leave type: carry the unused days into {year + 1}, pay them in salary, or let them lapse. Carry plus pay can be any mix up to the unused days; what is left lapses.
          Pay in salary adds the amount to the payroll month chosen below (the amount is days × the person&apos;s monthly CTC ÷ 30, and can be typed). Nothing happens until you save, and a saved decision can be changed.
          {view && !view.year_over && <span className="mt-1 block font-medium text-amber-700">{year} is not over yet: the unused days are as of {view.as_of}. Leave taken after you save is not taken off a decision, so check again after the year ends.</span>}
        </p>

        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3">
          <label className="text-xs font-medium text-tertiary-600">Year
            <select className="mt-1 block rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
              {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-tertiary-600">Pay in the salary of
            <span className="mt-1 flex gap-1">
              <select className="rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={pay.month} onChange={(e) => setPay((p) => ({ ...p, month: Number(e.target.value) }))} aria-label="Salary month">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
              <select className="rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={pay.year} onChange={(e) => setPay((p) => ({ ...p, year: Number(e.target.value) }))} aria-label="Salary year">{[year, year + 1, year + 2].map((y) => <option key={y} value={y}>{y}</option>)}</select>
            </span>
          </label>
          <label className="text-xs font-medium text-tertiary-600">Search
            <input className="mt-1 block w-40 rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" placeholder="Employee" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-tertiary-100 p-3" data-testid="year-end-bulk">
          <span className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">Fill the undecided rows</span>
          <label className="text-xs font-medium text-tertiary-600">Unused days
            <select className="mt-1 block rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={bulk.mode} onChange={(e) => setBulk((b) => ({ ...b, mode: e.target.value }))} aria-label="What to do with unused days">
              <option value="carry">Carry forward</option>
              <option value="pay">Pay in salary</option>
              <option value="lapse">Let lapse</option>
            </select>
          </label>
          {bulk.mode !== 'lapse' && (
            <>
              <label className="text-xs font-medium text-tertiary-600">At most (days per type)
                <input type="number" min="0" step="0.5" className="mt-1 block w-24 rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" placeholder="no limit" value={bulk.limit} onChange={(e) => setBulk((b) => ({ ...b, limit: e.target.value }))} aria-label="At most days" />
              </label>
              <label className="text-xs font-medium text-tertiary-600">The rest
                <select className="mt-1 block rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm" value={bulk.rest} onChange={(e) => setBulk((b) => ({ ...b, rest: e.target.value }))} aria-label="What happens to the rest">
                  <option value="lapse">Lapses</option>
                  <option value={bulk.mode === 'carry' ? 'pay' : 'carry'}>{bulk.mode === 'carry' ? 'Paid in salary' : 'Carried forward'}</option>
                </select>
              </label>
            </>
          )}
          <button type="button" className="btn-secondary" onClick={fill} disabled={!view || loading}>Fill</button>
          <span className="text-xs text-tertiary-400">Only fills the table; you still press Save.</span>
        </div>

        {s && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-tertiary-100 px-3 py-1">Unused: <b>{num(s.unused_days)}</b> days</span>
            <span className="rounded-full bg-tertiary-100 px-3 py-1">Decided: <b>{s.decided_rows}</b> of {s.rows}</span>
            <span className="rounded-full bg-primary-50 px-3 py-1 text-primary-800">Carried forward: <b>{num(s.carry_days)}</b> days</span>
            <span className="rounded-full bg-primary-50 px-3 py-1 text-primary-800">Paid in salary: <b>{num(s.pay_days)}</b> days · {money(s.pay_amount)}</span>
          </div>
        )}

        {loading && !view ? <p className="text-tertiary-500">Loading…</p> : !view || rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-tertiary-200 px-4 py-8 text-center text-tertiary-500">{search ? 'No one matches that search.' : `No one has unused paid leave left in ${year}.`}</p>
        ) : (
          <div className="max-h-[52vh] overflow-auto rounded-xl border border-tertiary-100">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-tertiary-50 text-xs uppercase text-tertiary-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Employee</th>
                  <th className="px-3 py-2 font-medium">Leave</th>
                  <th className="px-3 py-2 text-right font-medium">Unused</th>
                  <th className="px-3 py-2 text-right font-medium">Carry forward</th>
                  <th className="px-3 py-2 text-right font-medium">Pay in salary</th>
                  <th className="px-3 py-2 text-right font-medium">Amount (₹)</th>
                  <th className="px-3 py-2 text-right font-medium">Lapses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tertiary-100">
                {rows.map(({ e, i, first }) => {
                  const c = current(e, i);
                  const over = (Number(c.carry) || 0) + (Number(c.pay) || 0) > i.unused + 1e-9;
                  const lapse = Math.max(i.unused - (Number(c.carry) || 0) - (Number(c.pay) || 0), 0);
                  const shownAmount = c.amount !== '' && c.amount !== undefined ? c.amount : String(autoAmount(e, c.pay) || '');
                  const k = keyOf(e.org_membership_id, i.leave_type_id);
                  return (
                    <tr key={k} className={first ? 'border-t-2 border-tertiary-100' : ''}>
                      <td className="px-3 py-1.5 align-top">{first && <><p className="font-medium text-tertiary-900">{e.name}</p><p className="text-[11px] text-tertiary-400">{e.daily_rate ? `${money(e.daily_rate)} a day` : 'no salary structure'}</p></>}</td>
                      <td className="px-3 py-1.5">{i.leave_type}{i.decided && !edits[k] && <span className="ml-1.5 rounded-full bg-green-50 px-1.5 py-0.5 text-[10px] font-medium text-green-700">decided{i.in_payroll ? ' · in payroll' : ''}</span>}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{num(i.unused)}</td>
                      <td className="px-3 py-1.5 text-right"><input type="number" min="0" max={i.unused} step="0.5" className={`${field} ${over ? 'border-danger-400' : ''}`} value={c.carry} onChange={(ev) => setEdit(e, i, { carry: ev.target.value, touched: true })} aria-label={`Carry forward: ${e.name}, ${i.leave_type}`} /></td>
                      <td className="px-3 py-1.5 text-right"><input type="number" min="0" max={i.unused} step="0.5" className={`${field} ${over ? 'border-danger-400' : ''}`} value={c.pay} onChange={(ev) => setEdit(e, i, { pay: ev.target.value, touched: true })} aria-label={`Pay in salary: ${e.name}, ${i.leave_type}`} /></td>
                      <td className="px-3 py-1.5 text-right"><input type="number" min="0" step="0.01" className={`${field} w-28`} disabled={!(Number(c.pay) > 0)} value={Number(c.pay) > 0 ? shownAmount : ''} onChange={(ev) => setEdits((cur) => ({ ...cur, [k]: { ...(cur[k] || {}), amount: ev.target.value, amountTyped: true, touched: true } }))} placeholder={e.daily_rate ? '' : 'type it'} aria-label={`Amount: ${e.name}, ${i.leave_type}`} /></td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${over ? 'font-semibold text-danger-600' : 'text-tertiary-500'}`}>{over ? 'too many' : num(lapse)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-tertiary-500"><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />{touched.length ? `${touched.length} row${touched.length === 1 ? '' : 's'} changed, not saved yet` : 'No changes'}</span>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
            <button type="button" className="btn-primary" disabled={saving || !touched.length} onClick={save} data-testid="year-end-save">{saving ? 'Saving…' : 'Save decisions'}</button>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
