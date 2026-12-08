// Payroll highlights people appointed in the last 7 working days of the month (their own company calendar).
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');
jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

test('only appointments inside the last 7 working days are listed; a holiday moves the cut-off back', async () => {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const token = (await loginAs(adminUser)).access_token;
  const calendar = await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  // Sep 2026: the 7 last working days are 22-25 and 28-30, so the cut-off is Tue 22.
  const person = async (name, joined, appointed = joined, extra = {}) => {
    const user = await createUser({ role: 'employee', name });
    const member = await createOrgMembership(user.id, org.id, { role: 'employee', joined_at: new Date(joined) });
    await prisma.orgMembership.update({ where: { id: member.id }, data: { appointment_date: appointed ? new Date(appointed) : null, ...extra } });
  };
  await person('Early', '2026-09-21');
  await person('Edge', '2026-09-22');
  await person('Appointed later', '2026-09-01', '2026-09-28');
  await person('No appointment date', '2026-09-30', null);
  await person('Next month', '2026-10-01');
  await person('Contractor', '2026-09-29', '2026-09-29', { worker_type: 'contractor' });

  const list = async () => {
    const res = await authed(request(app).get('/api/v1/payroll/late-appointments'), token).query({ period_month: 9, period_year: 2026 });
    expect(res.status).toBe(200);
    return res.body.data.people.map((p) => p.appointment_date);
  };
  expect(await list()).toEqual(['2026-09-22', '2026-09-28', '2026-09-30']);

  await prisma.calendarHoliday.create({ data: { calendar_id: calendar.id, date: new Date('2026-09-29'), label: 'Holiday' } });
  expect(await list()).toEqual(['2026-09-21', '2026-09-22', '2026-09-28', '2026-09-30']);
});
