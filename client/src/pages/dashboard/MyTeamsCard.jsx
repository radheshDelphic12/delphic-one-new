import { useEffect, useMemo, useState } from 'react';
import { Mail, Search, UsersRound } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import useSavedState from '../../lib/useSavedState.js';
import DashCard, { DashCardHeader, initialsOf, toneFor } from './DashCard.jsx';

function TeamItem({ t }) {
  const [allMembers, setAllMembers] = useState(false);
  // You first, then the rest. Folded: a stack of avatars; open: every member by name (click one to email them).
  const ordered = [...t.members].sort((a, b) => Number(b.is_me) - Number(a.is_me));
  return (
    <li className="px-4 py-4 sm:px-5" data-testid="my-team">
      <div className="flex gap-3 sm:gap-4">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold sm:h-11 sm:w-11 ${toneFor(t.name)}`} aria-hidden="true">{initialsOf(t.name)}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-tertiary-900">{t.name}</span>
            {t.is_lead ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800 ring-1 ring-inset ring-primary-100">You lead this team</span>
              : t.is_member ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800 ring-1 ring-inset ring-primary-100">You are in this team</span> : null}
          </div>
          {t.description ? <p className="mt-0.5 text-sm text-tertiary-600">{t.description}</p> : <p className="mt-0.5 text-xs italic text-tertiary-400">No description yet.</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-tertiary-500">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
              {t.lead && (
                <span className="inline-flex items-center gap-1.5">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold ${toneFor(t.lead.name)}`} aria-hidden="true">{initialsOf(t.lead.name)}</span>
                  <span>Lead <b className="font-semibold text-tertiary-800">{t.lead.name}</b></span>
                  {t.lead.email && <a href={`mailto:${t.lead.email}`} title={`Email ${t.lead.name}: ${t.lead.email}`} aria-label={`Email ${t.lead.name}`} className="rounded p-0.5 text-primary-700 hover:bg-primary-50"><Mail className="h-3.5 w-3.5" aria-hidden="true" /></a>}
                </span>
              )}
              <span>{t.all_companies ? 'All companies of the group' : t.companies.map((c) => c.name).join(', ')}</span>
            </div>
            {!allMembers && t.members.length > 0 && (
              <button type="button" onClick={() => setAllMembers(true)} className="group inline-flex items-center gap-2" title="Show all members">
                <span className="flex -space-x-1.5">
                  {ordered.slice(0, 6).map((m) => (
                    <span key={m.user_id} title={m.is_me ? 'You' : m.name} className={`relative flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-semibold ring-2 ring-white ${m.is_me ? 'bg-primary-600 text-white' : toneFor(m.name)}`}>{initialsOf(m.name)}</span>
                  ))}
                  {ordered.length > 6 && <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-tertiary-100 text-[11px] font-semibold text-tertiary-700 ring-2 ring-white">+{ordered.length - 6}</span>}
                </span>
                <span className="font-medium text-primary-700 group-hover:underline">{t.member_count} member{t.member_count === 1 ? '' : 's'}</span>
              </button>
            )}
          </div>
      {allMembers && t.members.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {ordered.map((m) => {
            const label = <>{m.is_me ? 'You' : m.name}{m.company ? <span className="text-tertiary-400"> · {m.company}</span> : null}</>;
            const cls = `rounded-full px-2.5 py-0.5 text-xs ${m.is_me ? 'bg-primary-100 font-medium text-primary-900' : 'bg-tertiary-50 text-tertiary-700'}`;
            return m.email && !m.is_me
              ? <a key={m.user_id} href={`mailto:${m.email}`} title={`Email ${m.name}: ${m.email}`} className={`${cls} hover:bg-primary-50 hover:text-primary-800`}>{label}</a>
              : <span key={m.user_id} className={cls} title={m.email || ''}>{label}</span>;
          })}
          <button type="button" onClick={() => setAllMembers(false)} className="rounded-full border border-tertiary-200 px-2.5 py-0.5 text-xs font-medium text-primary-700 hover:bg-primary-50">Show less</button>
        </div>
      )}
        </div>
      </div>
    </li>
  );
}

/**
 * Dashboard > Cross-functional teams: "My teams" (the teams you are in, as a member or the lead) and "All teams" (every team of the
 * company: what it handles, its lead and members with their email), so anyone knows whom to reach for what - laptops, payroll,
 * travel... Search finds a team by name, what it handles or a member. Hidden when the company has no teams at all.
 */
export default function MyTeamsCard({ className = '' }) {
  const [all, setAll] = useState(null);
  const [view, setView] = useSavedState('dashboard.teams.view', 'mine');
  const [q, setQ] = useState('');
  useEffect(() => {
    let live = true;
    apiClient.get('/cross-teams/directory')
      .then(({ data: res }) => { if (live) setAll(Array.isArray(res.data) ? res.data : []); })
      .catch(() => { if (live) setAll([]); });
    return () => { live = false; };
  }, []);
  const mine = useMemo(() => (all || []).filter((t) => t.is_member), [all]);
  const shown = useMemo(() => {
    const list = view === 'mine' ? mine : all || [];
    const term = q.trim().toLowerCase();
    if (!term) return list;
    return list.filter((t) => [t.name, t.description, t.lead?.name, ...t.members.map((m) => m.name)].some((x) => x && x.toLowerCase().includes(term)));
  }, [view, mine, all, q]);
  if (!all || all.length === 0) return null;
  const tab = (key, label, count) => (
    <button type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`rounded-md px-2.5 py-1 text-xs font-medium max-sm:py-1.5 ${view === key ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{label} ({count})</button>
  );
  return (
    <DashCard testId="my-teams-card" className={className}>
      <DashCardHeader icon={UsersRound} title="Cross-functional teams" hint="Whom to reach for what">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-tertiary-200 p-0.5 max-sm:w-full [&>button]:max-sm:flex-1" role="group" aria-label="Which teams">
            {tab('mine', 'My teams', mine.length)}
            {tab('all', 'All teams', all.length)}
          </div>
          <label className="relative max-sm:w-full">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-tertiary-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a team (e.g. laptop)" aria-label="Find a team" className="w-44 rounded-lg border border-tertiary-200 py-1 pl-7 pr-2 text-xs max-sm:w-full max-sm:py-2" />
          </label>
        </div>
      </DashCardHeader>
      {view === 'all' && <p className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-1.5 text-[11px] text-tertiary-500">Every team of the company and what it handles. Click a person to email them.</p>}
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-tertiary-500">
          {q.trim() ? `No team matches "${q.trim()}".` : view === 'mine' ? 'You are not in any team yet. See All teams for whom to reach.' : 'No teams yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-tertiary-100">{shown.map((t) => <TeamItem key={t.id} t={t} />)}</ul>
      )}
    </DashCard>
  );
}
