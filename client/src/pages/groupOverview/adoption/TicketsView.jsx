import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertOctagon, ChevronRight, Clock, Inbox, Layers, PauseCircle } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAuth } from '../../../lib/authContext.jsx';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { Card, Empty, Segmented } from './adoptionUi.jsx';

const CAT = {
  todo: { bar: 'bg-sky-400', dot: 'bg-sky-400' },
  in_progress: { bar: 'bg-primary-500', dot: 'bg-primary-500' },
  blocked: { bar: 'bg-amber-400', dot: 'bg-amber-400' },
  done: { bar: 'bg-emerald-500', dot: 'bg-emerald-500' },
};
const PRIORITY = { urgent: 'text-rose-700 bg-rose-50', high: 'text-orange-700 bg-orange-50', medium: 'text-sky-700 bg-sky-50', low: 'text-tertiary-600 bg-tertiary-100' };

function Tile({ label, value, hint, icon: Icon, tone, onClick }) {
  const cls = 'rounded-2xl border border-tertiary-200 bg-white p-4 text-left shadow-card';
  const inner = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-tertiary-500">{label}</p>
        <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl ${tone}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
      </div>
      <p className="mt-2 font-heading text-3xl font-bold leading-none tracking-tight text-tertiary-900">{value}</p>
      <p className="mt-2 text-xs text-tertiary-500">{hint}</p>
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className={`${cls} transition-all hover:-translate-y-0.5 hover:shadow-md`}>{inner}</button> : <div className={cls}>{inner}</div>;
}

function useOpenIn() {
  const { switchOrg, user } = useAuth();
  const navigate = useNavigate();
  const { pushError } = useAlerts();
  // another company's screen opens in that company, so the person is moved there first
  return async (orgId, path) => {
    try {
      if (orgId && orgId !== user?.active_org?.id) await switchOrg(orgId);
      navigate(path);
    } catch {
      pushError('Could not open that company');
    }
  };
}

