import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarClock, CloudSun, Moon, Sun, TreePine } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { usePermissions } from '../../lib/permissions.js';
import { quickLinksFor } from './quickLinks.js';
import { isChristmasSeason } from './christmas.js';

const TODAY_LABEL = { present: 'Present', absent: 'Absent', half_day: 'Half day', leave: 'On leave', holiday: 'Holiday', wfh: 'Working from home' };
const TODAY_TONE = { present: 'bg-green-50 text-green-700', absent: 'bg-red-50 text-red-700', half_day: 'bg-amber-50 text-amber-700', leave: 'bg-purple-50 text-purple-700', holiday: 'bg-cyan-50 text-cyan-700', wfh: 'bg-blue-50 text-blue-700' };

/** Today's attendance of the signed-in person, or null while it is not marked. */
function useTodayStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    const today = new Date().toLocaleDateString('en-CA');
    apiClient.get('/attendance/me', { params: { from: today, to: today } })
      .then(({ data }) => {
        const row = (data.data || []).find((r) => String(r.work_date || r.date).slice(0, 10) === today);
        const day = (data.calendar_days || []).find((d) => d.date === today);
        setStatus(row?.status || day?.kind || null);
      })
      .catch(() => setStatus(null));
  }, []);
  return status;
}

/** The banner for whoever is signed in: their name, today's status and the shortcuts of their own panel. Used by every home dashboard. */
export function DashboardHero() {
  const { user } = useAuth();
  const { can } = usePermissions(user);
  const today = useTodayStatus();
  return (
    <HeroBanner
      orgName={user?.active_org?.name || 'Dashboard'}
      firstName={String(user?.name || '').trim().split(/\s+/)[0]}
      todayLabel={today ? (TODAY_LABEL[today] || today) : 'Not marked yet'}
      todayTone={today ? TODAY_TONE[today] : ''}
      links={quickLinksFor(user, can)}
    />
  );
}

