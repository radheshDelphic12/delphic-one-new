// The benchmark hours of a month can be changed while generating its invoice: overtime on a monthly rate is rate / benchmark, the value
// is kept for that project and month (Billing & Sales shows the same amount) and other months keep the project's own.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');

jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

// August 2026: 21 working days, so 21 x 8 = 168 hours.
const AUG = { period_month: 8, period_year: 2026 };

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  const membership = await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const res = await authed(request(app).post('/api/v1/calendars/projects'), adminToken).send({ name: 'Acme Support', service_category: 'managed_services', client_account_id: client.id });
  const patch = await authed(request(app).patch(`/api/v1/billing/projects/${res.body.data.id}`), adminToken).send({ agreement_start_date: '2026-01-01', agreement_end_date: null, billing: { rate_type: 'monthly', rate: 160000, currency: 'INR' } });
  expect(patch.status).toBe(200);
  await prisma.account.update({ where: { id: patch.body.data.id }, data: { overtime_billable: true, overtime_multiplier: 1, benchmark_hours: 160 } });
  await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: membership.id, account_id: patch.body.data.id, date: new Date('2026-08-03'), hours: 8, overtime_hours: 8, billable: true, status: 'approved' } });
  return { org, adminToken, project: patch.body.data };
}

const preview = (ctx, query = {}) => authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: ctx.project.id, ...AUG, ...query });
const make = (ctx, body = {}) => authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: ctx.project.id, ...AUG, ...body });
const billed = async (ctx) => (await authed(request(app).get('/api/v1/analytics/billing'), ctx.adminToken).query(AUG)).body.data.projects[0].amount;

test('a benchmark chosen on the invoice changes the overtime of that month only, and is kept for it', async () => {
  const ctx = await seed();
  const before = (await preview(ctx)).body.data;
  expect(before.amount).toBe(168000);
  expect(before.benchmark).toMatchObject({ hours: 160, project_hours: 160, suggested_hours: 168, locked: false });

  // trying a value out does not save it
  expect((await preview(ctx, { benchmark_hours: 168 })).body.data.amount).toBe(167619.05);
  expect(await billed(ctx)).toBe(168000);

  const made = await make(ctx, { benchmark_hours: 168 });
  expect(made.status).toBe(201);
  expect(made.body.data.amount).toBe(167619.05);
  expect(await billed(ctx)).toBe(167619.05);
  expect((await preview(ctx)).body.data.benchmark.hours).toBe(168);
  expect(await prisma.projectMonthBenchmark.count()).toBe(1);

  // going back to the project's own value removes the month's setting
  expect((await make(ctx, { benchmark_hours: 160 })).body.data.amount).toBe(168000);
  expect(await prisma.projectMonthBenchmark.count()).toBe(0);
});

test('an invoice already made can be recalculated with other benchmark hours; a sent one needs a reason', async () => {
  const ctx = await seed();
  const id = (await make(ctx)).body.data.id;
  const edit = (body) => authed(request(app).patch(`/api/v1/billing/invoices/${id}`), ctx.adminToken).send(body);

  const draft = await edit({ benchmark_hours: 168 });
  expect(draft.status).toBe(200);
  expect(draft.body.data.amount).toBe(167619.05);
  expect(await billed(ctx)).toBe(167619.05);

  await prisma.clientInvoice.update({ where: { id }, data: { status: 'sent' } });
  expect((await edit({ benchmark_hours: 176 })).status).toBeGreaterThanOrEqual(400);
  const sent = await edit({ benchmark_hours: 200, reason: 'Agreed with client' });
  expect(sent.status).toBe(200);
  expect(sent.body.data.amount).toBe(166400);
});
