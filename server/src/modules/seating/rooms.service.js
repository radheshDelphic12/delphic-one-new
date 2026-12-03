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
    prisma.roomBooking.findMany({ where: { org_id: orgId, booked_by: user.id, cancelled_at: null, end_at: { gt: new Date() } }, include: { room: { select: { name: true, location_id: true } } }, orderBy: { start_at: 'asc' }, take: 20 }),
  ]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(bookings.map((b) => b.booked_by))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const now = Date.now();
  const row = (b) => ({
    id: b.id, room_id: b.room_id, title: b.title, note: b.note, attendees: b.attendees, start_at: b.start_at, end_at: b.end_at,
    booked_by: names.get(b.booked_by) || null, mine: b.booked_by === user.id,
    can_cancel: (b.booked_by === user.id || manager) && b.end_at.getTime() > now,
  });
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  return {
    locations, location: loc, can_manage: manager,
    // the limits the booking form enforces, shown in the page's guide (so the guide never says something the server does not do)
    rules: { max_hours: MAX_HOURS, grace_minutes: GRACE_MS / 60000, max_per_room_day: MAX_PER_ROOM_DAY, upcoming_shown: 20 },
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, floor: r.floor, amenities: r.amenities, active: r.active, busy_now: bookings.some((b) => b.room_id === r.id && b.start_at.getTime() <= now && b.end_at.getTime() > now) })),
    bookings: bookings.map(row),
    mine: mine.map((b) => ({ id: b.id, title: b.title, start_at: b.start_at, end_at: b.end_at, room: b.room.name, office: locName.get(b.room.location_id) || null })),
  };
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

async function book(orgId, user, input) {
  const start = new Date(input.start_at);
  const end = new Date(input.end_at);
  if (end <= start) return { error: 'bad_time' };
  if (end - start > MAX_HOURS * 3600 * 1000) return { error: 'too_long' };
  if (start.getTime() < Date.now() - GRACE_MS) return { error: 'in_the_past' };
  return prisma.$transaction(async (tx) => {
    // lock the room: a second booking of the same room waits here until this one is saved, then sees it as a clash
    const locked = await tx.$queryRaw`SELECT id, active, capacity FROM office_rooms WHERE id = ${input.room_id}::uuid AND org_id = ${orgId}::uuid FOR UPDATE`;
    const room = locked[0];
    if (!room) return { error: 'room_not_found' };
    if (!room.active) return { error: 'room_inactive' };
    if (input.attendees && input.attendees > room.capacity) return { error: 'over_capacity', capacity: room.capacity };
    const clash = await tx.roomBooking.findFirst({ where: { room_id: room.id, cancelled_at: null, start_at: { lt: end }, end_at: { gt: start } }, orderBy: { start_at: 'asc' } });
    if (clash) return { error: 'slot_taken', clash: { title: clash.title, start_at: clash.start_at, end_at: clash.end_at } };
    // fair use: at most MAX_PER_ROOM_DAY live bookings of this room by this person on that day (cancelled ones do not count)
    const [dayFrom, dayTo] = istDay(start);
    const already = await tx.roomBooking.count({ where: { room_id: room.id, booked_by: user.id, cancelled_at: null, start_at: { gte: dayFrom, lt: dayTo } } });
    if (already >= MAX_PER_ROOM_DAY) return { error: 'daily_limit', limit: MAX_PER_ROOM_DAY };
    const booking = await tx.roomBooking.create({ data: { org_id: orgId, room_id: room.id, title: input.title, note: input.note || null, attendees: input.attendees || null, start_at: start, end_at: end, booked_by: user.id } });
    return { booking };
  });
}

/** The person who booked, or a room manager, cancels a booking that has not ended yet. */
async function cancel(orgId, user, id) {
  const b = await prisma.roomBooking.findFirst({ where: { id, org_id: orgId } });
  if (!b || b.cancelled_at) return { error: 'booking_not_found' };
  if (b.booked_by !== user.id && !isRoomManager(user)) return { error: 'not_your_booking' };
  if (b.end_at <= new Date()) return { error: 'booking_over' };
  await prisma.roomBooking.update({ where: { id }, data: { cancelled_at: new Date(), cancelled_by: user.id } });
  return { cancelled: true };
}

module.exports = { roomSchema, roomUpdateSchema, bookSchema, rangeSchema, isRoomManager, overview, addRoom, updateRoom, removeRoom, book, cancel, MAX_HOURS, MAX_PER_ROOM_DAY };
