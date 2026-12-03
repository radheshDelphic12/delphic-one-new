const crypto = require('crypto');
const { z } = require('zod');
const prisma = require('../../config/db');
const { hasPermission } = require('../../lib/permissions');

// People > Meeting rooms: the bookable rooms of each office and who has booked them when. HR settings (or an admin) add and change the
// rooms; everyone in the company books a free slot and cancels their own booking. Two live bookings of one room never overlap: the
// check and the insert run under a lock on the room's row, so two people clicking the same slot at once cannot both get it.

const uuid = z.string().uuid();
const MAX_HOURS = 12;
// one person may hold at most this many bookings of ONE room on one day (India time); for more, book another room
const MAX_PER_ROOM_DAY = 3;
const IST_MS = 330 * 60 * 1000;
/** The India-time day a moment falls on, as [start, end) in UTC. */
function istDay(d) {
  const local = new Date(d.getTime() + IST_MS);
  const startUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - IST_MS;
  return [new Date(startUtc), new Date(startUtc + 24 * 3600 * 1000)];
}
const DAY_MS = 24 * 3600 * 1000;
/** The India-time calendar date (YYYY-MM-DD) of a moment. */
const ymdIst = (d) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
// recurring bookings: a meeting repeated until a date. Each meeting is its own booking (its own clash and daily-limit check), tied by series_id.
const REPEATS = ['daily', 'weekdays', 'weekly', 'fortnightly', 'monthly'];
const MAX_REPEAT_COUNT = 52; // meetings in one series at most
const MAX_REPEAT_DAYS = 183; // the last meeting at most about six months after the first
const GRACE_MS = 15 * 60 * 1000; // a meeting that started a few minutes ago can still be booked (walked in, then booked)

