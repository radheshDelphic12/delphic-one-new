import { Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import ChartCard from '../../components/ui/ChartCard.jsx';
import { chartTooltipStyle } from '../../lib/chartTheme.js';
import { AXIS_TICK, ChartFrame, GRID_PROPS, compact, lineProps, money } from './groupUi.jsx';

// Group Finance, "Month by month": every month of the chosen period next to the whole-period figure. A cap is a share of each month's own
// revenue or profit, so a month can be over it while the period as a whole averages below it; both are shown, month against cap and average.
// Figures come from `group_money.month_caps` (server), nothing is computed here except labels.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const STATUS_FILL = { over: '#c8473e', near: '#d49a2c', ok: '#1f6f50', none: '#9aa8a0' };
const STATUS_TEXT = { over: 'bg-danger-50 font-semibold text-danger-700', near: 'bg-amber-50 text-amber-800', ok: 'text-tertiary-800', none: 'text-tertiary-400' };
// The actual share of the cap's base (revenue or profit) the group expenses took: shown for every month and the whole period, with or without a cap.
const sharePct = (spent, base) => (base > 0 ? Math.round((spent / base) * 1000) / 10 : null);
const pctText = (p) => (p == null ? '-' : `${p > 0 ? '+' : ''}${p}%`);

function Change({ pct }) {
  if (pct == null) return <span className="text-tertiary-400">-</span>;
  return <span className={`tabular-nums ${pct < 0 ? 'text-rose-700' : pct > 0 ? 'text-success-700' : 'text-tertiary-500'}`}>{pctText(pct)}</span>;
}

function CapCell({ cap, basis }) {
  if (!cap) return <td className="px-3 py-2 text-center text-tertiary-300">-</td>;
  const text = cap.used_pct != null ? `${cap.used_pct}%` : cap.status === 'over' ? `no ${basis}` : '0%';
  return (
    <td className={`px-3 py-2 text-center tabular-nums ${STATUS_TEXT[cap.status] || ''}`} title={`${money(cap.spent)} of ${money(cap.limit_amount)}`}>{text}</td>
  );
}

function UseTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-tertiary-100 bg-white px-3 py-2 text-xs shadow-card">
      <div className="mb-1 font-semibold text-tertiary-900">{label}</div>
      <div className="text-tertiary-600">Spent <b className="tabular-nums text-tertiary-900">{money(d.spent)}</b> of <b className="tabular-nums text-tertiary-900">{money(d.limit)}</b></div>
      <div className="text-tertiary-600">Cap used <b className="tabular-nums text-tertiary-900">{d.used == null ? 'no base' : `${d.used}%`}</b></div>
    </div>
  );
}

