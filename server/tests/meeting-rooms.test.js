/** People > Meeting rooms: HR adds rooms to an office, everyone books a free slot, a clash is refused, the booker (or HR) cancels. */
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

let org; let office; let adminToken; let empToken; let otherToken; let emp;
const hour = 3600 * 1000;
// whole hours from now, so every slot is in the future whatever time the test runs
const at = (h) => new Date(Math.ceil(Date.now() / hour) * hour + h * hour).toISOString();
const api = (token, m, url) => authed(request(app)[m](`/api/v1/meeting-rooms${url}`), token);

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE office_rooms CASCADE');
  const admin = await createUser({ role: 'admin' });
  adminToken = (await loginAs(admin)).access_token;
  org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id } });
  office = await prisma.location.create({ data: { org_id: org.id, name: 'Pune HQ' } });
  const member = async (name) => { const u = await createUser({ role: 'employee', name, withOrg: false }); await createOrgMembership(u.id, org.id, { role: 'employee' }); return u; };
  emp = await member('Esha Employee');
  empToken = (await loginAs(emp)).access_token;
  otherToken = (await loginAs(await member('Omar Other'))).access_token;
}, 120000);
afterAll(async () => { await prisma.$disconnect(); });

test('HR adds rooms (names unique per office); an employee cannot add or change rooms', async () => {
  const add = await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Board room', capacity: 10, floor: '2', amenities: ['TV', 'Whiteboard'] });
  expect(add.status).toBe(201);
  expect((await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Board room' })).status).toBe(409);
  expect((await api(empToken, 'post', '/rooms').send({ location_id: office.id, name: 'Huddle' })).status).toBe(403);
  expect((await api(empToken, 'patch', `/rooms/${add.body.data.id}`).send({ capacity: 2 })).status).toBe(403);
  const o = (await api(empToken, 'get', `?location_id=${office.id}`)).body.data;
  expect(o.can_manage).toBe(false);
  expect(o.rooms).toEqual([expect.objectContaining({ name: 'Board room', capacity: 10, floor: '2', amenities: ['TV', 'Whiteboard'], busy_now: false })]);
  // a switched-off room is hidden from employees and cannot be booked
  await api(adminToken, 'patch', `/rooms/${add.body.data.id}`).send({ active: false });
  expect((await api(empToken, 'get', `?location_id=${office.id}`)).body.data.rooms).toHaveLength(0);
  expect((await api(adminToken, 'get', `?location_id=${office.id}`)).body.data.rooms).toHaveLength(1);
  expect((await api(empToken, 'post', '/bookings').send({ room_id: add.body.data.id, title: 'Sync', start_at: at(1), end_at: at(2) })).status).toBe(409);
});

test('booking: a free slot is taken, an overlapping one is refused, back-to-back is fine; bad times and too many people are refused', async () => {
  const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Huddle', capacity: 4 })).body.data;
  const book = (token, body) => api(token, 'post', '/bookings').send({ room_id: room.id, title: 'Meeting', ...body });
  expect((await book(empToken, { title: 'Client call', start_at: at(2), end_at: at(3), attendees: 3 })).status).toBe(201);
  const clash = await book(otherToken, { start_at: at(2.5), end_at: at(4) });
  expect(clash.status).toBe(409);
  expect(clash.body.message).toMatch(/already booked.*Client call/);
  expect((await book(otherToken, { start_at: at(1), end_at: at(2) })).status).toBe(201); // ends as the other starts
  expect((await book(otherToken, { start_at: at(3), end_at: at(4) })).status).toBe(201); // starts as the other ends
  expect((await book(otherToken, { start_at: at(6), end_at: at(5) })).status).toBe(422);
  expect((await book(otherToken, { start_at: at(6), end_at: at(19) })).status).toBe(422); // over 12 hours
  expect((await book(otherToken, { start_at: at(-3), end_at: at(-2) })).status).toBe(422); // in the past
  expect((await book(otherToken, { start_at: at(8), end_at: at(9), attendees: 5 })).status).toBe(422);

  const o = (await api(empToken, 'get', `?location_id=${office.id}&from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(24))}`)).body.data;
  expect(o.bookings.map((b) => b.title)).toEqual(['Meeting', 'Client call', 'Meeting']);
  expect(o.bookings[1]).toMatchObject({ booked_by: 'Esha Employee', mine: true, can_cancel: true });
  expect(o.bookings[0]).toMatchObject({ mine: false, can_cancel: false });
  expect(o.mine).toEqual([expect.objectContaining({ title: 'Client call', room: 'Huddle', office: 'Pune HQ' })]);
});

test('fair use: one person holds at most 3 bookings of one room on a day; another room, another day or a cancelled one is fine', async () => {
  const a = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Room A', capacity: 4 })).body.data;
  const b = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Room B', capacity: 4 })).body.data;
  // 10:00 India time, two days from now: every slot below is on the same India day
  const ist = new Date(Date.now() + 330 * 60000);
  const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 2) - 330 * 60000;
  const slot = (h, len = 0.5) => ({ start_at: new Date(day + h * hour).toISOString(), end_at: new Date(day + (h + len) * hour).toISOString() });
  const book = (room, h) => api(empToken, 'post', '/bookings').send({ room_id: room.id, title: `Sync ${h}`, ...slot(h) });
  const first = await book(a, 10);
  expect(first.status).toBe(201);
  expect((await book(a, 11)).status).toBe(201);
  expect((await book(a, 12)).status).toBe(201);
  const fourth = await book(a, 13);
  expect(fourth.status).toBe(422);
  expect(fourth.body.message).toMatch(/3 bookings of this room/);
  // another room the same day, and the same room the next day, are fine; someone else is not affected
  expect((await book(b, 13)).status).toBe(201);
  expect((await book(a, 24 + 10)).status).toBe(201);
  expect((await api(otherToken, 'post', '/bookings').send({ room_id: a.id, title: 'Other', ...slot(14) })).status).toBe(201);
  // cancelling one frees a place
  expect((await api(empToken, 'post', `/bookings/${first.body.data.id}/cancel`)).status).toBe(200);
  expect((await book(a, 15)).status).toBe(201);
  expect((await api(empToken, 'get', `?location_id=${office.id}`)).body.data.rules).toMatchObject({ max_per_room_day: 3 });
});

describe('repeating bookings', () => {
  // 10:00 India time, two days from now, and the India date n days after it
  const ist = new Date(Date.now() + 330 * 60000);
  const day = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 2) - 330 * 60000;
  const at10 = (n = 0) => new Date(day + (n * 24 + 10) * hour);
  const dateOf = (n) => new Date(day + n * 24 * hour + 330 * 60000).toISOString().slice(0, 10);
  const weekly = (room, extra = {}) => ({ room_id: room.id, title: 'Weekly sync', start_at: at10().toISOString(), end_at: new Date(at10().getTime() + hour).toISOString(), repeat: { every: 'weekly', until: dateOf(21) }, ...extra });

  test('weekly until a date books every meeting of the series; the check shows the dates first and books nothing', async () => {
    const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Series room' })).body.data;
    const check = await api(empToken, 'post', '/bookings/check').send(weekly(room));
    expect(check.status).toBe(200);
    expect(check.body.data).toMatchObject({ total: 4, free: 4 });
    expect(await prisma.roomBooking.count({ where: { room_id: room.id } })).toBe(0);

    const res = await api(empToken, 'post', '/bookings').send(weekly(room));
    expect(res.status).toBe(201);
    expect(res.body.data.series).toMatchObject({ every: 'weekly', booked: 4, skipped: [] });
    const rows = await prisma.roomBooking.findMany({ where: { room_id: room.id }, orderBy: { start_at: 'asc' } });
    expect(rows.map((r) => r.start_at.getTime() - rows[0].start_at.getTime())).toEqual([0, 7, 14, 21].map((d) => d * 24 * hour));
    expect(new Set(rows.map((r) => r.series_id)).size).toBe(1);
    // "My upcoming bookings" lists the series once, with how many meetings are left
    const mine = (await api(empToken, 'get', `?location_id=${office.id}`)).body.data.mine;
    expect(mine).toEqual([expect.objectContaining({ title: 'Weekly sync', repeat_rule: 'weekly', series_left: 4 })]);
  });

  test('a taken date stops the series (nothing booked) unless only the free dates are asked for', async () => {
    const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Busy room' })).body.data;
    await api(otherToken, 'post', '/bookings').send({ room_id: room.id, title: 'Board review', start_at: at10(14).toISOString(), end_at: new Date(at10(14).getTime() + hour).toISOString() });
    const check = (await api(empToken, 'post', '/bookings/check').send(weekly(room))).body.data;
    expect(check).toMatchObject({ total: 4, free: 3 });
    expect(check.dates[2]).toMatchObject({ free: false, reason: 'slot_taken', clash: expect.objectContaining({ title: 'Board review' }) });

    const refused = await api(empToken, 'post', '/bookings').send(weekly(room));
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/1 of the 4 dates are not free.*Board review/);
    expect(await prisma.roomBooking.count({ where: { room_id: room.id, booked_by: emp.id } })).toBe(0);

    const ok = await api(empToken, 'post', '/bookings').send(weekly(room, { skip_unavailable: true }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.series.booked).toBe(3);
    expect(ok.body.data.series.skipped).toHaveLength(1);
  });

  test('weekdays skip the weekend; too many meetings, an end before the start or too far ahead are refused', async () => {
    const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Daily room' })).body.data;
    const check = (await api(empToken, 'post', '/bookings/check').send(weekly(room, { repeat: { every: 'weekdays', until: dateOf(13) } }))).body.data;
    expect(check.total).toBe(10); // two full weeks, Monday to Friday
    expect(check.dates.every((d) => ![0, 6].includes(new Date(new Date(d.start_at).getTime() + 330 * 60000).getUTCDay()))).toBe(true);
    expect((await api(empToken, 'post', '/bookings').send(weekly(room, { repeat: { every: 'daily', until: dateOf(80) } }))).status).toBe(422);
    expect((await api(empToken, 'post', '/bookings').send(weekly(room, { repeat: { every: 'weekly', until: dateOf(-1) } }))).status).toBe(422);
    expect((await api(empToken, 'post', '/bookings').send(weekly(room, { repeat: { every: 'monthly', until: dateOf(250) } }))).status).toBe(422);
  });

  test('cancel one meeting of a series, or it and every later one', async () => {
    const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Cancel room' })).body.data;
    await api(empToken, 'post', '/bookings').send(weekly(room));
    const rows = await prisma.roomBooking.findMany({ where: { room_id: room.id }, orderBy: { start_at: 'asc' } });
    expect((await api(empToken, 'post', `/bookings/${rows[0].id}/cancel`).send({ scope: 'one' })).body.data.count).toBe(1);
    expect((await api(otherToken, 'post', `/bookings/${rows[1].id}/cancel`).send({ scope: 'series' })).status).toBe(403);
    expect((await api(empToken, 'post', `/bookings/${rows[2].id}/cancel`).send({ scope: 'series' })).body.data.count).toBe(2);
    const live = await prisma.roomBooking.findMany({ where: { room_id: room.id, cancelled_at: null } });
    expect(live.map((r) => r.id)).toEqual([rows[1].id]);
  });
});

