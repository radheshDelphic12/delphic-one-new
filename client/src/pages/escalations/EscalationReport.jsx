import { useMemo, useState } from 'react';
import { ACTIVE_STATUSES, duration, LINK_KIND_LABEL, linksOf } from '../../lib/escalations.js';
import { saveCsv } from '../../lib/saveCsv.js';
import LinkFilters, { matchesLinks, NO_LINK_FILTER } from './LinkFilters.jsx';

const INPUT = 'mt-1 block h-9 rounded-lg border border-tertiary-200 px-3 text-sm';
const average = (list) => (list.length ? duration(list.reduce((a, b) => a + b, 0) / list.length) : '—');
const day = (v) => new Date(v).toLocaleDateString('en-CA');
const responseMs = (list) => list.filter((r) => r.acknowledged_at).map((r) => new Date(r.acknowledged_at) - new Date(r.created_at));
const resolveMs = (list) => list.filter((r) => r.resolved_at).map((r) => new Date(r.resolved_at) - new Date(r.created_at));

const COLUMNS = [
  { label: 'Raised', test: () => true },
  { label: 'Open', test: (r) => ACTIVE_STATUSES.includes(r.status) },
  { label: 'Responded late', test: (r) => r.ack_late },
  { label: 'Resolved late', test: (r) => r.resolve_late },
];

/**
 * Summary of escalations for a period: headline numbers, then counts by priority, category, client, project, contract and resource (a person involved),
 * with response and resolve times. An escalation linked to several clients (projects ...) counts under each. Every count opens its records.
 */
export default function EscalationReport({ rows, onDrill }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [linkFilter, setLinkFilter] = useState(NO_LINK_FILTER);
  const inPeriod = useMemo(() => rows.filter((r) => (!from || day(r.created_at) >= from) && (!to || day(r.created_at) <= to) && matchesLinks(r, linkFilter)), [rows, from, to, linkFilter]);

  // [{ key, label, list }] for one way of grouping; keysOf returns [{ key, label }] (none = not counted here)
  const groupsOf = (keysOf) => {
    const groups = new Map();
    for (const r of inPeriod) for (const k of keysOf(r)) groups.set(k.key, { label: k.label, list: [...(groups.get(k.key)?.list || []), r] });
    return [...groups].map(([key, g]) => ({ key, ...g }));
  };
  const byField = (field) => (r) => [{ key: r[field], label: r[field] }];
  const byLink = (kind) => (r) => linksOf(r, kind).map((l) => ({ key: l.id, label: l.label }));
  const dimensions = [
    { title: 'Priority', keysOf: byField('priority'), order: (a, b) => a.label.localeCompare(b.label) },
    { title: 'Category', keysOf: byField('category') },
    { title: LINK_KIND_LABEL.client, keysOf: byLink('client') },
    { title: LINK_KIND_LABEL.project, keysOf: byLink('project') },
    { title: LINK_KIND_LABEL.contract, keysOf: byLink('contract') },
    { title: LINK_KIND_LABEL.resource, keysOf: byLink('resource') },
    { title: 'Also about', keysOf: (r) => (r.link_label && !['project', 'client'].includes(r.link_type) ? [{ key: r.link_label, label: r.link_label }] : []) },
  ];

  const open = inPeriod.filter((r) => ACTIVE_STATUSES.includes(r.status));
  const done = inPeriod.filter((r) => r.resolved_at);
  const headline = [
    { label: 'Raised', list: inPeriod },
    { label: 'Open now', list: open },
    { label: 'Resolved', list: done },
    { label: 'Responded late', list: inPeriod.filter((r) => r.ack_late) },
    { label: 'Resolved late', list: inPeriod.filter((r) => r.resolve_late) },
  ];

  const exportCsv = () => {
    const out = [['Group by', 'Name', ...COLUMNS.map((c) => c.label), 'Avg. response', 'Avg. resolve']];
    for (const d of dimensions) for (const g of groupsOf(d.keysOf)) out.push([d.title, g.label, ...COLUMNS.map((c) => g.list.filter(c.test).length), average(responseMs(g.list)), average(resolveMs(g.list))]);
    saveCsv('escalations-summary.csv', out);
  };

  const table = ({ title, keysOf, order }) => {
    const sorted = groupsOf(keysOf).sort(order || ((a, b) => b.list.length - a.list.length || a.label.localeCompare(b.label)));
    if (!sorted.length && title !== 'Priority' && title !== 'Category') return null;
    return (
      <div key={title} className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid={`escalation-report-${title.toLowerCase().replace(/\s+/g, '-')}`}>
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
            {sorted.map((g) => (
              <tr key={g.key} className="border-t">
                <td className="px-4 py-2 font-medium text-tertiary-900">{g.label}</td>
                {COLUMNS.map((c) => {
                  const hit = g.list.filter(c.test);
                  return <td key={c.label} className="px-3 py-2 text-right">{hit.length ? <button type="button" className="text-primary-700 hover:underline" onClick={() => onDrill(`${g.label}: ${c.label.toLowerCase()}`, hit)}>{hit.length}</button> : <span className="text-tertiary-400">0</span>}</td>;
                })}
                <td className="px-3 py-2 text-right text-tertiary-700">{average(responseMs(g.list))}</td>
                <td className="px-4 py-2 text-right text-tertiary-700">{average(resolveMs(g.list))}</td>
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
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-tertiary-600">Raised from<input type="date" className={INPUT} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-tertiary-600">Raised to<input type="date" className={INPUT} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <LinkFilters rows={rows} value={linkFilter} onChange={setLinkFilter} />
        {(from || to || Object.values(linkFilter).some(Boolean)) && <button type="button" className="pb-2 text-sm text-primary-700 hover:underline" onClick={() => { setFrom(''); setTo(''); setLinkFilter(NO_LINK_FILTER); }}>Clear all filters</button>}
        <button type="button" className="btn-secondary ml-auto" onClick={exportCsv} disabled={!inPeriod.length}>Export summary CSV</button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="escalation-report-summary">
        {headline.map((h) => (
          <button type="button" key={h.label} disabled={!h.list.length} onClick={() => onDrill(h.label, h.list)} className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3 text-left shadow-card enabled:hover:border-primary-300">
            <span className="block text-xs text-tertiary-500">{h.label}</span>
            <span className="block text-2xl font-semibold text-tertiary-900">{h.list.length}</span>
          </button>
        ))}
        <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3 shadow-card"><span className="block text-xs text-tertiary-500">Avg. response</span><span className="block text-2xl font-semibold text-tertiary-900">{average(responseMs(inPeriod))}</span></div>
        <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3 shadow-card"><span className="block text-xs text-tertiary-500">Avg. resolve</span><span className="block text-2xl font-semibold text-tertiary-900">{average(resolveMs(inPeriod))}</span></div>
      </div>

      {dimensions.map(table)}
    </div>
  );
}
