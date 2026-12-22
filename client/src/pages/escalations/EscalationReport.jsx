import { useMemo, useState } from 'react';
import { ACTIVE_STATUSES, duration } from '../../lib/escalations.js';

const INPUT = 'mt-1 block h-9 rounded-lg border border-tertiary-200 px-3 text-sm';
const average = (list) => (list.length ? duration(list.reduce((a, b) => a + b, 0) / list.length) : '—');
const day = (v) => new Date(v).toLocaleDateString('en-CA');

const COLUMNS = [
  { label: 'Raised', test: () => true },
  { label: 'Open', test: (r) => ACTIVE_STATUSES.includes(r.status) },
  { label: 'Responded late', test: (r) => r.ack_late },
  { label: 'Resolved late', test: (r) => r.resolve_late },
];

/** Counts by priority, category and what it was about, with response and resolve times. Every count opens its records. */
export default function EscalationReport({ rows, onDrill }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const inPeriod = useMemo(() => rows.filter((r) => (!from || day(r.created_at) >= from) && (!to || day(r.created_at) <= to)), [rows, from, to]);

  const table = (title, keyOf) => {
    const groups = new Map();
    for (const r of inPeriod) groups.set(keyOf(r), [...(groups.get(keyOf(r)) || []), r]);
    const sorted = [...groups].sort((a, b) => (title === 'Priority' ? a[0].localeCompare(b[0]) : b[1].length - a[1].length));
    return (
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-tertiary-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">{title}</th>
              {COLUMNS.map((c) => <th key={c.label} className="px-3 py-2.5 text-right font-medium">{c.label}</th>)}
              <th className="px-3 py-2.5 text-right font-medium">Avg. response</th>
              <th className="px-4 py-2.5 text-right font-medium">Avg. resolve</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(([key, list]) => (
              <tr key={key} className="border-t">
                <td className="px-4 py-2 font-medium text-tertiary-900">{key}</td>
                {COLUMNS.map((c) => {
                  const hit = list.filter(c.test);
                  return <td key={c.label} className="px-3 py-2 text-right">{hit.length ? <button type="button" className="text-primary-700 hover:underline" onClick={() => onDrill(`${key}: ${c.label.toLowerCase()}`, hit)}>{hit.length}</button> : <span className="text-tertiary-400">0</span>}</td>;
                })}
                <td className="px-3 py-2 text-right text-tertiary-700">{average(list.filter((r) => r.acknowledged_at).map((r) => new Date(r.acknowledged_at) - new Date(r.created_at)))}</td>
                <td className="px-4 py-2 text-right text-tertiary-700">{average(list.filter((r) => r.resolved_at).map((r) => new Date(r.resolved_at) - new Date(r.created_at)))}</td>
              </tr>
            ))}
            {!sorted.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-tertiary-500">No escalations in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="text-xs font-medium text-tertiary-600">Raised from<input type="date" className={INPUT} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-tertiary-600">Raised to<input type="date" className={INPUT} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {table('Priority', (r) => r.priority)}
      {table('Category', (r) => r.category)}
      {table('About', (r) => r.link_label || 'General')}
    </div>
  );
}
