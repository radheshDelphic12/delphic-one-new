import { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';

/**
 * Dashboard > My cross-functional teams: the group teams you are part of (as a member or the lead), with the lead, the companies it
 * covers and the other members. Hidden when you are in no team.
 */
export default function MyTeamsCard() {
  const [teams, setTeams] = useState([]);
  useEffect(() => {
    let live = true;
    apiClient.get('/cross-teams/mine')
      .then(({ data: res }) => { if (live) setTeams(Array.isArray(res.data) ? res.data : []); })
      .catch(() => { if (live) setTeams([]); });
    return () => { live = false; };
  }, []);
  if (!teams.length) return null;
  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="my-teams-card">
      <div className="border-b border-tertiary-100 px-4 py-3">
        <h2 className="flex items-center gap-2 font-heading text-sm font-semibold text-tertiary-900"><UsersRound className="h-4 w-4 text-primary-600" /> My cross-functional teams</h2>
      </div>
      <ul className="divide-y divide-tertiary-100">
        {teams.map((t) => (
          <li key={t.id} className="px-4 py-3" data-testid="my-team">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-tertiary-900">{t.name}</span>
              {t.is_lead && <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800">You lead this team</span>}
              <span className="text-xs text-tertiary-500">{t.member_count} member{t.member_count === 1 ? '' : 's'}</span>
            </div>
            {t.description && <p className="mt-1 text-sm text-tertiary-600">{t.description}</p>}
            <p className="mt-1 text-xs text-tertiary-500">
              {t.lead ? <>Lead: <b className="text-tertiary-700">{t.lead.name}</b> · </> : null}
              Companies: {t.all_companies ? 'All companies of the group' : t.companies.map((c) => c.name).join(', ')}
            </p>
            {t.members.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {t.members.map((m) => (
                  <span key={m.user_id} className={`rounded-full px-2.5 py-0.5 text-xs ${m.is_me ? 'bg-primary-100 font-medium text-primary-900' : 'bg-tertiary-50 text-tertiary-700'}`} title={m.company || ''}>
                    {m.is_me ? 'You' : m.name}{m.company ? <span className="text-tertiary-400"> · {m.company}</span> : null}
                  </span>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
