import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import DashCard, { DashCardHeader } from './DashCard.jsx';

const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// "09:00 - 18:00 (9h)"; an end at or before the start runs past midnight.
function range(start, end) {
  const total = (minutes(end) - minutes(start) + 1440) % 1440 || 1440;
  return `${start} – ${end} (${Math.floor(total / 60)}h${total % 60 ? ` ${total % 60}m` : ''})`;
}

const HEADING = 'text-[11px] font-semibold uppercase tracking-wide text-tertiary-500';

/** Dashboard > My timings: your work timing (shift) and the working hours of the projects you are on today. */
export default function MyTimingsCard() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    apiClient.get('/timesheets/my-timings').then(({ data: res }) => { if (live) setData(res.data); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!data) return null;
  const timed = data.projects.filter((p) => p.start && p.end);
  const untimed = data.projects.filter((p) => !(p.start && p.end));
  return (
    <DashCard testId="my-timings-card">
      <DashCardHeader tone="emerald" icon={Clock} title="My timings" hint="Your work timing and the timing of your projects today" />
      <div className="grid gap-4 px-4 py-4 sm:px-5 md:grid-cols-3">
        <div>
          <p className={HEADING}>Work timing</p>
          {data.shift ? (
            <>
              <p className="mt-1.5 font-heading text-lg font-semibold tabular-nums text-tertiary-900">{range(data.shift.start, data.shift.end)}</p>
              <p className="text-xs text-tertiary-500">{data.shift.name}</p>
            </>
          ) : (
            <p className="mt-1.5 text-sm text-tertiary-500">{data.contractor ? 'Follows your project timing.' : 'No shift is set for you yet. Ask HR to add it.'}</p>
          )}
        </div>
        <div className="md:col-span-2">
          <p className={HEADING}>Project timing</p>
          {data.projects.length === 0 ? <p className="mt-1.5 text-sm text-tertiary-500">You are not allocated to a project today.</p> : (
            <ul className="mt-1 divide-y divide-tertiary-100">
              {timed.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-tertiary-900">{p.name}</span>
                    {p.client && <span className="ml-2 text-xs text-tertiary-500">{p.client}</span>}
                  </span>
                  <span className="font-semibold tabular-nums text-tertiary-900">{range(p.start, p.end)}</span>
                </li>
              ))}
            </ul>
          )}
          {/* projects without hours are named together instead of one "Timing not set" row each */}
          {untimed.length > 0 && <p className="mt-2 text-xs leading-relaxed text-tertiary-500">Timing not set: {untimed.map((p) => p.name).join(', ')}</p>}
        </div>
      </div>
    </DashCard>
  );
}
