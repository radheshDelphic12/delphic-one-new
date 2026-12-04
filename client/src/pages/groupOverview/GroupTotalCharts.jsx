import { useMemo } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import ChartCard from '../../components/ui/ChartCard.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { AXIS_TICK, ChartFrame, GRID_PROPS, ShortPeriodHint, compact, lineProps, money } from './groupUi.jsx';

/**
 * Group Finance > Trends > "Whole group": the group as one business, not company by company. Every chart reads the group total of
 * each period (the `total` the server already adds up over the selected companies), so it matches the tiles at the top:
 *   - revenue and expenses as bars with profit as a line,
 *   - profit margin %, and revenue growth against the period before,
 *   - group valuation and group assets over time.
 */
const C = { revenue: '#1f6f50', expenses: '#b9822a', profit: '#2b5d9e', margin: '#7a5c9e', valuation: '#2c7a85', assets: '#5b7a2e', up: '#1f6f50', down: '#a8443f' };
const pct = (v) => (v === null || v === undefined ? 'N/A' : `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%`);
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);

function Tip({ active, payload, label, format = money }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-[11rem] rounded-xl border border-tertiary-100 bg-white px-3 py-2 text-xs shadow-card">
      <div className="mb-1 font-semibold text-tertiary-900">{label}</div>
      {payload.filter((p) => p.value !== null && p.value !== undefined).map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-3 py-0.5">
          <span className="flex items-center gap-1.5 text-tertiary-600"><span className="h-2 w-2 rounded-full" style={{ background: p.color || p.payload?.fill }} />{p.name}</span>
          <span className="font-semibold tabular-nums text-tertiary-900">{format(p.value, p.dataKey)}</span>
        </div>
      ))}
    </div>
  );
}

/** The figure a chart card shows next to its title: the latest period, and its change against the one before. */
function Latest({ value, prev, format = compact, invert = false }) {
  if (value === null || value === undefined) return null;
  const change = prev ? ((value - prev) / Math.abs(prev)) * 100 : null;
  const good = change === null ? null : invert ? change <= 0 : change >= 0;
  return (
    <div className="text-right">
      <div className="font-heading text-base font-semibold tabular-nums text-tertiary-900">{format(value)}</div>
      {change !== null && Number.isFinite(change) && <div className={`text-[11px] font-medium tabular-nums ${good ? 'text-success-700' : 'text-danger-600'}`}>{pct(change)} vs previous</div>}
    </div>
  );
}

