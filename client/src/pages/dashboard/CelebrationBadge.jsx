import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { initialsOf } from './DashCard.jsx';

// Little confetti pieces scattered over the card's coloured panel (decoration only; a few twinkle unless reduced motion is on).
const CONFETTI = [
  { cls: 'h-2 w-2 rotate-12 bg-white/70', style: { top: '12%', left: '14%' } },
  { cls: 'h-3 w-1.5 -rotate-12 bg-amber-200 motion-safe:animate-pulse', style: { top: '18%', right: '16%' } },
  { cls: 'h-1.5 w-3 rotate-45 bg-white/60', style: { top: '40%', left: '8%' } },
  { cls: 'h-2 w-2 rounded-full bg-yellow-200/90', style: { bottom: '18%', left: '18%' } },
  { cls: 'h-3 w-1.5 rotate-[30deg] bg-white/70 motion-safe:animate-pulse', style: { bottom: '24%', right: '12%' } },
  { cls: 'h-1.5 w-1.5 rounded-full bg-white/80', style: { top: '28%', right: '30%' } },
  { cls: 'h-2.5 w-1 -rotate-45 bg-sky-200/90', style: { bottom: '10%', right: '34%' } },
  { cls: 'h-1.5 w-2.5 rotate-12 bg-fuchsia-200/90', style: { top: '8%', left: '46%' } },
];

/**
 * The greeting card's corner label on the person's own birthday / work anniversary: a short professional note with the person's first name.
 * It shows only on that day and only on that person's own dashboard (nothing for anyone else), and both lines show if the two fall on
 * the same day.
 * Reads the same /orgs/announcements data as the Announcements card, so it needs no server change.
 */
export default function CelebrationBadge({ className = '', variant = 'card' }) {
  const { user } = useAuth();
  const [mine, setMine] = useState({ birthday: false, anniversary: false });
  const [wishes, setWishes] = useState({ birthday: [], anniversary: [] });

  useEffect(() => {
    let live = true;
    apiClient.get('/orgs/announcements', { params: { days: 1 } })
      .then(({ data: body }) => {
        if (!live) return;
        const row = (rows) => (rows || []).find((r) => r.is_me && r.days_away === 0);
        const b = row(body.data?.birthdays);
        const a = row(body.data?.anniversaries);
        setMine({ birthday: !!b, anniversary: !!a });
        setWishes({ birthday: b?.wishes || [], anniversary: a?.wishes || [] });
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  if (!mine.birthday && !mine.anniversary) return null;
  const company = String(user?.active_org?.name || 'Delphic').trim();
  const first = String(user?.name || '').trim().split(/\s+/)[0];
  const notes = [
    mine.birthday && {
      key: 'birthday',
      icon: '🎂',
      title: `Happy Birthday, ${first || 'friend'}!`,
      body: `Wishing you a wonderful year ahead filled with good health, happiness and success. Thank you for being a valued part of ${company}.`,
    },
    mine.anniversary && {
      key: 'anniversary',
      icon: '🎉',
      title: `Happy Work Anniversary, ${first || 'friend'}!`,
      body: `Thank you for your dedication and contribution. We are proud to have you on the team and look forward to achieving more together.`,
    },
  ].filter(Boolean);
  const viewComments = () => document.getElementById('announcements')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // The dashboard's own card for it: a separate, full-width celebration card under the banner (one per note) - a festive panel on the
  // left, the note on the right, and underneath who has already wished the person (the same comments the Announcements card shows).
  if (variant === 'section') {
    const dateText = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });
    return (
      <div className={`space-y-4 ${className}`} data-testid="celebration-badge">
        {notes.map((n) => {
          const list = wishes[n.key] || [];
          const latest = list[list.length - 1];
          const panel = n.key === 'birthday' ? 'from-rose-500 via-pink-500 to-amber-400' : 'from-primary-700 via-indigo-600 to-sky-500';
          return (
            <section key={n.key} className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
              <div className="grid md:grid-cols-[230px_1fr]">
                <div className={`relative flex flex-col items-center justify-center gap-3 overflow-hidden bg-gradient-to-br ${panel} px-6 py-7 text-white`}>
                  {/* confetti, purely visual */}
                  {CONFETTI.map((c, i) => <span key={i} className={`pointer-events-none absolute rounded-sm ${c.cls}`} style={c.style} aria-hidden="true" />)}
                  <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-white/95 text-5xl shadow-lg ring-8 ring-white/20" aria-hidden="true">{n.icon}</span>
                  <span className="relative rounded-full bg-white/20 px-3 py-1 text-xs font-semibold tracking-wide ring-1 ring-inset ring-white/30">{dateText}</span>
                </div>
                <div className="flex min-w-0 flex-col">
                  <div className="flex-1 px-6 py-5">
                    <p className={`text-[11px] font-bold uppercase tracking-[0.16em] ${n.key === 'birthday' ? 'text-pink-600' : 'text-primary-700'}`}>{n.key === 'birthday' ? 'Today is your day' : 'Celebrating you today'}</p>
                    <h2 className="mt-1 font-heading text-2xl font-semibold tracking-tight text-tertiary-900">{n.title}</h2>
                    <p className="mt-2 max-w-3xl text-sm leading-relaxed text-tertiary-600">{n.body}</p>
                    <p className="mt-2 text-sm font-medium text-tertiary-800">Warm regards, <span className="text-tertiary-500">Team {company}</span></p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-tertiary-100 bg-tertiary-50/50 px-6 py-3">
                    {list.length > 0 ? (
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex -space-x-2">
                          {list.slice(0, 4).map((w, i) => <span key={`${w.from_name}-${i}`} title={w.from_name} className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-50 text-[11px] font-semibold text-primary-700 ring-2 ring-white">{initialsOf(w.from_name)}</span>)}
                        </span>
                        <p className="min-w-0 text-sm text-tertiary-600">
                          <b className="font-semibold text-tertiary-900">{list.length === 1 ? latest.from_name : `${latest.from_name} and ${list.length - 1} other${list.length === 2 ? '' : 's'}`}</b> wished you
                          {latest.message && <span className="ml-1.5 hidden truncate italic text-tertiary-500 sm:inline">“{latest.message}”</span>}
                        </p>
                      </div>
                    ) : <p className="text-sm text-tertiary-500">Wishes from your colleagues will show here.</p>}
                    <button type="button" className="btn-primary inline-flex shrink-0 items-center gap-1.5 text-sm" onClick={viewComments}>
                      {list.length > 0 ? `View ${list.length === 1 ? 'wish' : `all ${list.length} wishes`}` : 'View comments'} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    );
  }
  return (
    <div className={`space-y-2 ${className}`} data-testid="celebration-badge">
      {notes.map((n) => (
        <div key={n.key} className="max-w-sm rounded-xl border border-amber-100 bg-gradient-to-br from-amber-50 via-white to-pink-50 px-4 py-3 text-left shadow-sm">
          <p className="flex items-center gap-2 text-sm font-semibold text-tertiary-900"><span aria-hidden="true" className="text-lg">{n.icon}</span>{n.title}</p>
          <p className="mt-1 text-xs leading-relaxed text-tertiary-600">{n.body}</p>
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 rounded-full border border-primary-200 bg-white px-3 py-1 text-xs font-semibold text-primary-700 transition hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
            onClick={() => document.getElementById('announcements')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            View comments
          </button>
          <p className="mt-1 text-xs font-medium text-tertiary-500">- Warm regards, Team {company}</p>
        </div>
      ))}
    </div>
  );
}
