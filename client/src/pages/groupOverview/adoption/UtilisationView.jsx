import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronDown, CircleSlash, Gauge, Layers, Search, ThumbsUp, Users } from 'lucide-react';
import { Card, InfoPopover, PctBar, StatusBadge, UseTag, ago, Empty, STATUS } from './adoptionUi.jsx';
import FeatureDrawer from './FeatureDrawer.jsx';

const FILTERS = [
  ['all', 'All'], ['healthy', 'Well used'], ['low', 'Partly used'], ['under', 'Under-used'], ['unused', 'Not used'], ['occasional', 'Occasional'], ['measuring', 'Measuring'],
];
const TONE = {
  emerald: 'bg-emerald-50 text-emerald-700', amber: 'bg-amber-50 text-amber-700', rose: 'bg-rose-50 text-rose-700', primary: 'bg-primary-50 text-primary-700', slate: 'bg-tertiary-100 text-tertiary-600',
};

function Tile({ label, value, hint, icon: Icon, tone, onClick, active }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-tertiary-500">{label}</p>
        <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl ${TONE[tone]}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
      </div>
      <p className="mt-2 font-heading text-3xl font-bold leading-none tracking-tight text-tertiary-900">{value}</p>
      <p className="mt-2 text-xs text-tertiary-500">{hint}</p>
    </>
  );
  const cls = `rounded-2xl border bg-white p-4 text-left shadow-card transition-all ${active ? 'border-primary-400 ring-2 ring-primary-100' : 'border-tertiary-200'}`;
  return onClick
    ? <button type="button" onClick={onClick} className={`${cls} hover:-translate-y-0.5 hover:shadow-md`}>{body}</button>
    : <div className={cls}>{body}</div>;
}

function heatClass(v) {
  if (v === null || v === undefined) return 'bg-tertiary-50 text-tertiary-300';
  if (v >= 60) return 'bg-emerald-500 text-white';
  if (v >= 40) return 'bg-emerald-300 text-emerald-950';
  if (v >= 20) return 'bg-amber-300 text-amber-950';
  if (v >= 5) return 'bg-orange-300 text-orange-950';
  return 'bg-rose-300 text-rose-950';
}

