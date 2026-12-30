import { useEffect, useState } from 'react';
import apiClient from '../lib/apiClient.js';

// The server says once whether Teams meetings are switched on (and the Microsoft app is set up); the answer is shared by every form.
let availability = null;
export function useTeamsAvailable() {
  const [available, setAvailable] = useState(availability ?? false);
  useEffect(() => {
    if (availability !== null) return undefined;
    let live = true;
    availability = apiClient.get('/integrations/teams/status').then(({ data }) => Boolean(data?.data?.available)).catch(() => false);
    availability.then((v) => { availability = v; if (live) setAvailable(v); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (availability && typeof availability.then === 'function') availability.then((v) => setAvailable(v));
  }, []);
  return available;
}

/** After a save: when Outlook could not be reached the meeting is still saved, so say what to do instead of failing. */
export function warnIfTeamsFailed(pushWarning, saved) {
  if (saved?.teams && saved.teams.ok === false) pushWarning(saved.teams.message || 'The Teams link could not be created.', 'Teams meeting');
}

/**
 * "Create a Teams meeting in my Outlook calendar" tick box. Ticked: the server makes the Outlook event (with the Teams link and the
 * invites) so the link box is not needed. Not shown at all when the integration is off.
 */
export default function TeamsMeetingField({ checked, onChange, hasEvent = false }) {
  const available = useTeamsAvailable();
  if (!available) return null;
  if (hasEvent) return <p className="text-xs text-tertiary-500">This meeting is in your Outlook calendar with a Teams link. Changing the time or people updates it there too.</p>;
  return (
    <label className="flex items-start gap-2 text-sm text-tertiary-800">
      <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-tertiary-300" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
      <span>
        Create a Teams meeting in my Outlook calendar
        <span className="block text-xs text-tertiary-500">The link is added here and the invite goes from your Outlook to everyone on the meeting.</span>
      </span>
    </label>
  );
}