// The banner follows the time of day: a bright sky in the morning, a deeper blue in the afternoon, night indigo in the evening.
const MOODS = {
  morning: { hello: 'Good morning', line: 'A fresh start - have a great day ahead.', icon: Sun, bg: 'from-sky-500 via-primary-600 to-primary-700', glow: 'bg-amber-300/40', iconCls: 'text-amber-200' },
  afternoon: { hello: 'Good afternoon', line: 'Hope your day is going well.', icon: CloudSun, bg: 'from-primary-600 via-primary-700 to-primary-800', glow: 'bg-sky-300/30', iconCls: 'text-sky-100' },
  evening: { hello: 'Good evening', line: 'Wrapping up? Do not forget to check out.', icon: Moon, bg: 'from-indigo-900 via-primary-900 to-primary-800', glow: 'bg-indigo-300/25', iconCls: 'text-indigo-100' },
};
// 20 to 25 December 2026 only (christmas.js): the usual banner colours stay; the greeting changes and snow and a Santa hat are added.
const CHRISTMAS = { hello: 'Merry Christmas', line: 'Wishing you and your family joy, warmth and a wonderful holiday.' };
// a string of lights along the top edge and three baubles hanging near the clock (decoration only)
const BULB_COLOURS = [['#f87171', 'rgba(248,113,113,0.7)'], ['#fbbf24', 'rgba(251,191,36,0.7)'], ['#4ade80', 'rgba(74,222,128,0.6)'], ['#ffffff', 'rgba(255,255,255,0.6)'], ['#60a5fa', 'rgba(96,165,250,0.7)']];
const BULBS = Array.from({ length: 26 }, (_, i) => ({ left: `${2 + i * 3.85}%`, top: i % 2 ? 9 : 3, c: BULB_COLOURS[i % BULB_COLOURS.length], dur: 1.8 + (i % 4) * 0.6, delay: -(i * 0.37) }));
const BAUBLES = [
  { right: '31%', len: 34, size: 26, from: '#fca5a5', to: '#b91c1c', dur: 4.2, delay: 0 },
  { right: '27%', len: 58, size: 20, from: '#fde68a', to: '#d97706', dur: 3.6, delay: -1.2 },
  { right: '23.5%', len: 40, size: 24, from: '#dbeafe', to: '#3b82f6', dur: 4.8, delay: -2.1 },
];
const SNOW = Array.from({ length: 30 }, (_, i) => ({ left: `${(i * 37 + 8) % 96}%`, size: 2 + (i % 5), dur: 8 + (i % 5) * 1.6, delay: -((i * 1.7) % 9), drift: (i % 2 ? 1 : -1) * (10 + (i % 4) * 6), rest: `${12 + (i * 17) % 70}%` }));
/** A small Santa hat, drawn here so nothing is downloaded. */
function SantaHat({ className = '' }) {
  return (
    <svg viewBox="0 0 64 48" className={className} aria-hidden="true">
      <path d="M8 38 C10 14 30 4 46 10 C50 12 52 18 51 24 C50 30 52 34 56 38 Z" fill="#dc2626" />
      <path d="M8 38 C10 14 30 4 46 10 C40 14 34 22 36 38 Z" fill="#b91c1c" opacity="0.55" />
      <rect x="4" y="34" width="56" height="11" rx="5.5" fill="#fff" />
      <circle cx="50" cy="10" r="6" fill="#fff" />
    </svg>
  );
}
const moodOf = (h) => (h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening');

// Small stars for the evening banner (decoration only).
const STARS = [
  { top: '18%', right: '30%' }, { top: '34%', right: '22%' }, { top: '14%', right: '12%' }, { top: '62%', right: '28%' }, { top: '48%', right: '8%' },
];

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Home dashboard header: the greeting, today's attendance status and the link to it, with a live clock, in a banner that follows the
 * time of day. The quick links sit under it as their own row of tiles, each with its module's colour.
 */
export default function HeroBanner({ orgName, firstName, todayLabel, todayTone, links }) {
  const now = useNow();
  const festive = isChristmasSeason(now);
  const mood = { ...MOODS[moodOf(now.getHours())], ...(festive ? CHRISTMAS : {}) };
  const MoodIcon = mood.icon;
  const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  const dateLabel = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="space-y-4">
      <section className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${mood.bg} text-white shadow-lg shadow-primary-900/15 ring-1 ring-inset ring-white/10`}>
        {/* decoration only: a soft glow, the time-of-day symbol and (in the evening) a few stars */}
        <div className="pointer-events-none absolute inset-0 opacity-[0.18]" style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1px)', backgroundSize: '22px 22px', maskImage: 'linear-gradient(110deg, transparent 35%, #000 100%)', WebkitMaskImage: 'linear-gradient(110deg, transparent 35%, #000 100%)' }} aria-hidden="true" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/50 to-transparent" aria-hidden="true" />
        <div className={`pointer-events-none absolute -right-10 -top-16 h-64 w-64 rounded-full ${mood.glow} blur-3xl`} aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-52 w-72 rounded-full bg-white/10 blur-3xl" aria-hidden="true" />
        <MoodIcon className={`pointer-events-none absolute -bottom-10 right-[22%] hidden h-44 w-44 opacity-[0.12] lg:block ${mood.iconCls}`} strokeWidth={1.25} aria-hidden="true" />
        {festive && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-5" aria-hidden="true">
            <div className="absolute inset-x-3 top-[3px] h-px bg-white/30" />
            {BULBS.map((b, i) => <span key={i} className="xmas-bulb" style={{ left: b.left, top: b.top, '--c': b.c[0], '--glow': b.c[1], '--dur': `${b.dur}s`, '--delay': `${b.delay}s` }} />)}
          </div>
        )}
        {festive && BAUBLES.map((b, i) => (
          <div key={i} className="xmas-hang pointer-events-none hidden lg:block" style={{ right: b.right, '--dur': `${b.dur}s`, '--delay': `${b.delay}s` }} aria-hidden="true">
            <div className="mx-auto w-px bg-white/50" style={{ height: b.len }} />
            <div className="rounded-full shadow-lg shadow-black/25" style={{ width: b.size, height: b.size, background: `radial-gradient(circle at 32% 28%, ${b.from}, ${b.to})` }} />
          </div>
        ))}
        {festive && SNOW.map((f, i) => <span key={i} className="snowflake pointer-events-none" style={{ left: f.left, width: f.size, height: f.size, '--dur': `${f.dur}s`, '--delay': `${f.delay}s`, '--drift': `${f.drift}px`, '--rest': f.rest }} aria-hidden="true" />)}
        {moodOf(now.getHours()) === 'evening' && STARS.map((s, i) => <span key={i} className="pointer-events-none absolute h-1 w-1 rounded-full bg-white/70 motion-safe:animate-pulse" style={s} aria-hidden="true" />)}

        <div className="relative flex flex-col gap-4 px-5 py-6 sm:gap-6 sm:px-7 sm:py-8 md:px-9 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/90 ring-1 ring-inset ring-white/20">
              <MoodIcon className={`h-3.5 w-3.5 ${mood.iconCls}`} aria-hidden="true" />{orgName}
            </span>
            {festive && <span className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-amber-300/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-100 ring-1 ring-inset ring-amber-200/40"><TreePine className="h-3.5 w-3.5" aria-hidden="true" />Happy Holidays</span>}
            <h1 className={`mt-3 font-heading text-2xl font-bold tracking-tight sm:text-3xl md:text-[38px] md:leading-tight ${festive ? 'drop-shadow-[0_2px_14px_rgba(251,191,36,0.35)]' : ''}`}>{mood.hello}{firstName ? `, ${firstName}` : ''}</h1>
            <p className="mt-2 text-[15px] text-white/80">{mood.line}</p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:mt-5 sm:justify-start sm:gap-5">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-sm ring-1 ring-inset ring-white/20 max-[400px]:px-3">
                <CalendarClock className="h-4 w-4 text-white/70 max-[400px]:hidden" aria-hidden="true" />
                <span className="text-white/80">Today</span>
                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${todayTone || 'bg-white/90 text-tertiary-800'}`}>{todayLabel}</span>
              </span>
              <Link to="/attendance" className="inline-flex shrink-0 items-center gap-1 rounded text-sm font-medium text-white/85 underline-offset-4 transition hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <span className="sm:hidden">Attendance</span><span className="max-sm:hidden">View my attendance</span> <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="relative shrink-0 rounded-2xl bg-gradient-to-b from-white/20 to-white/5 px-6 py-3 shadow-lg shadow-primary-900/20 sm:max-lg:flex sm:max-lg:flex-wrap sm:max-lg:items-baseline sm:max-lg:justify-start sm:max-lg:gap-x-4 sm:max-lg:py-3 text-center ring-1 ring-inset ring-white/20 backdrop-blur-sm sm:py-4 lg:min-w-[220px]">
            <p className="flex items-center justify-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/70 sm:max-lg:hidden"><span className="h-1.5 w-1.5 rounded-full bg-emerald-300 motion-safe:animate-pulse" aria-hidden="true" />Local time</p>
            {festive && <SantaHat className="pointer-events-none absolute -left-4 -top-6 hidden h-11 w-14 -rotate-12 drop-shadow sm:block" />}
            <p className="font-heading text-3xl font-semibold sm:mt-1 sm:text-4xl tabular-nums tracking-tight">{time}</p>
            <p className="mt-1 text-xs font-medium text-white/75 sm:max-lg:mt-0 sm:max-lg:text-sm">{dateLabel}</p>
          </div>
        </div>
      </section>

      <nav aria-label="Quick links" className="grid grid-cols-2 gap-3 sm:gap-4 2xl:grid-cols-4">
        {links.map(({ to, label, description, icon: Icon, tint, bar }) => (
          <Link key={to} to={to} className="group relative flex items-center gap-4 overflow-hidden rounded-2xl border border-tertiary-100 bg-white p-5 shadow-card hover:border-primary-200 max-sm:flex-col max-sm:items-start max-sm:gap-2.5 max-sm:p-3.5 transition duration-200 hover:-translate-y-1 hover:shadow-cardHover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400">
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-sm ring-1 ring-inset ring-black/5 max-sm:h-10 max-sm:w-10 max-sm:rounded-xl ${tint} transition group-hover:scale-110 group-hover:-rotate-3`}><Icon className="h-6 w-6 max-sm:h-5 max-sm:w-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-tertiary-900">{label}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-tertiary-500 max-sm:text-[11.5px] max-sm:leading-snug">{description}</span>
            </span>
            <span className="flex h-8 w-8 shrink-0 max-sm:hidden items-center justify-center rounded-full bg-tertiary-50 text-tertiary-400 transition group-hover:translate-x-0.5 group-hover:bg-primary-600 group-hover:text-white group-hover:shadow-md" aria-hidden="true"><ArrowRight className="h-4 w-4" /></span>
            <span className={`absolute inset-x-0 bottom-0 h-1 origin-left scale-x-0 transition-transform duration-300 group-hover:scale-x-100 ${bar}`} aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </div>
  );
}
