// Public holidays on a project: marked per project, and billed / not billed by the project's setting, as Live Analytics works it out.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');
jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

// Sep 2026 has 22 weekdays. 15 Sep is a Tuesday and is marked as the project's holiday, leaving 21 working days.
const SEP = { period_month: 9, period_year: 2026 };

async function seed(billing) {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  const membership = await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const token = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const made = await authed(request(app).post('/api/v1/calendars/projects'), token).send({ name: 'Acme Support', service_category: 'managed_services', client_account_id: client.id });
  const ctx = { org, adminUser, membership, token, id: made.body.data.id };
  expect((await setProject(ctx, { agreement_start_date: '2026-09-01', agreement_end_date: null, billing })).status).toBe(200);
  return ctx;
}

const setProject = (ctx, body) => authed(request(app).patch(`/api/v1/billing/projects/${ctx.id}`), ctx.token).send(body);
const mark = (ctx, body) => authed(request(app).post(`/api/v1/calendars/projects/${ctx.id}/holidays`), ctx.token).send(body);
const holidays = (ctx) => authed(request(app).get(`/api/v1/calendars/projects/${ctx.id}/holidays`), ctx.token).query({ year: 2026, month: 9 });
const analytics = async (ctx) => (await authed(request(app).get('/api/v1/analytics/billing'), ctx.token).query(SEP)).body.data.projects[0];
const engine = (ctx) => require('../src/modules/calculations/engines/billing.engine').computeProjectMonth(ctx.org.id, ctx.id, SEP);
const total = (raw) => Math.round(raw.days.reduce((s, d) => s + d.base_amount, 0) * 100) / 100;

test('a monthly rate: not set keeps the month, billable bills the holiday, not billable takes it off', async () => {
  const ctx = await seed({ rate_type: 'monthly', rate: 22000, currency: 'INR' });
  expect((await mark(ctx, { date: '2026-09-15', label: 'Client day off' })).status).toBe(201);
  const listed = (await holidays(ctx)).body.data;
  expect(listed).toMatchObject({ billable: null, holidays: [{ date: '2026-09-15', label: 'Client day off', source: 'project' }] });

  let raw = await engine(ctx);
  expect(raw).toMatchObject({ working_days: 21, public_holidays: { billable: null, days: 0 } });
  expect(total(raw)).toBe(22000);

  expect((await setProject(ctx, { public_holidays_billable: true })).body.data.public_holidays_billable).toBe(true);
  raw = await engine(ctx);
  expect(total(raw)).toBe(22000);
  expect(raw.days.find((d) => d.date === '2026-09-15')).toMatchObject({ holiday: 'Client day off', holiday_billable: true, base_amount: 1000 });

  expect((await setProject(ctx, { public_holidays_billable: false })).status).toBe(200);
  raw = await engine(ctx);
  expect(total(raw)).toBe(21000);
  expect(raw.days.find((d) => d.date === '2026-09-15')).toMatchObject({ holiday_billable: false, base_amount: 0 });
  expect(JSON.stringify(await analytics(ctx))).toContain('21000');

  // removing the mark makes it an ordinary working day again
  const id = (await holidays(ctx)).body.data.holidays[0].id;
  expect((await authed(request(app).delete(`/api/v1/calendars/projects/${ctx.id}/holidays/${id}`), ctx.token)).status).toBe(200);
  raw = await engine(ctx);
  expect(raw.working_days).toBe(22);
  expect(total(raw)).toBe(22000);
});

test('an hourly rate: a billable holiday bills the assigned person a day, logged hours are not billed twice', async () => {
  const ctx = await seed({ rate_type: 'hourly', rate: 100, currency: 'INR' });
  const person = await createUser({ role: 'employee' });
  const member = await createOrgMembership(person.id, ctx.org.id, { role: 'employee' });
  await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: ctx.id, org_membership_id: member.id, billable_hours_per_day: 8, created_by: ctx.adminUser.id } });
  await mark(ctx, { date: '2026-09-15' }).expect(201);

  expect(total(await engine(ctx))).toBe(0);
  await setProject(ctx, { public_holidays_billable: false }).expect(200);
  expect(total(await engine(ctx))).toBe(0);

  await setProject(ctx, { public_holidays_billable: true }).expect(200);
  let raw = await engine(ctx);
  expect(raw.public_holidays).toMatchObject({ billable: true, days: 1, billed_hours: 8 });
  expect(total(raw)).toBe(800);

  await prisma.timesheetEntry.create({ data: { org_id: ctx.org.id, org_membership_id: member.id, account_id: ctx.id, date: new Date('2026-09-15'), hours: 5, billable: true, status: 'approved' } });
  raw = await engine(ctx);
  expect(raw.public_holidays.billed_hours).toBe(0);
  expect(total(raw)).toBe(500);
});

test('only an admin marks a holiday, and only on a project of the company', async () => {
  const ctx = await seed({ rate_type: 'monthly', rate: 22000, currency: 'INR' });
  const person = await createUser({ role: 'employee' });
  await createOrgMembership(person.id, ctx.org.id, { role: 'employee' });
  const employee = (await loginAs(person)).access_token;
  expect((await authed(request(app).post(`/api/v1/calendars/projects/${ctx.id}/holidays`), employee).send({ date: '2026-09-15' })).status).toBe(403);
  expect((await authed(request(app).post(`/api/v1/calendars/projects/${ctx.org.id}/holidays`), ctx.token).send({ date: '2026-09-15' })).status).toBe(404);
  expect((await mark(ctx, { date: '15-09-2026' })).status).toBe(422);
});

test('billing days: calendar days spread a monthly rate over every day of the month, project holidays still stay out', async () => {
  const ctx = await seed({ rate_type: 'monthly', rate: 30000, currency: 'INR' });
  let raw = await engine(ctx);
  expect(raw.working_days).toBe(22);
  expect((await setProject(ctx, { billing_day_basis: 'calendar' })).body.data.billing_day_basis).toBe('calendar');
  raw = await engine(ctx);
  expect(raw.working_days).toBe(30);
  expect(total(raw)).toBe(30000);
  expect(raw.days.find((d) => d.date === '2026-09-12')).toMatchObject({ base_amount: 1000 }); // a Saturday

  expect((await mark(ctx, { date: '2026-09-15', label: 'Client day off' })).status).toBe(201);
  raw = await engine(ctx);
  expect(raw.working_days).toBe(29);

  expect((await setProject(ctx, { billing_day_basis: 'working' })).body.data.billing_day_basis).toBe('working');
  expect((await engine(ctx)).working_days).toBe(21);
  expect((await setProject(ctx, { billing_day_basis: 'weekly' })).status).toBe(422);
});
