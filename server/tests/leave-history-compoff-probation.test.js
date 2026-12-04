// Leave: weekend-holiday comp off (credited only after admin approval), the balance history (allotments, changes, leave taken),
// paid leave closed to probation, and the appointment date (salary is paid from it; it follows the joining date by default).
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const salaryEngine = require('../src/modules/calculations/engines/salary.engine');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const api = (p) => `/api/v1${p}`;
const YEAR = 2026;

async function member(org, role, name, extra = {}) {
  const user = await createUser({ role, name });
  const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2026-01-01'), ...extra });
  return { user, membership, token: (await loginAs(user)).access_token };
}

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
  const admin = await member(org, 'admin', 'Boss Admin');
  const a = await member(org, 'employee', 'Alice Employee');
  const calendar = await prisma.calendar.create({ data: { org_id: org.id, name: 'Standard', kind: 'internal', is_default: true } });
  // 15 Aug 2026 is a Saturday; 2 Oct 2026 a Friday
  await prisma.calendarHoliday.create({ data: { calendar_id: calendar.id, date: new Date('2026-08-15'), label: 'Independence Day' } });
  await prisma.calendarHoliday.create({ data: { calendar_id: calendar.id, date: new Date('2026-10-02'), label: 'Gandhi Jayanti' } });
  const types = await authed(request(app).get(api('/leave/types')), admin.token);
  const byName = Object.fromEntries(types.body.data.map((t) => [t.name, t]));
  return { org, admin, a, byName };
}

const compOff = (balances) => balances.find((b) => b.leave_type_name === 'Comp Off');

describe('Holiday on a weekend: comp off after approval', () => {
  test('listed as waiting, nothing credited until admin approves; a weekday holiday is not listed; the employee sees it too', async () => {
    const { admin, a } = await seed();
    const list = await authed(request(app).get(api('/leave/comp-off/weekend-holidays')), admin.token).query({ year: YEAR });
    expect(list.status).toBe(200);
    expect(list.body.data.holidays.map((h) => h.date)).toEqual(['2026-08-15']);
    expect(list.body.data.holidays[0]).toMatchObject({ weekday: 'Saturday', holiday_name: 'Independence Day', counts: { pending: 2, approved: 0 } });

    let mine = await authed(request(app).get(api('/leave/balances/me')), a.token).query({ year: YEAR });
    expect(compOff(mine.body.data).allocated).toBe(0);
    const own = await authed(request(app).get(api('/leave/comp-off/weekend-holidays/me')), a.token).query({ year: YEAR });
    expect(own.body.data.holidays[0].employees).toEqual([expect.objectContaining({ org_membership_id: a.membership.id, status: 'pending' })]);

    expect((await authed(request(app).post(api('/leave/comp-off/weekend-holidays/decide')), a.token).send({ date: '2026-08-15', status: 'approved' })).status).toBe(403);
    expect((await authed(request(app).post(api('/leave/comp-off/weekend-holidays/decide')), admin.token).send({ date: '2026-10-02', status: 'approved' })).status).toBe(422);
    const ok = await authed(request(app).post(api('/leave/comp-off/weekend-holidays/decide')), admin.token).send({ date: '2026-08-15', status: 'approved', org_membership_ids: [a.membership.id] });
    expect(ok.body.data).toMatchObject({ decided: 1, status: 'approved' });

    mine = await authed(request(app).get(api('/leave/balances/me')), a.token).query({ year: YEAR });
    expect(compOff(mine.body.data)).toMatchObject({ allocated: 1, comp_off_credit: 1 });
    const after = await authed(request(app).get(api('/leave/comp-off/weekend-holidays')), admin.token).query({ year: YEAR });
    expect(after.body.data.holidays[0].counts).toMatchObject({ pending: 1, approved: 1 });

    // rejected afterwards: the credit goes away
    await authed(request(app).post(api('/leave/comp-off/weekend-holidays/decide')), admin.token).send({ date: '2026-08-15', status: 'rejected', org_membership_ids: [a.membership.id], note: 'Worked from home that day anyway' });
    mine = await authed(request(app).get(api('/leave/balances/me')), a.token).query({ year: YEAR });
    expect(compOff(mine.body.data).allocated).toBe(0);
  });
});

