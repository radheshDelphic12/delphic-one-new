import { useState } from 'react';
import { Link } from 'react-router-dom';
import { doxApi } from '../../lib/delphicone/api.js';
import { stageLabel } from '../../lib/delphicone/leadStages.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { inputCls, labelCls, today, useLoad } from './ui.jsx';

// Delphic One > Schedule: the planned meetings and demos, soonest first (the calendar of this workspace). Yours, or the ones you are tagged on; the admin sees all.
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const dayHead = (iso) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const dayKey = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default function DelphicOneSchedulePage() {
  const [range, setRange] = useState(() => ({ from: today(), to: addDays(today(), 14) }));
  const [rows] = useLoad(() => doxApi.schedule(range), [range.from, range.to], []);
  const groups = [];
  for (const r of rows || []) {
    const k = dayKey(r.meeting_at);
    if (!groups.length || groups[groups.length - 1].key !== k) groups.push({ key: k, head: dayHead(r.meeting_at), items: [] });
    groups[groups.length - 1].items.push(r);
  }
  return (
    <div className="space-y-3" data-testid="dox-schedule">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>From<input type="date" className={inputCls} aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} /></label>
        <label className={labelCls}>To<input type="date" className={inputCls} aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} /></label>
        <div className="flex gap-1 pb-1">
          {[['Today', 0], ['Next 7 days', 6], ['Next 14 days', 13], ['Next 30 days', 29]].map(([l, n]) => <button key={l} type="button" className="rounded-full border border-tertiary-200 px-3 py-1 text-xs text-tertiary-600 hover:bg-canvas-muted" onClick={() => setRange({ from: today(), to: addDays(today(), n) })}>{l}</button>)}
        </div>
      </div>
      {!rows ? <Skeleton className="h-40" /> : groups.length === 0 ? <EmptyState title="Nothing planned" description="Planned meetings and demos show here. Plan one from a lead." /> : groups.map((g) => (
        <section key={g.key} className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="schedule-day">
          <h3 className="border-b border-tertiary-100 bg-canvas-muted px-3 py-2 text-xs font-semibold uppercase tracking-wide text-tertiary-600">{g.head}</h3>
          <ul className="divide-y divide-tertiary-100">
            {g.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-3 py-2 text-sm" data-testid="schedule-item">
                <span className="w-16 shrink-0 font-semibold tabular-nums text-tertiary-900">{timeOf(r.meeting_at)}</span>
                <span className="min-w-0 flex-1">
                  <Link to={`/delphic-one/leads?open=${r.lead_id}`} className="font-medium text-primary-700 hover:underline">{r.company}</Link>
                  <span className="ml-2 rounded bg-tertiary-100 px-1.5 py-0.5 text-[11px] text-tertiary-600">{r.kind === 'demo' ? 'Demo' : 'Meeting'} · {stageLabel(r.stage)}</span>
                  <span className="block text-xs text-tertiary-500">{[r.meeting_mode === 'offline' ? `Offline${r.location ? `: ${r.location}` : ''}` : 'Online', r.duration_minutes ? `${r.duration_minutes} min` : null, r.attendees?.length ? `With ${r.attendees.join(', ')}` : null, `BDA ${r.bda || '—'}`, `Sales ${r.sales || '—'}`].filter(Boolean).join(' · ')}</span>
                  {r.note && <span className="block whitespace-pre-wrap text-xs text-tertiary-700">{r.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
