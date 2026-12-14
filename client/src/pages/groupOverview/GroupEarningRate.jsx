import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { earningRate, formatRate } from '../../lib/earningRate.js';
import { PRESETS, Segmented, usePeriod } from './groupFilters.jsx';

// Group Finance > "Group earning": what the group (and every company) earns per day, hour, minute and second over a period.
// The period is the one of the page, or any other the person picks here (a month, quarter, financial year, a custom start and end month).
// Books are monthly, so a period is always whole months; a month still running is counted up to now.

const RATE_COLS = [['per_day', 'Per day'], ['per_hour', 'Per hour'], ['per_minute', 'Per minute'], ['per_second', 'Per second']];
const OPTIONS = [['page', 'Same as the page', 'Page'], ...PRESETS];
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const periodText = ({ from, to }) => (from === to ? monthName(from) : `${monthName(from)} – ${monthName(to)}`);

function RateRow({ name, amount, range, symbol, bold }) {
  const r = earningRate({ amount, from: range.from, to: range.to });
  return (
    <tr data-testid="earning-row">
      <td className={`px-4 py-2.5 ${bold ? 'font-semibold text-tertiary-900' : 'font-medium text-tertiary-800'}`}>{name}</td>
      {r ? RATE_COLS.map(([k]) => <td key={k} className={`px-4 py-2.5 text-right tabular-nums ${r[k] < 0 ? 'text-rose-700' : ''}`}>{formatRate(r[k], symbol)}</td>) : <td colSpan={4} className="px-4 py-2.5 text-right text-tertiary-400">This period has not started</td>}
    </tr>
  );
}

