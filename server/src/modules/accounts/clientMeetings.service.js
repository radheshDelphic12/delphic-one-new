const prisma = require('../../config/db');
const teams = require('../../lib/microsoft/teamsMeetings');

/**
 * Extra meetings with an ACTIVE client / vendor, tracked after onboarding. They never touch the
 * account stage (the onboarding meeting stays on accounts.meeting_*) and show on the calendar.
 */

const INCLUDE = {
  attendees: { include: { user: { select: { id: true, name: true, email: true } } } },
  creator: { select: { id: true, name: true } },
};

function serialize(row) {
  const { attendees, creator, ...rest } = row;
  return {
    ...rest,
    attendees: (attendees || []).map((a) => ({ id: a.user.id, name: a.user.name, email: a.user.email })),
    created_by_user: creator ? { id: creator.id, name: creator.name } : null,
  };
}

function canManage(user) {
  return user.role === 'admin' || user.role === 'bda';
}

// Any account (client or vendor) at any stage can have any number of tracked meetings, so a lead can be met again and again before it
// turns Active. A project (an account that is run as a project) has none.
async function loadActiveAccount(accountId) {
  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account || account.deleted_at) return { error: 'not_found' };
  if (account.is_project) return { error: 'not_active' };
  return { account };
}

async function list(accountId) {
  const account = await prisma.account.findUnique({ where: { id: accountId }, select: { id: true, deleted_at: true } });
  if (!account || account.deleted_at) return { error: 'not_found' };
  const rows = await prisma.clientMeeting.findMany({
    where: { account_id: accountId },
    include: INCLUDE,
    orderBy: { scheduled_at: 'desc' },
  });
  return { meetings: rows.map(serialize) };
}

function validateLocation(mode, location) {
  return mode === 'offline' && !location ? 'location_required' : null;
}

// People who get the Outlook invite: the attendees chosen in Delphic One and the client's contact (the organiser is the calendar owner).
async function teamsAttendees(row, account) {
  const users = row.attendees.map((a) => ({ email: a.user.email, name: a.user.name }));
  return [...users, ...(account?.poc_email ? [{ email: account.poc_email, name: account.poc_name }] : [])];
}
const meetingFields = (row, account) => ({
  subject: `${row.title}${account?.name ? ` (${account.name})` : ''}`,
  start: row.scheduled_at,
  durationMinutes: row.duration_minutes,
  description: row.notes,
});

async function create(accountId, body, user) {
  if (!canManage(user)) return { error: 'forbidden' };
  const loaded = await loadActiveAccount(accountId);
  if (loaded.error) return loaded;
  const mode = body.mode || 'online';
  const bad = validateLocation(mode, body.location);
  if (bad) return { error: bad };

  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.clientMeeting.create({
      data: {
        account_id: accountId,
        org_id: loaded.account.org_id,
        title: body.title,
        mode,
        scheduled_at: new Date(body.scheduled_at),
        duration_minutes: body.duration_minutes ?? 60,
        location: mode === 'offline' ? body.location : null,
        link: mode === 'online' ? body.link || null : null,
        notes: body.notes || null,
        created_by: user.id,
      },
    });
    if (body.attendee_ids?.length) {
      await tx.clientMeetingAttendee.createMany({
        data: body.attendee_ids.map((user_id) => ({ meeting_id: created.id, user_id })),
        skipDuplicates: true,
      });
    }
    return tx.clientMeeting.findUnique({ where: { id: created.id }, include: INCLUDE });
  });
  let out = serialize(row);
  if (body.create_teams_meeting && mode === 'online') {
    const made = await teams.createEvent({ organizerEmail: user.email, ...meetingFields(row, loaded.account), attendees: await teamsAttendees(row, loaded.account) });
    if (made.error) {
      out = { ...out, teams: { ok: false, message: 'The Teams link could not be created. The meeting is saved: paste a link by hand if you need one.' } };
    } else {
      const saved = await prisma.clientMeeting.update({ where: { id: row.id }, data: { link: made.joinUrl, online_meeting_provider: 'teams', external_event_id: made.eventId }, include: INCLUDE });
      out = { ...serialize(saved), teams: { ok: true } };
    }
  }
  return { meeting: out };
}

