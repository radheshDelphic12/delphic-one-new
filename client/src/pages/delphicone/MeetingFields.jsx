import { inputCls, labelCls } from './ui.jsx';

// The details of a meeting or demo, the same as Delphic Global's meeting: online or offline, date and time, the place when offline, how long,
// and the team members who attend. `value` holds meeting_mode, meeting_at (a datetime-local string), location, duration_minutes, attendee_ids.
export const emptyMeeting = () => ({ meeting_mode: 'online', meeting_at: '', location: '', duration_minutes: '', attendee_ids: [] });

// a datetime-local value ("2026-12-24T15:30") from a stored ISO time, in the browser's own time zone
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
// what the server takes: ISO time with the zone, nothing when empty
export const meetingBody = (v) => ({
  meeting_mode: v.meeting_mode || null,
  meeting_at: v.meeting_at ? new Date(v.meeting_at).toISOString() : null,
  location: v.meeting_mode === 'offline' ? v.location || null : null,
  duration_minutes: v.duration_minutes === '' ? null : Number(v.duration_minutes),
  attendee_ids: v.attendee_ids || [],
});

export default function MeetingFields({ value, onChange, people, requireWhen }) {
  const v = value;
  const set = (patch) => onChange({ ...v, ...patch });
  const toggle = (id) => set({ attendee_ids: v.attendee_ids.includes(id) ? v.attendee_ids.filter((x) => x !== id) : [...v.attendee_ids, id] });
  return (
    <div className="space-y-3 rounded-xl border border-tertiary-100 bg-white p-3" data-testid="meeting-fields">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label className={labelCls}>Mode{requireWhen ? ' *' : ''}
          <select className={inputCls} aria-label="Meeting mode" value={v.meeting_mode || ''} onChange={(e) => set({ meeting_mode: e.target.value })}><option value="online">Online</option><option value="offline">Offline (in person)</option></select>
        </label>
        <label className={labelCls}>Date and time{requireWhen ? ' *' : ''}
          <input type="datetime-local" className={inputCls} aria-label="Meeting date and time" value={v.meeting_at} onChange={(e) => set({ meeting_at: e.target.value })} />
        </label>
        <label className={labelCls}>Length (minutes)
          <input type="number" min="5" max="600" className={inputCls} aria-label="Meeting length" value={v.duration_minutes} onChange={(e) => set({ duration_minutes: e.target.value })} placeholder="30" />
        </label>
      </div>
      {v.meeting_mode === 'offline' && (
        <label className={`${labelCls} block`}>Place *
          <input className={inputCls} aria-label="Meeting place" value={v.location} onChange={(e) => set({ location: e.target.value })} placeholder="Their office, Indore" />
        </label>
      )}
      <fieldset>
        <legend className={labelCls}>Team members who attend</legend>
        <div className="mt-1 flex max-h-28 flex-wrap gap-x-4 gap-y-1 overflow-y-auto" data-testid="meeting-attendees">
          {(people || []).map((p) => (
            <label key={p.id} className="flex items-center gap-1.5 text-xs text-tertiary-700">
              <input type="checkbox" checked={v.attendee_ids.includes(p.id)} onChange={() => toggle(p.id)} />{p.name}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
