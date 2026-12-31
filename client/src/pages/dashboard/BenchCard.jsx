import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Armchair } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import DashCard, { DashCardHeader, initialsOf, toneFor } from './DashCard.jsx';

const left = (n) => (n === null ? 'No end date' : n <= 0 ? 'Last day' : `${n} day${n === 1 ? '' : 's'} left`);

/** Employees on the bench right now (admins only): not on any project today, inside their bench dates. Hidden when nobody is. */
export default function BenchCard({ className = '' }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let live = true;
    apiClient.get('/orgs/bench').then(({ data }) => { if (live) setRows(data.data || []); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!rows || rows.length === 0) return null;
  return (
    <DashCard className={className}>
      <DashCardHeader tone="amber" icon={Armchair} title="On the bench" hint={`${rows.length} ${rows.length === 1 ? 'person' : 'people'} not on any project today`} />
      <ul className="max-h-96 divide-y divide-tertiary-100 overflow-y-auto">
        {rows.map((r) => (
          <li key={r.org_membership_id}>
            <Link to={`/people/${r.org_membership_id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-tertiary-50/80">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${toneFor(r.name)}`} aria-hidden="true">{initialsOf(r.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-tertiary-900">{r.name}</span>
                <span className="block truncate text-xs text-tertiary-500">{[r.designation, r.department].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs ${r.days_left !== null && r.days_left <= 7 ? 'bg-red-50 font-medium text-red-700' : 'bg-tertiary-50 text-tertiary-600'}`}>{left(r.days_left)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </DashCard>
  );
}
