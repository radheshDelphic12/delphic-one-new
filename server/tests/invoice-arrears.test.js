// Days of an earlier month that nobody invoiced can be billed on a later month's invoice; they then count as invoiced in their own
// month, cannot be billed twice, and the invoice tracker shows invoiced / pending days per project and month.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');
jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

// Both fully in the past. Aug 2026 has 21 working days, Sep 2026 has 22.
const AUG = { period_month: 8, period_year: 2026 };
const SEP = { period_month: 9, period_year: 2026 };

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const res = await authed(request(app).post('/api/v1/calendars/projects'), adminToken).send({ name: 'Acme Support', service_category: 'managed_services', client_account_id: client.id });
  const patch = await authed(request(app).patch(`/api/v1/billing/projects/${res.body.data.id}`), adminToken).send({ agreement_start_date: '2026-08-01', agreement_end_date: null, billing: { rate_type: 'monthly', rate: 21000, currency: 'INR' } });
  expect(patch.status).toBe(200);
  return { org, adminToken, project: patch.body.data };
}

const make = (ctx, period, body) => authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: ctx.project.id, ...period, ...body });
const preview = (ctx, period, query = {}) => authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: ctx.project.id, ...period, ...query });
const tracker = async (ctx) => (await authed(request(app).get('/api/v1/analytics/invoice-coverage'), ctx.adminToken).query({ ...SEP, months: 2 })).body.data;

test('pending days of an earlier month are added to a later invoice and count in their own month', async () => {
  const ctx = await seed();
  await make(ctx, AUG, { billable_from: '2026-08-01', billable_to: '2026-08-15', invoice_number: 'A-1' }).expect(201);

  const before = await tracker(ctx);
  expect(before.projects[0].cells[0]).toMatchObject({ billable_days: 21, invoiced_days: 10, uninvoiced_days: 11, uninvoiced_ranges: [{ from: '2026-08-17', to: '2026-08-31', days: 11 }], uninvoiced_amount: 11000 });
  expect(before.projects[0].cells[1]).toMatchObject({ billable_days: 22, invoiced_days: 0, uninvoiced_days: 22 });
  expect(before.totals).toMatchObject({ uninvoiced_days: 33, pending_projects: 1 });

  const seen = await preview(ctx, SEP, { arrears: '2026-08-17:2026-08-31' });
  expect(seen.status).toBe(200);
  expect(seen.body.data).toMatchObject({ amount: 32000, arrears: [{ from: '2026-08-17', to: '2026-08-31', amount: 11000 }] });

  const made = await make(ctx, SEP, { invoice_number: 'S-1', arrears: [{ from: '2026-08-17', to: '2026-08-31' }] });
  expect(made.status).toBe(201);
  expect(made.body.data).toMatchObject({ amount: 32000, arrears: [{ period_month: 8, period_year: 2026, amount: 11000 }] });
  expect(made.body.data.print_rows).toHaveLength(2);

  const after = await tracker(ctx);
  expect(after.totals.uninvoiced_days).toBe(0);
  expect(after.projects[0].cells[0]).toMatchObject({ invoiced_days: 21 });
  const aug = (await authed(request(app).get('/api/v1/analytics/billing'), ctx.adminToken).query(AUG)).body.data.projects[0].invoice;
  expect(aug).toMatchObject({ partial: false, number: 'A-1, S-1', amount: 21000 });
  const sep = (await authed(request(app).get('/api/v1/analytics/billing'), ctx.adminToken).query(SEP)).body.data.projects[0].invoice;
  expect(sep).toMatchObject({ number: 'S-1', amount: 21000 });

  // the same days cannot be billed again
  expect((await make(ctx, AUG, { billable_from: '2026-08-17', billable_to: '2026-08-31' })).status).toBe(409);
  // generating the draft again without saying anything keeps its earlier days
  const again = await make(ctx, SEP, {});
  expect(again.body.data.amount).toBe(32000);

  // cancelling it frees them
  await authed(request(app).post(`/api/v1/billing/invoices/${made.body.data.id}/cancel`), ctx.adminToken).send({ reason: 'Wrong amount' }).expect(200);
  expect((await tracker(ctx)).totals.uninvoiced_days).toBe(33);
});

test('earlier days must be from before the billing month and not already invoiced', async () => {
  const ctx = await seed();
  await make(ctx, AUG, { invoice_number: 'A-1' }).expect(201);
  expect((await make(ctx, SEP, { arrears: [{ from: '2026-09-01', to: '2026-09-05' }] })).status).toBe(422);
  expect((await make(ctx, SEP, { arrears: [{ from: '2026-08-03', to: '2026-08-07' }] })).status).toBe(409);
});
