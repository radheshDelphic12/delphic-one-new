import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, ChevronLeft, ChevronRight, Clock3, Home, Info, MapPin, Moon, Plane, Search, SunMedium, UserX, Users, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed } from '../../lib/access.js';

// Time & Attendance > Team availability: whether your manager, your reports and your teammates are in, working remotely or on leave, today
// or any other day, with the week around it. A status only: hours and check-in places are never shown, and the leave type (Sick, Casual ...)
// appears on hover only for the person's own manager, the person themselves and an admin.

// badge = the status pill; dot = small marker; cell = one day in the week strip; card = the summary card's accent.
const STATUS = {
  present: { label: 'Present', icon: Building2, badge: 'bg-green-50 text-green-700 ring-green-200', dot: 'bg-green-500', cell: 'bg-green-50 text-green-700 border-green-200', card: 'text-green-600 bg-green-50' },
  remote: { label: 'Working remotely', icon: Home, badge: 'bg-sky-50 text-sky-800 ring-sky-200', dot: 'bg-sky-500', cell: 'bg-sky-50 text-sky-700 border-sky-200', card: 'text-sky-600 bg-sky-50' },
  wfh_pending: { label: 'Applied for WFH', icon: Home, badge: 'bg-violet-50 text-violet-800 ring-violet-200', dot: 'bg-violet-400', cell: 'border-dashed bg-violet-50/60 text-violet-600 border-violet-300', card: 'text-violet-600 bg-violet-50' },
  site: { label: 'At a work site', icon: MapPin, badge: 'bg-violet-50 text-violet-800 ring-violet-200', dot: 'bg-violet-500', cell: 'bg-violet-50 text-violet-700 border-violet-200', card: 'text-violet-600 bg-violet-50' },
  half_day: { label: 'Half day', icon: SunMedium, badge: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500', cell: 'bg-amber-50 text-amber-700 border-amber-200', card: 'text-amber-600 bg-amber-50' },
  leave: { label: 'On leave', icon: Plane, badge: 'bg-blue-50 text-blue-800 ring-blue-200', dot: 'bg-blue-500', cell: 'bg-blue-50 text-blue-700 border-blue-200', card: 'text-blue-600 bg-blue-50' },
  unavailable: { label: 'Unavailable', icon: UserX, badge: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500', cell: 'bg-red-50 text-red-600 border-red-200', card: 'text-red-600 bg-red-50' },
  pending: { label: 'Not in yet', icon: Clock3, badge: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-400', cell: 'border-dashed bg-white text-amber-600 border-amber-300', card: 'text-amber-600 bg-amber-50' },
  off: { label: 'Day off', icon: Moon, badge: 'bg-tertiary-100 text-tertiary-600 ring-tertiary-200', dot: 'bg-tertiary-400', cell: 'bg-tertiary-50 text-tertiary-300 border-tertiary-100', card: 'text-tertiary-500 bg-tertiary-100' },
  none: { label: '-', icon: null, badge: 'bg-tertiary-50 text-tertiary-400 ring-tertiary-100', dot: 'bg-tertiary-200', cell: 'bg-white text-tertiary-300 border-tertiary-100', card: 'text-tertiary-400 bg-tertiary-50' },
};
const SUMMARY_ORDER = ['present', 'remote', 'wfh_pending', 'site', 'half_day', 'leave', 'unavailable', 'pending', 'off'];
// Statuses that count as "available today" in the headline card.
const AVAILABLE = new Set(['present', 'remote', 'site', 'half_day']);
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const GROUPS = [
  { key: 'me', title: 'You & your manager', relations: ['you', 'manager'] },
  { key: 'reports', title: 'Reports to you', relations: ['report'] },
  { key: 'peers', title: 'Teammates', relations: ['peer', 'team'] },
  { key: 'others', title: 'Everyone else', relations: ['colleague'] },
];
const AVATAR_TONES = [
  'bg-primary-100 text-primary-700', 'bg-emerald-100 text-emerald-700', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-700',
  'bg-violet-100 text-violet-700', 'bg-sky-100 text-sky-700', 'bg-teal-100 text-teal-700', 'bg-orange-100 text-orange-700',
];

const shiftDay = (ymd, delta) => new Date(new Date(`${ymd}T00:00:00Z`).getTime() + delta * 86400000).toISOString().slice(0, 10);
const mondayOf = (ymd) => shiftDay(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));
const longDate = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDate = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayTitle = (d) => `${longDate(d.date)}: ${d.label}${d.detail ? ` - ${d.detail}` : ''}`;
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
function avatarTone(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

/** Initials in a soft colour picked from the name, with the day's status as a small dot. */
function PersonAvatar({ name, statusKey, size = 'md' }) {
  const dim = size === 'sm' ? 'h-9 w-9 text-xs' : 'h-10 w-10 text-sm';
  return (
    <span className="relative inline-flex shrink-0" aria-hidden="true">
      <span className={`inline-flex items-center justify-center rounded-full font-semibold ${dim} ${avatarTone(name)}`}>{initials(name)}</span>
      <span className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full ring-2 ring-white ${(STATUS[statusKey] || STATUS.none).dot}`} />
    </span>
  );
}

function StatusBadge({ day, future }) {
  const tone = STATUS[day.key] || STATUS.none;
  if (day.key === 'none') return <span className="text-xs text-tertiary-400" data-testid="team-status">{future ? 'Nothing planned' : 'No record'}</span>;
  return (
    <span title={day.detail ? `${day.label} - ${day.detail}` : day.label} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${tone.badge}`} data-testid="team-status">
      <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />{day.label}
    </span>
  );
}

/** The seven days of the week as coloured cells (heatmap style); tapping one jumps the page to that day. `wide` = full width, used on phones. */
function WeekStrip({ person, selected, todayIso, onPick, wide = false }) {
  return (
    <div className={wide ? 'grid grid-cols-7 gap-1.5' : 'flex gap-1.5'}>
      {person.days.map((d) => {
        const t = STATUS[d.key] || STATUS.none;
        const Icon = t.icon;
        const isSelected = d.date === selected;
        const isToday = d.date === todayIso;
        return (
          <button
            key={d.date}
            type="button"
            title={dayTitle(d)}
            aria-label={`${person.name}, ${dayTitle(d)}`}
            aria-pressed={isSelected}
            onClick={() => onPick(d.date === todayIso ? null : d.date)}
            className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-medium leading-none transition hover:brightness-95 ${wide ? 'h-12' : 'h-11 w-11'} ${t.cell} ${isSelected ? 'ring-2 ring-primary-500 ring-offset-1' : ''}`}
          >
            <span className={isToday ? 'font-bold' : ''}>{WEEKDAY[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}</span>
            {Icon ? <Icon className="h-3.5 w-3.5" /> : <span className="h-3.5 leading-none">-</span>}
            {isToday && <span className="absolute -top-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-primary-600 ring-2 ring-white" />}
          </button>
        );
      })}
    </div>
  );
}

/** The status colours, in a small popover instead of a line of text under the list. */
function Legend() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-700 hover:bg-tertiary-50">
        <Info className="h-4 w-4 text-tertiary-400" /> Legend
      </button>
      {open && (
        <div role="dialog" aria-label="Legend" className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-tertiary-100 bg-white p-3 shadow-lg">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">What the colours mean</p>
          <ul className="space-y-1.5">
            {SUMMARY_ORDER.map((k) => {
              const Icon = STATUS[k].icon;
              return (
                <li key={k} className="flex items-center gap-2.5 text-sm text-tertiary-700">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-md border ${STATUS[k].cell}`}><Icon className="h-3.5 w-3.5" /></span>
                  {STATUS[k].label}
                </li>
              );
            })}
          </ul>
          <p className="mt-2.5 border-t border-tertiary-100 pt-2 text-xs text-tertiary-500">Tap a day in the week to see everyone on that day.</p>
        </div>
      )}
    </div>
  );
}

