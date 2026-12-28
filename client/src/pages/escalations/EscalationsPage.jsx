import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import { saveCsv } from '../../lib/saveCsv.js';
import { aboutText, ACTIVE_STATUSES, deleteQuestion, escalationApi, linksOf, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, dateTime, timeLeft } from '../../lib/escalations.js';
import Pill from '../../components/ui/Pill.jsx';
import SectionTabs from '../../components/ui/SectionTabs.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import RaiseEscalation from './RaiseEscalation.jsx';
import EscalationDrawer from './EscalationDrawer.jsx';
import EscalationReport from './EscalationReport.jsx';
import EscalationSettings from './EscalationSettings.jsx';
import LinkFilters, { matchesLinks, NO_LINK_FILTER } from './LinkFilters.jsx';

const INPUT = 'h-9 rounded-lg border border-tertiary-200 bg-white px-3 text-sm';

const CARDS = [
  { key: 'open', label: 'Open now', test: (r) => ACTIVE_STATUSES.includes(r.status) },
  { key: 'critical', label: 'P1 open', test: (r) => ACTIVE_STATUSES.includes(r.status) && r.priority === 'P1' },
  { key: 'unanswered', label: 'Nobody on it', test: (r) => r.status === 'open' },
  { key: 'late', label: 'Past resolve time', test: (r) => ACTIVE_STATUSES.includes(r.status) && r.resolve_late },
  { key: 'mine', label: 'Mine', test: (r, me) => ACTIVE_STATUSES.includes(r.status) && (r.owner_id === me || r.raised_by === me) },
];

