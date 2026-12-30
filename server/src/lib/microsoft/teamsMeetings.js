const crypto = require('crypto');
const env = require('../../config/env');
const graph = require('./graphClient');

// Teams meetings through the organiser's Outlook calendar (Microsoft Graph): the event is created in the organiser's calendar with a Teams
// link, Outlook sends the invites (people and outside guests), and the join link comes back to be saved on the meeting.
// Off unless TEAMS_INTEGRATION_ENABLED=true and the Graph app details are set. A Graph failure never blocks saving a meeting: the
// caller shows "the Teams link could not be created" and the link can be pasted by hand, as before.

const enabled = () => env.teams.enabled && graph.configured();
const user = (email) => `/users/${encodeURIComponent(email)}`;
const utc = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, '');

function eventBody({ subject, start, durationMinutes, attendees = [], description, locationText }) {
  const end = new Date(new Date(start).getTime() + (durationMinutes || 60) * 60000);
  const seen = new Set();
  return {
    subject,
    body: { contentType: 'HTML', content: `${description ? `<p>${String(description).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p>` : ''}<p style="color:#64748b;font-size:12px">Scheduled from Delphic One.</p>` },
    start: { dateTime: utc(start), timeZone: 'UTC' },
    end: { dateTime: utc(end), timeZone: 'UTC' },
    attendees: attendees
      .filter((a) => a.email && !seen.has(a.email.toLowerCase()) && seen.add(a.email.toLowerCase()))
      .map((a) => ({ emailAddress: { address: a.email, name: a.name || a.email }, type: 'required' })),
    ...(locationText ? { location: { displayName: locationText } } : {}),
  };
}

/** Creates the event with a Teams link. Returns { joinUrl, eventId } or { error, detail }. */
async function createEvent({ organizerEmail, ...meeting }) {
  if (!enabled()) return { error: 'teams_off' };
  if (!organizerEmail) return { error: 'no_organizer' };
  const r = await graph.request('POST', `${user(organizerEmail)}/events`, {
    ...eventBody(meeting),
    isOnlineMeeting: true,
    onlineMeetingProvider: 'teamsForBusiness',
    transactionId: crypto.randomUUID(), // a retry of the same request cannot create a second event
  });
  if (r.error) return { error: 'teams_failed', detail: r.detail, status: r.status };
  const joinUrl = r.data?.onlineMeeting?.joinUrl || null;
  if (!joinUrl) return { error: 'teams_failed', detail: 'no Teams link in the answer' };
  return { joinUrl, eventId: r.data.id };
}

/** Moves / renames the event; Outlook tells the attendees. Returns {} or { error }. */
async function updateEvent({ organizerEmail, eventId, ...meeting }) {
  if (!enabled() || !eventId || !organizerEmail) return { error: 'teams_off' };
  const { subject, start, end, attendees } = eventBody(meeting);
  const r = await graph.request('PATCH', `${user(organizerEmail)}/events/${encodeURIComponent(eventId)}`, { subject, start, end, attendees });
  return r.error ? { error: 'teams_failed', detail: r.detail, status: r.status } : {};
}

/** Cancels the event (attendees get a cancellation); an event with no guests cannot be "cancelled", so it is deleted. */
async function cancelEvent({ organizerEmail, eventId, comment }) {
  if (!enabled() || !eventId || !organizerEmail) return { error: 'teams_off' };
  const base = `${user(organizerEmail)}/events/${encodeURIComponent(eventId)}`;
  let r = await graph.request('POST', `${base}/cancel`, { comment: comment || 'Cancelled in Delphic One.' });
  if (r.error && r.status !== 404) r = await graph.request('DELETE', base);
  return r.error && r.status !== 404 ? { error: 'teams_failed', detail: r.detail, status: r.status } : {};
}

module.exports = { enabled, createEvent, updateEvent, cancelEvent, eventBody };