/** props: pageRange {from,to}, pageTotals (group totals of the page), pageCompanies (company rows of the page), pageMoney (group_money of the page). */
export default function GroupEarningRate({ pageRange, pageTotals, pageCompanies, pageMoney }) {
  const period = usePeriod('page');
  const [metric, setMetric] = useState('profit');
  const [own, setOwn] = useState(null); // the overview of the chosen period, when it is not the page's
  const [loading, setLoading] = useState(false);
  const custom = period.preset !== 'page';
  const range = custom ? period.range : pageRange;
  const valid = custom ? period.valid : true;
  const key = custom && valid ? `${range.from}|${range.to}` : '';

  useEffect(() => {
    if (!key) { setOwn(null); return undefined; }
    let alive = true;
    setLoading(true);
    apiClient.get('/super-dashboard/group/overview', { params: { from: range.from, to: range.to, granularity: 'month', state: 'all' } })
      .then((r) => { if (alive) setOwn(r.data.data); })
      .catch(() => { if (alive) setOwn(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const showing = custom ? own : { totals: pageTotals, companies: pageCompanies, group_money: pageMoney, filters: pageRange };
  const t = showing?.totals;
  // the server may start later than asked (Group reports start month): show the period it really used
  const used = showing?.filters ? { from: showing.filters.from, to: showing.filters.to } : range;
  const symbol = !t || t.mixed_currency ? '' : (!t.currency || t.currency === 'INR' ? '₹' : `${t.currency} `);
  const pos = showing?.group_money?.position;
  const companies = (showing?.companies || []).filter((c) => !c.coming_soon && c.has_data);
  const monthly = pos?.available ? showing?.group_money?.monthly || [] : [];
  const hasTds = monthly.some((m) => m.tds_profit);
  const sum = (k) => Math.round(monthly.reduce((a, m) => a + (m[k] || 0), 0) * 100) / 100;

  return (
    <div className="overflow-hidden rounded-xl border border-tertiary-200 bg-white" data-testid="earning-rate">
      <div className="flex flex-wrap items-end gap-3 border-b border-tertiary-100 px-4 py-3">
        <label className="text-xs font-medium text-tertiary-600">Earning over
          <select value={period.preset} onChange={(e) => period.setPreset(e.target.value)} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" data-testid="earning-period-select">
            {[...new Set(OPTIONS.map((o) => o[2]))].map((g) => <optgroup key={g} label={g}>{OPTIONS.filter((o) => o[2] === g).map(([k, text]) => <option key={k} value={k}>{text}</option>)}</optgroup>)}
          </select>
        </label>
        {period.preset === 'month' && (
          <label className="text-xs font-medium text-tertiary-600">Month
            <input type="month" value={period.picked} onChange={(e) => e.target.value && period.setPicked(e.target.value)} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" data-testid="earning-month" />
          </label>
        )}
        {period.preset === 'custom' && (
          <div className="flex items-end gap-2">
            <label className="text-xs font-medium text-tertiary-600">Start month
              <input type="month" value={period.custom.from} max={period.custom.to || undefined} onChange={(e) => period.setCustom((c) => ({ ...c, from: e.target.value }))} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" data-testid="earning-from" />
            </label>
            <label className="text-xs font-medium text-tertiary-600">End month
              <input type="month" value={period.custom.to} min={period.custom.from || undefined} onChange={(e) => period.setCustom((c) => ({ ...c, to: e.target.value }))} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" data-testid="earning-to" />
            </label>
          </div>
        )}
        <p className="ml-auto text-xs font-medium text-tertiary-600" data-testid="earning-period">{valid ? periodText(used) : 'Pick a start and an end month'}{loading ? ' · loading…' : ''}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead className="border-b border-tertiary-200 bg-tertiary-50 text-[11px] uppercase tracking-wide text-tertiary-500">
            <tr><th className="px-4 py-2.5 text-left font-semibold">Group earning</th>{RATE_COLS.map(([k, h]) => <th key={k} className="px-4 py-2.5 text-right font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-tertiary-100">
            {t && valid && <>
              <RateRow name="Revenue" amount={t.revenue} range={used} symbol={symbol} bold />
              <RateRow name="Profit" amount={t.profit} range={used} symbol={symbol} bold />
              {pos?.available && <RateRow name="Profit after group expenses" amount={pos.profit_after_expenses} range={used} symbol={symbol} bold />}
            </>}
          </tbody>
        </table>
      </div>
      {t && valid && monthly.length > 0 && (
        <details open className="border-t border-tertiary-100" data-testid="monthly-profit">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-primary-700">Month-wise profit, before and after group expenses</summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="border-y border-tertiary-200 bg-tertiary-50 text-[11px] uppercase tracking-wide text-tertiary-500">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Month</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Revenue</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Profit before group expenses</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Group expenses</th>
                  {hasTds && <th className="px-4 py-2.5 text-right font-semibold">TDS counted as profit</th>}
                  <th className="px-4 py-2.5 text-right font-semibold">Profit after group expenses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tertiary-100">
                {monthly.map((m) => (
                  <tr key={m.month} data-testid="monthly-profit-row">
                    <td className="px-4 py-2.5 font-medium text-tertiary-800">{monthName(m.month)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(m.revenue, symbol)}</td>
                    <td className={`px-4 py-2.5 text-right tabular-nums ${m.profit_before < 0 ? 'text-rose-700' : ''}`}>{formatRate(m.profit_before, symbol)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(m.group_expenses, symbol)}</td>
                    {hasTds && <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(m.tds_profit, symbol)}</td>}
                    <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${m.profit_after < 0 ? 'text-rose-700' : 'text-tertiary-900'}`}>{formatRate(m.profit_after, symbol)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-tertiary-200 bg-tertiary-50 font-semibold text-tertiary-900">
                <tr data-testid="monthly-profit-total">
                  <td className="px-4 py-2.5">Total</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(sum('revenue'), symbol)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(sum('profit_before'), symbol)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(sum('group_expenses'), symbol)}</td>
                  {hasTds && <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(sum('tds_profit'), symbol)}</td>}
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatRate(sum('profit_after'), symbol)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </details>
      )}
      {t && valid && companies.length > 0 && (
        <details className="border-t border-tertiary-100" data-testid="earning-by-company">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-primary-700">Earning of each company</summary>
          <div className="px-4 pb-3">
            <Segmented label="Show" value={metric} options={[['profit', 'Profit'], ['revenue', 'Revenue']]} onChange={setMetric} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <tbody className="divide-y divide-tertiary-100 border-t border-tertiary-100">
                {companies.map((c) => <RateRow key={c.org.id} name={c.org.name} amount={c.totals[metric]} range={used} symbol={`${c.org.currency && c.org.currency !== 'INR' ? `${c.org.currency} ` : '₹'}`} />)}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {t && valid && <p className="border-t border-tertiary-100 px-4 py-2 text-xs text-tertiary-500">Rates are the period total divided by its time (every calendar day counts, weekends and holidays too){earningRate({ amount: 0, from: used.from, to: used.to })?.complete === false ? '; the month still running is counted up to now' : ''}. Books are monthly, so a period is always whole months.</p>}
    </div>
  );
}
