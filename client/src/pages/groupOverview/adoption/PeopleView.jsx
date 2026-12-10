import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { Card, Empty, PctBar, ago } from './adoptionUi.jsx';

const band = (p) => (p === null ? 'measuring' : p >= 50 ? 'healthy' : p >= 20 ? 'low' : p > 0 ? 'under' : 'unused');

/** Every employee and how many of the features meant for them they actually used, lowest first. It measures adoption of the product, not performance. */
export default function PeopleView({ days, orgId }) {
  const { pushError } = useAlerts();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [data, setData] = useState(null);
  useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => {
    let live = true;
    apiClient.get('/adoption/people', { params: { days, ...(orgId ? { org_id: orgId } : {}), ...(debounced ? { search: debounced } : {}) } })
      .then(({ data: body }) => live && setData(body.data)).catch(() => live && pushError('Could not load the people'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, orgId, debounced]);
  const multi = new Set((data?.people || []).map((p) => p.org_id)).size > 1;
  return (
    <Card title="People and the features meant for them" hint={`Daily, weekly and monthly features, last ${days} days. Lowest use first. This shows how much of Delphic One a person uses, not how well they work.`}
      action={<div className="relative w-64 max-sm:w-full"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" aria-label="Search people" className="w-full rounded-xl border border-tertiary-200 bg-white py-2 pl-9 pr-3 text-sm" /></div>} pad={false}>
      {!data ? <div className="m-5 h-64 animate-pulse rounded-xl bg-tertiary-100" /> : data.people.length === 0 ? <div className="p-5"><Empty>No one found.</Empty></div> : (
        <>
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,2fr)_7rem] gap-x-4 border-b border-tertiary-100 bg-tertiary-50/60 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-tertiary-500 lg:grid"><span>Person</span><span>Role</span><span>Features used</span><span>Last active</span></div>
          <ul className="divide-y divide-tertiary-100">
            {data.people.map((p) => (
              <li key={`${p.org_id}-${p.person_id}`} className="grid items-center gap-x-4 gap-y-1.5 px-4 py-3 sm:px-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,2fr)_7rem]">
                <div className="min-w-0"><p className="truncate text-sm font-medium text-tertiary-900">{p.name}</p><p className="truncate text-xs text-tertiary-500">{p.email}</p></div>
                <p className="truncate text-xs text-tertiary-600">{[p.role, p.department, multi ? p.org_name : null].filter(Boolean).join(' · ')}</p>
                <div>
                  <div className="flex items-center justify-between text-xs"><span className="text-tertiary-700">{p.used} of {p.applicable}</span><span className="text-sm font-semibold text-tertiary-900">{p.pct === null ? '-' : `${p.pct}%`}</span></div>
                  <PctBar value={p.pct} status={band(p.pct)} className="mt-1" />
                </div>
                <p className="text-xs text-tertiary-500">{p.last_active ? ago(p.last_active) : 'No activity'}</p>
              </li>
            ))}
          </ul>
          {data.total > data.people.length && <p className="border-t border-tertiary-100 px-5 py-3 text-xs text-tertiary-500">Showing the first {data.people.length} of {data.total}. Use search to find someone.</p>}
        </>
      )}
    </Card>
  );
}