describe('Leave balance history', () => {
  test('allotment, a change by admin (who / when), comp off credit and leave taken, with the running balance', async () => {
    const { admin, a, byName } = await seed();
    const casual = byName['Casual Leave'];
    await authed(request(app).put(api(`/leave/balances/${a.membership.id}`)), admin.token).send({ leave_type_id: casual.id, year: YEAR, allocated: 10, note: 'Policy for interns' });
    await authed(request(app).post(api('/leave/comp-off/weekend-holidays/decide')), admin.token).send({ date: '2026-08-15', status: 'approved' });
    // Mon 7 - Tue 8 Sep 2026: 2 working days, approved
    const req = await prisma.leaveRequest.create({ data: { org_id: a.membership.org_id, org_membership_id: a.membership.id, leave_type_id: casual.id, from_date: new Date('2026-09-07'), to_date: new Date('2026-09-08'), status: 'approved', approver_id: admin.membership.id, decided_at: new Date('2026-09-01') } });
    await prisma.leaveRequest.create({ data: { org_id: a.membership.org_id, org_membership_id: a.membership.id, leave_type_id: casual.id, from_date: new Date('2026-09-21'), to_date: new Date('2026-09-21'), status: 'rejected' } });

    const res = await authed(request(app).get(api(`/leave/balances/${a.membership.id}/history`)), admin.token).query({ year: YEAR });
    expect(res.status).toBe(200);
    const cl = res.body.data.entries.filter((e) => e.leave_type === 'Casual Leave').reverse();
    // in date order: the allotment (1 Jan), September's leave, then today's change by admin
    expect(cl.map((e) => e.kind)).toEqual(['allotted', 'taken', 'taken', 'adjusted']);
    expect(cl[0]).toMatchObject({ date: '2026-01-01', days: 12, balance_after: 12 });
    expect(cl[1]).toMatchObject({ date: '2026-09-07', to_date: '2026-09-08', days: -2, status: 'approved', balance_after: 10, by: 'Boss Admin' });
    expect(cl[2]).toMatchObject({ status: 'rejected', counts: false, balance_after: 10 });
    expect(cl[3]).toMatchObject({ days: -2, balance_after: 8, by: 'Boss Admin', note: 'Policy for interns' });
    expect(res.body.data.entries.find((e) => e.leave_type === 'Comp Off' && e.kind === 'credited')).toMatchObject({ date: '2026-08-15', days: 1 });
    expect(req.id).toBeTruthy();

    // the employee reads their own; another employee's is admin only
    expect((await authed(request(app).get(api('/leave/balances/history/me')), a.token).query({ year: YEAR })).status).toBe(200);
    expect((await authed(request(app).get(api(`/leave/balances/${admin.membership.id}/history`)), a.token).query({ year: YEAR })).status).toBe(403);
  });
});

describe('Paid leave during probation', () => {
  test('a type closed to probation is refused up to the probation end date; unpaid leave still works; after probation it is allowed', async () => {
    const { admin, a, byName } = await seed();
    const casual = byName['Casual Leave'];
    expect((await authed(request(app).patch(api(`/leave/types/${casual.id}`)), admin.token).send({ allowed_in_probation: false })).status).toBe(200);
    expect((await authed(request(app).patch(api(`/orgs/memberships/${a.membership.id}`)), admin.token).send({ probation_end_date: '2026-06-30' })).status).toBe(200);

    const apply = (typeId, date) => authed(request(app).post(api('/leave/requests')), a.token).send({ leave_type_id: typeId, from_date: date, to_date: date });
    const refused = await apply(casual.id, '2026-06-15');
    expect(refused.status).toBe(422);
    expect(refused.body.error?.message || refused.body.message).toMatch(/probation/i);
    expect((await apply(byName['Unpaid Leave'].id, '2026-06-15')).status).toBe(201);
    expect((await apply(casual.id, '2026-07-06')).status).toBe(201);
  });
});

describe('Appointment date', () => {
  test('follows the joining date unless set; salary is paid from the appointment date', async () => {
    const { org, admin, a } = await seed();
    let res = await authed(request(app).patch(api(`/orgs/memberships/${a.membership.id}`)), admin.token).send({ joined_at: '2026-09-01' });
    expect(res.status).toBe(200);
    expect(String(res.body.data.appointment_date).slice(0, 10)).toBe('2026-09-01');

    await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: a.membership.id, effective_from: new Date('2026-01-01'), ctc: 30000, components: { Basic: 30000 }, created_by: admin.user.id } });
    // present on every weekday of September
    for (let d = 1; d <= 30; d += 1) {
      const date = new Date(Date.UTC(2026, 8, d));
      if ([0, 6].includes(date.getUTCDay())) continue;
      await prisma.attendanceRecord.create({ data: { org_id: org.id, org_membership_id: a.membership.id, date, status: 'present', source: 'manual' } });
    }
    const before = (await salaryEngine.computeSalary(org.id, { period_month: 9, period_year: 2026 })).lines.find((l) => l.org_membership_id === a.membership.id);

    res = await authed(request(app).patch(api(`/orgs/memberships/${a.membership.id}`)), admin.token).send({ appointment_date: '2026-09-16' });
    expect(String(res.body.data.appointment_date).slice(0, 10)).toBe('2026-09-16');
    expect(String(res.body.data.joined_at).slice(0, 10)).toBe('2026-09-01');
    const after = (await salaryEngine.computeSalary(org.id, { period_month: 9, period_year: 2026 })).lines.find((l) => l.org_membership_id === a.membership.id);
    // the first half of September is before the appointment: not paid
    expect(after.base_net).toBeLessThan(before.base_net);
    expect(after.deductions).toBeGreaterThan(before.deductions);
  });
});
