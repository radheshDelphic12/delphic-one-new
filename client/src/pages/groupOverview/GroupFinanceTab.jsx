import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Building2, Download, History, PiggyBank, Pin, Plus, RefreshCw, TrendingUp } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import ChartCard from '../../components/ui/ChartCard.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import { downloadCsv, printReport } from '../../lib/groupExport.js';
import { loadThresholds } from '../../lib/groupSettings.js';
import useLiveData from '../../lib/useLiveData.js';
import useTrendWindow from './trendWindow.js';
import { LiveIndicator } from '../analytics/LiveSalesTab.jsx';
import FoundationGroupSection from './FoundationGroupSection.jsx';
import ZklyreraGroupSection from './ZklyreraGroupSection.jsx';
import ValterraGroupSection from './ValterraGroupSection.jsx';
import NovarexGroupSection from './NovarexGroupSection.jsx';
import CompanyInsightSection from './CompanyInsightSection.jsx';
import GroupTotalCharts from './GroupTotalCharts.jsx';
import GroupMoneyPanel from './GroupMoneyPanel.jsx';
import useSavedState from '../../lib/useSavedState.js';
import { GROUPINGS, GroupFilterBar, FigureSwitch, periodBinding, usePeriod } from './groupFilters.jsx';
import { COMPANY_COLORS, CompanyAvatar, ContributionLines, DeltaPill, Disclosure, SectionHeading, TrendLines } from './groupUi.jsx';

// Series colours are assigned by position, so any number of companies gets a legend entry automatically.
const PALETTE = COMPANY_COLORS;