export default function GroupMonthByMonth({ caps }) {
  if (!caps?.months?.length) return null;
  const { months, period, basis, categories } = caps;
  const overallOn = caps.cap_pct != null;
  const trend = months.map((m) => ({ name: monthLabel(m.month), Revenue: m.revenue, 'Profit before expenses': m.profit_before, 'Profit after expenses': m.profit_after }));
  const use = months.map((m) => ({ name: monthLabel(m.month), used: m.overall?.used_pct ?? null, shown: Math.min(m.overall?.used_pct ?? 0, 250), status: m.overall?.status || 'none', spent: m.group_expenses, limit: m.overall?.limit_amount }));
  const single = months.length < 2;
  const sum = (k) => Math.round(months.reduce((s, m) => s + (m[k] || 0), 0) * 100) / 100;
  const total = { revenue: sum('revenue'), profit_before: sum('profit_before'), group_expenses: sum('group_expenses'), profit_after: sum('profit_after'), base: sum('base') };
  const anyCaps = overallOn || categories.length > 0;

  return (
    <div className="space-y-4" data-testid="month-by-month">
      {overallOn && (
        <p className={`rounded-lg border px-3 py-2 text-sm ${caps.months_over > 0 ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-tertiary-200 bg-white text-tertiary-700'}`} data-testid="month-cap-summary">
          {caps.months_over > 0
            ? `${caps.months_over} of ${months.length} ${months.length === 1 ? 'month is' : 'months are'} over the ${caps.cap_pct}% cap of ${basis}; the whole period is at ${period.overall.used_pct ?? '-'}% of it.`
            : `${months.length === 1 ? 'The month is' : `All ${months.length} months are`} within the ${caps.cap_pct}% cap of ${basis}; the whole period is at ${period.overall.used_pct ?? '-'}% of it.`}
        </p>
      )}

      {!single && <div className={`grid gap-4 ${overallOn ? 'xl:grid-cols-2' : ''}`}>
        <ChartCard title="How the months compare" subtitle="Revenue and profit month by month: growing or falling">
          <ChartFrame className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trend} margin={{ top: 8, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="name" tick={AXIS_TICK} axisLine={false} tickLine={false} interval={months.length > 14 ? 'preserveStartEnd' : 0} />
                <YAxis tick={AXIS_TICK} tickFormatter={compact} width={64} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => money(v)} />
                <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
                <Line dataKey="Revenue" {...lineProps('#2b5d9e', months.length)} />
                <Line dataKey="Profit before expenses" {...lineProps('#1f6f50', months.length)} />
                <Line dataKey="Profit after expenses" {...lineProps('#b9822a', months.length, { dashed: true })} />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartFrame>
        </ChartCard>

        {overallOn && (
          <ChartCard title="Group expenses against the cap" subtitle={`Each month's spend as % of its own cap (${caps.cap_pct}% of ${basis}). The line at 100% is the cap; dashed is the whole-period average.`}>
            <ChartFrame className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={use} margin={{ top: 8, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="name" tick={AXIS_TICK} axisLine={false} tickLine={false} interval={months.length > 14 ? 'preserveStartEnd' : 0} />
                  <YAxis tick={AXIS_TICK} tickFormatter={(v) => `${v}%`} width={48} axisLine={false} tickLine={false} />
                  <Tooltip content={<UseTooltip />} cursor={{ fill: 'rgba(31,111,80,0.06)' }} />
                  <ReferenceLine y={100} stroke="#c8473e" strokeWidth={1.5} label={{ value: 'Cap', position: 'insideTopRight', fontSize: 11, fill: '#c8473e' }} />
                  {period.overall.used_pct != null && <ReferenceLine y={Math.min(period.overall.used_pct, 250)} stroke="#5c6b7a" strokeDasharray="6 4" />}
                  <Bar dataKey="shown" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                    {use.map((d) => <Cell key={d.name} fill={STATUS_FILL[d.status]} />)}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </ChartFrame>
          </ChartCard>
        )}
      </div>}

      {anyCaps && (
        <div className="overflow-hidden rounded-xl border border-tertiary-200 bg-white" data-testid="caps-by-month">
          <div className="border-b border-tertiary-100 px-4 py-3">
            <h3 className="font-heading text-sm font-semibold text-tertiary-900">Caps by month</h3>
            <p className="mt-0.5 text-xs text-tertiary-500">Share of each cap used in the month. Red is over the cap, amber is close to it. Hover a figure for the amounts.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead className="border-b border-tertiary-200 bg-tertiary-50 text-[11px] uppercase tracking-wide text-tertiary-500">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Cap</th>
                  {months.map((m) => <th key={m.month} className="px-3 py-2.5 text-center font-semibold">{monthLabel(m.month)}</th>)}
                  <th className="border-l border-tertiary-200 px-3 py-2.5 text-center font-semibold">Whole period</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tertiary-100">
                {overallOn && (
                  <tr data-testid="caps-row">
                    <td className="px-4 py-2 font-medium text-tertiary-800">All group expenses <span className="font-normal text-tertiary-500">{caps.cap_pct}%</span></td>
                    {months.map((m) => <CapCell key={m.month} cap={m.overall} basis={basis} />)}
                    <CapCell cap={period.overall} basis={basis} />
                  </tr>
                )}
                {categories.map((c, i) => (
                  <tr key={c.id} data-testid="caps-row">
                    <td className="px-4 py-2 font-medium text-tertiary-800">{c.name} <span className="font-normal text-tertiary-500">{c.cap_pct}%</span></td>
                    {months.map((m) => <CapCell key={m.month} cap={m.categories[i]} basis={basis} />)}
                    <CapCell cap={period.categories[i]} basis={basis} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-tertiary-200 bg-white" data-testid="month-trend-table">
        <div className="border-b border-tertiary-100 px-4 py-3">
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">Month by month</h3>
          <p className="mt-0.5 text-xs text-tertiary-500">{single ? 'Only one month in this period; pick a longer period to see the change.' : 'Change is against the month before.'}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="border-b border-tertiary-200 bg-tertiary-50 text-[11px] uppercase tracking-wide text-tertiary-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Month</th>
                <th className="px-3 py-2.5 text-right font-semibold">Revenue</th>
                <th className="px-3 py-2.5 text-right font-semibold">Change</th>
                <th className="px-3 py-2.5 text-right font-semibold">Profit before expenses</th>
                <th className="px-3 py-2.5 text-right font-semibold">Change</th>
                <th className="px-3 py-2.5 text-right font-semibold">Group expenses</th>
                <th className="px-3 py-2.5 text-right font-semibold" title={`Group expenses as a share of the month's ${basis}`}>Expenses % of {basis}</th>
                {overallOn && <th className="px-3 py-2.5 text-right font-semibold">Cap used</th>}
                <th className="px-4 py-2.5 text-right font-semibold">Profit after expenses</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tertiary-100">
              {months.map((m) => (
                <tr key={m.month} data-testid="month-row">
                  <td className="px-4 py-2 font-medium text-tertiary-800">{monthLabel(m.month)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(m.revenue)}</td>
                  <td className="px-3 py-2 text-right"><Change pct={m.revenue_change_pct} /></td>
                  <td className={`px-3 py-2 text-right tabular-nums ${m.profit_before < 0 ? 'text-rose-700' : ''}`}>{money(m.profit_before)}</td>
                  <td className="px-3 py-2 text-right"><Change pct={m.profit_change_pct} /></td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(m.group_expenses)}</td>
                  <td className="px-3 py-2 text-right tabular-nums" data-testid="month-expense-pct">{sharePct(m.group_expenses, m.base) == null ? '-' : `${sharePct(m.group_expenses, m.base)}%`}</td>
                  {overallOn && <td className={`px-3 py-2 text-right tabular-nums ${m.overall?.status === 'over' ? 'font-semibold text-danger-700' : ''}`}>{m.overall?.used_pct == null ? '-' : `${m.overall.used_pct}%`}</td>}
                  <td className={`px-4 py-2 text-right font-semibold tabular-nums ${m.profit_after < 0 ? 'text-rose-700' : 'text-tertiary-900'}`}>{money(m.profit_after)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-tertiary-200 bg-tertiary-50 font-semibold" data-testid="month-total-row">
              <tr>
                <td className="px-4 py-2">All {months.length} {months.length === 1 ? 'month' : 'months'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(total.revenue)}</td><td />
                <td className="px-3 py-2 text-right tabular-nums">{money(total.profit_before)}</td><td />
                <td className="px-3 py-2 text-right tabular-nums">{money(total.group_expenses)}</td>
                <td className="px-3 py-2 text-right tabular-nums" data-testid="period-expense-pct">{sharePct(total.group_expenses, total.base) == null ? '-' : `${sharePct(total.group_expenses, total.base)}%`}</td>
                {overallOn && <td className="px-3 py-2 text-right tabular-nums">{period.overall.used_pct == null ? '-' : `${period.overall.used_pct}%`}</td>}
                <td className="px-4 py-2 text-right tabular-nums">{money(total.profit_after)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
