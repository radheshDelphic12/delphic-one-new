import { AlertTriangle, ArrowRight } from 'lucide-react';
import { earningRate, formatRate } from '../../lib/earningRate.js';
import { SectionHeading } from './groupUi.jsx';

// Group Dashboard > Group Finance: what the group earns every day / hour / minute / second, and what the group itself spends
// (Group Expenses) with the caps and daily targets. Figures come from the overview (`group_money`), nothing is computed twice.

const inr = (n) => (n == null ? '-' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const barColor = (s) => (s === 'over' ? 'bg-danger-500' : s === 'near' ? 'bg-amber-500' : 'bg-primary-500');

function Tile({ k, v, hint, tone }) {
  return (
    <div className="rounded-xl border border-tertiary-100 bg-white px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">{k}</p>
      <p className={`mt-1 font-heading text-xl font-semibold tabular-nums ${tone || 'text-tertiary-900'}`}>{v}</p>
      {hint && <p className="mt-0.5 text-xs text-tertiary-500">{hint}</p>}
    </div>
  );
}

export function CapBar({ label, spent, limit, usedPct, status, capPct, basis }) {
  return (
    <li data-testid="cap-row">
      <div className="flex flex-wrap justify-between gap-x-3 text-xs">
        <span className="font-medium text-tertiary-800">{label} <span className="font-normal text-tertiary-500">cap {capPct}% of {basis}</span></span>
        <span className={`tabular-nums ${status === 'over' ? 'font-semibold text-danger-700' : 'text-tertiary-600'}`}>{inr(spent)} of {inr(limit)}{usedPct != null ? ` · ${usedPct}%` : ''}</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-tertiary-100"><div className={`h-2 rounded-full ${barColor(status)}`} style={{ width: `${Math.min(100, usedPct ?? 100)}%` }} /></div>
    </li>
  );
}

export default function GroupMoneyPanel({ totals, money, range, onOpen }) {
  if (!money) return null;
  const symbol = totals.mixed_currency ? '' : (!totals.currency || totals.currency === 'INR' ? '₹' : `${totals.currency} `);
  const pos = money.position;
  const rows = [
    ['Revenue', totals.revenue],
    ['Profit', totals.profit],
    ...(pos?.available ? [['Profit after group expenses', pos.profit_after_expenses]] : []),
  ].map(([name, amount]) => [name, earningRate({ amount, from: range.from, to: range.to })]);
  const first = rows.find(([, r]) => r)?.[1];

  return (
    <section className="space-y-4" data-testid="group-money">
      <SectionHeading title="Group earning and group expenses" hint="What the group earns every moment, and what the group itself spends" />

      <div className="overflow-hidden rounded-xl border border-tertiary-200 bg-white" data-testid="earning-rate">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="border-b border-tertiary-200 bg-tertiary-50 text-[11px] uppercase tracking-wide text-tertiary-500">
              <tr><th className="px-4 py-2.5 text-left font-semibold">Group earning</th>{['Per day', 'Per hour', 'Per minute', 'Per second'].map((h) => <th key={h} className="px-4 py-2.5 text-right font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-tertiary-100">
              {rows.map(([name, r]) => (
                <tr key={name}>
                  <td className="px-4 py-2.5 font-medium text-tertiary-800">{name}</td>
                  {r ? ['per_day', 'per_hour', 'per_minute', 'per_second'].map((k) => <td key={k} className={`px-4 py-2.5 text-right tabular-nums ${r[k] < 0 ? 'text-rose-700' : ''}`}>{formatRate(r[k], symbol)}</td>) : <td colSpan={4} className="px-4 py-2.5 text-right text-tertiary-400">This period has not started</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {first && <p className="border-t border-tertiary-100 px-4 py-2 text-xs text-tertiary-500">Over {Math.round(first.days * 10) / 10} days{first.complete ? '' : ' so far (the period is still running)'}. Every day counts, weekends and holidays too.</p>}
      </div>

      {!pos?.available ? (
        <div className="rounded-xl border border-tertiary-200 bg-white px-4 py-3 text-sm text-tertiary-600">
          {pos?.reason || 'Group expenses are not available for this view.'}{pos?.expenses?.total ? ` Group expenses in INR: ${inr(pos.expenses.total)}.` : ''}
          {onOpen && <button type="button" className="ml-2 font-medium text-primary-700 hover:underline" onClick={onOpen}>Open group expenses</button>}
        </div>
      ) : (
        <>
          {pos.alerts.length > 0 && (
            <ul className="space-y-1.5" data-testid="money-alerts">
              {pos.alerts.map((a) => <li key={a.code + a.message} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${a.level === 'danger' ? 'border-danger-200 bg-danger-50 text-danger-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{a.message}</li>)}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="group-expense-figures">
            <Tile k="Group expenses" v={inr(pos.expenses_total)} hint={pos.other_currencies.length ? `plus ${pos.other_currencies.map((c) => `${c.currency} ${c.total.toLocaleString('en-IN')}`).join(', ')}` : (onOpen ? <button type="button" className="text-primary-700 hover:underline" onClick={onOpen} data-testid="money-entries">{`${money.summary.count} ${money.summary.count === 1 ? 'entry' : 'entries'}`}</button> : `${money.summary.count} entries`)} />
            <Tile k="Profit after group expenses" v={inr(pos.profit_after_expenses)} hint={`before: ${inr(pos.profit_before_expenses)}`} tone={pos.profit_after_expenses < 0 ? 'text-rose-700' : undefined} />
            <Tile k="Expenses / revenue" v={pos.expense_pct_of_revenue == null ? '-' : `${pos.expense_pct_of_revenue}%`} hint={pos.expense_pct_of_profit == null ? undefined : `${pos.expense_pct_of_profit}% of profit`} />
            <Tile k="Per calendar day" v={`${inr(pos.daily.expenses)} spent`} hint={`${inr(pos.daily.profit_after_expenses)} profit after expenses · ${pos.daily.days} days`} />
          </div>

          {(pos.overall_cap.pct != null || pos.category_caps.length > 0) && (
            <div className="rounded-xl border border-tertiary-200 bg-white p-4">
              <h3 className="font-heading text-sm font-semibold text-tertiary-900">Caps</h3>
              <ul className="mt-2 space-y-3">
                {pos.overall_cap.pct != null && <CapBar label="All group expenses" spent={pos.expenses_total} limit={pos.overall_cap.limit_amount} usedPct={pos.overall_cap.used_pct} status={pos.overall_cap.status} capPct={pos.overall_cap.pct} basis={pos.overall_cap.basis} />}
                {pos.category_caps.map((c) => <CapBar key={c.id} label={c.name} spent={c.spent} limit={c.limit_amount} usedPct={c.used_pct} status={c.status} capPct={c.cap_pct} basis={pos.overall_cap.basis} />)}
              </ul>
            </div>
          )}

          {(pos.daily.profit_target != null || pos.daily.expense_limit != null) && (
            <div className="grid gap-3 sm:grid-cols-2" data-testid="daily-targets">
              {pos.daily.profit_target != null && <Tile k="Daily profit target" v={`${inr(pos.daily.profit_after_expenses)} of ${inr(pos.daily.profit_target)}`} hint={pos.daily.profit_status === 'met' ? 'Target met' : 'Below the target'} tone={pos.daily.profit_status === 'met' ? 'text-success-700' : 'text-amber-700'} />}
              {pos.daily.expense_limit != null && <Tile k="Daily expense limit" v={`${inr(pos.daily.expenses)} of ${inr(pos.daily.expense_limit)}`} hint={pos.daily.expense_status === 'ok' ? 'Within the limit' : 'Over the limit'} tone={pos.daily.expense_status === 'ok' ? 'text-success-700' : 'text-danger-700'} />}
            </div>
          )}
        </>
      )}
      {onOpen && pos?.available && <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline" onClick={onOpen} data-testid="open-group-expenses">Open group expenses <ArrowRight className="h-4 w-4" /></button>}
    </section>
  );
}