async function update(accountId, meetingId, body, user) {
  if (!canManage(user)) return { error: 'forbidden' };
  const existing = await prisma.clientMeeting.findFirst({ where: { id: meetingId, account_id: accountId } });
  if (!existing) return { error: 'not_found' };

  const mode = body.mode ?? existing.mode;
  const location = body.location !== undefined ? body.location : existing.location;
  const bad = validateLocation(mode, location);
  if (bad) return { error: bad };

  const data = {};
  if (body.title !== undefined) data.title = body.title;
  if (body.scheduled_at !== undefined) data.scheduled_at = new Date(body.scheduled_at);
  if (body.duration_minutes !== undefined) data.duration_minutes = body.duration_minutes;
  if (body.notes !== undefined) data.notes = body.notes || null;
  if (body.status !== undefined) data.status = body.status;
  data.mode = mode;
  data.location = mode === 'offline' ? location : null;
  data.link = mode === 'online' ? (body.link !== undefined ? body.link || null : existing.link) : null;

  const row = await prisma.$transaction(async (tx) => {
    await tx.clientMeeting.update({ where: { id: meetingId }, data });
    if (body.attendee_ids) {
      await tx.clientMeetingAttendee.deleteMany({ where: { meeting_id: meetingId } });
      if (body.attendee_ids.length) {
        await tx.clientMeetingAttendee.createMany({
          data: body.attendee_ids.map((user_id) => ({ meeting_id: meetingId, user_id })),
          skipDuplicates: true,
        });
      }
    }
    return tx.clientMeeting.findUnique({ where: { id: meetingId }, include: INCLUDE });
  });
  let out = serialize(row);
  // a meeting that has a Teams event: keep the Outlook event in step (time, title, people) or cancel it
  if (existing.external_event_id && existing.online_meeting_provider === 'teams') {
    const owner = await prisma.user.findUnique({ where: { id: existing.created_by }, select: { email: true } });
    const account = await prisma.account.findUnique({ where: { id: accountId }, select: { name: true, poc_name: true, poc_email: true } });
    const gone = body.status === 'cancelled' || mode !== 'online';
    const synced = gone
      ? await teams.cancelEvent({ organizerEmail: owner?.email, eventId: existing.external_event_id })
      : await teams.updateEvent({ organizerEmail: owner?.email, eventId: existing.external_event_id, ...meetingFields(row, account), attendees: await teamsAttendees(row, account) });
    if (!synced.error && gone) await prisma.clientMeeting.update({ where: { id: meetingId }, data: { online_meeting_provider: null, external_event_id: null } });
    out = { ...out, teams: synced.error ? { ok: false, message: 'The Outlook event could not be updated. Change it in Outlook too.' } : { ok: true } };
  } else if (body.create_teams_meeting && mode === 'online') {
    // an existing online meeting without a Teams event gets one now
    const account = await prisma.account.findUnique({ where: { id: accountId }, select: { name: true, poc_name: true, poc_email: true } });
    const made = await teams.createEvent({ organizerEmail: user.email, ...meetingFields(row, account), attendees: await teamsAttendees(row, account) });
    if (made.error) out = { ...out, teams: { ok: false, message: 'The Teams link could not be created. The meeting is saved: paste a link by hand if you need one.' } };
    else out = { ...serialize(await prisma.clientMeeting.update({ where: { id: meetingId }, data: { link: made.joinUrl, online_meeting_provider: 'teams', external_event_id: made.eventId }, include: INCLUDE })), teams: { ok: true } };
  }
  return { meeting: out };
}

async function remove(accountId, meetingId, user) {
  if (!canManage(user)) return { error: 'forbidden' };
  const existing = await prisma.clientMeeting.findFirst({ where: { id: meetingId, account_id: accountId } });
  if (!existing) return { error: 'not_found' };
  if (existing.external_event_id && existing.online_meeting_provider === 'teams') {
    const owner = await prisma.user.findUnique({ where: { id: existing.created_by }, select: { email: true } });
    await teams.cancelEvent({ organizerEmail: owner?.email, eventId: existing.external_event_id }); // best effort: the meeting is deleted either way
  }
  await prisma.clientMeeting.delete({ where: { id: meetingId } });
  return { id: meetingId };
}

module.exports = { list, create, update, remove, INCLUDE };
