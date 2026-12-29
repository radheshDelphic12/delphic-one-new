import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import apiClient from '../../lib/apiClient.js';
import useSavedState from '../../lib/useSavedState.js';
import useLiveData from '../../lib/useLiveData.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { saveCsv } from '../../lib/saveCsv.js';
import { CHART_COLORS, chartTooltipStyle } from '../../lib/chartTheme.js';
import ChartCard from '../../components/ui/ChartCard.jsx';
import Drawer from '../../components/ui/Drawer.jsx';

// Reports > Skills trend: the skills of the requirements created and of the candidate profiles added, month by month, so the market trend
// (what is being asked for, and what is coming in) can be read at a glance. Every number opens the records behind it.
const LINE_COLORS = ['#105AA9', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9', '#EC4899', '#84CC16', '#F97316', '#14B8A6', '#6366F1', '#A16207',
  '#64748B', '#DC2626', '#0891B2', '#7C3AED', '#CA8A04', '#059669', '#DB2777', '#2563EB', '#65A30D', '#EA580C', '#0D9488', '#4F46E5', '#B45309',
  '#475569', '#BE123C', '#0369A1', '#6D28D9', '#4D7C0F'];
const METRICS = { requirements: { label: 'Requirements', one: 'requirement', blurb: 'created' }, profiles: { label: 'Profiles', one: 'profile', blurb: 'added' } };
const TYPES = [
  { value: '', label: 'All requirement types' }, { value: 'recruitment', label: 'Recruitment' }, { value: 'managed_services', label: 'Managed services' },
  { value: 'project', label: 'Project' }, { value: 'internal_hiring', label: 'Internal hiring' },
];
const SOURCES = [{ value: '', label: 'All profile sources' }, { value: 'direct', label: 'Direct' }, { value: 'vendor', label: 'Vendor' }, { value: 'linkedin', label: 'LinkedIn' }];
const field = 'rounded-xl border px-3 py-1.5 text-sm';
const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-tertiary-500';
const monthValue = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };

/** A number that opens its records. A zero is plain text. */
function Count({ value, onClick, label, strong = false, shade = 0 }) {
  if (!value) return <span className="text-tertiary-300">·</span>;
  return (
    <button type="button" data-testid="skills-count" title="Click to see the records" aria-label={label} onClick={onClick}
      className={`min-w-[2rem] rounded-md px-2 py-0.5 text-right tabular-nums text-primary-700 hover:ring-2 hover:ring-primary-300 ${strong ? 'font-bold' : 'font-semibold'}`}
      style={shade ? { background: `rgba(16, 90, 169, ${(0.06 + shade * 0.26).toFixed(2)})` } : undefined}>{value}</button>
  );
}

function Tile({ label, value, hint, onClick }) {
  return (
    <div className="rounded-xl border border-tertiary-100 bg-white p-3 shadow-card">
      <p className="text-xs text-tertiary-500">{label}</p>
      <p className="mt-0.5 font-heading text-xl font-semibold tabular-nums text-tertiary-900">
        {onClick && value ? <button type="button" onClick={onClick} className="text-primary-700 hover:underline" data-testid="skills-tile">{value}</button> : value}
      </p>
      {hint && <p className="text-[11px] text-tertiary-500">{hint}</p>}
    </div>
  );
}