const roomSchema = z.object({
  location_id: uuid,
  name: z.string().trim().min(1).max(60),
  capacity: z.coerce.number().int().min(1).max(500).default(4),
  floor: z.string().trim().max(60).nullable().optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
});
const roomUpdateSchema = roomSchema.omit({ location_id: true }).partial().extend({ active: z.boolean().optional() });
const bookSchema = z.object({
  room_id: uuid,
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(1000).nullable().optional(),
  attendees: z.coerce.number().int().min(1).max(500).nullable().optional(),
  start_at: z.string().datetime({ offset: true }),
  end_at: z.string().datetime({ offset: true }),
  // repeat the same time until a date (inclusive, India time); every meeting is checked on its own
  repeat: z.object({ every: z.enum(REPEATS), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).nullable().optional(),
  // a repeating booking with some dates taken: book only the free dates (else nothing is booked and the taken dates are listed)
  skip_unavailable: z.boolean().optional(),
});
const rangeSchema = z.object({
  location_id: uuid.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

/** May this person add, change or remove rooms and cancel anyone's booking? Custom roles need HR settings > Update; else an admin. */
function isRoomManager(user) {
  const decided = hasPermission(user, 'hr_settings.update');
  return decided === null ? user?.role === 'admin' : decided;
}

const dayStart = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d; };

/** The rooms of one office and their live bookings between `from` and `to` (a day by default), plus the person's own upcoming bookings. */
async function overview(orgId, user, query = {}) {
  const manager = isRoomManager(user);
  const locations = await prisma.location.findMany({ where: { org_id: orgId }, select: { id: true, name: true, city: true }, orderBy: { name: 'asc' } });
  const loc = locations.find((l) => l.id === query.location_id) || locations[0];
  if (!loc) return { locations: [], location: null, rooms: [], bookings: [], mine: [], can_manage: manager };
  const from = query.from ? new Date(query.from) : dayStart();
  const to = query.to ? new Date(query.to) : new Date(from.getTime() + 24 * 3600 * 1000);
  const rooms = await prisma.officeRoom.findMany({ where: { org_id: orgId, location_id: loc.id, ...(manager ? {} : { active: true }) }, orderBy: [{ floor: 'asc' }, { name: 'asc' }] });
  const roomIds = rooms.map((r) => r.id);
  const [bookings, mine] = await Promise.all([
    prisma.roomBooking.findMany({ where: { room_id: { in: roomIds }, cancelled_at: null, start_at: { lt: to }, end_at: { gt: from } }, orderBy: { start_at: 'asc' } }),
    prisma.roomBooking.findMany({ where: { org_id: orgId, booked_by: user.id, cancelled_at: null, end_at: { gt: new Date() } }, include: { room: { select: { name: true, location_id: true } } }, orderBy: { start_at: 'asc' }, take: 300 }),
  ]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(bookings.map((b) => b.booked_by))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const now = Date.now();
  const row = (b) => ({
    id: b.id, room_id: b.room_id, title: b.title, note: b.note, attendees: b.attendees, start_at: b.start_at, end_at: b.end_at,
    booked_by: names.get(b.booked_by) || null, mine: b.booked_by === user.id, series_id: b.series_id || null, repeat_rule: b.repeat_rule || null,
    can_cancel: (b.booked_by === user.id || manager) && b.end_at.getTime() > now,
  });
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  return {
    locations, location: loc, can_manage: manager,
    // the limits the booking form enforces, shown in the page's guide (so the guide never says something the server does not do)
    rules: { max_hours: MAX_HOURS, grace_minutes: GRACE_MS / 60000, max_per_room_day: MAX_PER_ROOM_DAY, upcoming_shown: 20, max_repeat_count: MAX_REPEAT_COUNT, max_repeat_days: MAX_REPEAT_DAYS },
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, floor: r.floor, amenities: r.amenities, active: r.active, busy_now: bookings.some((b) => b.room_id === r.id && b.start_at.getTime() <= now && b.end_at.getTime() > now) })),
    bookings: bookings.map(row),
    // a repeating booking is listed once (its next meeting) with how many are still to come
    mine: upcomingOnce(mine).slice(0, 20).map(({ b, left }) => ({ id: b.id, title: b.title, start_at: b.start_at, end_at: b.end_at, room: b.room.name, office: locName.get(b.room.location_id) || null, series_id: b.series_id || null, repeat_rule: b.repeat_rule || null, series_left: left })),
  };
}

/** The person's upcoming bookings with each series shown once (the next meeting) and the number of its meetings still to come. */
function upcomingOnce(rows) {
  const out = [];
  const seen = new Map();
  for (const b of rows) {
    if (!b.series_id) { out.push({ b, left: 1 }); continue; }
    if (seen.has(b.series_id)) { seen.get(b.series_id).left += 1; continue; }
    const item = { b, left: 1 };
    seen.set(b.series_id, item);
    out.push(item);
  }
  return out;
}

/**
 * Every meeting of a booking: just the one, or the same time repeated until `repeat.until` (India date, inclusive). Weekdays skips Saturday
 * and Sunday; monthly keeps the day of the month and skips a month without it (31st). India has no daylight saving, so adding whole days
 * keeps the clock time.
 */
