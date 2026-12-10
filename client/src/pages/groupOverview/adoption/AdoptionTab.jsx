import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, CalendarCheck, RefreshCw, Ticket, Users } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { Segmented, Spinner } from './adoptionUi.jsx';
import UtilisationView from './UtilisationView.jsx';
import TicketsView from './TicketsView.jsx';
import CheckinView from './CheckinView.jsx';
import PeopleView from './PeopleView.jsx';

const VIEWS = [
  { key: 'use', label: 'Feature utilisation', icon: BarChart3 },
  { key: 'tickets', label: 'Tickets and approvals', icon: Ticket },
  { key: 'checkin', label: 'Check-in / out', icon: CalendarCheck },
  { key: 'people', label: 'People', icon: Users },
];
const REFRESH_MS = 60 * 1000;

/** Group Overview > Adoption: how much of Delphic One each company and person actually uses, what is stuck, and who is not checking in. */
export default function AdoptionTab() {
  const { pushError } = useAlerts();
  const [view, setView] = useState('use');
  const [days, setDays] = useState(30);
  const [orgId, setOrgId] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState(null);
  const failed = useRef(false);

  const load = useCallback((quiet) => {
    if (!quiet) setLoading(true);
    return apiClient.get('/adoption/overview', { params: { days, ...(orgId ? { org_id: orgId } : {}) } })
      .then(({ data: body }) => { setData(body.data); setUpdated(new Date()); failed.current = false; })
      .catch(() => { if (!failed.current) pushError('Could not load the adoption figures'); failed.current = true; })
      .finally(() => setLoading(false));
  }, [days, orgId, pushError]);

  useEffect(() => { load(false); }, [load]);
  // real time: the figures refresh every minute while the tab is on screen
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && view === 'use') load(true); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load, view]);

  const orgs = data?.scope?.orgs || [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-tertiary-200 bg-white px-4 py-3 shadow-card">
        <label className="flex items-center gap-2 text-sm text-tertiary-600">
          Company
          <select value={orgId} onChange={(e) => setOrgId(e.target.value)} aria-label="Company" className="rounded-xl border border-tertiary-200 bg-white px-3 py-2 text-sm font-medium text-tertiary-900">
            <option value="">All companies</option>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <Segmented label="Period" value={days} onChange={setDays} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} />
        <div className="ml-auto flex items-center gap-3 text-xs text-tertiary-500">
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />Live{updated ? `, updated ${updated.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          <button type="button" onClick={() => load(false)} className="btn-secondary inline-flex items-center gap-1.5 !py-1.5 text-sm"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh</button>
        </div>
      </div>

      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-tertiary-200 max-sm:[scrollbar-width:none]">
        {VIEWS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => setView(key)}
            className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${view === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-tertiary-500 hover:text-tertiary-800'}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />{label}
          </button>
        ))}
      </div>

      {view === 'use' && (loading && !data ? <Spinner /> : data && <UtilisationView data={data} days={days} orgId={orgId} onOrgChange={setOrgId} />)}
      {view === 'tickets' && <TicketsView orgId={orgId} />}
      {view === 'checkin' && <CheckinView orgId={orgId} />}
      {view === 'people' && <PeopleView days={days} orgId={orgId} />}
    </div>
  );
}