/** The requirements or profiles behind one number: each opens its own page. */
function RecordsDrawer({ request, params, onClose }) {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!request) { setData(null); return undefined; }
    let live = true;
    setData(null);
    apiClient.get('/reports/skills-trend/records', { params: { ...params, ...request.params } })
      .then((res) => { if (live) setData(res.data.data); })
      .catch((e) => { if (live) { pushError(apiErrorMessage(e, 'Could not load the records'), 'Report failed'); onClose(); } });
    return () => { live = false; };
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps
  const isReq = request?.params.metric === 'requirements';
  return (
    <Drawer open={Boolean(request)} onClose={onClose} title={request?.title || ''} size="xl" tone="info">
      {!data && <p className="text-sm text-tertiary-500">Loading…</p>}
      {data && (
        <div className="space-y-2" data-testid="skills-records">
          <p className="text-xs text-tertiary-500">{data.total} {isReq ? `requirement${data.total === 1 ? '' : 's'}` : `profile${data.total === 1 ? '' : 's'}`}{data.truncated ? ` (the first ${data.records.length} are listed)` : ''}</p>
          <div className="overflow-x-auto rounded-xl border border-tertiary-100">
            <table className="min-w-full text-sm">
              <thead className="bg-tertiary-50">
                <tr>
                  {isReq
                    ? <><th className={th}>Requirement</th><th className={th}>Client</th><th className={th}>Created</th><th className={th}>Status</th><th className={`${th} text-right`}>Seats</th><th className={th}>Skills</th></>
                    : <><th className={th}>Candidate</th><th className={th}>Current role</th><th className={`${th} text-right`}>Exp (yrs)</th><th className={th}>Source</th><th className={th}>Added</th><th className={th}>Skills</th></>}
                </tr>
              </thead>
              <tbody>
                {data.records.map((r) => (
                  <tr key={r.id} className="border-t border-tertiary-100">
                    <td className="px-3 py-2 font-medium"><Link to={r.path} className="text-primary-700 hover:underline" data-testid="skills-record-link">{r.title}</Link></td>
                    {isReq ? (
                      <>
                        <td className="px-3 py-2 text-tertiary-800">{r.client ? <Link to={`/accounts/${r.client.id}`} className="hover:underline">{r.client.name}</Link> : '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-tertiary-600">{r.created}</td>
                        <td className="px-3 py-2 capitalize text-tertiary-700">{String(r.status).replace(/_/g, ' ')}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-tertiary-700">{r.seats_total}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2 text-tertiary-700">{r.designation || '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-tertiary-700">{r.experience ?? '—'}</td>
                        <td className="px-3 py-2 capitalize text-tertiary-700">{r.source}{r.vendor ? ` · ${r.vendor}` : ''}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-tertiary-600">{r.created}</td>
                      </>
                    )}
                    <td className="px-3 py-2 text-xs text-tertiary-600">{r.skills.length ? r.skills.join(', ') : '—'}</td>
                  </tr>
                ))}
                {!data.records.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-tertiary-500">Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Drawer>
  );
}

// A box shows at most this many dots, then "+n", so one very busy month cannot stretch the graph.
const MAX_DOTS = 60;

/** Months on the x axis, skills on the y axis, one dot per requirement (or profile) in each box. */
function DotGraph({ data, metric, colorOf, open, noun }) {
  return (
    <div className="max-h-[36rem] overflow-auto" data-testid="skills-dot-graph">
      <table className="min-w-full table-fixed border-collapse text-sm">
        <tbody>
          {data.skills.map((s, i) => (
            <tr key={s.key}>
              <th scope="row" className="sticky left-0 z-10 w-40 whitespace-nowrap border-r-2 border-tertiary-300 bg-white px-3 py-2 text-right text-xs font-medium text-tertiary-800">{s.label}</th>
              {data.months.map((mo) => {
                const n = s[metric].by_month[mo.key] || 0;
                const what = `${n} ${n === 1 ? noun.one : noun.label.toLowerCase()}, ${s.label}, ${mo.label}`;
                return (
                  <td key={mo.key} className="min-w-[6.5rem] border border-dashed border-tertiary-100 p-1 align-middle">
                    {n > 0 && (
                      <button type="button" title={what} aria-label={what} data-testid="skills-dot-cell" onClick={() => open(`${s.label} · ${noun.label} ${noun.blurb} in ${mo.label}`, { metric, skill: s.key, month: mo.key })}
                        className="mx-auto flex max-w-[6rem] flex-wrap items-center justify-center gap-[3px] rounded-md p-1 hover:bg-tertiary-50 hover:ring-2 hover:ring-primary-300">
                        {Array.from({ length: Math.min(n, MAX_DOTS) }, (_, d) => <span key={d} className="h-2 w-2 rounded-full" style={{ background: colorOf(i) }} />)}
                        {n > MAX_DOTS && <span className="text-[10px] font-semibold text-tertiary-600">+{n - MAX_DOTS}</span>}
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="sticky bottom-0 left-0 z-20 border-r-2 border-t-2 border-tertiary-300 bg-white" />
            {data.months.map((mo) => <th key={mo.key} scope="col" className="sticky bottom-0 z-10 whitespace-nowrap border-t-2 border-tertiary-300 bg-white px-2 py-1.5 text-center text-xs font-medium text-tertiary-600">{mo.label}</th>)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Reports > Skills trend: requirements created and profiles added per skill, month by month. */
export default function SkillsTrend() {
  const now = new Date();
  const [from, setFrom] = useSavedState('reports.skillsTrend.from', monthValue(new Date(now.getFullYear(), now.getMonth() - 5, 1)));
  const [to, setTo] = useSavedState('reports.skillsTrend.to', monthValue(now));
  const [scope, setScope] = useSavedState('reports.skillsTrend.scope', 'primary');
  const [top, setTop] = useSavedState('reports.skillsTrend.top', 10);
  const [search, setSearch] = useSavedState('reports.skillsTrend.search', '');
  const [reqType, setReqType] = useSavedState('reports.skillsTrend.type', '');
  const [client, setClient] = useSavedState('reports.skillsTrend.client', '');
  const [source, setSource] = useSavedState('reports.skillsTrend.source', '');
  const [metric, setMetric] = useSavedState('reports.skillsTrend.metric', 'requirements');
  const [lineStyle, setLineStyle] = useSavedState('reports.skillsTrend.graph', 'dots'); // dot graph (month x skill, one dot each) or lines
  const [hidden, setHidden] = useState([]); // skills switched off in the chart by clicking their legend entry
  const [records, setRecords] = useState(null);
  const [debounced, setDebounced] = useState(search);
  useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t); }, [search]);

  const valid = from && to && from <= to;
  const params = useMemo(() => ({
    date_from: `${from}-01`, date_to: lastDay(to), skill_scope: scope, top,
    ...(debounced.trim() ? { search: debounced.trim() } : {}),
    ...(reqType ? { req_type: reqType } : {}),
    ...(client ? { account_id: client } : {}),
    ...(source ? { source } : {}),
  }), [from, to, scope, top, debounced, reqType, client, source]);

  // live: refetched on every filter change and refreshed every minute while the tab is open
  const live = useLiveData(() => apiClient.get('/reports/skills-trend', { params }).then((r) => r.data.data), { deps: [JSON.stringify(params)], intervalMs: 60000, enabled: valid });
  const data = live.data;
  const m = METRICS[metric];
  const open = (title, extra) => setRecords({ title, params: extra });

  const chartData = useMemo(() => (data ? data.months.map((mo) => ({ month: mo.key, label: mo.label, ...Object.fromEntries(data.skills.map((s) => [s.key, s[metric].by_month[mo.key] || 0])) })) : []), [data, metric]);
  const maxCell = useMemo(() => Math.max(1, ...(data?.skills || []).flatMap((s) => Object.values(s[metric].by_month))), [data, metric]);
  const colorOf = (i) => LINE_COLORS[i % LINE_COLORS.length];

  function exportCsv() {
    if (!data) return;
    const rows = [
      ['Skill', ...data.months.map((mo) => `${mo.label} ${METRICS.requirements.label}`), 'Requirements total', ...data.months.map((mo) => `${mo.label} ${METRICS.profiles.label}`), 'Profiles total'],
      ...data.skills.map((s) => [s.label, ...data.months.map((mo) => s.requirements.by_month[mo.key] || 0), s.requirements.total, ...data.months.map((mo) => s.profiles.by_month[mo.key] || 0), s.profiles.total]),
      ['Any of these skills', ...data.months.map((mo) => data.totals.requirements.by_month[mo.key] || 0), data.totals.requirements.total, ...data.months.map((mo) => data.totals.profiles.by_month[mo.key] || 0), data.totals.profiles.total],
    ];
    saveCsv(`skills-trend-${from}-to-${to}.csv`, rows);
  }
  const reset = () => { setScope('primary'); setTop(10); setSearch(''); setReqType(''); setClient(''); setSource(''); };
  const filtered = scope !== 'primary' || top !== 10 || search || reqType || client || source;

  return (
    <div className="space-y-4" data-testid="skills-trend">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-tertiary-100 bg-white p-3 shadow-card">
        <label className="text-xs font-medium text-tertiary-600">From month<input type="month" className={`${field} mt-1 block`} value={from} max={to} onChange={(e) => setFrom(e.target.value)} data-testid="skills-from" /></label>
        <label className="text-xs font-medium text-tertiary-600">To month<input type="month" className={`${field} mt-1 block`} value={to} min={from} onChange={(e) => setTo(e.target.value)} data-testid="skills-to" /></label>
        <label className="text-xs font-medium text-tertiary-600">Skills counted
          <select className={`${field} mt-1 block`} value={scope} onChange={(e) => setScope(e.target.value)} data-testid="skills-scope"><option value="primary">Primary skills</option><option value="all">Primary + secondary</option></select>
        </label>
        <label className="text-xs font-medium text-tertiary-600">Top skills
          <select className={`${field} mt-1 block`} value={top} onChange={(e) => setTop(Number(e.target.value))} data-testid="skills-top">{[5, 8, 10, 15, 20, 30].map((n) => <option key={n} value={n}>Top {n}</option>)}</select>
        </label>
        <label className="text-xs font-medium text-tertiary-600">Search skill<input type="search" className={`${field} mt-1 block w-40`} placeholder="e.g. java" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="skills-search" /></label>
        <label className="text-xs font-medium text-tertiary-600">Requirement type<select className={`${field} mt-1 block`} value={reqType} onChange={(e) => setReqType(e.target.value)} data-testid="skills-type">{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
        <label className="text-xs font-medium text-tertiary-600">Client<select className={`${field} mt-1 block max-w-[12rem]`} value={client} onChange={(e) => setClient(e.target.value)} data-testid="skills-client"><option value="">All clients</option>{(data?.clients || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="text-xs font-medium text-tertiary-600">Profile source<select className={`${field} mt-1 block`} value={source} onChange={(e) => setSource(e.target.value)} data-testid="skills-source">{SOURCES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
        {filtered && <button type="button" className="btn-ghost text-sm" onClick={reset}>Clear filters</button>}
        <button type="button" className="btn-secondary ml-auto text-sm" onClick={exportCsv} disabled={!data}>Export CSV</button>
      </div>
      {!valid && <p className="rounded-xl bg-warning-50 px-3 py-2 text-sm text-warning-800">Choose a start month that is not after the end month.</p>}
      {client && <p className="text-xs text-tertiary-500">The client filter narrows the requirements only; candidate profiles are not tied to a client.</p>}

      {live.loading && !data ? <p className="rounded-xl border border-tertiary-100 bg-white p-6 text-sm text-tertiary-500">Loading…</p> : data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Requirements created" value={data.summary.requirements} hint={`${from} to ${to}`} onClick={() => open('Requirements created', { metric: 'requirements' })} />
            <Tile label="Profiles added" value={data.summary.profiles} hint="in the same months" onClick={() => open('Profiles added', { metric: 'profiles' })} />
            <Tile label="Skills" value={`${data.summary.skills_shown}${data.summary.skills_matching > data.summary.skills_shown ? ` of ${data.summary.skills_matching}` : ''}`} hint={data.summary.skills_matching > data.summary.skills_shown ? 'showing the top ones; raise Top skills to see more' : 'with at least one requirement or profile'} />
            <Tile label="No skills listed" value={`${data.summary.no_skills.requirements} req · ${data.summary.no_skills.profiles} prof`} hint="cannot be counted under any skill" />
          </div>
          <div className="flex gap-2 text-[11px] text-tertiary-500">
            {data.summary.no_skills.requirements > 0 && <button type="button" className="text-primary-700 hover:underline" onClick={() => open('Requirements with no skills listed', { metric: 'requirements', skill: 'none' })}>See requirements with no skills</button>}
            {data.summary.no_skills.profiles > 0 && <button type="button" className="text-primary-700 hover:underline" onClick={() => open('Profiles with no skills listed', { metric: 'profiles', skill: 'none' })}>See profiles with no skills</button>}
          </div>

          {data.skills.length === 0 ? (
            <p className="rounded-xl border border-tertiary-100 bg-white p-8 text-center text-sm text-tertiary-500" data-testid="skills-empty">No requirements or profiles with skills in these months{debounced ? ` for “${debounced}”` : ''}. Widen the months or clear a filter.</p>
          ) : (
            <>
              <ChartCard
                title={`${m.label} ${m.blurb} per month, by skill`}
                subtitle={lineStyle === 'dots' ? `Months across, skills down. One dot is one ${m.one}; click a box to see its records.` : 'Each line is a skill. Click a legend name to hide or show it; click a point to see its records.'}
                action={
                  <div className="flex flex-wrap items-center justify-end gap-2">
                  <div className="inline-flex rounded-xl border border-tertiary-100 bg-white p-0.5 text-xs" role="group" aria-label="Chart style">
                    {[['dots', 'Dot graph'], ['line', 'Line']].map(([k, l]) => (
                      <button key={k} type="button" aria-pressed={lineStyle === k} data-testid={`skills-style-${k}`} onClick={() => setLineStyle(k)} className={`rounded-[10px] px-3 py-1.5 font-medium ${lineStyle === k ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{l}</button>
                    ))}
                  </div>
                  <div className="inline-flex rounded-xl border border-tertiary-100 bg-white p-0.5 text-xs" role="tablist" aria-label="What to chart">
                    {Object.entries(METRICS).map(([k, v]) => (
                      <button key={k} type="button" role="tab" aria-selected={metric === k} data-testid={`skills-metric-${k}`} onClick={() => setMetric(k)} className={`rounded-[10px] px-3 py-1.5 font-medium ${metric === k ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{v.label}</button>
                    ))}
                  </div>
                  </div>
                }
              >
                {lineStyle === 'dots' ? <DotGraph data={data} metric={metric} colorOf={colorOf} open={open} noun={m} /> : (
                <div style={{ height: 340 }} data-testid="skills-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ left: 0, right: 16, top: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend wrapperStyle={{ fontSize: 12, cursor: 'pointer' }} onClick={(e) => setHidden((h) => (h.includes(e.dataKey) ? h.filter((x) => x !== e.dataKey) : [...h, e.dataKey]))} />
                      {data.skills.map((s, i) => (
                        <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={colorOf(i)} strokeWidth={2} dot={{ r: 3, fill: colorOf(i), strokeWidth: 0 }} hide={hidden.includes(s.key)}
                          activeDot={{ r: 6, cursor: 'pointer', onClick: (_e, p) => open(`${s.label} · ${m.label} ${m.blurb} in ${p.payload.label}`, { metric, skill: s.key, month: p.payload.month }) }} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                )}
              </ChartCard>

              <section className="rounded-xl border border-tertiary-100 bg-white shadow-card">
                <div className="border-b border-tertiary-100 px-4 py-3"><h3 className="font-heading text-sm font-semibold text-tertiary-900">{m.label} {m.blurb}, skill by month</h3><p className="text-xs text-tertiary-500">A {m.one} with several skills counts under each of them. Click any number to see the {m.label.toLowerCase()}.</p></div>
                <div className="max-h-[32rem] overflow-auto">
                  <table className="min-w-full text-sm" data-testid="skills-matrix">
                    <thead>
                      <tr>
                        <th className="sticky left-0 top-0 z-30 border-b bg-tertiary-50 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-tertiary-500">Skill</th>
                        {data.months.map((mo) => <th key={mo.key} className="sticky top-0 z-20 whitespace-nowrap border-b bg-tertiary-50 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-tertiary-500">{mo.label}</th>)}
                        <th className="sticky top-0 z-20 border-b bg-tertiary-50 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-tertiary-700">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.skills.map((s, i) => (
                        <tr key={s.key} className="border-t border-tertiary-100" data-testid="skills-row">
                          <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-1.5 font-medium text-tertiary-900"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: colorOf(i) }} />{s.label}</td>
                          {data.months.map((mo) => {
                            const v = s[metric].by_month[mo.key] || 0;
                            return <td key={mo.key} className="px-1.5 py-1 text-right"><Count value={v} shade={v / maxCell} label={`${v} ${m.label.toLowerCase()}, ${s.label}, ${mo.label}`} onClick={() => open(`${s.label} · ${m.label} ${m.blurb} in ${mo.label}`, { metric, skill: s.key, month: mo.key })} /></td>;
                          })}
                          <td className="px-1.5 py-1 text-right"><Count strong value={s[metric].total} label={`${s[metric].total} ${m.label.toLowerCase()}, ${s.label}, all months`} onClick={() => open(`${s.label} · ${m.label} ${m.blurb}, all months`, { metric, skill: s.key })} /></td>
                        </tr>
                      ))}
                      <tr className="border-t-2 border-tertiary-200 bg-tertiary-50/60">
                        <td className="sticky left-0 z-10 whitespace-nowrap bg-tertiary-50 px-3 py-1.5 text-xs font-semibold text-tertiary-700" title="Each requirement or profile once, however many of these skills it lists">Any of these skills</td>
                        {data.months.map((mo) => <td key={mo.key} className="px-1.5 py-1 text-right"><Count strong value={data.totals[metric].by_month[mo.key] || 0} label={`${m.label} with any of these skills, ${mo.label}`} onClick={() => open(`Any of these skills · ${m.label} ${m.blurb} in ${mo.label}`, { metric, skill: '*', month: mo.key })} /></td>)}
                        <td className="px-1.5 py-1 text-right"><Count strong value={data.totals[metric].total} label={`${m.label} with any of these skills, all months`} onClick={() => open(`Any of these skills · ${m.label} ${m.blurb}, all months`, { metric, skill: '*' })} /></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-xl border border-tertiary-100 bg-white shadow-card" data-testid="skills-balance">
                <div className="border-b border-tertiary-100 px-4 py-3"><h3 className="font-heading text-sm font-semibold text-tertiary-900">Demand and supply</h3><p className="text-xs text-tertiary-500">Requirements asking for a skill against profiles that have it, over the whole period. A positive gap means more profiles are coming in than requirements.</p></div>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-tertiary-50"><tr><th className={th}>Skill</th><th className={`${th} text-right`}>Requirements</th><th className={`${th} text-right`}>Profiles</th><th className={`${th} text-right`}>Profiles - requirements</th></tr></thead>
                    <tbody>
                      {data.skills.map((s) => {
                        const gap = s.profiles.total - s.requirements.total;
                        return (
                          <tr key={s.key} className="border-t border-tertiary-100">
                            <td className="px-3 py-1.5 font-medium text-tertiary-900">{s.label}</td>
                            <td className="px-3 py-1.5 text-right"><Count value={s.requirements.total} label={`${s.requirements.total} requirements, ${s.label}`} onClick={() => open(`${s.label} · Requirements created`, { metric: 'requirements', skill: s.key })} /></td>
                            <td className="px-3 py-1.5 text-right"><Count value={s.profiles.total} label={`${s.profiles.total} profiles, ${s.label}`} onClick={() => open(`${s.label} · Profiles added`, { metric: 'profiles', skill: s.key })} /></td>
                            <td className={`px-3 py-1.5 text-right tabular-nums font-medium ${gap < 0 ? 'text-danger-700' : gap > 0 ? 'text-success-700' : 'text-tertiary-500'}`}>{gap > 0 ? `+${gap}` : gap}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      )}
      <RecordsDrawer request={records} params={params} onClose={() => setRecords(null)} />
    </div>
  );
}