export default function EscalationsPage() {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [rows, setRows] = useState(null);
  const [tab, setTab] = useState('list');
  const [raising, setRaising] = useState(false);
  const [status, setStatus] = useSavedState('escalations.status', 'active');
  const [priority, setPriority] = useSavedState('escalations.priority', '');
  const [q, setQ] = useState('');
  const [linkFilter, setLinkFilter] = useState(NO_LINK_FILTER);
  // a number clicked on a card or in the report: exactly those records, shown with a chip that clears it
  const [picked, setPicked] = useState(null);
  const openId = params.get('open');
  const setOpenId = (id) => setParams((cur) => { const next = new URLSearchParams(cur); if (id) next.set('open', id); else next.delete('open'); return next; }, { replace: true });

  const load = useCallback(async () => {
    try {
      const m = await escalationApi.meta();
      setMeta(m);
      setRows(m.enabled ? await escalationApi.list() : []);
    } catch (e) {
      pushError(apiErrorMessage(e, 'Could not load escalations'), 'Something went wrong');
    }
  }, [pushError]);
  useEffect(() => { load(); }, [load, user?.active_org?.id]);
  // the clocks and the list stay current while the page is open
  useEffect(() => {
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  const shown = useMemo(() => {
    let list = rows || [];
    if (picked) return list.filter((r) => picked.ids.has(r.id));
    if (status === 'active') list = list.filter((r) => ACTIVE_STATUSES.includes(r.status));
    else if (status) list = list.filter((r) => r.status === status);
    if (priority) list = list.filter((r) => r.priority === priority);
    list = list.filter((r) => matchesLinks(r, linkFilter));
    const needle = q.trim().toLowerCase();
    if (needle) list = list.filter((r) => [r.code, r.title, r.category, aboutText(r), r.owner_name, r.raised_by_name].some((v) => v && v.toLowerCase().includes(needle)));
    return list;
  }, [rows, picked, status, priority, q, linkFilter]);

  if (!meta) return <Skeleton className="h-40 w-full" />;

  const drill = (label, list) => { setPicked({ label, ids: new Set(list.map((r) => r.id)) }); setTab('list'); };
  const tabs = [
    ...(meta.enabled ? [{ key: 'list', label: 'Escalations' }, { key: 'report', label: 'Report' }] : []),
    ...(meta.can_manage ? [{ key: 'settings', label: 'Settings' }] : []),
  ];
  const active = meta.enabled ? tab : 'settings';

  async function remove(row) {
    if (!(await confirmAction(deleteQuestion(row)))) return;
    try {
      await escalationApi.remove(row.id);
      pushSuccess(`${row.code} is deleted`, 'Deleted');
      load();
    } catch (e) {
      pushError(apiErrorMessage(e, 'Could not delete the escalation'), 'Not deleted');
    }
  }

  const exportCsv = () => saveCsv('escalations.csv', [
    ['No.', 'Title', 'Priority', 'Status', 'Category', 'Clients', 'Projects', 'Contracts', 'Resources', 'Also about', 'Raised by', 'Raised', 'Owner', 'Acknowledged', 'Resolved', 'Responded late', 'Resolved late', 'Resolution', 'Root cause', 'Prevention'],
    ...shown.map((r) => [r.code, r.title, r.priority, STATUS_LABEL[r.status], r.category, linksOf(r, 'client').map((l) => l.label).join('; '), linksOf(r, 'project').map((l) => l.label).join('; '), linksOf(r, 'contract').map((l) => l.label).join('; '), linksOf(r, 'resource').map((l) => l.label).join('; '), r.link_label && !['project', 'client'].includes(r.link_type) ? r.link_label : '', r.raised_by_name, dateTime(r.created_at), r.owner_name, dateTime(r.acknowledged_at), dateTime(r.resolved_at), r.ack_late ? 'Yes' : 'No', r.resolve_late ? 'Yes' : 'No', r.resolution, r.root_cause, r.prevention]),
  ]);

  return (
    <div className="space-y-4" data-testid="escalations-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-sm:w-full"><SectionTabs tabs={tabs} value={active} onChange={setTab} /></div>
        {meta.enabled && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setRaising(true)} data-testid="escalation-raise"><Plus size={16} aria-hidden />Raise escalation</button>}
      </div>

      {!meta.enabled && !meta.can_manage && <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-tertiary-500">Escalations are not switched on for this company.</p>}

      {active === 'list' && meta.enabled && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {CARDS.map((c) => {
              const list = (rows || []).filter((r) => c.test(r, meta.user_id));
              return (
                <button type="button" key={c.key} onClick={() => drill(c.label, list)} className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3 text-left shadow-card hover:border-primary-300" data-testid={`escalation-card-${c.key}`}>
                  <span className="block text-xs text-tertiary-500">{c.label}</span>
                  <span className={`block text-2xl font-semibold ${list.length && c.key !== 'open' && c.key !== 'mine' ? 'text-danger-600' : 'text-tertiary-900'}`}>{list.length}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {picked ? (
              <button type="button" className="rounded-full bg-primary-50 px-3 py-1 text-sm text-primary-700" onClick={() => setPicked(null)}>Showing: {picked.label} ×</button>
            ) : (
              <>
                <select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                  <option value="active">All open</option>
                  <option value="">All</option>
                  {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <select className={INPUT} value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
                  <option value="">All priorities</option>
                  {meta.priorities.map((p) => <option key={p.key} value={p.key}>{p.key} {p.name}</option>)}
                </select>
                <input className={`${INPUT} w-56`} placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
                <LinkFilters rows={rows || []} value={linkFilter} onChange={setLinkFilter} />
                {(status !== 'active' || priority || q || Object.values(linkFilter).some(Boolean)) && <button type="button" className="text-sm text-primary-700 hover:underline" onClick={() => { setStatus('active'); setPriority(''); setQ(''); setLinkFilter(NO_LINK_FILTER); }}>Clear all filters</button>}
              </>
            )}
            <button type="button" className="btn-secondary ml-auto" onClick={exportCsv} disabled={!shown.length}>Export CSV</button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-tertiary-500">
                <tr>{['Escalation', 'Priority', 'Status', 'Owner', 'Time', 'Raised'].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}<th className="px-4 py-2.5"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const left = timeLeft(r);
                  return (
                    <tr key={r.id} className="cursor-pointer border-t hover:bg-primary-50/40" onClick={() => setOpenId(r.id)} data-testid="escalation-row">
                      <td className="px-4 py-2.5">
                        <button type="button" className="text-left font-medium text-tertiary-900" onClick={() => setOpenId(r.id)}>{r.title}</button>
                        <span className="block text-xs text-tertiary-500">{r.code} · {r.category}</span>
                        {aboutText(r) && <span className="block max-w-md truncate text-xs text-tertiary-600" title={aboutText(r)} data-testid="escalation-about">{aboutText(r)}</span>}
                      </td>
                      <td className="px-4 py-2.5"><Pill tone={PRIORITY_TONE[r.priority]}>{r.priority}</Pill></td>
                      <td className="px-4 py-2.5"><Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill></td>
                      <td className="px-4 py-2.5">{r.owner_name || <span className="text-tertiary-400">Nobody yet</span>}</td>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${left?.late ? 'font-medium text-danger-600' : 'text-tertiary-700'}`}>{left ? left.text : '—'}</td>
                      <td className="px-4 py-2.5 text-tertiary-700">{dateTime(r.created_at)}<span className="block text-xs text-tertiary-500">by {r.raised_by_name}</span></td>
                      <td className="px-4 py-2.5 text-right">
                        {r.can_delete && <button type="button" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={(ev) => { ev.stopPropagation(); remove(r); }} aria-label={`Delete ${r.code}`} title="Delete" data-testid="escalation-delete"><Trash2 size={16} aria-hidden /></button>}
                      </td>
                    </tr>
                  );
                })}
                {rows && !shown.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-tertiary-500">Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {active === 'report' && meta.enabled && <EscalationReport rows={rows || []} onDrill={drill} />}
      {active === 'settings' && meta.can_manage && <EscalationSettings meta={meta} onSaved={load} />}

      {raising && <RaiseEscalation meta={meta} onClose={() => setRaising(false)} onCreated={(e) => { setRaising(false); load(); setOpenId(e.id); }} />}
      <EscalationDrawer id={openId} meta={meta} onClose={() => setOpenId(null)} onChanged={load} />
    </div>
  );
}