const money = (n) => (n === null || n === undefined ? 'N/A' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const compact = (n) => {
  const v = Math.abs(Number(n) || 0);
  const sign = Number(n) < 0 ? '-' : '';
  if (v >= 1e7) return `${sign}₹${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `${sign}₹${(v / 1e5).toFixed(2)} L`;
  return `${sign}₹${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
};
const pctText = (p) => (p === null || p === undefined ? 'N/A' : `${p > 0 ? '+' : ''}${p}%`);

const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const periodText = ({ from, to }) => (from === to ? monthName(from) : `${monthName(from)} – ${monthName(to)}`);

const LIVE_EVERY_MS = 30000;
const DEFAULTS = { granularity: 'month', state: 'all' };

function SectionTitle({ title, hint }) {
  // Titles carry a leading "1. " for the order in the source; the page shows the plain title.
  return <SectionHeading title={title.replace(/^\d+\.\s*/, '')} hint={hint} />;
}

const TREND_METRICS = [
  ['revenue', 'Revenue', 'One line per company'],
  ['profit', 'Profit', 'One line per company'],
  ['valuation', 'Valuation', 'Profit x 240 + asset value x 3, at the end of each period'],
  ['expenses', 'Expenses', 'Revenue minus profit, per company'],
  ['assets', 'Assets', 'Recorded asset value, carried forward until the next entry'],
];

function TrendChart({ title, subtitle, rows, companies, metric, colorOfOrg }) {
  const hasData = rows.some((r) => companies.some((c) => r[c.org.id]));
  return (
    <ChartCard title={title} subtitle={subtitle}>
      {!hasData ? (
        <EmptyState title="No data in this period" description="Nothing has been recorded for the selected companies and dates." />
      ) : (
        <TrendLines rows={rows} companies={companies} colorOfOrg={colorOfOrg} metric={metric} />
      )}
    </ChartCard>
  );
}

function AssetValueForm({ company, onSaved }) {
  const { pushError, pushInfo } = useAlerts();
  const [history, setHistory] = useState(null);
  const [asOf, setAsOf] = useState(new Date().toLocaleDateString('en-CA'));
  const [dated, setDated] = useState(null);
  const [value, setValue] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const orgId = company.org.id;

  const load = useCallback(() => {
    apiClient.get(`/super-dashboard/companies/${orgId}/asset-values`).then(({ data }) => setHistory(data.data)).catch((err) => pushError(apiErrorMessage(err, 'Failed to load asset values'), 'Something went wrong'));
    apiClient.get(`/super-dashboard/companies/${orgId}/asset-value-dates`).then(({ data }) => setDated(data.data)).catch(() => setDated([]));
  }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await apiClient.put(`/super-dashboard/companies/${orgId}/asset-values`, { as_of: asOf, asset_value: Number(value), notes: notes || undefined });
      pushInfo(data.data.previous === null ? 'Asset value added' : `Asset value revised (was ${money(data.data.previous)})`);
      setValue('');
      setNotes('');
      load();
      onSaved();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to save the asset value'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <form onSubmit={save} className="grid grid-cols-2 gap-2 rounded-xl border border-tertiary-100 p-3">
        <label className="text-xs font-medium text-tertiary-600">Value as at (date)
          <input type="date" required max={new Date().toLocaleDateString('en-CA')} value={asOf} onChange={(e) => setAsOf(e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" data-testid="asset-as-of" />
        </label>
        <label className="text-xs font-medium text-tertiary-600">Asset value (₹)
          <input type="number" required min="0" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" />
        </label>
        <label className="col-span-2 text-xs font-medium text-tertiary-600">Note (optional)
          <input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" />
        </label>
        <div className="col-span-2 flex items-center justify-between">
          <span className="text-[11px] text-tertiary-500">Pick any date up to today. Saving a date that already has a value revises it; other dates are kept. The month&apos;s valuation uses the latest date of that month. Every change is audited.</span>
          <button type="submit" className="btn-primary inline-flex items-center gap-1 text-sm" disabled={saving || value === ''}><Plus className="h-4 w-4" />{saving ? 'Saving…' : 'Add / revise'}</button>
        </div>
      </form>
      {dated && dated.length > 0 && (
        <table className="w-full text-sm" data-testid="asset-dated-history">
          <thead><tr className="text-left text-xs text-tertiary-500"><th className="py-1">As at</th><th className="text-right">Asset value</th><th className="pl-3">Note</th></tr></thead>
          <tbody>{dated.map((h) => <tr key={h.id} className="border-t border-tertiary-100"><td className="py-1">{h.as_of}</td><td className="text-right">{money(h.asset_value)}</td><td className="pl-3 text-xs text-tertiary-500">{h.notes || ''}</td></tr>)}</tbody>
        </table>
      )}
      {!history ? <Skeleton className="h-20 w-full" /> : history.length === 0 ? (
        <p className="text-xs text-tertiary-500">No asset value recorded yet - the valuation uses profit only.</p>
      ) : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-tertiary-500"><th className="py-1">Month</th><th className="text-right">Asset value</th><th className="pl-3">Note</th></tr></thead>
          <tbody>{history.map((h) => <tr key={h.id} className="border-t border-tertiary-100"><td className="py-1">{h.month}</td><td className="text-right">{money(h.asset_value)}</td><td className="pl-3 text-xs text-tertiary-500">{h.notes || ''}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

function DrillDown({ orgId, range, state }) {
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    setRes(null);
    setErr(false);
    apiClient.get(`/super-dashboard/companies/${orgId}/drilldown`, { params: { from: range.from, to: range.to, state } }).then(({ data }) => setRes(data.data)).catch(() => setErr(true));
  }, [orgId, range.from, range.to, state]);
  if (err) return <p className="text-sm text-danger-600">Could not load the breakdown.</p>;
  if (!res) return <Skeleton className="h-24 w-full" />;
  return (
    <div className="space-y-4">
      {res.sections.map((sec) => (
        <div key={sec.key}>
          <div className="mb-1 flex items-center justify-between">
            <h5 className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">{sec.title}</h5>
            <button type="button" className="text-xs text-primary-700 hover:underline" onClick={() => downloadCsv(`${res.org.name}-${sec.key}-${res.from}-${res.to}.csv`, sec.columns, sec.rows)}>CSV</button>
          </div>
          {sec.rows.length === 0 ? <p className="text-sm text-tertiary-500">No records in this period.</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-tertiary-500">{sec.columns.map((c, i) => <th key={c} className={i > 0 && typeof sec.rows[0][i] === 'number' ? 'text-right' : ''}>{c}</th>)}</tr></thead>
              <tbody>{sec.rows.map((r, ri) => <tr key={ri} className="border-t border-tertiary-100">{r.map((c, i) => <td key={i} className={`py-1 ${typeof c === 'number' ? 'text-right' : ''}`}>{typeof c === 'number' ? money(c) : c}</td>)}</tr>)}</tbody>
            </table>
          )}
        </div>
      ))}
      <p className="text-[11px] text-tertiary-500">{res.note}</p>
    </div>
  );
}

function CompanyDrawer({ company, formula, range, state, onClose, onOpen, onChanged }) {
  if (!company) return <Drawer open={false} onClose={onClose} title="" />;
  const v = company.valuation;
  const isFx = company.org.kind === 'foundation';
  const isZk = company.org.kind === 'zklyrera' || company.org.kind === 'valterra' || company.org.kind === 'novarex';
  const isZx = company.org.kind === 'zephyr';
  const lastM = [...(company.months || [])].reverse().find((m) => m.property_count !== undefined);
  return (
    <Drawer open title={company.org.name} onClose={onClose} size="lg" footer={<button type="button" className="btn-primary" onClick={() => onOpen(company.org)}>Open {company.org.name} (admin view)</button>}>
      <div className="space-y-5">
        <section>
          <h4 className="mb-2 font-heading text-sm font-semibold">Valuation</h4>
          {isFx ? <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-sm text-tertiary-600">Not applicable: valuation (profit × {formula.profit} + asset value × {formula.asset_value}) is a business measure. A foundation is followed through its income, expenses, fund balance and campaign budgets instead. Its assets here are the fund balance: {money(company.assets)}.</p> : !v ? <p className="text-sm text-tertiary-500">No data in the selected period.</p> : (
            <div className="space-y-1 rounded-xl border border-tertiary-100 p-3 text-sm">
              <div className="flex justify-between"><span>Profit component ({money(v.profit_component / formula.profit)} × {formula.profit})</span><b>{money(v.profit_component)}</b></div>
              <div className="flex justify-between"><span>Asset component ({money(company.assets)} × {formula.asset_value})</span><b>{money(v.asset_component)}</b></div>
              <div className="flex justify-between border-t pt-1"><span>Current valuation ({v.as_of})</span><b>{money(v.current)}</b></div>
              <div className="flex justify-between text-tertiary-600"><span>Previous period</span><span>{money(v.previous)}</span></div>
              <div className="flex justify-between text-tertiary-600"><span>Change / growth</span><span>{v.change === null ? 'N/A' : `${money(v.change)} (${pctText(v.growth_pct)})`}</span></div>
            </div>
          )}
        </section>
        <section>
          <h4 className="mb-2 font-heading text-sm font-semibold">History</h4>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-tertiary-500"><th>Period</th><th className="text-right">Revenue</th><th className="text-right">Profit</th><th className="text-right">Asset value</th><th className="text-right">Valuation</th></tr></thead>
            <tbody>{company.series.map((r) => <tr key={r.key} className="border-t border-tertiary-100"><td className="py-1">{r.label}</td><td className="text-right">{money(r.revenue)}</td><td className="text-right">{money(r.profit)}</td><td className="text-right">{money(r.asset_value)}</td><td className="text-right font-medium">{money(r.valuation)}</td></tr>)}</tbody>
          </table>
        </section>
        <section>
          <h4 className="mb-2 font-heading text-sm font-semibold">Where the numbers come from</h4>
          <DrillDown orgId={company.org.id} range={range} state={state} />
        </section>
        {isZx && lastM && (
          <p className="rounded-xl bg-primary-50 px-3 py-2 text-sm text-primary-900">Asset value includes the company&apos;s <b>active properties</b>, added automatically: <b>{money(lastM.property_value)}</b> for {lastM.property_count} propert{lastM.property_count === 1 ? 'y' : 'ies'} (as at {lastM.month}), plus other assets recorded below: <b>{money(lastM.recorded_asset_value)}</b>. The property list is under &quot;Where the numbers come from&quot;.</p>
        )}
        <section>
          <h4 className="mb-2 font-heading text-sm font-semibold">{isZk ? 'Principal still invested' : isFx ? 'Fund balance' : isZx ? 'Other assets (monthly)' : 'Monthly asset values'}</h4>
          {isZk ? <p className="text-sm text-tertiary-600">Assets here are the principal still invested (capital placed minus principal returned), so they are not typed in. Record investments and returns in the company (open it with the button below).</p> : isFx ? <p className="text-sm text-tertiary-600">The fund balance is funds received minus paid spending, so it is not typed in. Record funding and spending in the foundation (open it with the button below); campaigns, budgets and their projections are managed there too.</p> : <AssetValueForm company={company} onSaved={onChanged} />}
        </section>
      </div>
    </Drawer>
  );
}

const sameDay = (a, b) => a.toDateString() === b.toDateString();
function dayLabel(d) {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

// One readable sentence per audit row; unknown actions fall back to the action name.
function describe(a) {
  const snap = a.snapshot || {};
  const who = a.actor || 'The system';
  if (a.entity === 'asset_value') {
    const was = snap.previous !== null && snap.previous !== undefined ? ` (was ${money(snap.previous)})` : '';
    return { icon: PiggyBank, tone: 'text-purple-700 bg-purple-50', title: `${who} ${a.action === 'asset_value_create' ? 'added' : 'revised'} the asset value`, detail: `${snap.month || ''}: ${money(snap.new)}${was}` };
  }
  if (a.action === 'group_admin_access') return { icon: Building2, tone: 'text-blue-700 bg-blue-50', title: `${who} opened the company as group admin`, detail: '' };
  const words = `${a.action || ''}`.replace(/_/g, ' ');
  return { icon: TrendingUp, tone: 'text-tertiary-600 bg-tertiary-100', title: `${who}: ${words}`, detail: [a.entity && a.entity.replace(/_/g, ' '), a.detail].filter(Boolean).join(' - ') };
}

function ActivityFeed({ items, colorOf }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) {
    return <EmptyState title="No activity yet" description="Nothing changed in the last 7 days. Changes made in any company of the group, such as asset values, appear here." />;
  }
  const shown = all ? items : items.slice(0, 8);
  const days = [];
  for (const a of shown) {
    const label = dayLabel(new Date(a.at));
    const last = days[days.length - 1];
    if (last && last.label === label) last.rows.push(a);
    else days.push({ label, rows: [a] });
  }
  return (
    <div>
      <div className="space-y-5">
        {days.map((d) => (
          <div key={d.label}>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-tertiary-400">{d.label}</div>
            <ol className="relative space-y-3 border-l-2 border-tertiary-100 pl-5">
              {d.rows.map((a) => {
                const x = describe(a);
                const Icon = x.icon;
                return (
                  <li key={a.id} className="relative">
                    <span className={`absolute -left-[33px] flex h-7 w-7 items-center justify-center rounded-full ring-4 ring-white ${x.tone}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-medium text-tertiary-900">{x.title}</span>
                      {a.company?.name && <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: colorOf(a.company.id) }}>{a.company.name}</span>}
                    </div>
                    {x.detail && <div className="text-sm text-tertiary-600">{x.detail}</div>}
                    <div className="text-xs text-tertiary-400">{new Date(a.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      {items.length > 8 && (
        <button type="button" className="mt-4 text-sm font-medium text-primary-700 hover:underline" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

export default function GroupFinanceTab() {
  const { switchOrg } = useAuth();
  const { pushError } = useAlerts();
  const navigate = useNavigate();
  const { pushInfo } = useAlerts();
  const period = usePeriod('this_month');
  const [granularity, setGranularity] = useState(DEFAULTS.granularity);
  const [state, setState] = useState(DEFAULTS.state);
  const [selected, setSelected] = useState(null); // null = all companies
  const [allCompanies, setAllCompanies] = useState([]);
  const [activity, setActivity] = useState([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'valuation', dir: 'desc' });
  const [openOrgId, setOpenOrgId] = useState(null);
  const [insight, setInsight] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
  // Pinned companies stay at the top of the table; one list per person.
  const [pinned, setPinned] = useSavedState('group.finance.pinned', [], { perCompany: false });
  const togglePin = (id) => setPinned((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const { range, valid: validRange } = period;
  const selectedKey = selected ? selected.join(',') : '';

  // Every filter change reloads at once (a slower, older answer can never overwrite a newer one), and the page
  // refreshes itself every 30 seconds while it is open, so the figures follow the books.
  const { data, loading, error, updatedAt, refresh } = useLiveData(
    () => {
      const params = { from: range.from, to: range.to, granularity, state, ...loadThresholds() };
      if (selectedKey) params.org_ids = selectedKey;
      return apiClient.get('/super-dashboard/group/overview', { params }).then((r) => r.data.data);
    },
    { intervalMs: LIVE_EVERY_MS, enabled: validRange, deps: [range?.from, range?.to, granularity, state, selectedKey] }
  );

  // Charts read a 12-month window when the chosen period is too short to draw a line.
  const trend = useTrendWindow({ data, range, valid: validRange, state, orgIds: selectedKey });

  useEffect(() => {
    if (error) pushError(apiErrorMessage(error, 'Failed to load the group dashboard'), 'Something went wrong');
  }, [error]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (data && !selected) setAllCompanies(data.companies.map((c) => c.org));
  }, [data, selected]);

  useEffect(() => {
    if (!updatedAt) return;
    apiClient.get('/super-dashboard/group/activity', { params: { limit: 100, days: 7 } }).then(({ data: res }) => setActivity(res.data)).catch(() => setActivity([]));
  }, [updatedAt]);

  function resetFilters() {
    period.reset();
    setGranularity(DEFAULTS.granularity);
    setState(DEFAULTS.state);
    setSelected(null);
    setSearch('');
  }

  async function openCompany(org) {
    try {
      await switchOrg(org.id);
      navigate('/');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to open that company'), 'Something went wrong');
    }
  }

  const everyCompany = useMemo(() => data?.companies || [], [data]);
  const companies = useMemo(() => everyCompany.filter((c) => !c.coming_soon), [everyCompany]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const pick = {
      name: (c) => c.org.name.toLowerCase(), revenue: (c) => c.totals.revenue, expenses: (c) => c.totals.expenses, profit: (c) => c.totals.profit,
      margin: (c) => c.totals.margin_pct ?? -Infinity, assets: (c) => c.assets, valuation: (c) => c.valuation?.current ?? -Infinity, growth: (c) => c.valuation?.growth_pct ?? -Infinity,
    }[sort.key];
    return everyCompany.filter((c) => !needle || c.org.name.toLowerCase().includes(needle))
      .sort((a, b) => Number(pinned.includes(b.org.id)) - Number(pinned.includes(a.org.id)) || (pick(a) > pick(b) ? 1 : -1) * (sort.dir === 'asc' ? 1 : -1));
  }, [everyCompany, search, sort, pinned]);
  const th = (key, label, right = true) => (
    <th className={`cursor-pointer select-none whitespace-nowrap px-3 py-2.5 font-semibold uppercase tracking-wide hover:text-tertiary-900 ${right ? 'text-right' : 'text-left'}`} onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}>
      {label}{sort.key === key ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
    </th>
  );
  const [exportKey, setExportKey] = useState('comparison');
  const [trendMetric, setTrendMetric] = useState('revenue');
  // Trends: company by company (one line each), or the group as one business (its totals in several charts); remembered per person
  const [trendView, setTrendView] = useSavedState('group.finance.trendView', 'companies');
  const exportSets = useMemo(() => {
    if (!data) return {};
    const trendSet = (metric) => ({ headers: ['Period', ...companies.map((c) => c.org.name), 'Group total'], rows: data.trends[metric].map((r) => [r.label, ...companies.map((c) => r[c.org.id] ?? ''), r.total]) });
    return {
      comparison: { title: 'Company comparison', headers: ['Company', 'Revenue', 'Expenses', 'Profit', 'Margin %', 'Assets', 'Valuation', 'Valuation growth %', 'Employees', 'Contractors'], rows: companies.map((c) => [c.org.name, c.totals.revenue, c.totals.expenses, c.totals.profit, c.totals.margin_pct ?? '', c.assets, c.valuation?.current ?? '', c.valuation?.growth_pct ?? '', c.people.employees, c.people.contractors]) },
      revenue: { title: 'Revenue report', ...trendSet('revenue') },
      expenses: { title: 'Expense report', ...trendSet('expenses') },
      profit: { title: 'Profit report', ...trendSet('profit') },
      assets: { title: 'Asset report', ...trendSet('assets') },
      valuation: { title: 'Valuation report', ...trendSet('valuation') },
      group: { title: 'Group financial report', headers: ['Company', 'Period', 'Revenue', 'Expenses', 'Profit', 'Asset value', 'Valuation'], rows: companies.flatMap((c) => c.series.map((r) => [c.org.name, r.label, r.revenue, r.expenses, r.profit, r.asset_value, r.valuation])) },
    };
  }, [data, companies]);
  function doExport(kind) {
    const set = exportSets[exportKey];
    if (!set) return;
    const sub = `${range.from} to ${range.to} - ${granularity} - ${state === 'all' ? 'all figures' : `${state} figures`}`;
    if (kind === 'csv') downloadCsv(`${set.title.toLowerCase().replace(/\s+/g, '-')}-${range.from}-${range.to}.csv`, set.headers, set.rows);
    else if (!printReport(set.title, sub, set.headers, set.rows)) pushError('Allow pop-ups to export the PDF', 'Export blocked');
  }
  const colorOfOrg = useCallback((id) => {
    const i = allCompanies.findIndex((o) => o.id === id);
    return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
  }, [allCompanies]);
  const t = data?.totals;
  const openCompanyData = companies.find((c) => c.org.id === openOrgId) || null;

  function toggleCompany(id) {
    const live = allCompanies.filter((o) => !o.coming_soon);
    const base = selected || live.map((o) => o.id);
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    setSelected(next.length === 0 || next.length === live.length ? null : next);
  }

  const pb = periodBinding(period);
  const filterFields = [
    ...pb.fields,
    { key: 'group', label: 'Group by', type: 'select', options: GROUPINGS },
    { key: 'companies', label: 'Companies', type: 'checks', options: allCompanies.filter((o) => !o.coming_soon).map((o) => [o.id, o.name]) },
  ];
  const filterValues = { ...pb.values, group: granularity, companies: selected || [] };
  const filterDefaults = { ...pb.defaults, group: DEFAULTS.granularity, companies: [] };
  function changeFilter(key, value) {
    if (key === 'group') setGranularity(value);
    else if (key === 'companies') setSelected(value.length ? value : null);
    else pb.change(key, value);
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <div className={`h-1 overflow-hidden rounded-t-2xl bg-primary-100 ${loading ? '' : 'invisible'}`} aria-hidden="true"><div className="h-full w-1/3 animate-pulse rounded-r bg-primary-500" /></div>
        <div className="px-3 py-2.5">
          <GroupFilterBar fields={filterFields} values={filterValues} defaults={filterDefaults} onChange={changeFilter} onToggle={(key, id) => toggleCompany(id)} onReset={resetFilters} lead={<FigureSwitch value={state} onChange={setState} bare compactLook />}>
            {validRange && <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-xs font-medium text-primary-700">{periodText(range)}</span>}
            <LiveIndicator updatedAt={updatedAt} everyMs={LIVE_EVERY_MS} />
            <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-tertiary-700 hover:bg-tertiary-50" onClick={() => setActivityOpen(true)}>
              <History className="h-3.5 w-3.5" aria-hidden="true" />Activity{activity.length > 0 && <span className="rounded-full bg-primary-100 px-1.5 text-[10px] font-bold text-primary-800">{activity.length}</span>}
            </button>
            <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-tertiary-700 hover:bg-tertiary-50" onClick={refresh} aria-label="Refresh now">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />Refresh
            </button>
            <details className="relative" data-testid="export-menu">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-tertiary-700 hover:bg-tertiary-50 [&::-webkit-details-marker]:hidden">
                <Download className="h-3.5 w-3.5" aria-hidden="true" />Export
              </summary>
              <div className="absolute right-0 z-30 mt-2 w-64 space-y-2 rounded-xl border border-tertiary-200 bg-white p-3 shadow-xl">
                <select value={exportKey} onChange={(e) => setExportKey(e.target.value)} className="w-full rounded-lg border px-2 py-1.5 text-sm" aria-label="Report to export">
                  <option value="comparison">Company comparison</option><option value="revenue">Revenue report</option><option value="profit">Profit report</option>
                  <option value="expenses">Expense report</option><option value="assets">Asset report</option><option value="valuation">Valuation report</option><option value="group">Group financial report</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary text-sm" disabled={!data} onClick={() => doExport('csv')}>CSV</button>
                  <button type="button" className="btn-secondary text-sm" disabled={!data} onClick={() => doExport('pdf')}>PDF</button>
                </div>
              </div>
            </details>
          </GroupFilterBar>

        </div>
      </div>

      {!validRange && <div className="rounded-2xl border border-dashed p-6 text-center text-sm text-tertiary-500">Pick a start month and an end month (the end cannot be before the start).</div>}
      {validRange && loading && !data ? <Skeleton className="h-40 w-full" /> : !data ? null : (
        <div className={`space-y-5 transition-opacity ${loading ? 'pointer-events-none opacity-60' : ''}`}>
          {t.mixed_currency && <div className="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-sm">Companies report in different currencies, so group totals are shown as plain sums.</div>}
          <SectionTitle title="1. Group at a glance" hint={`${periodText(range)} · ${t.active_companies} companies`} />
          <dl className="grid gap-px overflow-hidden rounded-xl border border-tertiary-200 bg-tertiary-200 sm:grid-cols-2 lg:grid-cols-5" data-testid="group-figures">
            {[['Revenue', t.revenue, t.change_pct?.revenue], ['Expenses', t.expenses, t.change_pct?.expenses, true], ['Profit', t.profit, t.change_pct?.profit], ['Assets', t.assets, t.change_pct?.assets], ['Valuation', t.valuation, t.change_pct?.valuation]].map(([label, value, pct, invert]) => (
              <div key={label} className="bg-white px-4 py-3.5 sm:last:col-span-2 lg:last:col-span-1">
                <dt className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">{label}</dt>
                <dd className={`mt-1 font-heading text-2xl font-semibold tabular-nums ${value < 0 ? 'text-rose-700' : 'text-tertiary-900'}`}>{compact(value)}</dd>
                <dd className="mt-1"><DeltaPill pct={pct} invert={invert} /></dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-tertiary-500">{t.active_companies} companies · {t.employees} employees · {t.contractors} contractors · profit margin {t.margin_pct === null ? 'N/A' : `${t.margin_pct}%`}. Valuation = profit × {data.formula.profit} + asset value × {data.formula.asset_value}. Month is the finest period; quarter and year follow the April-March financial year.{allCompanies.some((o) => o.coming_soon) ? ` Coming soon: ${allCompanies.filter((o) => o.coming_soon).map((o) => o.name).join(', ')}.` : ''}</p>

          {data.alerts.length > 0 && (
            <Disclosure title="Needs attention" count={data.alerts.length} icon={AlertTriangle}>
              <ul className="space-y-1">{data.alerts.map((a, i) => <li key={`${a.org_id}-${a.type}-${i}`}><b>{a.org_name}:</b> {a.message}</li>)}</ul>
            </Disclosure>
          )}

          <GroupMoneyPanel totals={t} money={data.group_money} range={range} companies={data.companies} onOpen={() => navigate('/group-overview?section=group-expenses')} />

          <SectionTitle title="2. Companies" hint="Click a row for details, a heading to sort, the pin to keep a company on top" />
          <div className="overflow-hidden rounded-xl border border-tertiary-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tertiary-100 px-4 py-2.5">
              <h3 className="font-heading text-sm font-semibold text-tertiary-900">Company comparison</h3>
              <input placeholder="Search company…" aria-label="Search company" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded-lg border border-tertiary-200 px-3 py-1.5 text-sm sm:w-60" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[60rem] text-sm" data-testid="company-table">
                <thead className="border-b border-tertiary-200 bg-tertiary-50 text-[11px] text-tertiary-500"><tr>{th('name', 'Company', false)}{th('revenue', 'Revenue')}{th('expenses', 'Expenses')}{th('profit', 'Profit')}{th('margin', 'Margin')}{th('assets', 'Assets')}{th('valuation', 'Valuation')}{th('growth', 'Growth')}<th className="px-4 py-2.5 text-right font-semibold uppercase tracking-wide">People</th></tr></thead>
                <tbody className="divide-y divide-tertiary-100">
                  {rows.map((c) => {
                    const isPinned = pinned.includes(c.org.id);
                    // Zeros are shown as a dash, so the figures that matter stand out.
                    const figure = (v) => (c.has_data && v ? money(v) : <span className="text-tertiary-300">—</span>);
                    const growth = c.valuation?.growth_pct;
                    return (
                      <tr key={c.org.id} className={`cursor-pointer tabular-nums hover:bg-tertiary-50 ${isPinned ? 'bg-primary-50/40' : ''}`} onClick={() => (c.coming_soon ? pushInfo(`${c.org.name} is coming soon. Its figures will appear here once it is ready.`) : setOpenOrgId(c.org.id))}>
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-2.5">
                            <button type="button" aria-pressed={isPinned} aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${c.org.name}`} title={isPinned ? 'Unpin' : 'Pin to top'} data-testid="pin-company" onClick={(e) => { e.stopPropagation(); togglePin(c.org.id); }} className={`shrink-0 rounded p-1 ${isPinned ? 'text-primary-700' : 'text-tertiary-300 hover:text-tertiary-700'}`}>
                              <Pin className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} aria-hidden="true" />
                            </button>
                            <CompanyAvatar org={c.org} color={colorOfOrg(c.org.id)} />
                            <span className="whitespace-nowrap font-medium text-tertiary-900">{c.org.name}</span>
                            {c.coming_soon && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-700">Coming soon</span>}
                          </span>
                        </td>
                        <td className="px-3 text-right">{figure(c.totals?.revenue)}</td>
                        <td className="px-3 text-right">{figure(c.totals?.expenses)}</td>
                        <td className={`px-3 text-right ${c.totals?.profit < 0 ? 'text-rose-700' : ''}`}>{figure(c.totals?.profit)}</td>
                        <td className="px-3 text-right">{c.totals?.margin_pct === null || c.totals?.margin_pct === undefined ? <span className="text-tertiary-300">—</span> : `${c.totals.margin_pct}%`}</td>
                        <td className="px-3 text-right">{c.assets ? money(c.assets) : <span className="text-tertiary-300">—</span>}</td>
                        <td className={`px-3 text-right font-semibold ${c.valuation?.current < 0 ? 'text-rose-700' : 'text-tertiary-900'}`}>{c.valuation?.current ? money(c.valuation.current) : <span className="font-normal text-tertiary-300">—</span>}</td>
                        <td className={`px-3 text-right ${growth > 0 ? 'text-emerald-700' : growth < 0 ? 'text-rose-700' : 'text-tertiary-300'}`}>{growth ? pctText(growth) : '—'}</td>
                        <td className="px-4 text-right text-tertiary-600">{c.people ? c.people.employees + c.people.contractors : 0}</td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-tertiary-500">No companies match.</td></tr>}
                </tbody>
                <tfoot className="border-t-2 border-tertiary-200 bg-tertiary-50 font-semibold tabular-nums text-tertiary-900">
                  <tr>
                    <td className="px-4 py-2.5">Group total</td>
                    <td className="px-3 text-right">{money(t.revenue)}</td>
                    <td className="px-3 text-right">{money(t.expenses)}</td>
                    <td className="px-3 text-right">{money(t.profit)}</td>
                    <td className="px-3 text-right">{t.margin_pct === null ? '—' : `${t.margin_pct}%`}</td>
                    <td className="px-3 text-right">{money(t.assets)}</td>
                    <td className="px-3 text-right">{money(t.valuation)}</td>
                    <td className="px-3 text-right">{t.change_pct?.valuation ? pctText(t.change_pct.valuation) : '—'}</td>
                    <td className="px-4 text-right">{t.employees + t.contractors}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <SectionTitle title="3. Trends" hint={trendView === 'group' ? 'The group as one business: totals of the selected companies' : 'Every company has its own line and legend'} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-tertiary-200 bg-white p-0.5" role="tablist" aria-label="Trend view">
              {[['companies', 'By company'], ['group', 'Whole group']].map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={trendView === k} onClick={() => setTrendView(k)} data-testid={`trend-view-${k}`} className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${trendView === k ? 'group-tab-active bg-primary-700 text-white shadow-sm' : 'text-tertiary-600 hover:bg-tertiary-50 hover:text-tertiary-900'}`}>{label}</button>
              ))}
            </div>
            {trendView === 'companies' && (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Trend metric">
                {TREND_METRICS.map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={trendMetric === k} onClick={() => setTrendMetric(k)} className={`rounded-full border px-3.5 py-1 text-sm ${trendMetric === k ? 'group-tab-active border-primary-700 bg-primary-700 text-white' : 'border-tertiary-200 bg-white text-tertiary-600 transition-colors hover:bg-tertiary-50 hover:text-tertiary-900'}`}>{label}</button>
                ))}
              </div>
            )}
          </div>
          {trendView === 'group'
            ? <GroupTotalCharts trends={trend.trends || data.trends} note={trend.note} />
            : <TrendChart title={`${TREND_METRICS.find(([k]) => k === trendMetric)[1]} comparison`} subtitle={[TREND_METRICS.find(([k]) => k === trendMetric)[2], trend.note].filter(Boolean).join(' - ')} rows={(trend.trends || data.trends)[trendMetric]} companies={companies} metric={trendMetric} colorOfOrg={colorOfOrg} />}

          <Disclosure title="Share of revenue and profit over time" icon={TrendingUp} tone="slate">
            <div className="grid gap-4 lg:grid-cols-2">
              <ContributionLines title="Revenue contribution" subtitle="Share of the group total over time (a company in loss counts as 0%)" trendRows={(trend.trends || data.trends).revenue} rows={data.contribution.revenue} companies={companies} colorOfOrg={colorOfOrg} />
              <ContributionLines title="Profit contribution" subtitle="Share of the group total over time (a company in loss counts as 0%)" trendRows={(trend.trends || data.trends).profit} rows={data.contribution.profit} companies={companies} colorOfOrg={colorOfOrg} />
            </div>
          </Disclosure>

          {(data.foundation || data.zklyrera || data.valterra || data.novarex || data.companies.some((c) => c.insight)) && (
            <>
              <SectionTitle title="4. Company insights" hint="Open a company-specific view only when you need it" />
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" role="tablist" aria-label="Company insights">
                {[...data.companies.filter((c) => c.insight).map((c) => [`insight-${c.org.id}`, c.org.name, c.insight.subtitle]), data.foundation && ['foundation', 'Gulati Foundation', 'Campaigns, budgets and fund projections'], data.zklyrera && ['zklyrera', 'Zklyrera Spirits', 'Investments, returns and projections'], data.valterra && ['valterra', 'Valterra Resources', 'Mining sites, investments, returns and projections'], data.novarex && ['novarex', 'Novarex Pharmaceuticals', 'Outlets, sales, investments, returns and projections']].filter(Boolean).map(([key, label, hint]) => (
                  <button key={key} type="button" role="tab" aria-selected={insight === key} onClick={() => setInsight((cur) => (cur === key ? '' : key))} className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left transition-all ${insight === key ? 'border-primary-300 bg-primary-50 shadow-card ring-1 ring-primary-200' : 'border-tertiary-100 bg-white hover:border-tertiary-200 hover:shadow-card'}`}>
                    <span className="min-w-0"><span className="block text-sm font-semibold text-tertiary-900">{label}</span><span className="block text-xs text-tertiary-500">{hint}</span></span>
                    <span className="text-xs font-semibold text-primary-700">{insight === key ? 'Hide' : 'View'}</span>
                  </button>
                ))}
              </div>
              {data.companies.filter((c) => c.insight && insight === `insight-${c.org.id}`).map((c) => <CompanyInsightSection key={c.org.id} insight={c.insight} />)}
              {insight === 'foundation' && <FoundationGroupSection foundation={data.foundation} />}
              {insight === 'zklyrera' && <ZklyreraGroupSection zklyrera={data.zklyrera} />}
              {insight === 'valterra' && <ValterraGroupSection valterra={data.valterra} />}
              {insight === 'novarex' && <NovarexGroupSection novarex={data.novarex} />}
            </>
          )}
        </div>
      )}

      <Drawer open={activityOpen} title="Recent activity" onClose={() => setActivityOpen(false)} size="lg" tone="info">
        <p className="mb-3 text-xs text-tertiary-500">Last 7 days: changes made in any company of the group.</p>
        <ActivityFeed items={activity} colorOf={colorOfOrg} />
      </Drawer>

      <CompanyDrawer company={openCompanyData} range={range} state={state} formula={data?.formula || { profit: 240, asset_value: 3 }} onClose={() => setOpenOrgId(null)} onOpen={openCompany} onChanged={refresh} />
    </div>
  );
}
