const { z } = require('zod');
const prisma = require('../../config/db');
const { hiringPlan } = require('./hiringPlan');
const { exitedWhere } = require('../orgChart/orgChart.service'); // who counts as still here (the same rule as the org chart)
const { todayIst } = require('../../lib/istDate');

// People > Seating: the desks of each office, who sits at which desk, who is in the office today, and the room left for hiring
// (free places against the open positions of the teams and the people joining soon at that office). A desk seats one person; a
// cabin seats up to its capacity (office_seat_people holds who sits where, a person has one seat at most).

const WORKING = ['active', 'on_leave', 'notice_period'];
const uuid = z.string().uuid();
const addSchema = z.object({
  location_id: uuid,
  labels: z.array(z.string().trim().min(1).max(30)).max(500).optional(),
  prefix: z.string().max(20).transform((v) => v.trimStart()).optional(), // keep a trailing space: 'Cabin ' + 1 = 'Cabin 1'
  count: z.coerce.number().int().min(1).max(500).optional(),
  start: z.coerce.number().int().min(1).max(100000).default(1),
  zone: z.string().trim().max(60).nullable().optional(),
  kind: z.enum(['desk', 'cabin']).default('desk'),
  capacity: z.coerce.number().int().min(1).max(50).optional(),
}).refine((v) => (v.labels && v.labels.length) || v.count, 'Give the desk numbers or how many to add');
const updateSchema = z.object({ label: z.string().trim().min(1).max(30).optional(), zone: z.string().trim().max(60).nullable().optional(), kind: z.enum(['desk', 'cabin']).optional(), capacity: z.coerce.number().int().min(1).max(50).optional(), active: z.boolean().optional() });
const assignSchema = z.object({ org_membership_id: uuid.nullable() });

const SEAT_PEOPLE = { occupants: { select: { org_membership_id: true, assigned_at: true }, orderBy: { assigned_at: 'asc' } } };
const seatRow = (s, people, others = 0) => ({
  id: s.id, label: s.label, zone: s.zone, kind: s.kind, capacity: s.capacity, active: s.active,
  people, others, free: Math.max(0, s.capacity - people.length - others),
});

const today = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);

/**
 * A person who has left (exited, past their last working day, or deleted from People) gives their place back. Their seat row used to stay behind, so the plan
 * showed it as "Taken by someone from another office" and the place could not be given to anybody else.
 */
async function releaseLeavers(orgIds) {
  const seated = await prisma.officeSeatPerson.findMany({ where: { seat: { org_id: { in: orgIds } } }, select: { org_membership_id: true } });
  if (!seated.length) return;
  const ids = seated.map((x) => x.org_membership_id);
  const staying = new Set((await prisma.orgMembership.findMany({ where: { id: { in: ids }, deleted_at: null, ...exitedWhere(todayIst()) }, select: { id: true } })).map((m) => m.id));
  const gone = ids.filter((id) => !staying.has(id));
  if (gone.length) await prisma.officeSeatPerson.deleteMany({ where: { org_membership_id: { in: gone } } });
}