export default function GroupTotalCharts({ trends, note }) {
  const rows = useMemo(() => {
    const base = trends?.revenue || [];
    return base.map((r, i) => {
      const revenue = num(r.total);
      const expenses = num(trends.expenses?.[i]?.total);
      const profit = num(trends.profit?.[i]?.total);
      const prevRevenue = i > 0 ? num(base[i - 1].total) : null;
      return {
        label: r.label,
        revenue,
        expenses,
        profit,
        valuation: num(trends.valuation?.[i]?.total),
        assets: num(trends.assets?.[i]?.total),
        margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : null,
        growth: prevRevenue ? Math.round(((revenue - prevRevenue) / Math.abs(prevRevenue)) * 1000) / 10 : null,
      };
    });
  }, [trends]);

  const hasData = rows.some((r) => r.revenue || r.expenses || r.profit || r.valuation || r.assets);
  if (!hasData) return <ChartCard title="The group as a whole"><EmptyState title="No data in this period" description="Nothing has been recorded for the selected companies and dates." /></ChartCard>;

  const last = rows[rows.length - 1];
  const prev = rows.length > 1 ? rows[rows.length - 2] : null;
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const totalRevenue = sum('revenue');
  const totalProfit = sum('profit');
  const span = rows.length > 1 ? `${rows[0].label} to ${last.label}` : last.label;
  const best = rows.reduce((b, r) => (r.revenue > (b?.revenue ?? -Infinity) ? r : b), null);
  const axis = { tick: AXIS_TICK, axisLine: false, tickLine: false };
  const xAxis = <XAxis dataKey="label" tick={AXIS_TICK} axisLine={{ stroke: '#d5ddd8' }} tickLine={false} />;

  return (
    <div className="space-y-4" data-testid="group-total-charts">
      {/* the whole window in four figures */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Revenue in the charts', compact(totalRevenue), `${span} · ${rows.length} period${rows.length === 1 ? '' : 's'}`],
          ['Profit in the charts', compact(totalProfit), `${span} · ${totalRevenue ? `margin ${pct((totalProfit / totalRevenue) * 100).replace('+', '')}` : 'no revenue'}`],
          ['Best period for revenue', best ? best.label : 'N/A', best ? compact(best.revenue) : ''],
          [`Valuation at ${last.label}`, compact(last.valuation), prev && prev.valuation ? `${pct(((last.valuation - prev.valuation) / Math.abs(prev.valuation)) * 100)} vs ${prev.label}` : 'Profit x 240 + assets x 3'],
        ].map(([label, value, hint]) => (
          <div key={label} className="rounded-xl border border-tertiary-100 bg-white px-4 py-3 shadow-card">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">{label}</p>
            <p className="mt-1 font-heading text-lg font-semibold tabular-nums text-tertiary-900">{value}</p>
            <p className="text-xs text-tertiary-500">{hint}</p>
          </div>
        ))}
      </div>

      <ChartCard title="Revenue, expenses and profit" subtitle={['The whole group, period by period: bars for revenue and expenses, the line for profit', note].filter(Boolean).join(' - ')} action={<Latest value={last.profit} prev={prev?.profit} />}>
        <ChartFrame className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
              <CartesianGrid {...GRID_PROPS} />
              {xAxis}
              <YAxis {...axis} tickFormatter={compact} width={72} />
              <Tooltip content={<Tip />} cursor={{ fill: '#f1f5f3' }} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
              <ReferenceLine y={0} stroke="#c9d3cd" />
              <Bar dataKey="revenue" name="Revenue" fill={C.revenue} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="expenses" name="Expenses" fill={C.expenses} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Line dataKey="profit" name="Profit" {...lineProps(C.profit, rows.length, { width: 2.5 })} />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartFrame>
        <ShortPeriodHint count={rows.length} />
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Profit margin" subtitle="Group profit as a share of group revenue" action={<Latest value={last.margin} prev={null} format={(v) => pct(v).replace('+', '')} />}>
          <ChartFrame className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid {...GRID_PROPS} />
                {xAxis}
                <YAxis {...axis} tickFormatter={(v) => `${v}%`} width={48} />
                <Tooltip content={<Tip format={(v) => pct(v).replace('+', '')} />} cursor={{ stroke: '#b9c6be' }} />
                <ReferenceLine y={0} stroke="#c9d3cd" />
                <Line dataKey="margin" name="Margin" connectNulls {...lineProps(C.margin, rows.length, { width: 2.5 })} />
              </LineChart>
            </ResponsiveContainer>
          </ChartFrame>
        </ChartCard>

        <ChartCard title="Revenue growth" subtitle="Change in group revenue against the period before" action={<Latest value={last.growth} prev={null} format={pct} />}>
          <ChartFrame className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows.slice(1)} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <CartesianGrid {...GRID_PROPS} />
                {xAxis}
                <YAxis {...axis} tickFormatter={(v) => `${v}%`} width={48} />
                <Tooltip content={<Tip format={pct} />} cursor={{ fill: '#f1f5f3' }} />
                <ReferenceLine y={0} stroke="#9fb0a6" />
                <Bar dataKey="growth" name="Growth" radius={[3, 3, 0, 0]} maxBarSize={26}>
                  {rows.slice(1).map((r) => <Cell key={r.label} fill={(r.growth ?? 0) >= 0 ? C.up : C.down} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartFrame>
        </ChartCard>

        <ChartCard title="Group valuation" subtitle="Sum of every company's valuation at the end of each period" action={<Latest value={last.valuation} prev={prev?.valuation} />}>
          <ChartFrame className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <defs><linearGradient id="gtc-val" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.valuation} stopOpacity={0.28} /><stop offset="100%" stopColor={C.valuation} stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid {...GRID_PROPS} />
                {xAxis}
                <YAxis {...axis} tickFormatter={compact} width={72} />
                <Tooltip content={<Tip />} cursor={{ stroke: '#b9c6be' }} />
                <Area dataKey="valuation" name="Valuation" fill="url(#gtc-val)" {...lineProps(C.valuation, rows.length, { width: 2.5 })} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartFrame>
        </ChartCard>

        <ChartCard title="Group assets" subtitle="Recorded asset value of every company, carried forward until the next entry" action={<Latest value={last.assets} prev={prev?.assets} />}>
          <ChartFrame className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 10, right: 16, left: 4, bottom: 0 }}>
                <defs><linearGradient id="gtc-assets" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.assets} stopOpacity={0.28} /><stop offset="100%" stopColor={C.assets} stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid {...GRID_PROPS} />
                {xAxis}
                <YAxis {...axis} tickFormatter={compact} width={72} />
                <Tooltip content={<Tip />} cursor={{ stroke: '#b9c6be' }} />
                <Area dataKey="assets" name="Assets" fill="url(#gtc-assets)" {...lineProps(C.assets, rows.length, { width: 2.5 })} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartFrame>
        </ChartCard>
      </div>
    </div>
  );
}
