import useSavedState from '../../lib/useSavedState.js';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { saveCsv } from '../../lib/saveCsv.js';
import Drawer from '../../components/ui/Drawer.jsx';

const GROUPS = [
  { value: 'none', label: 'All requirements', head: 'Requirements' },
  { value: 'recruiter', label: 'Recruiter', head: 'Recruiter' },
  { value: 'sales', label: 'Sales POC', head: 'Sales POC' },
  { value: 'bda', label: 'BDA POC', head: 'BDA POC' },
];
const TYPES = [
  { value: '', label: 'All requirement types' },
  { value: 'recruitment', label: 'Recruitment' },
  { value: 'managed_services', label: 'Managed services' },
  { value: 'project', label: 'Project' },
  { value: 'internal_hiring', label: 'Internal hiring' },
];
const field = 'rounded-xl border px-3 py-1.5 text-sm';
const monthValue = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};
const rowParam = (r) => (r.id === 'all' ? undefined : r.id); // the single "All requirements" row has no person to narrow to
const pct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`); // no new seats = no rate
const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-tertiary-500';

const hasData = (c) => Boolean(c && (c.requirements || c.seats_closed));

/** One cell: the rate, with closed and new seats below. An empty cell is plain text; every other opens its requirements. */
function Rate({ cell, onClick, label, strong = false }) {
  if (!hasData(cell)) return <span className="text-tertiary-300">·</span>;
  return (
    <button type="button" data-testid="closure-rate-cell" title="Click to see the requirements" aria-label={label} onClick={onClick} className="rounded-md px-1.5 py-0.5 text-right hover:bg-primary-50">
      <span className={`block tabular-nums text-primary-700 ${strong ? 'font-bold' : 'font-semibold'}`}>{pct(cell.rate)}</span>
      <span className="block text-[11px] tabular-nums text-tertiary-500">{cell.seats_closed} closed · {cell.seats_total} new</span>
    </button>
  );
}

/** The requirements behind one number: each opens its own page. */
function RecordsDrawer({ request, onClose }) {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!request) { setData(null); return undefined; }
    let live = true;
    setData(null);
    apiClient.get('/reports/closure-rate/records', { params: request.params })
      .then((res) => { if (live) setData(res.data.data); })
      .catch((e) => { if (live) { pushError(apiErrorMessage(e, 'Could not load the requirements'), 'Report failed'); onClose(); } });
    return () => { live = false; };
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Drawer open={Boolean(request)} onClose={onClose} title={request?.title || ''} size="xl" tone="info">
      {!data && <p className="text-sm text-tertiary-500">Loading…</p>}
      {data && (
        <div className="space-y-2" data-testid="closure-rate-records">
          <p className="text-xs text-tertiary-500">
            {data.total} requirement{data.total === 1 ? '' : 's'}: {data.seats_closed} seat{data.seats_closed === 1 ? '' : 's'} closed, {data.seats_total} new seat{data.seats_total === 1 ? '' : 's'} ({pct(data.seats_total ? (data.seats_closed / data.seats_total) * 100 : null)}){data.truncated ? '. The first 1000 are shown' : ''}. Click a title to open it.
          </p>
          <div className="overflow-x-auto rounded-xl border border-tertiary-100">
            <table className="min-w-full text-sm">
              <thead className="bg-tertiary-50">
                <tr>
                  <th className={th}>Requirement</th><th className={th}>Client</th><th className={th}>Created</th><th className={th}>Sales POC</th><th className={th}>BDA POC</th><th className={th}>Recruiters</th><th className={`${th} text-right`}>New seats</th><th className={`${th} text-right`}>Seats closed</th>
                </tr>
              </thead>
              <tbody>
                {data.records.map((r) => (
                  <tr key={r.id} className="border-t border-tertiary-100">
                    <td className="px-3 py-2 font-medium"><Link to={r.path} className="text-primary-700 hover:underline" data-testid="closure-rate-record-link">{r.title}</Link></td>
                    <td className="px-3 py-2 text-tertiary-800">{r.client ? <Link to={`/accounts/${r.client.id}`} className="hover:underline">{r.client.name}</Link> : '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-tertiary-600">{r.created}</td>
                    <td className="px-3 py-2 text-tertiary-700">{r.sales || '—'}</td>
                    <td className="px-3 py-2 text-tertiary-700">{r.bda || '—'}</td>
                    <td className="px-3 py-2 text-tertiary-700">{r.recruiters.length ? r.recruiters.join(', ') : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-tertiary-700">{r.seats_total}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums text-tertiary-900">{r.seats_closed}</td>
                  </tr>
                ))}
                {!data.records.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-sm text-tertiary-500">Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Drawer>
  );
}

/** Closure rate: seats closed in each month / seats of the requirements created in it, by recruiter, sales POC or BDA POC. */
export default function ClosureRate() {
  const { pushError } = useAlerts();
  const now = new Date();
  const [from, setFrom] = useSavedState('reports.closureRate.from', monthValue(new Date(now.getFullYear(), now.getMonth() - 5, 1)));
  const [to, setTo] = useSavedState('reports.closureRate.to', monthValue(now));
  const [groupBy, setGroupBy] = useSavedState('reports.closureRate.group', 'none');
  const [salesId, setSalesId] = useSavedState('reports.closureRate.sales', '');
  const [bdaId, setBdaId] = useSavedState('reports.closureRate.bda', '');
  const [recruiterId, setRecruiterId] = useSavedState('reports.closureRate.recruiter', '');
  const [reqType, setReqType] = useSavedState('reports.closureRate.type', '');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [records, setRecords] = useState(null); // { title, params } of the number that was clicked

  const params = useMemo(
    () => ({
      date_from: `${from}-01`, date_to: lastDay(to), group_by: groupBy,
      ...(salesId ? { sales_id: salesId } : {}),
      ...(bdaId ? { bda_id: bdaId } : {}),
      ...(recruiterId ? { recruiter_id: recruiterId } : {}),
      ...(reqType ? { req_type: reqType } : {}),
    }),
    [from, to, groupBy, salesId, bdaId, recruiterId, reqType]
  );

  useEffect(() => {
    if (!from || !to || from > to) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiClient.get('/reports/closure-rate', { params });
        if (live) setData(res.data.data);
      } catch (e) {
        if (live) pushError(apiErrorMessage(e, 'Could not load the report'), 'Report failed');
      } finally {
        if (live) setLoading(false);
      }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [params, from, to, pushError]);

  const group = GROUPS.find((g) => g.value === groupBy) || GROUPS[0];
  const people = data?.people || { sales: [], bda: [], recruiters: [] };
  const open = (title, extra = {}) => setRecords({ title, params: { ...params, ...extra } });

  function exportCsv() {
    if (!data) return;
    const cell = (c) => (hasData(c) ? [pct(c.rate), c.seats_closed, c.seats_total] : ['', '', '']);
    saveCsv(`closure-rate-${from}-to-${to}.csv`, [
      [group.head, ...data.months.flatMap((m) => [`${m.label} rate`, `${m.label} seats closed`, `${m.label} new seats`]), 'All months rate', 'All months seats closed', 'All months new seats'],
      ...data.rows.map((r) => [r.name, ...data.months.flatMap((m) => cell(r.months[m.key])), ...cell(r.all)]),
      ['All requirements', ...data.months.flatMap((m) => cell(data.totals.months[m.key])), ...cell(data.totals.all)],
    ]);
  }

  const personSelect = (label, value, setValue, list, all) => (
    <label className="text-xs font-medium text-tertiary-600">{label}
      <select className={`${field} mt-1 block`} value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">{all}</option>
        {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        {value && !list.some((p) => p.id === value) && <option value={value}>(not in this period)</option>}
      </select>
    </label>
  );

  return (
    <div className="space-y-4" data-testid="closure-rate">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card">
        <label className="text-xs font-medium text-tertiary-600">From month<input type="month" className={`${field} mt-1 block`} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-tertiary-600">To month<input type="month" className={`${field} mt-1 block`} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-xs font-medium text-tertiary-600">Show by
          <select className={`${field} mt-1 block`} value={groupBy} onChange={(e) => setGroupBy(e.target.value)} data-testid="closure-rate-group">{GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</select>
        </label>
        {personSelect('Recruiter', recruiterId, setRecruiterId, people.recruiters, 'All recruiters')}
        {personSelect('Sales POC', salesId, setSalesId, people.sales, 'All sales POCs')}
        {personSelect('BDA POC', bdaId, setBdaId, people.bda, 'All BDA POCs')}
        <label className="text-xs font-medium text-tertiary-600">Requirement type
          <select className={`${field} mt-1 block`} value={reqType} onChange={(e) => setReqType(e.target.value)}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
        </label>
        <button type="button" className="btn-secondary ml-auto" onClick={exportCsv} disabled={!data}>Export CSV</button>
      </div>

      <p className="text-xs text-tertiary-500">
        Closure rate = seats closed in the month ÷ seats on the requirements created in the month. Seats closed matches Client-wise closures, whenever the requirement was created, so a month can go above 100%.
        Sales POC is the requirement&apos;s sales owner; BDA POC is who brought the client; Recruiter is anyone assigned to the requirement, so a requirement with two recruiters counts for each of them.
      </p>

      <div className="overflow-auto rounded-2xl border border-tertiary-100 bg-white shadow-card" style={{ maxHeight: '68vh' }}>
        <table className="min-w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-30 min-w-[14rem] border-b bg-tertiary-50 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-tertiary-500">{group.head}</th>
              {(data?.months || []).map((m) => <th key={m.key} className="sticky top-0 z-20 whitespace-nowrap border-b bg-tertiary-50 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-tertiary-500">{m.label}</th>)}
              <th className="sticky top-0 z-20 whitespace-nowrap border-b bg-tertiary-50 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-tertiary-700">All months</th>
            </tr>
          </thead>
          <tbody>
            {(data?.rows || []).map((r) => (
              <tr key={r.id} className="hover:bg-primary-50/40" data-testid="closure-rate-row">
                <td className="sticky left-0 z-10 border-b bg-white px-3 py-2 font-medium text-tertiary-900">{r.name}</td>
                {data.months.map((m) => (
                  <td key={m.key} className="border-b px-3 py-2 text-right">
                    <Rate cell={r.months[m.key]} label={`${r.name} ${m.label}: ${pct(r.months[m.key]?.rate || 0)}`} onClick={() => open(`${r.name} · ${m.label}`, { row: rowParam(r), month: m.key })} />
                  </td>
                ))}
                <td className="border-b px-3 py-2 text-right"><Rate strong cell={r.all} label={`${r.name} all months: ${pct(r.all.rate)}`} onClick={() => open(`${r.name} · all months`, { row: rowParam(r) })} /></td>
              </tr>
            ))}
            {data && data.rows.length === 0 && <tr><td colSpan={data.months.length + 2} className="px-3 py-10 text-center text-sm text-tertiary-500">No requirements were created or closed in this period with these filters.</td></tr>}
            {!data && <tr><td colSpan={3} className="px-3 py-10 text-center text-sm text-tertiary-500">{loading ? 'Loading…' : 'Choose a period.'}</td></tr>}
          </tbody>
          {data && data.rows.length > 0 && (
            <tfoot>
              <tr>
                <td className="sticky bottom-0 left-0 z-20 border-t bg-tertiary-50 px-3 py-2 text-xs font-semibold uppercase text-tertiary-700">All requirements</td>
                {data.months.map((m) => (
                  <td key={m.key} className="sticky bottom-0 border-t bg-tertiary-50 px-3 py-2 text-right">
                    <Rate cell={data.totals.months[m.key]} label={`${m.label} total: ${pct(data.totals.months[m.key]?.rate || 0)}`} onClick={() => open(`All requirements · ${m.label}`, { month: m.key, group_by: 'none' })} />
                  </td>
                ))}
                <td className="sticky bottom-0 border-t bg-tertiary-50 px-3 py-2 text-right"><Rate strong cell={data.totals.all} label={`Grand total: ${pct(data.totals.all.rate)}`} onClick={() => open('All requirements · all months', { group_by: 'none' })} /></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <RecordsDrawer request={records} onClose={() => setRecords(null)} />
    </div>
  );
}