async function overview(orgId, locationId) {
  await releaseLeavers([orgId]);
  const locations = await prisma.location.findMany({ where: { org_id: orgId }, select: { id: true, name: true, city: true }, orderBy: { name: 'asc' } });
  const loc = locations.find((l) => l.id === locationId) || locations[0];
  if (!loc) return { locations: [], location: null, seats: [], unseated: [], summary: null };
  const [seats, people, attendance] = await Promise.all([
    prisma.officeSeat.findMany({ where: { org_id: orgId, location_id: loc.id }, include: SEAT_PEOPLE, orderBy: [{ zone: 'asc' }, { label: 'asc' }] }),
    prisma.orgMembership.findMany({
      where: { org_id: orgId, location_id: loc.id, employment_status: { in: [...WORKING, 'pending_onboarding'] }, deleted_at: null },
      select: { id: true, team_id: true, employment_status: true, joined_at: true, worker_type: true, person: { select: { name: true } }, designation: { select: { name: true } }, department: { select: { name: true } } },
    }),
    prisma.attendanceRecord.findMany({ where: { org_id: orgId, date: today() }, select: { org_membership_id: true, status: true, check_in_at: true } }),
  ]);
  const todayBy = new Map(attendance.map((a) => [a.org_membership_id, a]));
  const inOffice = (id) => { const a = todayBy.get(id); return a ? ['present', 'half_day'].includes(a.status) : false; };
  const byId = new Map(people.map((p) => [p.id, p]));
  const card = (p) => ({ id: p.id, name: p.person?.name || 'Unknown', designation: p.designation?.name || null, department: p.department?.name || null, status: p.employment_status, in_office_today: inOffice(p.id), today: todayBy.get(p.id)?.status || null });
  // People whose own office is not this one (moved, no office set, or seated from Group Dashboard > Seating) are named too, with where
  // they belong, so the desk can be freed.
  const visitorIds = seats.flatMap((s) => s.occupants.map((o) => o.org_membership_id)).filter((id) => !byId.has(id));
  const visitors = new Map((visitorIds.length ? await prisma.orgMembership.findMany({
    where: { id: { in: visitorIds }, deleted_at: null },
    select: { id: true, org_id: true, employment_status: true, org: { select: { name: true } }, location: { select: { name: true } }, person: { select: { name: true } }, designation: { select: { name: true } }, department: { select: { name: true } } },
  }) : []).map((m) => [m.id, { ...card(m), elsewhere: m.org_id !== orgId ? m.org.name : m.location?.name || 'No office set', other_company: m.org_id !== orgId }]));
  const seatRows = seats.map((s) => {
    const here = s.occupants.map((o) => (byId.has(o.org_membership_id) ? card(byId.get(o.org_membership_id)) : visitors.get(o.org_membership_id))).filter(Boolean);
    return seatRow(s, here, s.occupants.length - here.length);
  });
  const seated = new Set(seats.flatMap((s) => s.occupants.map((o) => o.org_membership_id)));
  const now = new Date();
  const working = people.filter((p) => WORKING.includes(p.employment_status) && (!p.joined_at || p.joined_at <= now));
  const joining = people.filter((p) => p.employment_status === 'pending_onboarding' || (p.joined_at && p.joined_at > now));
  const unseated = working.filter((p) => !seated.has(p.id)).map(card).sort((a, b) => a.name.localeCompare(b.name));
  const activeSeats = seatRows.filter((s) => s.active);
  const places = activeSeats.reduce((t, x) => t + x.capacity, 0);
  const free = activeSeats.reduce((t, x) => t + x.free, 0);
  const plan = await hiringPlan(orgId, loc.id, locations.length, { working, joining });
  const joiningSoon = joining.filter((p) => !seated.has(p.id)).length;
  return {
    locations, location: loc, seats: seatRows, unseated,
    joining: joining.map(card),
    hiring_plan: plan,
    summary: {
      seats: activeSeats.length, places, occupied: places - free, free, people: working.length,
      cabins: activeSeats.filter((x) => x.kind === 'cabin').length, cabins_free: activeSeats.filter((x) => x.kind === 'cabin' && x.free > 0).length, unseated: unseated.length,
      in_office_today: working.filter((p) => inOffice(p.id)).length, joining_soon: joiningSoon, open_positions: plan.open, open_positions_unplaced: plan.unplaced_open,
      // free places once the people already at the office without a desk and those joining are seated; negative = desks to add
      free_after_planned: free - unseated.length - joiningSoon,
      room_for_hiring: free - unseated.length - joiningSoon,
    },
  };
}

async function addSeats(orgId, input) {
  const loc = await prisma.location.findFirst({ where: { id: input.location_id, org_id: orgId }, select: { id: true } });
  if (!loc) return { error: 'location_not_found' };
  const labels = input.labels?.length ? input.labels : Array.from({ length: input.count }, (_, i) => `${input.prefix || ''}${input.start + i}`);
  const res = await prisma.officeSeat.createMany({ data: [...new Set(labels)].map((label) => ({ org_id: orgId, location_id: loc.id, label, zone: input.zone || null, kind: input.kind || 'desk', capacity: input.kind === 'cabin' ? input.capacity || 1 : 1 })), skipDuplicates: true });
  return { added: res.count, skipped: labels.length - res.count };
}

async function findSeat(orgId, id) {
  await releaseLeavers([orgId]);
  return prisma.officeSeat.findFirst({ where: { id, org_id: orgId }, include: { _count: { select: { occupants: true } } } });
}

async function updateSeat(orgId, id, input) {
  const seat = await findSeat(orgId, id);
  if (!seat) return { error: 'not_found' };
  if (input.label && input.label !== seat.label && await prisma.officeSeat.findFirst({ where: { location_id: seat.location_id, label: input.label } })) return { error: 'label_taken' };
  const taken = seat._count.occupants;
  if (input.active === false && taken) return { error: 'seat_taken' };
  const kind = input.kind || seat.kind;
  const capacity = kind === 'desk' ? 1 : input.capacity ?? seat.capacity;
  if (taken > capacity) return { error: 'over_capacity' };
  return { seat: await prisma.officeSeat.update({ where: { id }, data: { ...input, capacity } }) };
}

