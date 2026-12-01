import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, LockOpen, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { isAdminUser } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { money } from '../../lib/format.js';
import { confirmAction, promptAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';
import KpiCard from '../../components/ui/KpiCard.jsx';
import Pill from '../../components/ui/Pill.jsx';

const pad = (n) => String(n).padStart(2, '0');
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const monthTitle = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const fyNow = () => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; };
const PERIODS = [['month', 'Month'], ['week', 'Week'], ['quarter', 'Quarter'], ['year', 'Financial year']];
const PERIOD_LABEL = { week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year' };
const amt = (v) => money(v || 0);

function mondayOf(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86400000).toISOString().slice(0, 10);
}

/** The start date the server expects for each period: Monday / the 1st / an FY quarter start / 1 April. */
function EntryForm({ onSubmit, onCancel, saving }) {
  const [period, setPeriod] = useState('month');
  const [month, setMonth] = useState(thisMonth());
  const [week, setWeek] = useState(mondayOf(new Date().toISOString().slice(0, 10)));
  const [fy, setFy] = useState(fyNow());
  const [quarter, setQuarter] = useState(1);
  const [v, setV] = useState({ revenue: '', expense: '', category: '', notes: '' });
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  const start = period === 'month' ? `${month}-01` : period === 'week' ? mondayOf(week)
    : period === 'year' ? `${fy}-04-01` : (() => { const m = [4, 7, 10, 1][quarter - 1]; return `${m === 1 ? fy + 1 : fy}-${pad(m)}-01`; })();
  const field = 'mt-1 block w-full rounded-lg border px-3 py-2 text-sm';
  const years = Array.from({ length: 8 }, (_, i) => fyNow() - 5 + i);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit({ period, period_start: start, revenue: v.revenue, expense: v.expense, category: v.category, notes: v.notes }); }} className="space-y-3">
      <p className="text-sm text-tertiary-600">Enter what the company earned and spent for one period. A week, quarter or year is spread over its months; quarters and years follow the financial year (April - March).</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-tertiary-600">Period<select className={field} value={period} onChange={(e) => setPeriod(e.target.value)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {period === 'month' && <label className="text-xs font-medium text-tertiary-600">Month<input type="month" className={field} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} required /></label>}
        {period === 'week' && <label className="text-xs font-medium text-tertiary-600">Week of<input type="date" className={field} value={week} onChange={(e) => e.target.value && setWeek(e.target.value)} required /><span className="mt-0.5 block text-[11px] text-tertiary-400">Week from Monday {mondayOf(week)}</span></label>}
        {(period === 'quarter' || period === 'year') && (
          <label className="text-xs font-medium text-tertiary-600">Financial year<select className={field} value={fy} onChange={(e) => setFy(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>FY{y}-{String(y + 1).slice(2)}</option>)}</select></label>
        )}
        {period === 'quarter' && <label className="text-xs font-medium text-tertiary-600">Quarter<select className={field} value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>{['Q1 (Apr-Jun)', 'Q2 (Jul-Sep)', 'Q3 (Oct-Dec)', 'Q4 (Jan-Mar)'].map((l, i) => <option key={l} value={i + 1}>{l}</option>)}</select></label>}
        <label className="text-xs font-medium text-tertiary-600">Revenue<input type="number" min="0" step="0.01" className={field} value={v.revenue} onChange={set('revenue')} placeholder="0" /></label>
        <label className="text-xs font-medium text-tertiary-600">Expenses<input type="number" min="0" step="0.01" className={field} value={v.expense} onChange={set('expense')} placeholder="0" /></label>
        <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Category (optional)<input className={field} value={v.category} onChange={set('category')} maxLength={120} placeholder="e.g. Sales, Salaries, Rent" /></label>
        <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Notes<textarea className={field} rows={2} value={v.notes} onChange={set('notes')} maxLength={1000} /></label>
      </div>
      {v.revenue !== '' && v.expense !== '' && <p className="text-xs text-tertiary-500">Profit for this period: <b>{amt(Number(v.revenue) - Number(v.expense))}</b></p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving || (v.revenue === '' && v.expense === '')}>{saving ? 'Saving...' : 'Save figures'}</button>
      </div>
    </form>
  );
}