function PersonName({ person, onFeedback }) {
  const subtitle = [person.designation, person.team || person.department].filter(Boolean).join(' - ');
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-tertiary-900">{person.name}</span>
        {person.is_me && <span className="rounded-full bg-primary-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-700">You</span>}
        {person.relation === 'manager' && <span className="rounded-full bg-tertiary-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-tertiary-600">Manager</span>}
        {person.on_notice && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">Serving notice</span>}
      </div>
      {subtitle && <div className="truncate text-xs text-tertiary-500">{subtitle}</div>}
      {onFeedback && !person.is_me && <button type="button" onClick={() => onFeedback(person)} className="mt-0.5 text-xs font-medium text-primary-700 hover:underline" aria-label={`Give feedback about ${person.name}`}>Give feedback</button>}
    </div>
  );
}

export default function TeamAvailability() {
  const { pushError } = useAlerts();
  const { user } = useAuth();
  const navigate = useNavigate();
  // Team feedback lives next to this tab (Delphic Global only); the button opens its form with this colleague already picked.
  const feedbackFor = user?.active_org?.is_master_workspace && allowed(user, 'basic.team_feedback', true)
    ? (p) => navigate(`/attendance?section=team-feedback&tab=give&about=${p.org_membership_id}`)
    : null;
  const [date, setDate] = useState(null); // null = today (the server says which day that is)
  const [searchParams] = useSearchParams(); // a dashboard link can open everyone, narrowed to a status: ?scope=all&status=present,site
  const [scope, setScope] = useState(() => (searchParams.get('scope') === 'all' ? 'all' : 'team'));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [only, setOnly] = useState(() => searchParams.get('status') || null); // status key(s), comma separated: a summary card or a link
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    apiClient
      .get('/attendance-dashboard/team-status', { params: { ...(date ? { date } : {}), scope } })
      .then(({ data: res }) => setData(res.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load the team availability'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }, [date, scope, pushError]);
  useEffect(() => { load(); }, [load]);

  const selected = data?.date || date;
  const todayIso = data?.today;
  const all = useMemo(() => data?.people || [], [data]);
  const dayOf = useCallback((p) => p.days.find((d) => d.date === selected) || { key: 'none', label: '-' }, [selected]);

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((p) => !only || only.split(',').includes(dayOf(p).key))
      .filter((p) => !q || `${p.name} ${p.designation || ''} ${p.team || ''} ${p.department || ''}`.toLowerCase().includes(q));
  }, [all, only, query, dayOf]);
  const groups = useMemo(
    () => GROUPS.map((g) => ({ ...g, people: people.filter((p) => g.relations.includes(p.relation)) })).filter((g) => g.people.length),
    [people],
  );
  const onlyMe = data && data.people.length === 1 && data.people[0].is_me;

  const total = all.length;
  const working = all.filter((p) => dayOf(p).key !== 'off').length;
  const available = all.filter((p) => AVAILABLE.has(dayOf(p).key)).length;
  const availablePct = working ? Math.round((available / working) * 100) : 0;

  // Week switch: this week = today's week; next week = the same weekday seven days on.
  const thisMonday = todayIso ? mondayOf(todayIso) : null;
  const selectedMonday = selected ? mondayOf(selected) : null;
  const weekMode = !thisMonday || !selectedMonday ? null : selectedMonday === thisMonday ? 'this' : selectedMonday === shiftDay(thisMonday, 7) ? 'next' : null;
  const weekRange = data?.week?.length ? `${shortDate(data.week[0])} - ${shortDate(data.week[6])}` : '';
  const filtered = Boolean(only || query.trim());
  const isFuture = Boolean(selected && todayIso && selected > todayIso);
  // A day that has not come yet has no attendance: the headline counts who is already planned away instead.
  const plannedAway = all.filter((p) => ['leave', 'remote', 'wfh_pending'].includes(dayOf(p).key)).length;

  return (
    <div className="space-y-4" data-testid="team-availability">
      <div className="rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tertiary-100 bg-gradient-to-r from-primary-50/70 via-white to-white px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><Users className="h-5 w-5" /></span>
            <div>
              <h2 className="font-heading text-base font-semibold text-tertiary-900">Team availability</h2>
              <p className="text-xs text-tertiary-500">
                {data?.scope === 'all' ? 'Everyone in the company' : 'You, your manager, your teammates and the people who report to you'}
                {' '}- <span className="font-medium text-tertiary-700">{selected ? longDate(selected) : 'today'}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data?.can_see_all && (
              <div className="inline-flex rounded-lg border border-tertiary-200 bg-white p-0.5 text-sm" role="group" aria-label="Who to show">
                {[['team', 'My team'], ['all', 'Everyone']].map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)} className={`rounded-md px-3 py-1.5 font-medium ${scope === key ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{label}</button>
                ))}
              </div>
            )}
            <div className="inline-flex items-center gap-1 rounded-lg border border-tertiary-200 bg-white p-0.5">
              <button type="button" aria-label="Previous day" className="rounded-md p-1.5 text-tertiary-600 hover:bg-tertiary-50" disabled={!selected} onClick={() => setDate(shiftDay(selected, -1))}><ChevronLeft className="h-4 w-4" /></button>
              <input type="date" aria-label="Date" value={selected || ''} onChange={(e) => e.target.value && setDate(e.target.value)} className="rounded-md border-0 px-1 py-1 text-sm text-tertiary-800 outline-none" />
              <button type="button" aria-label="Next day" className="rounded-md p-1.5 text-tertiary-600 hover:bg-tertiary-50" disabled={!selected} onClick={() => setDate(shiftDay(selected, 1))}><ChevronRight className="h-4 w-4" /></button>
            </div>
            <button type="button" className="btn-secondary h-9 text-sm" onClick={() => setDate(null)} disabled={!date}>Today</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <label className="relative min-w-[12rem] flex-1 sm:max-w-xs">
            <span className="sr-only">Find a person</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a person" className="h-9 w-full rounded-lg border border-tertiary-200 bg-white pl-9 pr-3 text-sm text-tertiary-900 placeholder:text-tertiary-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          </label>
          <div className="inline-flex rounded-lg border border-tertiary-200 bg-white p-0.5 text-sm" role="group" aria-label="Week">
            {[['this', 'This week', null], ['next', 'Next week', todayIso ? shiftDay(todayIso, 7) : null]].map(([key, label, target]) => (
              <button key={key} type="button" aria-pressed={weekMode === key} disabled={!todayIso} onClick={() => setDate(target)} className={`rounded-md px-3 py-1.5 font-medium ${weekMode === key ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{label}</button>
            ))}
          </div>
          {weekRange && <span className="text-xs text-tertiary-500">{weekRange}</span>}
          <div className="ml-auto"><Legend /></div>
        </div>
      </div>

      {data && total > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]" aria-label="Summary for the day">
          <div className="col-span-2 rounded-2xl border border-tertiary-100 bg-white px-4 py-3 shadow-card">
            {isFuture ? (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">Planned away on this day</p>
                <p className="mt-1 font-heading text-2xl font-semibold tabular-nums text-tertiary-900">{plannedAway}<span className="text-base font-medium text-tertiary-400"> / {working}</span></p>
                <p className="mt-1 text-xs text-tertiary-500">Leave and work from home already planned. Attendance shows up on the day.</p>
              </>
            ) : (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">Available {selected === todayIso ? 'today' : 'on this day'}</p>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <p className="font-heading text-2xl font-semibold tabular-nums text-tertiary-900">{available}<span className="text-base font-medium text-tertiary-400"> / {working}</span></p>
                  <span className="text-sm font-semibold tabular-nums text-green-700">{availablePct}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-tertiary-100" role="progressbar" aria-valuenow={availablePct} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the team available">
                  <div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${availablePct}%` }} />
                </div>
                {total > working && <p className="mt-1.5 text-xs text-tertiary-500">{total - working} on a day off</p>}
              </>
            )}
          </div>
          {SUMMARY_ORDER.filter((k) => data.summary[k]).map((k) => {
            const Icon = STATUS[k].icon;
            const active = only === k;
            return (
              <button
                key={k}
                type="button"
                aria-pressed={active}
                data-testid={`summary-${k}`}
                onClick={() => setOnly(active ? null : k)}
                title={active ? 'Show everyone' : `Show only: ${STATUS[k].label}`}
                className={`flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 text-left shadow-card transition hover:border-primary-200 ${active ? 'border-primary-400 ring-2 ring-primary-100' : 'border-tertiary-100'}`}
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${STATUS[k].card}`}><Icon className="h-5 w-5" /></span>
                <span className="min-w-0">
                  <span className="block font-heading text-xl font-semibold leading-tight tabular-nums text-tertiary-900">{data.summary[k]}</span>
                  <span className="block text-xs leading-tight text-tertiary-500">{STATUS[k].label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {filtered && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-tertiary-600">
          Showing {people.length} of {total}
          {only && <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${(STATUS[only.split(',')[0]] || STATUS.none).badge}`}>{only.split(',').map((k) => STATUS[k]?.label || k).join(', ')}<button type="button" aria-label="Clear status filter" onClick={() => setOnly(null)}><X className="h-3 w-3" /></button></span>}
          <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => { setOnly(null); setQuery(''); }}>Show everyone</button>
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-2xl border border-tertiary-100 bg-white p-6 text-sm text-tertiary-500 shadow-card">Loading...</div>
      ) : !people.length ? (
        <div className="rounded-2xl border border-tertiary-100 bg-white shadow-card">
          <EmptyState title="Nobody to show" description={query.trim() ? `Nobody matches "${query.trim()}".` : only ? 'Nobody has that status on this day.' : 'No team members found.'} />
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" aria-label={g.title}>
            <div className="flex items-center justify-between border-b border-tertiary-100 bg-tertiary-50/60 px-5 py-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-tertiary-600">{g.title}</h3>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold tabular-nums text-tertiary-600 ring-1 ring-tertiary-200">{g.people.length}</span>
            </div>
            <ul className="hidden divide-y divide-tertiary-100 xl:block">
              {g.people.map((p) => {
                const day = dayOf(p);
                return (
                  <li key={p.org_membership_id} className="grid grid-cols-[minmax(0,20rem)_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 hover:bg-tertiary-50/40" data-testid="team-person">
                    <div className="flex min-w-0 items-center gap-3"><PersonAvatar name={p.name} statusKey={day.key} /><PersonName person={p} onFeedback={feedbackFor} /></div>
                    <div><StatusBadge day={day} future={isFuture} /></div>
                    <WeekStrip person={p} selected={selected} todayIso={todayIso} onPick={setDate} />
                  </li>
                );
              })}
            </ul>
            <ul className="divide-y divide-tertiary-100 xl:hidden">
              {g.people.map((p) => {
                const day = dayOf(p);
                return (
                  <li key={p.org_membership_id} className="space-y-3 px-4 py-4" data-testid="team-person-card">
                    <div className="flex items-start gap-3">
                      <PersonAvatar name={p.name} statusKey={day.key} size="sm" />
                      <div className="min-w-0 flex-1"><PersonName person={p} onFeedback={feedbackFor} /></div>
                      <div className="shrink-0"><StatusBadge day={day} future={isFuture} /></div>
                    </div>
                    <WeekStrip person={p} selected={selected} todayIso={todayIso} onPick={setDate} wide />
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {onlyMe && <p className="rounded-xl bg-primary-50 px-3 py-2 text-xs text-primary-800">No manager is set for you yet and nobody reports to you. Once HR sets your manager (People &gt; HR Settings), your team shows up here.</p>}
    </div>
  );
}
