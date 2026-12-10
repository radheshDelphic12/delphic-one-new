import { useEffect, useMemo, useState } from 'react';
import { Copy, Search } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import Drawer from '../../../components/ui/Drawer.jsx';
import { StackBar, StackLegend, StatusBadge, UseTag, ago, Empty, Segmented } from './adoptionUi.jsx';

const BUCKETS = [
  { value: 'used', label: 'Used it' },
  { value: 'opened', label: 'Opened only' },
  { value: 'not_opened', label: 'Never opened' },
];

/** The people behind one feature's numbers: who used it, who only opened it, and who never did. */
export default function FeatureDrawer({ feature, days, orgId, initialBucket, onClose }) {
  const { pushError, pushSuccess } = useAlerts();
  const [people, setPeople] = useState(null);
  const [bucket, setBucket] = useState(initialBucket || 'used');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!feature) return undefined;
    let live = true;
    setPeople(null);
    setBucket(initialBucket || (feature.used ? 'used' : feature.opened_not_used ? 'opened' : 'not_opened'));
    setSearch('');
    apiClient.get(`/adoption/features/${feature.key}/people`, { params: { days, ...(orgId ? { org_id: orgId } : {}) } })
      .then(({ data }) => live && setPeople(data.data.people))
      .catch(() => live && pushError('Could not load the people for this feature'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feature?.key, days, orgId, initialBucket]);

  const counts = useMemo(() => {
    const c = { used: 0, opened: 0, not_opened: 0 };
    (people || []).forEach((p) => { c[p.bucket] += 1; });
    return c;
  }, [people]);
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (people || []).filter((p) => p.bucket === bucket && (!needle || `${p.name} ${p.email || ''} ${p.department || ''}`.toLowerCase().includes(needle)));
  }, [people, bucket, search]);
  const multiOrg = new Set((people || []).map((p) => p.org_id)).size > 1;

  async function copyEmails() {
    const list = shown.map((p) => p.email).filter(Boolean);
    if (!list.length) return;
    try {
      await navigator.clipboard.writeText(list.join(', '));
      pushSuccess(`${list.length} email addresses copied`);
    } catch {
      pushError('Could not copy to the clipboard');
    }
  }

  return (
    <Drawer open={Boolean(feature)} title={feature?.name || ''} onClose={onClose} size="xl" tone="info">
      {feature && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={feature.status} />
            <UseTag use={feature.use} />
            <span className="text-xs text-tertiary-500">For {feature.who}</span>
            {feature.where && <span className="text-xs text-tertiary-500">· Find it: {feature.where}</span>}
          </div>

          <div className="rounded-2xl border border-tertiary-200 bg-tertiary-50/60 p-4">
            <p className="text-sm font-semibold text-tertiary-900">{feature.reason.headline}</p>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-snug text-tertiary-700">
              {feature.reason.lines.map((l) => <li key={l} className="flex gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-tertiary-400" />{l}</li>)}
            </ul>
            {feature.eligible > 0 && !['measuring', 'external', 'no_audience'].includes(feature.status) && (
              <div className="mt-4 grid items-center gap-4 sm:grid-cols-[1fr_16rem]">
                <StackBar used={feature.used} openedNotUsed={feature.opened_not_used} notOpened={feature.not_opened} className="h-3" />
                <StackLegend used={feature.used} openedNotUsed={feature.opened_not_used} notOpened={feature.not_opened} onPick={(b) => setBucket(b)} />
              </div>
            )}
            {feature.last_at && <p className="mt-3 text-xs text-tertiary-500">Last activity: {ago(feature.last_at)}</p>}
          </div>

          {feature.by_org?.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">By company</h4>
              <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-200">
                {feature.by_org.map((o) => (
                  <li key={o.org_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-tertiary-800">{o.org_name}</span>
                    <span className="flex shrink-0 items-center gap-3 text-tertiary-600"><span>{o.used} of {o.eligible}</span><span className="w-10 text-right font-semibold text-tertiary-900">{o.pct === null ? '-' : `${o.pct}%`}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Segmented label="People" value={bucket} onChange={setBucket} options={BUCKETS.map((b) => ({ ...b, label: `${b.label} (${counts[b.value]})` }))} />
              <button type="button" onClick={copyEmails} disabled={!shown.length} className="btn-secondary inline-flex items-center gap-1.5 !py-1.5 text-sm disabled:opacity-50"><Copy className="h-3.5 w-3.5" /> Copy emails</button>
            </div>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or department" className="w-full rounded-xl border border-tertiary-200 bg-white py-2 pl-9 pr-3 text-sm" />
            </div>
            <div className="mt-3">
              {people === null && <div className="h-32 animate-pulse rounded-xl bg-tertiary-100" />}
              {people !== null && !shown.length && <Empty>Nobody in this list.</Empty>}
              {shown.length > 0 && (
                <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-200 bg-white">
                  {shown.map((p) => (
                    <li key={`${p.org_id}-${p.person_id}`} className="grid gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_8rem]">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-tertiary-900">{p.name}</p>
                        <p className="truncate text-xs text-tertiary-500">{p.email || ''}</p>
                      </div>
                      <p className="min-w-0 truncate text-xs text-tertiary-600 sm:self-center">
                        {[p.role, p.department, p.manager ? `reports to ${p.manager}` : null, multiOrg ? p.org_name : null].filter(Boolean).join(' · ') || '-'}
                      </p>
                      <p className="text-xs text-tertiary-600 sm:self-center sm:text-right">
                        {p.bucket === 'not_opened' ? <span className="text-tertiary-400">No activity</span> : <><span className="font-medium text-tertiary-800">{p.records ? `${p.records} saved` : `${p.opens} opens`}</span><br className="max-sm:hidden" /><span className="max-sm:ml-2">{ago(p.last_active)}</span></>}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