/** Company P&L (portfolio workspace): the company's revenue, expenses and profit by month / quarter / year, month locks and our share. */
export default function PortfolioPnlPage() {
  const { user } = useAuth();
  const admin = isAdminUser(user);
  const { pushError, pushSuccess } = useAlerts();
  const [to, setTo] = useState(thisMonth());
  const [from, setFrom] = useState(addMonths(thisMonth(), -11));
  const [granularity, setGranularity] = useState('month');
  const [data, setData] = useState(null);
  const [entries, setEntries] = useState([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const params = { from, to, granularity };
      const [s, e] = await Promise.all([apiClient.get('/portfolio/summary', { params }), apiClient.get('/portfolio/entries', { params: { from, to } })]);
      setData(s.data.data);
      setEntries(e.data.data);
    } catch (err) { pushError(apiErrorMessage(err, 'Could not load the figures'), 'Load failed'); }
  }, [from, to, granularity, pushError]);
  useEffect(() => { load(); }, [load]);

  async function save(body) {
    setSaving(true);
    try { await apiClient.post('/portfolio/entries', body); setOpen(false); pushSuccess('Figures saved'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); } finally { setSaving(false); }
  }
  async function lockMonth(month) {
    if (!await confirmAction(`Lock ${monthTitle(month)}? Its figures become final, count in the group and can no longer be changed.`)) return;
    try { await apiClient.post(`/portfolio/locks/${month}`); pushSuccess(`${monthTitle(month)} locked`); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not lock'), 'Not locked'); }
  }
  async function unlockMonth(month) {
    const reason = await promptAction(`Reason for unlocking ${monthTitle(month)}:`);
    if (!reason || !reason.trim()) return;
    try { await apiClient.post(`/portfolio/locks/${month}/unlock`, { reason: reason.trim() }); pushSuccess(`${monthTitle(month)} unlocked`); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not unlock'), 'Not unlocked'); }
  }
  async function removeEntry(e) {
    if (!await confirmAction(`Delete this ${e.kind} of ${amt(e.amount)}?`)) return;
    try { await apiClient.delete(`/portfolio/entries/${e.id}`); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not delete'), 'Not deleted'); }
  }

  const st = data?.stake;
  const t = data?.totals;
  const rows = useMemo(() => (data?.rows || []).slice().reverse(), [data]);
  const sharePct = st?.share_pct || 0;
  return (
    <div className="space-y-5" data-testid="portfolio-pnl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-xl font-semibold text-tertiary-900">Company P&amp;L</h1>
          <p className="text-sm text-tertiary-500">{user?.active_org?.name}: revenue, expenses and profit by period. Locked months count in the group figures.</p>
        </div>
        {admin && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add figures</button>}
      </div>

      {st && (
        <div className="rounded-2xl border border-primary-100 bg-primary-50/40 px-4 py-3 text-sm text-tertiary-700" data-testid="portfolio-stake">
          <b>{st.holder?.name || 'The group'}</b> holds <b>{st.stake_pct != null ? `${st.stake_pct}%` : '-'}</b>
          {st.stage === 'discussion' || st.stage === 'committed' ? <> (under discussion: {st.proposed_stake_pct != null ? `${st.proposed_stake_pct}% proposed` : 'no stake yet'}, nothing counts as ours yet)</> : null}
          {st.stage === 'exited' || st.stage === 'dropped' ? <> ({st.stage}: nothing counts as ours any more)</> : null}
          {' · '}invested {amt(st.invested)} · stake now worth {amt(st.current_value)}
          {st.expected_yearly_return != null && <> · expected return {amt(st.expected_yearly_return)} a year ({st.expected_return_pct}%)</>}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-tertiary-600">From<input type="month" className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-tertiary-600">To<input type="month" className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="View">
          {[['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={granularity === k} onClick={() => setGranularity(k)} className={`rounded-md px-2.5 py-1 text-xs font-medium ${granularity === k ? 'bg-primary-600 text-white' : 'text-tertiary-600'}`}>{l}</button>
          ))}
        </div>
      </div>

      {t && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <KpiCard label="Revenue" value={amt(t.revenue)} theme="blue" />
          <KpiCard label="Expenses" value={amt(t.expenses)} theme="orange" />
          <KpiCard label="Profit" value={amt(t.profit)} theme={t.profit < 0 ? 'red' : 'green'} hint={`${t.locked_months} of ${t.months} months locked`} />
          <KpiCard label={`Our share of profit (${sharePct}%)`} value={amt(t.our_profit)} theme="purple" hint={`locked: ${amt(t.our_locked_profit)} · our revenue ${amt(t.our_revenue)}`} />
        </div>
      )}

      <section className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="bg-tertiary-50 text-left text-xs text-tertiary-500">
            <tr><th className="px-3 py-2 font-medium">{granularity === 'month' ? 'Month' : granularity === 'quarter' ? 'Quarter' : 'Year'}</th><th className="px-3 py-2 text-right font-medium">Revenue</th><th className="px-3 py-2 text-right font-medium">Expenses</th><th className="px-3 py-2 text-right font-medium">Profit</th><th className="px-3 py-2 text-right font-medium">Our revenue</th><th className="px-3 py-2 text-right font-medium">Our profit</th><th className="px-3 py-2 font-medium">Status</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const key = r.month || r.key;
              return (
                <tr key={key} className="border-t" data-testid="portfolio-row">
                  <td className="px-3 py-2 font-medium text-tertiary-800">{r.month ? monthTitle(r.month) : r.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{amt(r.revenue)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{amt(r.expenses)}</td>
                  <td className={`px-3 py-2 text-right font-semibold tabular-nums ${r.profit < 0 ? 'text-danger-600' : ''}`}>{amt(r.profit)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-tertiary-600">{amt(r.our_revenue)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-tertiary-600">{amt(r.our_profit)}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <Pill tone={r.locked ? 'green' : 'gray'}>{r.locked ? 'Locked' : 'Open'}</Pill>
                      {admin && r.month && !r.locked && r.month <= thisMonth() && <button type="button" className="inline-flex items-center gap-1 text-xs text-primary-700 hover:underline" onClick={() => lockMonth(r.month)}><Lock className="h-3 w-3" />Lock</button>}
                      {admin && r.month && r.locked && <button type="button" className="inline-flex items-center gap-1 text-xs text-tertiary-500 hover:underline" onClick={() => unlockMonth(r.month)}><LockOpen className="h-3 w-3" />Unlock</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {granularity !== 'month' && <p className="border-t px-3 py-2 text-[11px] text-tertiary-500">A quarter or year is locked once every month in it is locked. Lock months in the Monthly view.</p>}
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-sm font-semibold text-tertiary-800">Figures entered</h2>
        {entries.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-tertiary-400">Nothing entered for these months yet.{admin ? ' Use "Add figures".' : ''}</p> : (
          <ul className="divide-y rounded-xl border bg-white text-sm">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid="portfolio-entry">
                <div>
                  <span className={`font-medium ${e.kind === 'revenue' ? 'text-success-700' : 'text-danger-700'}`}>{e.kind === 'revenue' ? 'Revenue' : 'Expense'}</span>
                  <span className="ml-2 text-tertiary-700">{PERIOD_LABEL[e.period]} from {e.period_start}</span>
                  {e.category && <span className="ml-2 text-xs text-tertiary-500">· {e.category}</span>}
                  {e.notes && <span className="ml-2 text-xs text-tertiary-500">· {e.notes}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{amt(e.amount)}</span>
                  {e.locked ? <Lock className="h-3.5 w-3.5 text-tertiary-400" aria-label="Locked" /> : admin && <button type="button" title="Delete" className="rounded p-1 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => removeEntry(e)}><Trash2 className="h-4 w-4" /></button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Drawer open={open} onClose={() => !saving && setOpen(false)} title="Add figures" tone="create">
        {open && <EntryForm onSubmit={save} onCancel={() => setOpen(false)} saving={saving} />}
      </Drawer>
    </div>
  );
}
