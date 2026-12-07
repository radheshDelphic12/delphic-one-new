// Finance > Vendor invoices: list by the date on the invoice (start and end), across billing months.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

test('invoices and purchases can be listed by invoice date from / to; the billing month is ignored then', async () => {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const admin = await createUser({ role: 'admin' });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const token = (await loginAs(admin)).access_token;
  const vendor = await prisma.account.create({ data: { type: 'vendor', name: 'V One', stage: 'active', owner_id: admin.id, org_id: org.id } });
  const project = await prisma.account.create({ data: { type: 'client', name: 'P One', stage: 'active', owner_id: admin.id, org_id: org.id, is_project: true, project_name: 'P One' } });
  const inv = (n, date, month) => prisma.projectVendorInvoice.create({ data: { org_id: org.id, account_id: project.id, vendor_account_id: vendor.id, period_month: month, period_year: 2026, invoice_number: n, invoice_date: date ? new Date(date) : null, amount: 1000, created_by: admin.id } });
  await inv('V-1', '2026-09-28', 9);
  await inv('V-2', '2026-10-05', 9); // billing month September, dated in October
  await inv('V-3', '2026-10-20', 10);
  await inv('V-4', '2026-11-02', 10);
  await inv('V-5', null, 10); // no invoice date yet
  await prisma.vendorPurchase.create({ data: { org_id: org.id, vendor_account_id: vendor.id, bill_number: 'B-1', bill_date: new Date('2026-10-10'), period_month: 10, period_year: 2026, amount: 500, created_by: admin.id } });
  await prisma.vendorPurchase.create({ data: { org_id: org.id, vendor_account_id: vendor.id, bill_number: 'B-2', bill_date: new Date('2026-12-01'), period_month: 12, period_year: 2026, amount: 700, created_by: admin.id } });

  const list = async (path, q) => (await authed(request(app).get(`/api/v1/billing/${path}`), token).query(q)).body.data.map((r) => r.invoice_number || r.bill_number).sort();
  expect(await list('vendor-invoices', { period_month: 10, period_year: 2026 })).toEqual(['V-3', 'V-4', 'V-5']); // by billing month, as before
  expect(await list('vendor-invoices', { invoice_from: '2026-10-01', invoice_to: '2026-10-31' })).toEqual(['V-2', 'V-3']); // by date
  expect(await list('vendor-invoices', { invoice_from: '2026-10-20' })).toEqual(['V-3', 'V-4']); // only a start
  expect(await list('vendor-invoices', { invoice_to: '2026-09-30' })).toEqual(['V-1']); // only an end
  expect(await list('vendor-invoices', { period_month: 9, period_year: 2026, invoice_from: '2026-11-01', invoice_to: '2026-11-30' })).toEqual(['V-4']); // the dates win over the month
  expect(await list('vendor-purchases', { invoice_from: '2026-10-01', invoice_to: '2026-11-30' })).toEqual(['B-1']);
  expect((await authed(request(app).get('/api/v1/billing/vendor-invoices'), token).query({ invoice_from: '01-10-2026' })).status).toBe(422);
});
