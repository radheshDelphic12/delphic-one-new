import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';

// People appointed in the last 7 working days of a payroll month: highlighted wherever that month's pay is worked on.

export const LATE_ROW = 'bg-amber-50';

export const loadLateAppointments = (month, year) =>
  apiClient.get('/payroll/late-appointments', { params: { period_month: month, period_year: year } }).then((r) => r.data.data.people).catch(() => []);

export const lateDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });

/** org_membership_id -> person, for one month; empty while `month` is not set. */
export function useLateAppointments(month, year) {
  const [map, setMap] = useState(() => new Map());
  useEffect(() => {
    let alive = true;
    setMap(new Map());
    if (month && year) loadLateAppointments(month, year).then((people) => { if (alive) setMap(new Map(people.map((p) => [p.org_membership_id, p]))); });
    return () => { alive = false; };
  }, [month, year]);
  return map;
}

export function LateBadge({ person }) {
  if (!person) return null;
  return <span className="mt-0.5 inline-block whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800" title="Appointed in the last 7 working days of this month" data-testid="late-appointment">Appointed {lateDay(person.appointment_date)}</span>;
}

export function LateNotice({ people }) {
  if (!people.length) return null;
  return (
    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="late-appointments-notice">
      <b>{people.length === 1 ? '1 person was' : `${people.length} people were`} appointed in the last 7 working days of this month:</b>{' '}
      {people.map((p) => `${p.name} (${lateDay(p.appointment_date)})`).join(', ')}. Check their pay before processing.
    </p>
  );
}