async function removeSeat(orgId, id) {
  const seat = await findSeat(orgId, id);
  if (!seat) return { error: 'not_found' };
  if (seat._count.occupants) return { error: 'seat_taken' };
  await prisma.officeSeat.delete({ where: { id } });
  return { removed: true };
}

/**
 * Seat a person (they leave any seat they had): at a desk they take the place of whoever sat there; a cabin takes people up to its
 * capacity. null empties the seat. The seat row is locked so two people cannot take a cabin's last place at once.
 */
async function place(seat, membershipId, memberWhere) {
  if (!membershipId) {
    await prisma.officeSeatPerson.deleteMany({ where: { seat_id: seat.id } });
    return { ok: true };
  }
  if (!seat.active) return { error: 'seat_inactive' };
  const m = await prisma.orgMembership.findFirst({ where: { id: membershipId, ...memberWhere, employment_status: { not: 'terminated' } }, select: { id: true } });
  if (!m) return { error: 'person_not_found' };
  return prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw`SELECT capacity, kind FROM office_seats WHERE id = ${seat.id}::uuid FOR UPDATE`;
    const current = await tx.officeSeatPerson.findMany({ where: { seat_id: seat.id }, select: { org_membership_id: true } });
    if (current.some((x) => x.org_membership_id === membershipId)) return { ok: true };
    if (locked.kind === 'desk') await tx.officeSeatPerson.deleteMany({ where: { seat_id: seat.id } });
    else if (current.length >= locked.capacity) return { error: 'seat_full' };
    await tx.officeSeatPerson.deleteMany({ where: { org_membership_id: membershipId } });
    await tx.officeSeatPerson.create({ data: { seat_id: seat.id, org_membership_id: membershipId } });
    return { ok: true };
  });
}

/** Take one person out of a seat (a cabin keeps its other people). */
async function unplace(seat, membershipId) {
  const r = await prisma.officeSeatPerson.deleteMany({ where: { seat_id: seat.id, org_membership_id: membershipId } });
  return r.count ? { ok: true } : { error: 'not_seated_here' };
}

async function assign(orgId, id, membershipId) {
  const seat = await findSeat(orgId, id);
  return seat ? place(seat, membershipId, { org_id: orgId }) : { error: 'not_found' };
}

async function unassign(orgId, id, membershipId) {
  const seat = await findSeat(orgId, id);
  return seat ? unplace(seat, membershipId) : { error: 'not_found' };
}

// ---- Group Dashboard > Seating: one seating plan for the offices of every company of the group -------------------------------------
// An office belongs to one company (its Location), but anybody of any group company can be given a desk there, so a shared office
// is planned in one place. The desks are the same rows as People > Seating of the office's company.

