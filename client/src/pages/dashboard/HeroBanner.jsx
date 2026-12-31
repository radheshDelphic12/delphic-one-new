import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarClock, CloudSun, Moon, PartyPopper, Sun, TreePine } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { usePermissions } from '../../lib/permissions.js';
import { quickLinksFor } from './quickLinks.js';
import { useShortcutCounts } from './shortcutCounts.js';
import { useChristmas, useNewYear, WinterScene, NewYearScene, Confetti, NewYearNumber, SantaHat, PartyHat } from './ChristmasDecor.jsx';
import { NEWYEAR_YEAR } from './newyear.js';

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
/** `below`: content placed between the banner and the module cards (the admin dashboard puts check-in there). */
export function DashboardHero({ below }) {
  const { user } = useAuth();
  const { can } = usePermissions(user);
  const today = useTodayStatus();
  const links = quickLinksFor(user, can);
  const counts = useShortcutCounts(links, user?.role === 'admin', user?.active_org?.id);
  return (
    <HeroBanner
      orgName={user?.active_org?.name || 'Dashboard'}
      firstName={String(user?.name || '').trim().split(/\s+/)[0]}
      todayLabel={today ? (TODAY_LABEL[today] || today) : 'Not marked yet'}
      todayTone={today ? TODAY_TONE[today] : ''}
      links={links.map((l) => ({ ...l, count: counts[l.to] }))}
      below={below}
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
// 26 December 2026 to 4 January 2027 (newyear.js): the same banner with a new greeting, fireworks over a skyline and confetti.
const NEWYEAR = { hello: 'Happy New Year', line: 'Wishing you and your family health, happiness and a successful year ahead.', icon: PartyPopper, bg: 'from-[#050a22] via-[#0f1b4d] to-[#1d2f7a]', glow: 'bg-amber-300/25', iconCls: 'text-amber-200' };
/** Time left to the first minute of the new year, e.g. '3d 5h 12m'; null once it has begun. */
const untilNewYear = (now) => {
  const ms = new Date(NEWYEAR_YEAR, 0, 1).getTime() - now.getTime();
  if (ms <= 0) return null;
  const m = Math.floor(ms / 60000);
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h ${m % 60}m`;
};
const SNOW = Array.from({ length: 30 }, (_, i) => ({ left: `${(i * 37 + 8) % 96}%`, size: 2 + (i % 5), dur: 8 + (i % 5) * 1.6, delay: -((i * 1.7) % 9), drift: (i % 2 ? 1 : -1) * (10 + (i % 4) * 6), rest: `${12 + (i * 17) % 70}%` }));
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
export default function HeroBanner({ orgName, firstName, todayLabel, todayTone, links, below }) {
  const now = useNow();
  const xmas = useChristmas(); // Delphic Global only, 20 to 25 December 2026
  const newYear = useNewYear(); // Delphic Global only, 26 December 2026 to 4 January 2027
  const festive = xmas || newYear;
  const mood = { ...MOODS[moodOf(now.getHours())], ...(xmas ? CHRISTMAS : {}), ...(newYear ? NEWYEAR : {}) };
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
        {xmas ? <WinterScene /> : newYear ? <NewYearScene /> : <MoodIcon className={`pointer-events-none absolute -bottom-10 right-[22%] hidden h-44 w-44 opacity-[0.12] lg:block ${mood.iconCls}`} strokeWidth={1.25} aria-hidden="true" />}
        {newYear && <Confetti />}
        {xmas && SNOW.map((f, i) => <span key={i} className="snowflake pointer-events-none" style={{ left: f.left, width: f.size, height: f.size, '--dur': `${f.dur}s`, '--delay': `${f.delay}s`, '--drift': `${f.drift}px`, '--rest': f.rest }} aria-hidden="true" />)}
        {moodOf(now.getHours()) === 'evening' && STARS.map((s, i) => <span key={i} className="pointer-events-none absolute h-1 w-1 rounded-full bg-white/70 motion-safe:animate-pulse" style={s} aria-hidden="true" />)}

        <div className="relative flex flex-col gap-3 px-5 py-4 sm:gap-4 sm:px-7 sm:py-5 md:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/90 ring-1 ring-inset ring-white/20">
              <MoodIcon className={`h-3.5 w-3.5 ${mood.iconCls}`} aria-hidden="true" />{orgName}
            </span>
            {festive && <span className="ml-2 inline-flex items-center gap-1.5 rounded-full bg-amber-300/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-100 ring-1 ring-inset ring-amber-200/40">{newYear ? <PartyPopper className="h-3.5 w-3.5" aria-hidden="true" /> : <TreePine className="h-3.5 w-3.5" aria-hidden="true" />}{newYear ? (untilNewYear(now) ? `${NEWYEAR_YEAR} in ${untilNewYear(now)}` : `${NEWYEAR_YEAR} has begun`) : 'Happy Holidays'}</span>}
            <h1 className={`mt-2 font-heading text-xl font-bold tracking-tight sm:text-2xl md:text-[28px] md:leading-tight ${festive ? 'drop-shadow-[0_2px_16px_rgba(251,191,36,0.3)]' : ''}`}>{festive ? <span className="bg-gradient-to-r from-amber-100 via-white to-amber-200 bg-clip-text text-transparent">{mood.hello}</span> : mood.hello}{newYear && <> <NewYearNumber /></>}{firstName ? `, ${firstName}` : ''}</h1>
            <p className="mt-1 text-sm text-white/80">{mood.line}</p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:justify-start sm:gap-5">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-sm ring-1 ring-inset ring-white/20 max-[400px]:px-3">
                <CalendarClock className="h-4 w-4 text-white/70 max-[400px]:hidden" aria-hidden="true" />
                <span className="text-white/80">Today</span>
                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${todayTone || 'bg-white/90 text-tertiary-800'}`}>{todayLabel}</span>
              </span>
              <Link to="/attendance" className="inline-flex shrink-0 items-center gap-1 rounded text-sm font-medium text-white/85 underline-offset-4 transition hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <span className="sm:hidden">Attendance</span><span className="max-sm:hidden">View my attendance</span> <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="relative shrink-0 rounded-2xl bg-gradient-to-b from-white/20 to-white/5 px-5 py-2.5 shadow-lg shadow-primary-900/20 sm:max-lg:flex sm:max-lg:flex-wrap sm:max-lg:items-baseline sm:max-lg:justify-start sm:max-lg:gap-x-4 sm:max-lg:py-3 text-center ring-1 ring-inset ring-white/20 backdrop-blur-md lg:min-w-[190px]">
            <p className="flex items-center justify-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/70 sm:max-lg:hidden"><span className="h-1.5 w-1.5 rounded-full bg-emerald-300 motion-safe:animate-pulse" aria-hidden="true" />Local time</p>
            {xmas && <SantaHat className="pointer-events-none absolute -left-4 -top-6 hidden h-11 w-14 -rotate-12 drop-shadow sm:block" />}
            {newYear && <PartyHat className="pointer-events-none absolute -left-3 -top-8 hidden h-11 w-11 -rotate-12 drop-shadow sm:block" />}
            <p className="font-heading text-2xl font-semibold sm:mt-0.5 sm:text-3xl tabular-nums tracking-tight">{time}</p>
            <p className="mt-1 text-xs font-medium text-white/75 sm:max-lg:mt-0 sm:max-lg:text-sm">{dateLabel}</p>
          </div>
        </div>
      </section>

      {below}

      <nav aria-label="Quick links" className="grid grid-cols-2 gap-3 sm:gap-4 2xl:grid-cols-4">
        {links.map(({ to, label, description, icon: Icon, tint, bar, count }) => (
          <Link key={to} to={to} className="group relative flex items-center gap-4 overflow-hidden rounded-2xl border border-tertiary-100 bg-white p-5 shadow-card hover:border-primary-200 max-sm:flex-col max-sm:items-start max-sm:gap-2.5 max-sm:p-3.5 transition duration-200 hover:-translate-y-1 hover:shadow-cardHover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400">
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-sm ring-1 ring-inset ring-black/5 max-sm:h-10 max-sm:w-10 max-sm:rounded-xl ${tint} transition group-hover:scale-110 group-hover:-rotate-3`}><Icon className="h-6 w-6 max-sm:h-5 max-sm:w-5" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-[15px] font-semibold text-tertiary-900">{label}</span>{count && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${tint}`}>{count}</span>}</span>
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