function occurrences(start, end, repeat) {
  if (!repeat) return { list: [{ start, end }] };
  const first = ymdIst(start);
  if (repeat.until < first) return { error: 'bad_repeat_until' };
  if ((Date.parse(`${repeat.until}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS > MAX_REPEAT_DAYS) return { error: 'repeat_too_far' };
  const len = end - start;
  const local = new Date(start.getTime() + IST_MS); // its UTC fields read as India local time
  const step = { daily: 1, weekdays: 1, weekly: 7, fortnightly: 14 }[repeat.every];
  const list = [];
  for (let k = 0; k <= MAX_REPEAT_DAYS; k += 1) {
    let s;
    if (repeat.every === 'monthly') {
      const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + k, local.getUTCDate(), local.getUTCHours(), local.getUTCMinutes()));
      if (ymdIst(new Date(d.getTime() - IST_MS)) > repeat.until) break;
      if (d.getUTCDate() !== local.getUTCDate()) continue; // no such day this month
      s = new Date(d.getTime() - IST_MS);
    } else {
      s = new Date(start.getTime() + k * step * DAY_MS);
      if (ymdIst(s) > repeat.until) break;
      const weekday = new Date(s.getTime() + IST_MS).getUTCDay();
      if (repeat.every === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
    }
    list.push({ start: s, end: new Date(s.getTime() + len) });
    if (list.length > MAX_REPEAT_COUNT) return { error: 'too_many_repeats' };
  }
  if (!list.length) return { error: 'no_repeat_dates' };
  return { list };
}

/** Why a slot cannot be booked by this person (someone has the room, or the daily limit is reached), or null when it is free. */
async function slotProblem(tx, roomId, userId, start, end) {
  const clash = await tx.roomBooking.findFirst({ where: { room_id: roomId, cancelled_at: null, start_at: { lt: end }, end_at: { gt: start } }, orderBy: { start_at: 'asc' } });
  if (clash) return { reason: 'slot_taken', clash: { title: clash.title, start_at: clash.start_at, end_at: clash.end_at } };
  // fair use: at most MAX_PER_ROOM_DAY live bookings of this room by this person on that day (cancelled ones do not count)
  const [dayFrom, dayTo] = istDay(start);
  const already = await tx.roomBooking.count({ where: { room_id: roomId, booked_by: userId, cancelled_at: null, start_at: { gte: dayFrom, lt: dayTo } } });
  if (already >= MAX_PER_ROOM_DAY) return { reason: 'daily_limit' };
  return null;
}

async function addRoom(orgId, input) {
  const loc = await prisma.location.findFirst({ where: { id: input.location_id, org_id: orgId }, select: { id: true } });
  if (!loc) return { error: 'location_not_found' };
  if (await prisma.officeRoom.findFirst({ where: { location_id: loc.id, name: input.name } })) return { error: 'name_taken' };
  return { room: await prisma.officeRoom.create({ data: { org_id: orgId, location_id: loc.id, name: input.name, capacity: input.capacity, floor: input.floor || null, amenities: input.amenities || [] } }) };
}

const findRoom = (orgId, id) => prisma.officeRoom.findFirst({ where: { id, org_id: orgId } });

async function updateRoom(orgId, id, input) {
  const room = await findRoom(orgId, id);
  if (!room) return { error: 'room_not_found' };
  if (input.name && input.name !== room.name && await prisma.officeRoom.findFirst({ where: { location_id: room.location_id, name: input.name } })) return { error: 'name_taken' };
  return { room: await prisma.officeRoom.update({ where: { id }, data: { ...input, ...(input.floor !== undefined ? { floor: input.floor || null } : {}) } }) };
}

/** A room with meetings still to come is not deleted (switch it off instead), so nobody's booking silently disappears. */
async function removeRoom(orgId, id) {
  const room = await findRoom(orgId, id);
  if (!room) return { error: 'room_not_found' };
  const upcoming = await prisma.roomBooking.count({ where: { room_id: id, cancelled_at: null, end_at: { gt: new Date() } } });
  if (upcoming) return { error: 'room_has_bookings', count: upcoming };
  await prisma.officeRoom.delete({ where: { id } });
  return { removed: true };
}

/**
 * Books a room: one meeting, or a repeating one (every meeting checked on its own). `dryRun` books nothing and says which dates are free,
 * so the form can show it before the person books. A repeating booking with taken dates books nothing unless `skip_unavailable`.
 */
async function book(orgId, user, input, { dryRun = false } = {}) {
  const start = new Date(input.start_at);
  const end = new Date(input.end_at);
  if (end <= start) return { error: 'bad_time' };
  if (end - start > MAX_HOURS * 3600 * 1000) return { error: 'too_long' };
  if (start.getTime() < Date.now() - GRACE_MS) return { error: 'in_the_past' };
  const occ = occurrences(start, end, input.repeat);
  if (occ.error) return occ;
  return prisma.$transaction(async (tx) => {
    // lock the room: a second booking of the same room waits here until this one is saved, then sees it as a clash
    const locked = await tx.$queryRaw`SELECT id, active, capacity FROM office_rooms WHERE id = ${input.room_id}::uuid AND org_id = ${orgId}::uuid FOR UPDATE`;
    const room = locked[0];
    if (!room) return { error: 'room_not_found' };
    if (!room.active) return { error: 'room_inactive' };
    if (input.attendees && input.attendees > room.capacity) return { error: 'over_capacity', capacity: room.capacity };
    const checked = [];
    for (const o of occ.list) checked.push({ ...o, problem: await slotProblem(tx, room.id, user.id, o.start, o.end) });
    const unavailable = checked.filter((c) => c.problem).map((c) => ({ start_at: c.start, end_at: c.end, reason: c.problem.reason, clash: c.problem.clash || null }));
    const free = checked.filter((c) => !c.problem);
    if (dryRun) return { check: { total: checked.length, free: free.length, dates: checked.map((c) => ({ start_at: c.start, end_at: c.end, free: !c.problem, reason: c.problem?.reason || null, clash: c.problem?.clash || null })) } };
    if (!input.repeat && unavailable.length) {
      const p = checked[0].problem;
      return p.reason === 'slot_taken' ? { error: 'slot_taken', clash: p.clash } : { error: 'daily_limit', limit: MAX_PER_ROOM_DAY };
    }
    if (!free.length) return { error: 'no_free_dates', total: checked.length, unavailable };
    if (unavailable.length && !input.skip_unavailable) return { error: 'series_unavailable', total: checked.length, unavailable };
    const seriesId = input.repeat ? crypto.randomUUID() : null;
    const made = [];
    for (const o of free) {
      made.push(await tx.roomBooking.create({ data: { org_id: orgId, room_id: room.id, title: input.title, note: input.note || null, attendees: input.attendees || null, start_at: o.start, end_at: o.end, booked_by: user.id, series_id: seriesId, repeat_rule: input.repeat?.every || null } }));
    }
    return { booking: made[0], series: seriesId ? { id: seriesId, every: input.repeat.every, until: input.repeat.until, booked: made.length, skipped: unavailable } : null };
  }, { timeout: 30000 });
}

/**
 * The person who booked, or a room manager, cancels a booking that has not ended yet. `scope: 'series'` cancels this meeting and every
 * later one of its series (meetings already over stay as they were).
 */
async function cancel(orgId, user, id, scope = 'one') {
  const b = await prisma.roomBooking.findFirst({ where: { id, org_id: orgId } });
  if (!b || b.cancelled_at) return { error: 'booking_not_found' };
  if (b.booked_by !== user.id && !isRoomManager(user)) return { error: 'not_your_booking' };
  if (b.end_at <= new Date()) return { error: 'booking_over' };
  const now = new Date();
  if (scope === 'series' && b.series_id) {
    const r = await prisma.roomBooking.updateMany({ where: { org_id: orgId, series_id: b.series_id, cancelled_at: null, start_at: { gte: b.start_at }, end_at: { gt: now } }, data: { cancelled_at: now, cancelled_by: user.id } });
    return { cancelled: true, count: r.count };
  }
  await prisma.roomBooking.update({ where: { id }, data: { cancelled_at: now, cancelled_by: user.id } });
  return { cancelled: true, count: 1 };
}

module.exports = { roomSchema, roomUpdateSchema, bookSchema, rangeSchema, isRoomManager, overview, addRoom, updateRoom, removeRoom, book, cancel, occurrences, MAX_HOURS, MAX_PER_ROOM_DAY, MAX_REPEAT_COUNT, MAX_REPEAT_DAYS };