function Heatmap({ heatmap, onPick }) {
  return (
    <Card title="Which company uses what" hint="Average use of the daily, weekly and monthly features in each area. Click a square to see those features." pad={false}>
      <div className="overflow-x-auto p-4 sm:p-5">
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-40 min-w-[9rem] bg-white" />
              {heatmap.groups.map((g) => (
                <th key={g} className="h-36 w-9 min-w-[2.25rem] align-bottom pb-1 text-[11px] font-medium text-tertiary-600">
                  <span className="inline-block whitespace-nowrap [writing-mode:vertical-rl] rotate-180">{g}</span>
                </th>
              ))}
              <th className="w-14 pl-2 text-right font-semibold text-tertiary-700">Overall</th>
            </tr>
          </thead>
          <tbody>
            {heatmap.orgs.map((o, i) => (
              <tr key={o.id}>
                <th scope="row" className="sticky left-0 z-10 max-w-[10rem] truncate bg-white pr-2 text-left text-[13px] font-medium text-tertiary-800">{o.name}</th>
                {heatmap.cells[i].map((v, j) => (
                  <td key={heatmap.groups[j]}>
                    <button type="button" disabled={v === null} onClick={() => onPick(o.id, heatmap.groups[j])}
                      title={v === null ? `${o.name}: ${heatmap.groups[j]} does not apply` : `${o.name}, ${heatmap.groups[j]}: ${v}%`}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg text-[11px] font-semibold transition-transform enabled:hover:scale-110 ${heatClass(v)}`}>
                      {v === null ? '' : v}
                    </button>
                  </td>
                ))}
                <td className="pl-2 text-right text-[13px] font-semibold text-tertiary-900">{o.score === null ? '-' : `${o.score}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Trend({ f }) {
  if (f.pct === null || f.prev_pct === null || ['measuring', 'occasional', 'no_audience', 'external'].includes(f.status)) return null;
  const d = f.pct - f.prev_pct;
  if (!d) return <span className="text-[11px] text-tertiary-400">no change</span>;
  const up = d > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return <span className={`inline-flex items-center text-[11px] font-semibold ${up ? 'text-emerald-600' : 'text-rose-600'}`}><Icon className="h-3 w-3" aria-hidden="true" />{Math.abs(d)} pts</span>;
}

function FeatureRow({ f, onOpen }) {
  const showBar = !['measuring', 'no_audience'].includes(f.status);
  const figure = f.status === 'external' ? `${f.used} outside` : f.eligible ? `${f.used} of ${f.eligible}` : '-';
  return (
    <li className="group border-t border-tertiary-100 first:border-t-0">
      <div role="button" tabIndex={0} onClick={() => onOpen()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
        className="grid cursor-pointer items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-tertiary-50/70 focus-visible:bg-tertiary-50 focus-visible:outline-none max-lg:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,2.4fr)_5rem_minmax(0,2fr)_7.5rem_6.5rem_2rem]">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-tertiary-900">{f.name}</p>
          <p className="truncate text-xs text-tertiary-500">{f.where}</p>
        </div>
        <div className="max-lg:hidden"><UseTag use={f.use} /></div>
        <div className="max-lg:order-last max-lg:col-span-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-tertiary-700">{figure}</span>
            <span className="flex items-center gap-2">
              <Trend f={f} />
              <span className="min-w-[2.5rem] text-right text-sm font-semibold text-tertiary-900">{f.pct === null || !showBar ? '-' : `${f.pct}%`}</span>
            </span>
          </div>
          {showBar && <PctBar value={f.pct} status={f.status} className="mt-1.5" />}
        </div>
        <div className="max-lg:justify-self-end"><StatusBadge status={f.status} /></div>
        <p className="text-xs text-tertiary-500 max-lg:hidden">{f.last_at ? ago(f.last_at) : '-'}</p>
        <div className="max-lg:hidden"><InfoPopover feature={f} onOpenPeople={(b) => onOpen(b)} /></div>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 pb-3 lg:hidden">
        <p className="text-xs text-tertiary-500">{f.last_at ? `Last used ${ago(f.last_at)}` : 'Not used yet'} · <UseTag use={f.use} /></p>
        <InfoPopover feature={f} onOpenPeople={(b) => onOpen(b)} />
      </div>
    </li>
  );
}

function GroupBlock({ group, open, onToggle, onOpenFeature, forceOpen }) {
  const counts = group.features.reduce((a, f) => ({ ...a, [f.status]: (a[f.status] || 0) + 1 }), {});
  const isOpen = open || forceOpen;
  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-200 bg-white shadow-card">
      <button type="button" onClick={onToggle} aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5 text-left transition-colors hover:bg-tertiary-50/60 sm:px-5">
        <ChevronDown className={`h-4 w-4 shrink-0 text-tertiary-500 transition-transform ${isOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1 font-heading text-[15px] font-semibold tracking-tight text-tertiary-900">{group.name}<span className="ml-2 text-xs font-normal text-tertiary-500">{group.features.length} features</span></span>
        <span className="flex items-center gap-1.5 text-xs">
          {['healthy', 'low', 'under', 'unused'].map((k) => counts[k] ? (
            <span key={k} title={STATUS[k].label} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ring-1 ring-inset ${STATUS[k].badge}`}>{counts[k]}</span>
          ) : null)}
        </span>
        <span className="flex w-40 items-center gap-2 max-sm:w-full">
          <PctBar value={group.adoption} status={group.adoption === null ? 'measuring' : group.adoption >= 50 ? 'healthy' : group.adoption >= 20 ? 'low' : 'unused'} />
          <span className="w-9 text-right text-sm font-semibold text-tertiary-900">{group.adoption === null ? '-' : `${group.adoption}%`}</span>
        </span>
      </button>
      {isOpen && (
        <>
          <div className="hidden grid-cols-[minmax(0,2.4fr)_5rem_minmax(0,2fr)_7.5rem_6.5rem_2rem] gap-x-4 border-t border-tertiary-100 bg-tertiary-50/60 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-tertiary-500 lg:grid">
            <span>Feature</span><span>Should be</span><span>People using it</span><span>Status</span><span>Last used</span><span />
          </div>
          <ul>{group.features.map((f) => <FeatureRow key={f.key} f={f} onOpen={(b) => onOpenFeature(f, b)} />)}</ul>
        </>
      )}
    </section>
  );
}

/** Feature utilisation: the headline numbers, a company-by-area heatmap, and every feature grouped by area with its percentage, status and reason. */
export default function UtilisationView({ data, days, orgId, onOrgChange }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [area, setArea] = useState('');
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [drawer, setDrawer] = useState(null);

  const all = useMemo(() => data.groups.flatMap((g) => g.features), [data]);
  const counts = useMemo(() => {
    const c = { all: all.length };
    all.forEach((f) => { c[f.status] = (c[f.status] || 0) + 1; });
    return c;
  }, [all]);

  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return data.groups
      .filter((g) => !area || g.name === area)
      .map((g) => ({ ...g, features: g.features.filter((f) => (filter === 'all' || f.status === filter) && (!needle || `${f.name} ${f.where || ''}`.toLowerCase().includes(needle))) }))
      .filter((g) => g.features.length);
  }, [data, filter, search, area]);

  const k = data.kpis;
  const forceOpen = filter !== 'all' || Boolean(search.trim()) || Boolean(area);
  const toggle = (name) => setOpenGroups((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const allOpen = groups.length > 0 && groups.every((g) => openGroups.has(g.name) || forceOpen);
  const measured = k.features - k.measuring;

  return (
    <div className="space-y-5">
      {k.measuring > 0 && (
        <div className="flex gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <Activity className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <b>{k.measuring} features</b> save nothing of their own (reports, dashboards, calendars), so they are measured by how many people open them. Counting {data.tracking_since ? `started on ${new Date(data.tracking_since).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'starts with the first screen opened'}; a fair percentage appears after about three days of data. The other {measured} are measured from their saved records, including history.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Tile label="Adoption score" value={k.adoption === null ? '-' : `${k.adoption}%`} hint="Average use of daily, weekly and monthly features" icon={Gauge} tone="primary" />
        <Tile label="Features tracked" value={k.features} hint={`${measured} measured now`} icon={Layers} tone="slate" onClick={() => setFilter('all')} active={filter === 'all'} />
        <Tile label="Well used" value={k.healthy} hint="Most of the people who should use them do" icon={ThumbsUp} tone="emerald" onClick={() => setFilter('healthy')} active={filter === 'healthy'} />
        <Tile label="Under-used" value={k.low + k.under} hint="Used by some people, not by most" icon={AlertTriangle} tone="amber" onClick={() => setFilter('under')} active={filter === 'under'} />
        <Tile label="Not used" value={k.unused} hint={`Nobody in the last ${days} days`} icon={CircleSlash} tone="rose" onClick={() => setFilter('unused')} active={filter === 'unused'} />
        <Tile label="Active, last 24 h" value={k.active_24h} hint={`of ${k.people} people`} icon={Users} tone="primary" />
      </div>

      {!orgId && data.heatmap.orgs.length > 1 && (
        <Heatmap heatmap={data.heatmap} onPick={(org, group) => { onOrgChange(org); setArea(group); setFilter('all'); }} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a feature" aria-label="Search a feature" className="w-full rounded-xl border border-tertiary-200 bg-white py-2 pl-9 pr-3 text-sm" />
        </div>
        <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Area" className="rounded-xl border border-tertiary-200 bg-white px-3 py-2 text-sm">
          <option value="">All areas</option>
          {data.groups.map((g) => <option key={g.name} value={g.name}>{g.name}</option>)}
        </select>
        <button type="button" className="btn-secondary !py-2 text-sm" onClick={() => setOpenGroups(allOpen ? new Set() : new Set(groups.map((g) => g.name)))} disabled={forceOpen}>
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>
      <div className="-mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
        {FILTERS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium transition-colors ${filter === key ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-200 bg-white text-tertiary-700 hover:border-primary-300'}`}>
            {label}<span className={`text-xs ${filter === key ? 'text-white/80' : 'text-tertiary-400'}`}>{counts[key] || 0}</span>
          </button>
        ))}
      </div>

      {groups.length === 0 ? <Empty>No feature matches this filter.</Empty> : (
        <div className="space-y-3">
          {groups.map((g) => <GroupBlock key={g.name} group={g} open={openGroups.has(g.name)} forceOpen={forceOpen} onToggle={() => toggle(g.name)} onOpenFeature={(f, bucket) => setDrawer({ f, bucket })} />)}
        </div>
      )}

      <FeatureDrawer feature={drawer?.f || null} initialBucket={drawer?.bucket} days={days} orgId={orgId} onClose={() => setDrawer(null)} />
    </div>
  );
}