test('two people booking the same slot at the same moment: exactly one gets it', async () => {
  const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Focus' })).body.data;
  const body = { room_id: room.id, title: 'Race', start_at: at(5), end_at: at(6) };
  const results = await Promise.all([api(empToken, 'post', '/bookings').send(body), api(otherToken, 'post', '/bookings').send(body)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await prisma.roomBooking.count({ where: { room_id: room.id, cancelled_at: null } })).toBe(1);
});

test('cancel: the booker or HR may, someone else may not; the slot is free again; a room with meetings to come is not deleted', async () => {
  const room = (await api(adminToken, 'post', '/rooms').send({ location_id: office.id, name: 'Board' })).body.data;
  const mine = (await api(empToken, 'post', '/bookings').send({ room_id: room.id, title: 'Review', start_at: at(2), end_at: at(3) })).body.data;
  expect((await api(otherToken, 'post', `/bookings/${mine.id}/cancel`)).status).toBe(403);
  expect((await api(adminToken, 'delete', `/rooms/${room.id}`)).status).toBe(409);
  expect((await api(empToken, 'post', `/bookings/${mine.id}/cancel`)).status).toBe(200);
  expect((await api(empToken, 'post', `/bookings/${mine.id}/cancel`)).status).toBe(404);
  const again = (await api(otherToken, 'post', '/bookings').send({ room_id: room.id, title: 'Retake', start_at: at(2), end_at: at(3) })).body.data;
  expect((await api(adminToken, 'post', `/bookings/${again.id}/cancel`)).status).toBe(200); // HR cancels anyone's
  expect((await api(adminToken, 'delete', `/rooms/${room.id}`)).status).toBe(200);
});
