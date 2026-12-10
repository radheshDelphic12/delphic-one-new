import { useEffect, useState } from 'react';
import { ChevronDown, LogIn, LogOut, PlaneTakeoff, UserX } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { Card, Empty, ago } from './adoptionUi.jsx';

function Ring({ value, size = 76 }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  const tone = value === null ? 'stroke-tertiary-300' : v >= 80 ? 'stroke-emerald-500' : v >= 50 ? 'stroke-amber-400' : 'stroke-rose-500';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 76 76" className="-rotate-90" width={size} height={size} aria-hidden="true">
        <circle cx="38" cy="38" r={r} fill="none" strokeWidth="8" className="stroke-tertiary-100" />
        <circle cx="38" cy="38" r={r} fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (c * v) / 100} className={`${tone} transition-all duration-700`} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-heading text-lg font-bold text-tertiary-900">{value === null ? '-' : `${value}%`}</span>
    </div>
  );
}

function Trend({ days }) {
  const max = Math.max(1, ...days.map((d) => d.checked_in));
  return (
    <div className="flex h-12 items-end gap-1" role="img" aria-label="Check-ins over the last 14 days">
      {days.map((d) => {
        const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay();
        const off = wd === 0 || wd === 6;
        return <div key={d.date} title={`${new Date(d.date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.checked_in} checked in`}
          className={`flex-1 rounded-sm ${d.checked_in ? (off ? 'bg-tertiary-300' : 'bg-primary-500') : 'bg-tertiary-100'}`} style={{ height: `${Math.max(6, (d.checked_in / max) * 100)}%` }} />;
      })}
    </div>
  );
}

function OrgCard({ o, weekend }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-tertiary-200 bg-white p-4 shadow-card sm:p-5">
      <div className="flex items-center gap-4">
        <Ring value={o.pct} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-heading text-[15px] font-semibold tracking-tight text-tertiary-900">{o.org_name}</h3>
          <p className="text-xs text-tertiary-500">{weekend ? 'Weekend: check-in is not expected' : `${o.checked_in} of ${o.expected} expected today`}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-tertiary-50 px-1 py-1.5"><dt className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-tertiary-500"><LogIn className="h-3 w-3" />In</dt><dd className="text-sm font-bold text-tertiary-900">{o.checked_in}</dd></div>
            <div className="rounded-lg bg-tertiary-50 px-1 py-1.5"><dt className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-tertiary-500"><LogOut className="h-3 w-3" />Out</dt><dd className="text-sm font-bold text-tertiary-900">{o.checked_out}</dd></div>
            <div className="rounded-lg bg-tertiary-50 px-1 py-1.5"><dt className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-tertiary-500"><PlaneTakeoff className="h-3 w-3" />Leave</dt><dd className="text-sm font-bold text-tertiary-900">{o.on_leave}</dd></div>
          </dl>
        </div>
      </div>
      <div className="mt-4">
        <div className="mb-1 flex items-baseline justify-between text-xs text-tertiary-500"><span>Last 14 days</span><span>{o.never_30d > 0 ? <b className="text-rose-600">{o.never_30d} never checked in over 30 days</b> : 'Everyone checked in this month'}</span></div>
        <Trend days={o.trend} />
      </div>
      {!weekend && o.missing.length > 0 && (
        <div className="mt-4 border-t border-tertiary-100 pt-3">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between text-sm font-semibold text-tertiary-800">
            <span className="inline-flex items-center gap-2"><UserX className="h-4 w-4 text-rose-500" aria-hidden="true" />{o.missing.length} not checked in today</span>
            <ChevronDown className={`h-4 w-4 text-tertiary-500 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {open && (
            <ul className="mt-2 max-h-72 divide-y divide-tertiary-100 overflow-y-auto rounded-xl border border-tertiary-100">
              {o.missing.map((p) => (
                <li key={p.person_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0"><span className="block truncate font-medium text-tertiary-900">{p.name}</span><span className="block truncate text-xs text-tertiary-500">{[p.department, p.manager ? `reports to ${p.manager}` : null].filter(Boolean).join(' · ') || p.email}</span></span>
                  <span className="shrink-0 text-xs text-tertiary-500">last in {p.last_check_in ? ago(p.last_check_in) : 'never'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** Who has checked in today in each company, who has not (leave and weekends are not held against anyone), and the last 14 days. */
export default function CheckinView({ orgId }) {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    setData(null);
    apiClient.get('/adoption/checkin', { params: orgId ? { org_id: orgId } : {} }).then(({ data: body }) => live && setData(body.data)).catch(() => live && pushError('Could not load the check-in figures'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);
  if (!data) return <div className="grid gap-4 lg:grid-cols-2" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-64 animate-pulse rounded-2xl bg-tertiary-100" />)}</div>;
  const totals = data.orgs.reduce((a, o) => ({ in: a.in + o.checked_in, exp: a.exp + o.expected, miss: a.miss + o.missing.length }), { in: 0, exp: 0, miss: 0 });
  return (
    <div className="space-y-5">
      <Card title={`Check-in on ${new Date(data.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`} hint="Check-in counts a punch on Time & Attendance or a workplace check-in. People on approved leave are not counted against a company.">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <p><span className="font-heading text-3xl font-bold text-tertiary-900">{data.weekend ? '-' : totals.exp ? `${Math.round((totals.in / totals.exp) * 100)}%` : '-'}</span><span className="ml-2 text-sm text-tertiary-500">{data.weekend ? 'weekend' : 'checked in'}</span></p>
          <p className="text-sm text-tertiary-600"><b className="text-tertiary-900">{totals.in}</b> of <b className="text-tertiary-900">{totals.exp}</b> expected people</p>
          {!data.weekend && <p className="text-sm text-tertiary-600"><b className="text-rose-600">{totals.miss}</b> not checked in yet</p>}
        </div>
      </Card>
      {data.orgs.length === 0 ? <Empty>No company has employees to count.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-2">{data.orgs.map((o) => <OrgCard key={o.org_id} o={o} weekend={data.weekend} />)}</div>
      )}
    </div>
  );
}