const groupOrgs = (groupIds) => prisma.org.findMany({ where: { org_group_id: { in: groupIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });

async function groupOverview(groupIds, locationId) {
  const orgs = await groupOrgs(groupIds);
  const orgIds = orgs.map((o) => o.id);
  await releaseLeavers(orgIds);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const locations = (await prisma.location.findMany({ where: { org_id: { in: orgIds } }, select: { id: true, name: true, city: true, org_id: true }, orderBy: { name: 'asc' } }))
    .map((l) => ({ ...l, company: orgName.get(l.org_id) || null }));
  const loc = locations.find((l) => l.id === locationId) || locations[0];
  if (!loc) return { locations: [], companies: orgs, location: null, seats: [], unseated: [], candidates: [], summary: null };
  const [seats, people, attendance] = await Promise.all([
    prisma.officeSeat.findMany({ where: { location_id: loc.id }, include: SEAT_PEOPLE, orderBy: [{ zone: 'asc' }, { label: 'asc' }] }),
    // everybody working in the group (or joining) - the office's own people and anyone another company sends there
    prisma.orgMembership.findMany({
      where: { org_id: { in: orgIds }, employment_status: { in: [...WORKING, 'pending_onboarding'] }, deleted_at: null },
      select: { id: true, org_id: true, location_id: true, team_id: true, employment_status: true, joined_at: true, person: { select: { name: true } }, designation: { select: { name: true } }, department: { select: { name: true } } },
    }),
    prisma.attendanceRecord.findMany({ where: { org_id: { in: orgIds }, date: today() }, select: { org_membership_id: true, status: true } }),
  ]);
  const todayBy = new Map(attendance.map((a) => [a.org_membership_id, a]));
  const inOffice = (id) => ['present', 'half_day'].includes(todayBy.get(id)?.status);
  const byId = new Map(people.map((m) => [m.id, m]));
  const card = (m) => ({ id: m.id, name: m.person?.name || 'Unknown', company: orgName.get(m.org_id) || null, org_id: m.org_id, designation: m.designation?.name || null, department: m.department?.name || null, status: m.employment_status, in_office_today: inOffice(m.id), today: todayBy.get(m.id)?.status || null });
  const seatRows = seats.map((st) => {
    const here = st.occupants.map((o) => byId.get(o.org_membership_id)).filter(Boolean);
    return seatRow(st, here.map(card), st.occupants.length - here.length);
  });
  // anyone with a seat anywhere in the group
  const seatedAnywhere = new Set((await prisma.officeSeatPerson.findMany({ where: { seat: { org_id: { in: orgIds } } }, select: { org_membership_id: true } })).map((x) => x.org_membership_id));
  const now = new Date();
  const working = (m) => WORKING.includes(m.employment_status) && (!m.joined_at || m.joined_at <= now);
  const here = people.filter((m) => m.location_id === loc.id);
  const unseated = here.filter((m) => working(m) && !seatedAnywhere.has(m.id)).map(card).sort((a, b) => a.name.localeCompare(b.name));
  const joining = here.filter((m) => !working(m) && !seatedAnywhere.has(m.id)).map(card);
  const candidates = people.filter((m) => !seatedAnywhere.has(m.id)).map(card).sort((a, b) => a.name.localeCompare(b.name));
  const active = seatRows.filter((x) => x.active);
  const places = active.reduce((t, x) => t + x.capacity, 0);
  const free = active.reduce((t, x) => t + x.free, 0);
  const byCompany = {};
  for (const x of active) for (const p of x.people) byCompany[p.company || 'Other'] = (byCompany[p.company || 'Other'] || 0) + 1;
  const officeCount = locations.filter((l) => l.org_id === loc.org_id).length;
  const plan = await hiringPlan(loc.org_id, loc.id, officeCount, { working: here.filter(working), joining: here.filter((m) => !working(m)) });
  return {
    locations, companies: orgs, location: loc, seats: seatRows, unseated, joining, candidates, hiring_plan: plan,
    summary: {
      seats: active.length, places, occupied: places - free, free, unseated: unseated.length, joining_soon: joining.length,
      in_office_today: active.reduce((t, x) => t + x.people.filter((p) => p.in_office_today).length, 0),
      room_for_hiring: free - unseated.length - joining.length, open_positions: plan.open, open_positions_unplaced: plan.unplaced_open,
      by_company: Object.entries(byCompany).map(([company, count]) => ({ company, count })).sort((a, b) => b.count - a.count),
    },
  };
}

async function groupLocation(groupIds, locationId) {
  return prisma.location.findFirst({ where: { id: locationId, org: { org_group_id: { in: groupIds } } }, select: { id: true, org_id: true } });
}
async function groupSeat(groupIds, id) {
  const orgIds = (await groupOrgs(groupIds)).map((o) => o.id);
  await releaseLeavers(orgIds);
  return prisma.officeSeat.findFirst({ where: { id, org_id: { in: orgIds } }, include: { _count: { select: { occupants: true } } } });
}

async function groupAddSeats(groupIds, input) {
  const loc = await groupLocation(groupIds, input.location_id);
  if (!loc) return { error: 'location_not_found' };
  return addSeats(loc.org_id, input);
}

async function groupUpdateSeat(groupIds, id, input) {
  const seat = await groupSeat(groupIds, id);
  return seat ? updateSeat(seat.org_id, id, input) : { error: 'not_found' };
}

async function groupRemoveSeat(groupIds, id) {
  const seat = await groupSeat(groupIds, id);
  return seat ? removeSeat(seat.org_id, id) : { error: 'not_found' };
}

/** Seat anybody of any group company at a desk or cabin of any group office (see place), or empty the seat. */
async function groupAssign(groupIds, id, membershipId) {
  const seat = await groupSeat(groupIds, id);
  if (!seat) return { error: 'not_found' };
  return place(seat, membershipId, { org_id: { in: (await groupOrgs(groupIds)).map((o) => o.id) } });
}

async function groupUnassign(groupIds, id, membershipId) {
  const seat = await groupSeat(groupIds, id);
  return seat ? unplace(seat, membershipId) : { error: 'not_found' };
}

module.exports = { addSchema, updateSchema, assignSchema, overview, addSeats, updateSeat, removeSeat, assign, unassign, groupOverview, groupAddSeats, groupUpdateSeat, groupRemoveSeat, groupAssign, groupUnassign };
