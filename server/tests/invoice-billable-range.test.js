// A client invoice can bill only some days of the month (billable start to end), several invoices of one project and month are allowed while
// their days do not overlap, and Live Analytics shows which billable days no invoice covers yet.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

// August 2026: 21 Mon-Fri working days, fully in the past. At 21000 a month every working day is 1000.
const AUG = { period_month: 8, period_year: 2026 };

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const res = await authed(request(app).post('/api/v1/calendars/projects'), adminToken).send({ name: 'Acme Support', service_category: 'managed_services', client_account_id: client.id });
  expect(res.status).toBe(201);
  const patch = await authed(request(app).patch(`/api/v1/billing/projects/${res.body.data.id}`), adminToken).send({ agreement_start_date: '2026-01-01', agreement_end_date: null, billing: { rate_type: 'monthly', rate: 21000, currency: 'INR' } });
  expect(patch.status).toBe(200);
  return { org, adminToken, project: patch.body.data };
}

const make = (ctx, body) => authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: ctx.project.id, ...AUG, ...body });
const preview = (ctx, query = {}) => authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: ctx.project.id, ...AUG, ...query });
const detail = (ctx) => authed(request(app).get(`/api/v1/analytics/billing/projects/${ctx.project.id}`), ctx.adminToken).query(AUG);

test('two invoices for two halves of the month add up to the month; the same days again refresh, overlapping days and days outside the month are refused', async () => {
  const ctx = await seed();

  // the whole month, as before: nothing changes without a range
  const whole = await preview(ctx);
  expect(whole.status).toBe(200);
  expect(whole.body.data).toMatchObject({ amount: 21000, billable_range: null, conflict: null });

  // 1-15 August = 10 working days (3-7, 10-14)
  const p1 = await preview(ctx, { billable_from: '2026-08-01', billable_to: '2026-08-15' });
  expect(p1.body.data).toMatchObject({ amount: 10000, billable_range: { from: '2026-08-01', to: '2026-08-15' }, details: { period_from: '2026-08-01', period_to: '2026-08-15', billable_from: '2026-08-01', billable_to: '2026-08-15' } });
  const first = await make(ctx, { billable_from: '2026-08-01', billable_to: '2026-08-15', invoice_number: 'A-1' });
  expect(first.status).toBe(201);
  expect(first.body.data).toMatchObject({ amount: 10000, billable_from: '2026-08-01', billable_to: '2026-08-15' });

  // the month so far: half invoiced, the rest listed as still to invoice
  const next = await preview(ctx, { billable_from: '2026-08-16', billable_to: '2026-08-31' });
  expect(next.body.data.coverage.invoiced).toEqual([{ from: '2026-08-01', to: '2026-08-15', number: 'A-1', status: 'draft' }]);
  expect(next.body.data.coverage.uncovered).toEqual([{ from: '2026-08-17', to: '2026-08-31', days: 11 }]);
  expect(next.body.data).toMatchObject({ amount: 11000, existing: null, conflict: null });

  // the same days again refresh that draft (no second invoice); overlapping days and a whole month on top are refused
  expect((await make(ctx, { billable_from: '2026-08-01', billable_to: '2026-08-15', invoice_number: 'A-1' })).status).toBe(201);
  expect(await prisma.clientInvoice.count({ where: { client_account_id: ctx.project.id } })).toBe(1);
  const clash = await make(ctx, { billable_from: '2026-08-10', billable_to: '2026-08-20' });
  expect(clash.status).toBe(409);
  expect(clash.body.message).toMatch(/A-1/);
  expect((await make(ctx, {})).status).toBe(409); // the whole month covers the first half again
  expect((await preview(ctx, { billable_from: '2026-08-10', billable_to: '2026-08-20' })).body.data.conflict).toMatchObject({ number: 'A-1', from: '2026-08-01', to: '2026-08-15' });

  // outside the month, or end before start
  expect((await make(ctx, { billable_from: '2026-07-30', billable_to: '2026-08-05' })).status).toBe(422);
  expect((await make(ctx, { billable_from: '2026-08-20', billable_to: '2026-08-10' })).status).toBe(422);

  // Live Analytics: invoiced for part of the month
  const mid = (await authed(request(app).get('/api/v1/analytics/billing'), ctx.adminToken).query(AUG)).body.data.projects[0].invoice;
  expect(mid).toMatchObject({ generated: true, partial: true, uncovered_days: 11, uncovered_ranges: [{ from: '2026-08-17', to: '2026-08-31', days: 11 }] });
  const days = (await detail(ctx)).body.data;
  expect(days.invoice_coverage).toMatchObject({ uncovered_days: 11 });
  expect(days.days.find((d) => d.date === '2026-08-12')).toMatchObject({ billable: true, invoiced: true, uninvoiced: false });
  expect(days.days.find((d) => d.date === '2026-08-18')).toMatchObject({ billable: true, invoiced: false, uninvoiced: true });
  expect(days.days.find((d) => d.date === '2026-08-22')).toMatchObject({ billable: false, uninvoiced: false }); // a Saturday: nothing to bill

  // the second half completes the month: both invoices count, nothing is left over
  const second = await make(ctx, { billable_from: '2026-08-16', billable_to: '2026-08-31', invoice_number: 'A-2' });
  expect(second.status).toBe(201);
  expect(second.body.data.amount).toBe(11000);
  const done = (await authed(request(app).get('/api/v1/analytics/billing'), ctx.adminToken).query(AUG)).body.data.projects[0].invoice;
  expect(done).toMatchObject({ generated: true, partial: false, uncovered_days: 0, number: 'A-1, A-2', amount: 21000, count: 2 });
  const sum = (await authed(request(app).get('/api/v1/billing/invoices'), ctx.adminToken).query(AUG)).body.data.reduce((s, i) => s + i.amount, 0);
  expect(sum).toBe(21000);
  expect((await detail(ctx)).body.data.invoice_coverage.uncovered_days).toBe(0);
});

test('a project with no invoice shows every past billable day as not invoiced; the month adjustments go on the invoice that reaches the last day', async () => {
  const ctx = await seed();
  expect((await detail(ctx)).body.data.invoice_coverage).toMatchObject({ uncovered_days: 21, invoices: [] });
  const adj = await authed(request(app).post('/api/v1/billing/adjustments'), ctx.adminToken).send({ account_id: ctx.project.id, ...AUG, amount: 500, reason: 'Extra support' });
  expect(adj.status).toBeLessThan(300);
  const early = await preview(ctx, { billable_from: '2026-08-01', billable_to: '2026-08-15' });
  const late = await preview(ctx, { billable_from: '2026-08-16', billable_to: '2026-08-31' });
  expect(early.body.data.amount).toBe(10000);
  expect(late.body.data.amount).toBe(11500);
});
