import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { doxApi } from '../../lib/delphicone/api.js';
import { useDelphicOne } from '../../lib/delphicone/useDelphicOne.js';
import { ACTIVITY_KIND, LEAD_STAGE, stageLabel } from '../../lib/delphicone/leadStages.js';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { inputCls, labelCls, th, thr, td, tdr, rupees, today, useLoad, useSave } from './ui.jsx';

// Delphic One > Performance: per BDA / Sales person (and per day), the leads they brought and the work done on them. Every count opens its records.

const iso = (d) => d.toLocaleDateString('en-CA');
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
/** The first day of the month `n` months before the month that starts on `first`. */
function monthsBack(first, n) {
  const d = new Date(`${first}T12:00:00`); d.setMonth(d.getMonth() - n);
  return `${iso(d).slice(0, 7)}-01`;
}
function presets() {
  const t = today();
  const first = `${t.slice(0, 7)}-01`;
  const prev = new Date(`${first}T12:00:00`); prev.setMonth(prev.getMonth() - 1);
  const prevFirst = `${iso(prev).slice(0, 7)}-01`;
  return [
    { label: 'Today', from: t, to: t },
    { label: 'Last 7 days', from: addDays(t, -6), to: t },
    { label: 'This month', from: first, to: t },
    { label: 'Last month', from: prevFirst, to: addDays(first, -1) },
    { label: 'Last 3 months', from: monthsBack(first, 2), to: t },
    { label: 'Last 6 months', from: monthsBack(first, 5), to: t },
    { label: 'This year', from: `${t.slice(0, 4)}-01-01`, to: t },
  ];
}
const monthLabel = (m) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const dayLabel = (s) => new Date(`${s}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });

function Count({ value, onClick }) {
  if (!value) return <span className="text-tertiary-300">0</span>;
  return <button type="button" onClick={onClick} className="rounded px-1.5 font-semibold text-primary-700 underline-offset-2 hover:bg-primary-50 hover:underline">{value}</button>;
}

// Delphic Global's monthly review layout: one card per person (BDA first, then Sales, then the rest), one row per month, newest first, each count a button that opens the records.
function PersonMonthCards({ rep, open, monthLabel }) {
  const order = (r) => (r === 'bda' ? 0 : r === 'sales' ? 1 : 2);
  const byId = new Map();
  for (const m of rep.months) for (const p of m.people) {
    if (!byId.has(p.id)) byId.set(p.id, { id: p.id, name: p.name, role: p.role, rows: [] });
    byId.get(p.id).rows.push({ m, p });
  }
  const people = [...byId.values()].sort((x, y) => order(x.role) - order(y.role) || x.name.localeCompare(y.name));
  if (people.length === 0) return <EmptyState title="No one to show" description="Add BDA and Sales people in Team." />;
  const roleLabel = (r) => (r === 'bda' ? 'BDA' : r === 'sales' ? 'Sales' : r === 'admin' ? 'Admin' : r || '');
  return (
    <div className="space-y-3" data-testid="perf-months">
      {people.map((person) => (
        <section key={person.id} className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="perf-person-card">
          <header className="flex items-center justify-between border-b border-tertiary-100 bg-canvas-muted px-4 py-2.5">
            <h3 className="font-heading text-sm font-semibold text-tertiary-900">{person.name}</h3>
            <span className="text-xs font-medium text-primary-700">{roleLabel(person.role)}</span>
          </header>
          <ul className="divide-y divide-tertiary-100">
            {person.rows.map(({ m, p }) => (
              <li key={m.month} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-2.5" data-testid="perf-person-month">
                <div className="w-36 shrink-0 text-sm font-medium text-tertiary-900">{monthLabel(m.month)}{m.partial && <span className="block text-[11px] font-normal text-tertiary-500">{m.from} to {m.to}</span>}</div>
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {rep.metrics.map((x) => (
                    <button key={x.key} type="button" title={x.hint} disabled={!p[x.key]} onClick={() => open(x.key, x.label, { from: m.from, to: m.to, user_id: p.id }, `${p.name}, ${monthLabel(m.month)}`)} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${p[x.key] ? 'border-tertiary-200 text-tertiary-700 hover:bg-primary-50' : 'cursor-default border-tertiary-100 text-tertiary-400'}`}>
                      {x.label}<span className={`font-semibold ${p[x.key] ? 'text-primary-700' : ''}`}>{p[x.key] || 0}</span>
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function DetailsDrawer({ ctx, onClose }) {
  const [data] = useLoad(() => (ctx ? doxApi.performanceDetails(ctx.params) : Promise.resolve(null)), [JSON.stringify(ctx?.params)], null);
  return (
    <Drawer open={Boolean(ctx)} onClose={onClose} size="xl" tone="info" title={ctx?.title || ''}>
      {!data ? <Skeleton className="h-40" /> : data.rows.length === 0 ? <EmptyState title="Nothing here" description="No records behind this number." /> : (
        <div className="overflow-x-auto rounded-xl border border-tertiary-100" data-testid="perf-details">
          {data.type === 'customers' ? (
            <table className="min-w-full text-sm">
              <thead className="bg-canvas-muted"><tr><th className={th}>Customer</th><th className={th}>Status</th><th className={th}>Managed by</th><th className={th}>Started</th><th className={thr}>Per 30 days</th></tr></thead>
              <tbody>{data.rows.map((c) => <tr key={c.id} className="border-t border-tertiary-100"><td className={`${td} font-medium`}>{c.company}</td><td className={td}>{c.status === 'active' ? 'Active' : 'Trial'}</td><td className={td}>{c.owner || '—'}</td><td className={td}>{c.started_on || '—'}</td><td className={tdr}>{rupees(c.monthly_value)}</td></tr>)}</tbody>
            </table>
          ) : data.type === 'leads' ? (
            <table className="min-w-full text-sm">
              <thead className="bg-canvas-muted"><tr><th className={th}>Lead</th><th className={th}>Stage</th><th className={th}>BDA</th><th className={th}>Sales</th><th className={th}>Came in</th><th className={th}>Work done on it</th><th className={th}>Last activity</th></tr></thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={`${r.lead_id}-${i}`} className="border-t border-tertiary-100">
                    <td className={`${td} font-medium`}>{r.company}</td>
                    <td className={td}>{r.stage ? <Pill tone={LEAD_STAGE[r.stage]?.[0] || 'gray'}>{stageLabel(r.stage)}</Pill> : '—'}</td>
                    <td className={`${td} text-xs`}>{r.bda || '—'}</td>
                    <td className={`${td} text-xs`}>{r.sales || '—'}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.day}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.work.activities === 0 ? <span className="text-warning-700">No work yet</span> : `${r.work.meetings} meet · ${r.work.followups} follow-up · ${r.work.demos} demo`}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.work.last_activity ? new Date(r.work.last_activity).toLocaleDateString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-canvas-muted"><tr><th className={th}>Day</th><th className={th}>Lead</th><th className={th}>What</th><th className={th}>Note</th><th className={th}>By</th></tr></thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={`${r.lead_id}-${i}`} className="border-t border-tertiary-100">
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.day}</td>
                    <td className={`${td} font-medium`}>{r.company}<span className="block text-[11px] font-normal text-tertiary-500">{stageLabel(r.stage)}</span></td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{ACTIVITY_KIND[r.kind] || r.kind}{r.status === 'scheduled' ? ' (planned)' : ''}</td>
                    <td className={`${td} max-w-[22rem] whitespace-pre-wrap text-xs text-tertiary-700`}>{r.note || '—'}</td>
                    <td className={`${td} text-xs`}>{r.by || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Drawer>
  );
}

export default function DelphicOnePerformancePage() {
  const { me } = useDelphicOne();
  const save = useSave();
  const isAdmin = me?.role === 'admin';
  const [search] = useSearchParams();
  // the Overview tiles open this page on Today / Last 7 days
  const [range, setRange] = useState(() => ({ today: presets()[0], week: presets()[1] }[search.get('range')] || presets()[2]));
  const [userId, setUserId] = useState('');
  const [view, setView] = useState('person');
  const [drill, setDrill] = useState(null);
  const params = { from: range.from, to: range.to, ...(userId ? { user_id: userId } : {}) };
  const [rep] = useLoad(() => doxApi.performance(params), [range.from, range.to, userId], null);

  const open = (metric, label, extra = {}, who = '') => setDrill({ title: `${label}${who ? ` · ${who}` : ''}`, params: { ...params, ...extra, metric } });
  async function downloadPdf() {
    const blob = await save(() => doxApi.performanceExportPdf(params), null, 'Could not download');
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `delphic-one-performance-${range.from}-to-${range.to}.pdf`; a.click();
    URL.revokeObjectURL(url);
  }
  async function download() {
    const blob = await save(() => doxApi.performanceExport(params), null, 'Could not download');
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `delphic-one-performance-${range.from}-to-${range.to}.xlsx`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3" data-testid="dox-performance">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>From<input type="date" className={inputCls} aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} /></label>
        <label className={labelCls}>To<input type="date" className={inputCls} aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} /></label>
        <div className="flex flex-wrap gap-1 pb-1">
          {presets().map((p) => <button key={p.label} type="button" className={`rounded-full border px-3 py-1 text-xs ${p.from === range.from && p.to === range.to ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-tertiary-200 text-tertiary-600 hover:bg-canvas-muted'}`} onClick={() => setRange({ from: p.from, to: p.to })}>{p.label}</button>)}
        </div>
        {isAdmin && rep && (
          <label className={labelCls}>Person<select className={inputCls} aria-label="Person" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Everyone</option>{rep.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role ? ` (${p.role === 'bda' ? 'BDA' : p.role})` : ''}</option>)}</select></label>
        )}
        <div className="ml-auto flex gap-2"><button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={download}><Download className="h-4 w-4" />Excel</button><button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={downloadPdf}><Download className="h-4 w-4" />PDF</button></div>
      </div>

      <div className="flex gap-2 border-b border-tertiary-100">
        {[['person', 'By person'], ['month', 'By month'], ['day', 'By day']].map(([k, l]) => <button key={k} type="button" onClick={() => { setView(k); if (k === 'month' && range.from.slice(0, 7) === range.to.slice(0, 7)) { const p3 = presets().find((q) => q.label === 'Last 3 months'); setRange({ from: p3.from, to: p3.to }); } }} className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === k ? 'border-primary-600 font-semibold text-primary-700' : 'border-transparent text-tertiary-500 hover:text-tertiary-700'}`}>{l}</button>)}
      </div>

      {!rep ? <Skeleton className="h-48" /> : view === 'person' ? (
        rep.people.length === 0 ? <EmptyState title="No one to show" description="Add BDA and Sales people in Team." /> : (
          <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
            <table className="min-w-full text-sm" data-testid="perf-people">
              <thead className="bg-canvas-muted">
                <tr>
                  <th className={th}>Person</th>
                  {rep.metrics.map((m) => <th key={m.key} className={thr} title={m.hint}>{m.label}</th>)}
                  {rep.snapshots.map((m) => <th key={m.key} className={`${thr} border-l border-tertiary-100`} title={m.hint}>{m.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rep.people.map((p) => (
                  <tr key={p.id} className="border-t border-tertiary-100" data-testid="perf-person">
                    <td className={`${td} font-medium`}>{p.name}<span className="block text-[11px] font-normal uppercase text-tertiary-500">{p.role || ''}</span></td>
                    {rep.metrics.map((m) => <td key={m.key} className={tdr}><Count value={p[m.key]} onClick={() => open(m.key, m.label, { user_id: p.id }, p.name)} /></td>)}
                    {rep.snapshots.map((m) => <td key={m.key} className={`${tdr} border-l border-tertiary-100`}><Count value={p[m.key]} onClick={() => open(m.key, m.label, { user_id: p.id }, p.name)} /></td>)}
                  </tr>
                ))}
                <tr className="border-t-2 border-tertiary-200 bg-canvas-muted font-semibold">
                  <td className={td}>Total</td>
                  {rep.metrics.map((m) => <td key={m.key} className={tdr}><Count value={rep.totals[m.key]} onClick={() => open(m.key, m.label, {}, userId ? '' : 'Everyone')} /></td>)}
                  {rep.snapshots.map((m) => <td key={m.key} className={`${tdr} border-l border-tertiary-100`} />)}
                </tr>
              </tbody>
            </table>
          </div>
        )
      ) : view === 'month' ? (
        <PersonMonthCards rep={rep} open={open} monthLabel={monthLabel} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
          <table className="min-w-full text-sm" data-testid="perf-days">
            <thead className="bg-canvas-muted"><tr><th className={th}>Day</th>{rep.metrics.map((m) => <th key={m.key} className={thr} title={m.hint}>{m.label}</th>)}</tr></thead>
            <tbody>
              {rep.days.map((d) => (
                <tr key={d.date} className="border-t border-tertiary-100" data-testid="perf-day">
                  <td className={`${td} whitespace-nowrap font-medium`}>{dayLabel(d.date)}</td>
                  {rep.metrics.map((m) => <td key={m.key} className={tdr}><Count value={d[m.key]} onClick={() => open(m.key, m.label, { day: d.date }, dayLabel(d.date))} /></td>)}
                </tr>
              ))}
              <tr className="border-t-2 border-tertiary-200 bg-canvas-muted font-semibold"><td className={td}>Total</td>{rep.metrics.map((m) => <td key={m.key} className={tdr}><Count value={rep.totals[m.key]} onClick={() => open(m.key, m.label, {}, 'Whole period')} /></td>)}</tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-tertiary-500">Days are Indian calendar days. A meeting or demo counts as scheduled on the day it was planned and as held on the day it took place.{!isAdmin ? ' You see your own numbers.' : ''}</p>
      <DetailsDrawer ctx={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
