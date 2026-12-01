import { useEffect, useMemo, useState } from 'react';
import { Mail, Search, UsersRound } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import useSavedState from '../../lib/useSavedState.js';

function TeamItem({ t }) {
  return (
    <li className="px-4 py-3" data-testid="my-team">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-tertiary-900">{t.name}</span>
        {t.is_lead ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800">You lead this team</span>
          : t.is_member ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800">You are in this team</span> : null}
        <span className="text-xs text-tertiary-500">{t.member_count} member{t.member_count === 1 ? '' : 's'}</span>
      </div>
      {t.description ? <p className="mt-1 text-sm text-tertiary-600">{t.description}</p> : <p className="mt-1 text-xs italic text-tertiary-400">No description yet.</p>}
      <p className="mt-1 text-xs text-tertiary-500">
        {t.lead ? (
          <>Lead: <b className="text-tertiary-700">{t.lead.name}</b>{t.lead.email && <a href={`mailto:${t.lead.email}`} className="ml-1 inline-flex items-center gap-0.5 text-primary-700 hover:underline"><Mail className="h-3 w-3" />{t.lead.email}</a>} · </>
        ) : null}
        Companies: {t.all_companies ? 'All companies of the group' : t.companies.map((c) => c.name).join(', ')}
      </p>
      {t.members.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {t.members.map((m) => {
            const label = <>{m.is_me ? 'You' : m.name}{m.company ? <span className="text-tertiary-400"> · {m.company}</span> : null}</>;
            const cls = `rounded-full px-2.5 py-0.5 text-xs ${m.is_me ? 'bg-primary-100 font-medium text-primary-900' : 'bg-tertiary-50 text-tertiary-700'}`;
            return m.email && !m.is_me
              ? <a key={m.user_id} href={`mailto:${m.email}`} title={`Email ${m.name}: ${m.email}`} className={`${cls} hover:bg-primary-50 hover:text-primary-800`}>{label}</a>
              : <span key={m.user_id} className={cls} title={m.email || ''}>{label}</span>;
          })}
        </div>
      )}
    </li>
  );
}

/**
 * Dashboard > Cross-functional teams: "My teams" (the teams you are in, as a member or the lead) and "All teams" (every team of the
 * company: what it handles, its lead and members with their email), so anyone knows whom to reach for what - laptops, payroll,
 * travel... Search finds a team by name, what it handles or a member. Hidden when the company has no teams at all.
 */
export default function MyTeamsCard() {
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
    <button type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`rounded-md px-2.5 py-1 text-xs font-medium ${view === key ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{label} ({count})</button>
  );
  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="my-teams-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-tertiary-100 px-4 py-3">
        <h2 className="flex items-center gap-2 font-heading text-sm font-semibold text-tertiary-900"><UsersRound className="h-4 w-4 text-primary-600" /> Cross-functional teams</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="Which teams">
            {tab('mine', 'My teams', mine.length)}
            {tab('all', 'All teams', all.length)}
          </div>
          <label className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-tertiary-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a team (e.g. laptop)" aria-label="Find a team" className="w-48 rounded-lg border py-1 pl-7 pr-2 text-xs" />
          </label>
        </div>
      </div>
      {view === 'all' && <p className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-1.5 text-[11px] text-tertiary-500">Every team of the company and what it handles. Click a person to email them.</p>}
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-tertiary-500">
          {q.trim() ? `No team matches "${q.trim()}".` : view === 'mine' ? 'You are not in any team yet. See All teams for whom to reach.' : 'No teams yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-tertiary-100">{shown.map((t) => <TeamItem key={t.id} t={t} />)}</ul>
      )}
    </section>
  );
}