function Waiting({ data, openIn }) {
  const items = data.items.filter((i) => i.count > 0);
  return (
    <Card title="Waiting for someone to decide" hint="Requests nobody has approved or rejected yet. The older they are, the more it hurts the person who asked.">
      {items.length === 0 ? <Empty>Nothing is waiting. Every request has been decided.</Empty> : (
        <ul className="divide-y divide-tertiary-100">
          {data.items.map((i) => (
            <li key={i.key} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <p className="min-w-0 flex-1 text-sm font-medium text-tertiary-900">{i.name}</p>
                <p className="text-sm"><span className="font-heading text-lg font-bold text-tertiary-900">{i.count}</span><span className="ml-1 text-xs text-tertiary-500">waiting</span></p>
                <p className={`text-xs ${i.over_7_days ? 'font-semibold text-rose-600' : 'text-tertiary-500'}`}>
                  {i.count ? `oldest ${i.oldest_days} days${i.over_7_days ? `, ${i.over_7_days} over a week` : ''}` : 'none waiting'}
                </p>
              </div>
              {i.by_org.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {i.by_org.map((o) => (
                    <button key={o.org_id} type="button" onClick={() => openIn(o.org_id, i.open_path)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-tertiary-200 bg-tertiary-50 px-2.5 py-1 text-xs text-tertiary-700 transition-colors hover:border-primary-300 hover:bg-primary-50 hover:text-primary-800">
                      {o.org_name}<b className="text-tertiary-900">{o.count}</b><span className="text-tertiary-400">{o.oldest_days}d</span><ChevronRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Project Management tickets across the companies, how old the unfinished ones are, the ones stuck longest, and requests waiting for a decision. */
export default function TicketsView({ orgId }) {
  const { pushError } = useAlerts();
  const openIn = useOpenIn();
  const [stuckDays, setStuckDays] = useState(7);
  const [t, setT] = useState(null);
  const [w, setW] = useState(null);

  useEffect(() => {
    let live = true;
    const params = { ...(orgId ? { org_id: orgId } : {}) };
    apiClient.get('/adoption/tickets', { params: { ...params, stuck_days: stuckDays } }).then(({ data }) => live && setT(data.data)).catch(() => live && pushError('Could not load the tickets'));
    apiClient.get('/adoption/waiting', { params }).then(({ data }) => live && setW(data.data)).catch(() => live && pushError('Could not load the waiting requests'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, stuckDays]);

  if (!t || !w) return <div className="space-y-3" aria-busy="true"><div className="grid gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-tertiary-100" />)}</div><div className="h-64 animate-pulse rounded-2xl bg-tertiary-100" /></div>;

  const blocked = t.categories.find((c) => c.key === 'blocked');
  const old90 = t.ages.find((a) => a.key === 'd90p');
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="All tickets" value={t.total} hint={`${t.unfinished} not finished`} icon={Layers} tone="bg-primary-50 text-primary-700" />
        <Tile label="Blocked / on hold" value={blocked?.count || 0} hint={`${blocked?.pct ?? 0}% of all tickets`} icon={PauseCircle} tone="bg-amber-50 text-amber-700" />
        <Tile label={`Stuck over ${t.stuck_days} days`} value={t.stuck.length >= 25 ? '25+' : t.stuck.length} hint="Not finished and not touched" icon={AlertOctagon} tone="bg-rose-50 text-rose-700" />
        <Tile label="Open over 90 days" value={old90?.count || 0} hint={`${old90?.pct ?? 0}% of unfinished tickets`} icon={Clock} tone="bg-orange-50 text-orange-700" />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Where the tickets are" hint="Share of all tickets by state">
          {t.total === 0 ? <Empty>No tickets yet.</Empty> : (
            <>
              <div className="flex h-3 overflow-hidden rounded-full bg-tertiary-100" role="img" aria-label="Tickets by state">
                {t.categories.map((c) => <div key={c.key} className={CAT[c.key].bar} style={{ width: `${c.pct || 0}%` }} />)}
              </div>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {t.categories.map((c) => (
                  <li key={c.key} className="flex items-center justify-between gap-3 rounded-xl border border-tertiary-100 px-3 py-2 text-sm">
                    <span className="inline-flex items-center gap-2 text-tertiary-700"><span className={`h-2.5 w-2.5 rounded-full ${CAT[c.key].dot}`} />{c.label}</span>
                    <span className="font-semibold text-tertiary-900">{c.count}<span className="ml-1.5 font-normal text-tertiary-500">{c.pct}%</span></span>
                  </li>
                ))}
              </ul>
              <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">By status name</h4>
              <ul className="space-y-1.5">
                {t.statuses.slice(0, 8).map((s) => (
                  <li key={s.key + s.category} className="flex items-center gap-3 text-sm">
                    <span className="w-32 shrink-0 truncate text-tertiary-700">{s.label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-tertiary-100"><div className={`h-full rounded-full ${CAT[s.category]?.bar || 'bg-tertiary-300'}`} style={{ width: `${s.pct}%` }} /></div>
                    <span className="w-16 text-right font-medium text-tertiary-900">{s.count}<span className="ml-1 text-xs font-normal text-tertiary-500">{s.pct}%</span></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card title="How long unfinished tickets have been open" hint="Counted from the day each ticket was raised">
          {t.unfinished === 0 ? <Empty>No unfinished tickets.</Empty> : (
            <ul className="space-y-3">
              {t.ages.map((a, i) => (
                <li key={a.key}>
                  <div className="flex items-baseline justify-between text-sm"><span className="text-tertiary-700">{a.label}</span><span className="font-semibold text-tertiary-900">{a.count}<span className="ml-1.5 font-normal text-tertiary-500">{a.pct}%</span></span></div>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-tertiary-100"><div className={`h-full rounded-full ${['bg-emerald-500', 'bg-amber-400', 'bg-orange-500', 'bg-rose-500'][i]}`} style={{ width: `${a.pct}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
          {t.by_org.length > 1 && (
            <>
              <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">By company</h4>
              <ul className="divide-y divide-tertiary-100 text-sm">
                {t.by_org.map((o) => (
                  <li key={o.org_id} className="flex items-center justify-between gap-3 py-1.5"><span className="truncate text-tertiary-700">{o.org_name}</span><span className="whitespace-nowrap text-xs text-tertiary-600">{o.total} total · {o.blocked} blocked · {o.done} done</span></li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>

      <Card title="Tickets stuck the longest" hint="Not finished, and nobody has touched them" action={<Segmented label="Stuck for" value={stuckDays} onChange={setStuckDays} options={[{ value: 7, label: '7 days' }, { value: 14, label: '14 days' }, { value: 30, label: '30 days' }]} />} pad={false}>
        {t.stuck.length === 0 ? <div className="p-5"><Empty>Nothing has been stuck for {stuckDays} days.</Empty></div> : (
          <ul className="divide-y divide-tertiary-100">
            {t.stuck.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => openIn(s.org_id, s.open_path)} className="grid w-full items-center gap-x-4 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-tertiary-50/70 sm:px-5 lg:grid-cols-[minmax(0,2.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_8rem_7rem]">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-tertiary-900"><span className="mr-2 text-xs font-semibold text-primary-700">{s.project}-{s.number}</span>{s.title}</span>
                    <span className="block truncate text-xs text-tertiary-500">{s.org_name}</span>
                  </span>
                  <span className="text-xs text-tertiary-700">{s.assignee || <span className="text-rose-600">Nobody assigned</span>}</span>
                  <span className="flex flex-wrap items-center gap-1.5"><span className="rounded-md bg-tertiary-100 px-1.5 py-0.5 text-[11px] font-medium text-tertiary-700">{s.status}</span><span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium capitalize ${PRIORITY[s.priority] || PRIORITY.low}`}>{s.priority}</span></span>
                  <span className="text-sm font-semibold text-rose-600">{s.stuck_for_days} days<span className="block text-[11px] font-normal text-tertiary-500">without a change</span></span>
                  <span className="text-xs text-tertiary-500">raised {s.age_days} days ago</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Waiting data={w} openIn={openIn} />
      <p className="flex items-center gap-1.5 text-xs text-tertiary-400"><Inbox className="h-3.5 w-3.5" aria-hidden="true" />Click a ticket or a company to open it in that company.</p>
    </div>
  );
}
