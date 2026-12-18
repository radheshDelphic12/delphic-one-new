// Finance — contract-based billing, invoices (editable number, the right
// project / client / currency, calculation details), vendor invoices,
// per-record locks (billing, salary per employee, expense, vendor) and
// Financials built from locked records only. Spec:
// docs/features/FINANCE-LIVE-ANALYTICS-INVOICES-LOCKING.md
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

// August 2026: 21 Mon–Fri working days, fully in the past.
const AUG = { period_month: 8, period_year: 2026 };
// Mon-Fri 3-14 Aug (10 working days) and every August weekday (21).
const WORK_10 = ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07', '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14'];
const WORK_21 = [...WORK_10, '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28', '2026-08-31'];

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const it = await prisma.department.create({ data: { name: 'IT', org_id: org.id } });
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const vendor = await prisma.account.create({ data: { type: 'vendor', name: unique('ABC Vendor '), stage: 'active', owner_id: adminUser.id, org_id: org.id } });
  const miicare = await prisma.account.create({ data: { type: 'client', name: 'Miicare', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const acme = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  await authed(request(app).put('/api/v1/billing/exchange-rates'), adminToken).send({ rates: [{ currency: 'USD', rate_to_inr: 83 }] });
  return { org, it, adminUser, adminToken, vendor, miicare, acme };
}

// A project for `client` with its billing; `accountName` reproduces a project
// row whose own name is some other client's (the invoice-mapping bug).
async function project(ctx, { name, client, rate, rate_type = 'monthly', currency = 'INR', start = '2026-01-01', end = null, accountName = null }) {
  const res = await authed(request(app).post('/api/v1/calendars/projects'), ctx.adminToken).send({ name, service_category: 'managed_services', client_account_id: client.id });
  expect(res.status).toBe(201);
  const patch = await authed(request(app).patch(`/api/v1/billing/projects/${res.body.data.id}`), ctx.adminToken).send({
    agreement_start_date: start,
    agreement_end_date: end,
    billing: { rate_type, rate, currency },
  });
  expect(patch.status).toBe(200);
  if (accountName) await prisma.account.update({ where: { id: res.body.data.id }, data: { name: accountName, project_name: name } });
  return patch.body.data;
}

async function employee(ctx, name, ctc = null) {
  const user = await createUser({ role: 'employee', name });
  await prisma.user.update({ where: { id: user.id }, data: { department_id: ctx.it.id } });
  const membership = await createOrgMembership(user.id, ctx.org.id, { role: 'employee', department_id: ctx.it.id, joined_at: new Date('2026-01-01') });
  if (ctc) await prisma.salaryStructure.create({ data: { org_id: ctx.org.id, org_membership_id: membership.id, effective_from: new Date('2026-01-01'), ctc, components: { basic: ctc }, created_by: ctx.adminUser.id } });
  return membership;
}

async function hours(ctx, membershipId, accountId, dates, h = 8) {
  await prisma.timesheetEntry.createMany({
    data: dates.map((d) => ({ org_id: ctx.org.id, org_membership_id: membershipId, account_id: accountId, date: new Date(d), hours: h, billable: true, status: 'approved', approved_by: ctx.adminUser.id, approved_at: new Date() })),
  });
}

const lock = (ctx, body) => authed(request(app).post('/api/v1/calculations/lock'), ctx.adminToken).send({ ...AUG, ...body });

describe('Client invoices — contract amount, right project / client / currency', () => {
  test('a monthly USD project ending mid-month invoices rate × contract working days / working days, under its own name and client, with an editable number', async () => {
    const ctx = await seed();
    // MetaFlow-style: the agreement ends on Fri 14 Aug = 10 of August's 21 working days.
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 4200, currency: 'USD', end: '2026-08-14', accountName: 'Ment Tech Labs' });
    // Hours logged don't scale a monthly contract.
    const dev = await employee(ctx, 'Diksha');
    await hours(ctx, dev.id, p.id, ['2026-08-03'], 2);

    const preview = await authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: p.id, ...AUG });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({
      project: { id: p.id, name: 'Miicare Platform', client_name: 'Miicare' },
      currency: 'USD',
      amount: 2000,
      suggested_number: 'INV-2026-001',
      details: { billing_type: 'monthly', rate: 4200, working_days: 21, contract_working_days: 10, period_from: '2026-08-01', period_to: '2026-08-14', amount: 2000 },
    });

    const created = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG, invoice_number: 'MII/2026/07', invoice_date: '2026-09-01' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ invoice_number: 'MII/2026/07', invoice_date: '2026-09-01', currency: 'USD', amount: 2000, project: { name: 'Miicare Platform', client_name: 'Miicare' } });

    // The same invoice as a PDF in the tax-invoice layout; reading it changes nothing.
    const pdf = await authed(request(app).get(`/api/v1/billing/invoices/${created.body.data.id}/pdf`), ctx.adminToken).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.headers['content-disposition']).toContain('MII-2026-07.pdf');
    expect(pdf.body.slice(0, 4).toString()).toBe('%PDF');

    const list = await authed(request(app).get('/api/v1/billing/invoices'), ctx.adminToken).query(AUG);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ invoice_number: 'MII/2026/07', currency: 'USD', project: { name: 'Miicare Platform', client_name: 'Miicare' }, details: { contract_working_days: 10 } });
    expect(JSON.stringify(list.body.data[0].project)).not.toContain('Ment Tech Labs');
  });

  test('two projects in INR and USD each keep their own currency and number; a number can\'t be reused', async () => {
    const ctx = await seed();
    const inr = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 210000 });
    const usd = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });
    const a = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: inr.id, ...AUG });
    const b = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: usd.id, ...AUG });
    expect(a.body.data).toMatchObject({ invoice_number: 'INV-2026-001', currency: 'INR', amount: 210000, project: { name: 'Acme Support', client_name: 'Acme Ltd' } });
    expect(b.body.data).toMatchObject({ invoice_number: 'INV-2026-002', currency: 'USD', amount: 5000, project: { name: 'Miicare Platform', client_name: 'Miicare' } });

    // Re-generating a draft keeps its number; another invoice can't take it.
    const again = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: usd.id, ...AUG });
    expect(again.body.data.invoice_number).toBe('INV-2026-002');
    const clash = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: inr.id, ...AUG, invoice_number: 'INV-2026-002' });
    expect(clash.status).toBe(409);
  });

  test('an invoice can be raised in another currency through the exchange rates; a currency with no rate is refused', async () => {
    const ctx = await seed();
    const inr = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 210000 });
    const usd = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });

    // INR project invoiced in USD (83 INR / USD): 210000 / 83.
    const preview = await authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: inr.id, ...AUG, currency: 'USD' });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toMatchObject({ currency: 'USD', amount: 2530.12, details: { currency: 'USD', conversion: { from_currency: 'INR', from_amount: 210000 } } });
    const a = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: inr.id, ...AUG, currency: 'USD' });
    expect(a.status).toBe(201);
    expect(a.body.data).toMatchObject({ currency: 'USD', amount: 2530.12 });

    // USD project invoiced in INR: 5000 x 83.
    const b = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: usd.id, ...AUG, currency: 'INR' });
    expect(b.body.data).toMatchObject({ currency: 'INR', amount: 415000 });

    // No EUR rate set -> clear error, nothing written.
    const eur = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: usd.id, ...AUG, currency: 'EUR' });
    expect(eur.status).toBe(422);
    expect(eur.body.message || eur.body.error?.message || JSON.stringify(eur.body)).toMatch(/exchange rate/i);
  });

  test('a draft invoice can be edited (number, date, notes, currency); a sent one cannot', async () => {
    const ctx = await seed();
    const usd = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });
    const other = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    const inv = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: usd.id, ...AUG })).body.data;
    const second = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: other.id, ...AUG })).body.data;

    const edit = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ invoice_number: 'MII/2026/99', invoice_date: '2026-09-05', notes: 'PO 123' });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ id: inv.id, invoice_number: 'MII/2026/99', invoice_date: '2026-09-05', notes: 'PO 123', currency: 'USD', amount: 5000 });

    // Number already used by another invoice.
    const clash = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ invoice_number: second.invoice_number });
    expect(clash.status).toBe(409);

    // Changing currency re-expresses the amount.
    const inInr = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ currency: 'INR' });
    expect(inInr.status).toBe(200);
    expect(inInr.body.data).toMatchObject({ id: inv.id, invoice_number: 'MII/2026/99', currency: 'INR', amount: 415000 });

    // Admin can override the calculated amount; it is recorded.
    const over = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ amount: 400000, reason: 'Agreed discount' });
    expect(over.status).toBe(200);
    expect(over.body.data).toMatchObject({ amount: 400000, details: { amount: 400000 }, line_items: { manual_override: { original_amount: 415000, amount: 400000 } } });

    // A sent invoice can still be corrected by an admin, but only with a reason (and every edit is audited).
    expect((await authed(request(app).post(`/api/v1/billing/invoices/${inv.id}/status`), ctx.adminToken).send({ status: 'sent' })).status).toBe(200);
    const noReason = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ notes: 'late fix' });
    expect(noReason.status).toBe(422);
    const withReason = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ notes: 'late fix', reason: 'Client PO changed' });
    expect(withReason.status).toBe(200);
    expect(withReason.body.data).toMatchObject({ status: 'sent', notes: 'late fix' });
    // ...but its currency can't be re-derived once sent.
    expect((await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ currency: 'USD', reason: 'try' })).status).toBe(409);
    const audits = await prisma.auditLog.findMany({ where: { entity_id: inv.id, action: 'client_invoice_edit' } });
    expect(audits.length).toBeGreaterThanOrEqual(3);

    // Only admins edit.
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    const empToken = (await loginAs(emp)).access_token;
    expect((await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), empToken).send({ notes: 'x', reason: 'x' })).status).toBeGreaterThanOrEqual(401);
  });

  test('an hourly project invoices approved billable hours × rate and says so', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Hourly', client: ctx.acme, rate: 1500, rate_type: 'hourly' });
    const dev = await employee(ctx, 'Yash');
    await hours(ctx, dev.id, p.id, ['2026-08-03', '2026-08-04', '2026-08-05']);
    const res = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ amount: 36000, currency: 'INR', details: { billing_type: 'hourly', rate: 1500, billable_hours: 24, amount: 36000 } });
  });
});

describe('Per-record locks and the Locked section', () => {
  test('billing locks per project; the locked record keeps its INR figure and shows its invoice', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });
    const other = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    expect((await lock(ctx, { kind: 'billing', scope_key: p.id })).status).toBe(200);
    await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG, invoice_number: 'INV-MII-1' });

    const locked = await authed(request(app).get('/api/v1/calculations/locked'), ctx.adminToken).query({ period_year: 2026 });
    expect(locked.status).toBe(200);
    expect(locked.body.data).toHaveLength(1);
    expect(locked.body.data[0]).toMatchObject({ kind: 'billing', scope_key: p.id, amount: 5000, currency: 'USD', amount_inr: 415000, invoice: { invoice_number: 'INV-MII-1', currency: 'USD' }, summary: { project: { name: 'Miicare Platform' }, inr_at_lock: true } });

    // The other project is still live: Financials (locked) leaves it out.
    const fin = await authed(request(app).get('/api/v1/calculations/financials/records'), ctx.adminToken).query({ period_year: 2026, from_month: 8, to_month: 8 });
    expect(fin.body.data.totals.revenue).toBe(415000);
    const unlocked = await authed(request(app).get('/api/v1/calculations/financials/records'), ctx.adminToken).query({ period_year: 2026, from_month: 8, to_month: 8, state: 'unlocked' });
    expect(unlocked.body.data.totals.revenue).toBe(100000);
    expect(unlocked.body.data.counts.unlocked.billing).toBe(1);
    const all = await authed(request(app).get('/api/v1/calculations/financials/records'), ctx.adminToken).query({ period_year: 2026, from_month: 8, to_month: 8, state: 'all' });
    expect(all.body.data.totals.revenue).toBe(515000);
    expect(other.id).toBeTruthy();
  });

  test('salary locks employee by employee; payroll pays the locked figure and Financials counts only the locked one', async () => {
    const ctx = await seed();
    const diksha = await employee(ctx, 'Diksha', 42000);
    const ravi = await employee(ctx, 'Ravi', 30000);

    await markMonthPresent(ctx.org.id, diksha.id, 2026, 8);
    const res = await lock(ctx, { kind: 'salary_employee', scope_key: diksha.id });
    expect(res.status).toBe(200);
    const lockedNet = res.body.data.locked_amount;

    const live = await authed(request(app).get('/api/v1/analytics/salary-attendance'), ctx.adminToken).query(AUG);
    const byName = Object.fromEntries(live.body.data.lines.map((l) => [l.name, l]));
    expect(byName.Diksha).toMatchObject({ source: 'locked', lock: { status: 'locked', version: 1 } });
    expect(byName.Ravi).toMatchObject({ source: 'live', lock: { status: 'draft' } });

    // A later salary change doesn't move Diksha's locked pay.
    await prisma.salaryStructure.create({ data: { org_id: ctx.org.id, org_membership_id: diksha.id, effective_from: new Date('2026-08-01'), ctc: 99000, components: { basic: 99000 }, created_by: ctx.adminUser.id } });
    const run = await prisma.payrollRun.create({ data: { org_id: ctx.org.id, ...AUG } });
    const payroll = require('../src/modules/payroll/payroll.service');
    await payroll.processRun(ctx.org.id, run.id, ctx.adminUser.id);
    const slip = await prisma.payslip.findFirst({ where: { payroll_run_id: run.id, org_membership_id: diksha.id } });
    expect(Number(slip.net)).toBe(lockedNet);
    expect(slip.breakdown.calculation_version).toBe(1);

    const fin = await authed(request(app).get('/api/v1/calculations/financials/records'), ctx.adminToken).query({ period_year: 2026, from_month: 8, to_month: 8 });
    expect(fin.body.data.totals.salaries).toBe(lockedNet);
    expect(fin.body.data.counts.locked.salary).toBe(1);
    expect(ravi.id).toBeTruthy();
  });

  test('an approved expense locks on its own; a pending one can\'t', async () => {
    const ctx = await seed();
    const emp = await employee(ctx, 'Asha');
    const location = await prisma.location.create({ data: { org_id: ctx.org.id, name: 'Indore Office' } });
    const claim = await prisma.expenseClaim.create({ data: { org_id: ctx.org.id, org_membership_id: emp.id, location_id: location.id, category: 'Travel', expense_date: new Date('2026-08-10'), amount: 100, currency: 'USD', status: 'approved' } });
    const pending = await prisma.expenseClaim.create({ data: { org_id: ctx.org.id, org_membership_id: emp.id, location_id: location.id, category: 'Food', expense_date: new Date('2026-08-11'), amount: 500, currency: 'INR', status: 'pending' } });

    const records = await authed(request(app).get('/api/v1/analytics/expense-records'), ctx.adminToken).query(AUG);
    expect(records.body.data.records).toHaveLength(1); // only approved / reimbursed claims are expenses
    expect(records.body.data.records[0]).toMatchObject({ scope_key: `claim:${claim.id}`, amount: 100, currency: 'USD', amount_inr: 8300, lock: { status: 'draft' } });

    expect((await lock(ctx, { kind: 'expense', scope_key: `claim:${claim.id}` })).status).toBe(200);
    const refused = await lock(ctx, { kind: 'expense', scope_key: `claim:${pending.id}` });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toMatch(/approved or reimbursed/);

    const after = await authed(request(app).get('/api/v1/analytics/expense-records'), ctx.adminToken).query(AUG);
    expect(after.body.data.records[0].lock).toMatchObject({ status: 'locked', version: 1 });
    const locked = await authed(request(app).get('/api/v1/calculations/locked'), ctx.adminToken).query({ period_year: 2026, kind: 'expense' });
    expect(locked.body.data[0]).toMatchObject({ kind: 'expense', amount: 100, currency: 'USD', amount_inr: 8300, summary: { record: { category: 'Travel', person: 'Asha' } } });
    const fin = await authed(request(app).get('/api/v1/calculations/financials/records'), ctx.adminToken).query({ period_year: 2026, from_month: 8, to_month: 8 });
    expect(fin.body.data.totals.expenses).toBe(8300);
  });

  test('a vendor invoices and locks per vendor with its client, project, rate, currency and calculation', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);

    const preview = await authed(request(app).get('/api/v1/billing/vendor-invoices/preview'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG });
    expect(preview.status).toBe(200);
    // 2100 USD/month × 10 of 21 working days (the agreement ends 14 Aug).
    expect(preview.body.data.projects).toEqual([expect.objectContaining({ project: expect.objectContaining({ name: 'Miicare Platform', client_name: 'Miicare' }), currency: 'USD', amount: 1000, amount_inr: 83000 })]);
    expect(preview.body.data.projects[0].contractors[0]).toMatchObject({ contractor: 'Vendor Dev', monthly_vendor_rate: 2100, working_days: 21, contract_working_days: 10, amount: 1000 });

    const gen = await authed(request(app).post('/api/v1/billing/vendor-invoices/generate'), ctx.adminToken).send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'ABC-0815' });
    expect(gen.status).toBe(201);
    expect(gen.body.data[0]).toMatchObject({ invoice_number: 'ABC-0815', currency: 'USD', amount: 1000, generated: true, project: { name: 'Miicare Platform' } });

    const vpdf = await authed(request(app).get('/api/v1/billing/vendor-invoices/pdf'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG }).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(vpdf.status).toBe(200);
    expect(vpdf.headers['content-disposition']).toContain('ABC-0815.pdf');
    expect(vpdf.body.slice(0, 4).toString()).toBe('%PDF');
    expect((await authed(request(app).get('/api/v1/billing/vendor-invoices/pdf'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id })).status).toBe(422);

    expect((await lock(ctx, { kind: 'vendor_bill', scope_key: ctx.vendor.id })).status).toBe(200);
    const locked = await authed(request(app).get('/api/v1/calculations/locked'), ctx.adminToken).query({ period_year: 2026, kind: 'vendor_bill' });
    expect(locked.body.data[0]).toMatchObject({ kind: 'vendor_bill', amount_inr: 83000, summary: { vendor: { id: ctx.vendor.id }, lines: [expect.objectContaining({ contractor: 'Vendor Dev', currency: 'USD', amount: 1000, amount_inr: 83000, project: expect.objectContaining({ client_name: 'Miicare' }) })] }, vendor_invoices: [expect.objectContaining({ invoice_number: 'ABC-0815' })] });
    // Locking it creates the pending vendor payment, in INR.
    const payment = await prisma.vendorPayment.findFirst({ where: { org_id: ctx.org.id, vendor_account_id: ctx.vendor.id, ...AUG } });
    expect(Number(payment.amount)).toBe(83000);
  });

  test('an admin adds + / - adjustments to a vendor on Live Analytics: total, invoice, lock and payment follow; removing goes back', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const body = { vendor_account_id: ctx.vendor.id, account_id: p.id, ...AUG };
    const live = () => authed(request(app).get('/api/v1/analytics/vendor-payments'), ctx.adminToken).query(AUG);
    const post = (extra) => authed(request(app).post('/api/v1/billing/vendor-adjustments'), ctx.adminToken).send({ ...body, ...extra });

    expect((await live()).body.data.vendors[0]).toMatchObject({ amount_inr: 83000 });

    // A reason is required, zero is refused, and the project must be one of the vendor's.
    expect((await post({ amount: 400 })).status).toBe(422);
    expect((await post({ amount: 0, reason: 'Nothing' })).status).toBe(422);
    expect((await post({ amount: 400, reason: 'Wrong project', account_id: ctx.miicare.id })).status).toBe(404);

    const plus = await post({ amount: 400, reason: 'Extra weekend support agreed with the vendor' });
    expect(plus.status).toBe(201);
    const minus = await post({ amount: -150, reason: 'Advance already paid' });
    expect(minus.status).toBe(201);

    // The list: both lines, the vendor's projects and the net per currency.
    const list = (await authed(request(app).get('/api/v1/billing/vendor-adjustments'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG })).body.data;
    expect(list.items.map((i) => i.amount)).toEqual([400, -150]);
    expect(list.totals).toEqual({ USD: 250 });
    expect(list.projects[0]).toMatchObject({ currency: 'USD', project: expect.objectContaining({ id: p.id }) });

    // 1000 calculated + 250 net = 1250 USD = 103,750 INR everywhere the vendor amount is read.
    const after = (await live()).body.data;
    expect(after.lines[0].amount).toBe(1000);
    expect(after.vendors[0]).toMatchObject({ amount_inr: 103750, adjustment_inr: 20750, by_currency: { USD: 1250 } });
    expect(after.totals.amount_inr).toBe(103750);

    // The vendor invoice carries the adjustments on the project's row.
    const preview = await authed(request(app).get('/api/v1/billing/vendor-invoices/preview'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG });
    expect(preview.body.data.projects[0]).toMatchObject({ amount: 1250, amount_inr: 103750, adjustments: [{ amount: 400 }, { amount: -150 }] });
    const gen = await authed(request(app).post('/api/v1/billing/vendor-invoices/generate'), ctx.adminToken).send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'ABC-0815' });
    expect(gen.body.data[0]).toMatchObject({ amount: 1250 });
    const vpdf = await authed(request(app).get('/api/v1/billing/vendor-invoices/pdf'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG }).buffer(true).parse((res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(vpdf.status).toBe(200);

    // Locking uses it for the lock and the pending vendor payment.
    expect((await lock(ctx, { kind: 'vendor_bill', scope_key: ctx.vendor.id })).status).toBe(200);
    const payment = await prisma.vendorPayment.findFirst({ where: { org_id: ctx.org.id, vendor_account_id: ctx.vendor.id, ...AUG } });
    expect(Number(payment.amount)).toBe(103750);

    // Changing it on a locked vendor flags the lock for review instead of rewriting it.
    expect((await authed(request(app).delete(`/api/v1/billing/vendor-adjustments/${minus.body.data.id}`), ctx.adminToken)).status).toBe(200);
    const locked = await authed(request(app).get('/api/v1/calculations/locked'), ctx.adminToken).query({ period_year: 2026, kind: 'vendor_bill' });
    expect(locked.body.data[0].status).toBe('change_detected');

    expect((await authed(request(app).delete(`/api/v1/billing/vendor-adjustments/${plus.body.data.id}`), ctx.adminToken)).status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { org_id: ctx.org.id, entity_type: 'vendor_adjustment' } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['vendor_adjustment_add', 'vendor_adjustment_remove']));
    expect(await prisma.vendorAdjustment.count({ where: { org_id: ctx.org.id } })).toBe(0);
  });

  test('a vendor invoice amount can be typed when generating, and stays on update', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);

    const gen = await authed(request(app).post('/api/v1/billing/vendor-invoices/generate'), ctx.adminToken).send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'ABC-0815', amounts: [{ project_id: p.id, currency: 'USD', amount: 1250 }] });
    expect(gen.status).toBe(201);
    expect(gen.body.data[0]).toMatchObject({ amount: 1250, currency: 'USD' });
    expect(gen.body.data[0].details).toMatchObject({ amount_inr: 103750, manual_override: { original_amount: 1000 } });

    // The update drawer starts from the typed amount and still shows the calculation.
    const preview = await authed(request(app).get('/api/v1/billing/vendor-invoices/preview'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG });
    expect(preview.body.data.projects[0]).toMatchObject({ amount: 1250, calculated_amount: 1000 });
  });

  test('a generated vendor invoice can be edited: number, date, notes, amount, currency (audited)', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const gen = await authed(request(app).post('/api/v1/billing/vendor-invoices/generate'), ctx.adminToken).send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'ABC-0815' });
    const row = gen.body.data[0];

    const edit = await authed(request(app).patch(`/api/v1/billing/vendor-invoices/${row.id}`), ctx.adminToken).send({ invoice_number: 'ABC-0816', invoice_date: '2026-09-03', notes: 'Corrected', amount: 1100 });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ invoice_number: 'ABC-0816', amount: 1100, currency: 'USD', notes: 'Corrected' });
    expect(edit.body.data.invoice_date).toMatch(/^2026-09-03/);
    expect(edit.body.data.details).toMatchObject({ amount_inr: 91300, exchange_rate: 83, manual_override: { original_amount: 1000 } });

    // Currency can be corrected too; the INR figure follows (INR rate is 1).
    const inInr = await authed(request(app).patch(`/api/v1/billing/vendor-invoices/${row.id}`), ctx.adminToken).send({ currency: 'INR', amount: 90000 });
    expect(inInr.body.data).toMatchObject({ currency: 'INR', amount: 90000, details: { amount_inr: 90000, manual_override: { original_amount: 1000, original_currency: 'USD' } } });

    const audits = await prisma.auditLog.findMany({ where: { entity_id: row.id, action: 'vendor_invoice_edit' } });
    expect(audits).toHaveLength(2);
  });
});

describe('Vendor payout and client billing follow approved timesheet hours; admin can tweak', () => {
  async function contractorOn(ctx, p) {
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    return contractor;
  }
  const vendorPreview = (ctx) => authed(request(app).get('/api/v1/billing/vendor-invoices/preview'), ctx.adminToken).query({ vendor_account_id: ctx.vendor.id, ...AUG });

  test('vendor payout = rate x approved days / working days (20 of 21), not the fixed contract days; admin can switch a project back to the contract basis', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });
    const contractor = await contractorOn(ctx, p);
    await hours(ctx, contractor.id, p.id, WORK_21.slice(0, 20)); // 20 of 21 working days approved

    const preview = await vendorPreview(ctx);
    expect(preview.status).toBe(200);
    expect(preview.body.data.projects[0]).toMatchObject({ currency: 'USD', amount: 2000 });
    expect(preview.body.data.projects[0].contractors[0]).toMatchObject({ payout_basis: 'approved_hours', payable_days: 20, contract_working_days: 21, amount: 2000 });

    // A half day (4h of an 8h day) counts for half a day; a day without approved hours counts for nothing.
    await prisma.timesheetEntry.deleteMany({ where: { org_membership_id: contractor.id, date: new Date('2026-08-31') } });
    await prisma.timesheetEntry.deleteMany({ where: { org_membership_id: contractor.id, date: new Date('2026-08-28') } });
    await hours(ctx, contractor.id, p.id, ['2026-08-28'], 4);
    expect((await vendorPreview(ctx)).body.data.projects[0].contractors[0]).toMatchObject({ payable_days: 19.5, amount: 1950 });

    // The retainer basis ignores hours (the previous behaviour), configurable per project by an admin.
    const patch = await authed(request(app).patch(`/api/v1/billing/projects/${p.id}`), ctx.adminToken).send({ vendor_payout_basis: 'contract' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.vendor_payout_basis).toBe('contract');
    expect((await vendorPreview(ctx)).body.data.projects[0].contractors[0]).toMatchObject({ payout_basis: 'contract', amount: 2100 });
  });

  test('a monthly client rate can bill by approved days instead of the retainer; the default stays the contract', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 210000 });
    const dev = await employee(ctx, 'Asha');
    await hours(ctx, dev.id, p.id, WORK_21.slice(0, 20));
    const preview = () => authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: p.id, ...AUG });

    expect((await preview()).body.data).toMatchObject({ amount: 210000, details: { billing_basis: 'contract' } });
    const patch = await authed(request(app).patch(`/api/v1/billing/projects/${p.id}`), ctx.adminToken).send({ client_billing_basis: 'approved_hours', billable_day_hours: 8 });
    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({ client_billing_basis: 'approved_hours', billable_day_hours: 8 });
    expect((await preview()).body.data).toMatchObject({ amount: 200000, details: { billing_basis: 'approved_hours', payable_days: 20 } });
  });

  test('an admin adds a + or - adjustment (reason required); it moves the final amount, is audited, and flags a locked month', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 210000 });
    const post = (body) => authed(request(app).post('/api/v1/billing/adjustments'), ctx.adminToken).send({ account_id: p.id, ...AUG, ...body });

    expect((await post({ amount: 5000 })).status).toBe(422); // reason is mandatory
    expect((await post({ amount: 0, reason: 'nothing' })).status).toBe(422);
    const plus = await post({ amount: 5000, reason: 'Extra weekend support' });
    expect(plus.status).toBe(201);
    const minus = await post({ amount: -2000, reason: 'SLA credit' });
    expect(minus.status).toBe(201);

    const list = await authed(request(app).get('/api/v1/billing/adjustments'), ctx.adminToken).query({ account_id: p.id, ...AUG });
    expect(list.body.data).toMatchObject({ total: 3000, items: [expect.objectContaining({ amount: 5000, reason: 'Extra weekend support' }), expect.objectContaining({ amount: -2000 })] });

    // Approved hours stay the source; the invoice shows the base and the tweak separately.
    const preview = await authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: p.id, ...AUG });
    expect(preview.body.data).toMatchObject({ amount: 213000, details: { base_amount: 210000, adjustment_amount: 3000, adjustments: [{ amount: 5000 }, { amount: -2000 }] } });
    const inv = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG });
    expect(inv.body.data).toMatchObject({ amount: 213000 });

    // Locking keeps the figure; a later tweak flags the locked month for review.
    expect((await lock(ctx, { kind: 'billing', scope_key: p.id })).status).toBe(200);
    expect((await post({ amount: 1000, reason: 'Late correction' })).status).toBe(201);
    const calc = await prisma.financialCalculation.findFirst({ where: { org_id: ctx.org.id, kind: 'billing', scope_key: p.id, ...AUG } });
    expect(calc.status).toBe('change_detected');

    // Removing one is audited too; only admins can adjust.
    expect((await authed(request(app).delete(`/api/v1/billing/adjustments/${plus.body.data.id}`), ctx.adminToken)).status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { org_id: ctx.org.id, entity_type: 'billing_adjustment' } });
    expect(audits.map((a) => a.action).sort()).toEqual(['billing_adjustment_add', 'billing_adjustment_add', 'billing_adjustment_add', 'billing_adjustment_remove']);
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).post('/api/v1/billing/adjustments'), (await loginAs(emp)).access_token).send({ account_id: p.id, ...AUG, amount: 1, reason: 'sneaky' })).status).toBeGreaterThanOrEqual(401);
  });
});

describe('Contract charges (GST, TDS, other) on client invoices', () => {
  const addCharge = (ctx, projectId, body) => authed(request(app).post(`/api/v1/billing/projects/${projectId}/charges`), ctx.adminToken).send(body);
  const preview = (ctx, projectId, extra = {}) => authed(request(app).get('/api/v1/billing/invoices/preview'), ctx.adminToken).query({ account_id: projectId, ...AUG, ...extra });

  test('percent and fixed charges, added or deducted, are worked out on the final approved amount (after the admin adjustment)', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 210000 });
    // Final approved amount = 210000 contract + 5000 admin adjustment = 215000.
    expect((await authed(request(app).post('/api/v1/billing/adjustments'), ctx.adminToken).send({ account_id: p.id, ...AUG, amount: 5000, reason: 'Extra weekend support' })).status).toBe(201);

    // Validation: a name, a positive value, and a percentage cannot exceed 100.
    expect((await addCharge(ctx, p.id, { label: '', mode: 'percent', value: 18, effect: 'add' })).status).toBe(422);
    expect((await addCharge(ctx, p.id, { label: 'GST', mode: 'percent', value: 150, effect: 'add' })).status).toBe(422);
    expect((await addCharge(ctx, p.id, { label: 'GST', mode: 'fixed', value: 0, effect: 'add' })).status).toBe(422);

    const gst = await addCharge(ctx, p.id, { label: 'GST', mode: 'percent', value: 18, effect: 'add' });
    const tds = await addCharge(ctx, p.id, { label: 'TDS', mode: 'percent', value: 10, effect: 'deduct' });
    const fee = await addCharge(ctx, p.id, { label: 'Handling fee', mode: 'fixed', value: 500, effect: 'add' });
    expect([gst.status, tds.status, fee.status]).toEqual([201, 201, 201]);

    const list = await authed(request(app).get(`/api/v1/billing/projects/${p.id}/charges`), ctx.adminToken);
    expect(list.body.data.map((c) => c.label)).toEqual(['GST', 'TDS', 'Handling fee']);

    // 215000 + 38700 (GST) - 21500 (TDS) + 500 (fee) = 232700.
    const pre = await preview(ctx, p.id);
    expect(pre.body.data).toMatchObject({ amount: 215000, total_amount: 232700, details: { subtotal: 215000, total_amount: 232700 } });
    expect(pre.body.data.details.charges.map((c) => [c.label, c.amount])).toEqual([['GST', 38700], ['TDS', -21500], ['Handling fee', 500]]);

    // The invoice keeps the approved amount as `amount` and the payable total beside it.
    const inv = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG });
    expect(inv.status).toBe(201);
    expect(inv.body.data).toMatchObject({ amount: 215000, total_amount: 232700 });
    expect(inv.body.data.details.charges).toHaveLength(3);
  });

  test('a charge can be edited and deleted one by one; a generated draft keeps its lines until it is refreshed', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    const gst = (await addCharge(ctx, p.id, { label: 'GST', mode: 'percent', value: 18, effect: 'add' })).body.data;
    const tds = (await addCharge(ctx, p.id, { label: 'TDS', mode: 'percent', value: 10, effect: 'deduct' })).body.data;
    const inv = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG })).body.data;
    expect(inv.total_amount).toBe(108000); // 100000 + 18000 - 10000

    // Edit GST to 12%, delete TDS.
    const edit = await authed(request(app).patch(`/api/v1/billing/charges/${gst.id}`), ctx.adminToken).send({ value: 12 });
    expect(edit.status).toBe(200);
    expect(edit.body.data).toMatchObject({ label: 'GST', value: 12 });
    expect((await authed(request(app).patch(`/api/v1/billing/charges/${gst.id}`), ctx.adminToken).send({ value: 250 })).status).toBe(422);
    expect((await authed(request(app).delete(`/api/v1/billing/charges/${tds.id}`), ctx.adminToken)).status).toBe(200);

    // The draft already generated is unchanged until it is refreshed ...
    const same = await authed(request(app).get(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken);
    expect(same.body.data.total_amount).toBe(108000);
    // ... then the new set applies: 100000 + 12000.
    const refreshed = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG });
    expect(refreshed.body.data).toMatchObject({ id: inv.id, amount: 100000, total_amount: 112000 });
    expect(refreshed.body.data.details.charges.map((c) => c.label)).toEqual(['GST']);

    // Audited, and admin only.
    const audits = await prisma.auditLog.findMany({ where: { org_id: ctx.org.id, entity_type: 'contract_charge' } });
    expect(audits.map((a) => a.action).sort()).toEqual(['contract_charge_add', 'contract_charge_add', 'contract_charge_edit', 'contract_charge_remove']);
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).post(`/api/v1/billing/projects/${p.id}/charges`), (await loginAs(emp)).access_token).send({ label: 'GST', mode: 'percent', value: 18, effect: 'add' })).status).toBeGreaterThanOrEqual(401);
  });

  test('another invoice currency converts fixed charges; an admin amount override recomputes the percentages', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 83000 }); // INR project; USD rate is 83
    await addCharge(ctx, p.id, { label: 'GST', mode: 'percent', value: 18, effect: 'add' });
    await addCharge(ctx, p.id, { label: 'Handling fee', mode: 'fixed', value: 830, effect: 'add' }); // 830 INR

    // In USD: subtotal 83000 / 83 = 1000; GST 180; the 830 INR fee becomes 10 USD.
    const usd = await preview(ctx, p.id, { currency: 'USD' });
    expect(usd.body.data).toMatchObject({ currency: 'USD', amount: 1000, total_amount: 1190 });
    expect(usd.body.data.details.charges.map((c) => [c.label, c.amount])).toEqual([['GST', 180], ['Handling fee', 10]]);

    // Admin overrides the draft amount: the percentage re-works on the new amount, the fixed fee stays.
    const inv = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p.id, ...AUG })).body.data;
    expect(inv.total_amount).toBe(83000 + 14940 + 830);
    const over = await authed(request(app).patch(`/api/v1/billing/invoices/${inv.id}`), ctx.adminToken).send({ amount: 50000, reason: 'Agreed discount' });
    expect(over.status).toBe(200);
    expect(over.body.data).toMatchObject({ amount: 50000, total_amount: 50000 + 9000 + 830 });
  });
});

describe('Admin can delete invoices at any status (reason required once sent / paid)', () => {
  test('client invoice: a draft goes with no reason; a sent one needs a reason; both are audited; only admins delete', async () => {
    const ctx = await seed();
    const p1 = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    const p2 = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD' });
    const draft = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p1.id, ...AUG })).body.data;
    const sent = (await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p2.id, ...AUG })).body.data;
    expect((await authed(request(app).post(`/api/v1/billing/invoices/${sent.id}/status`), ctx.adminToken).send({ status: 'sent' })).status).toBe(200);

    expect((await authed(request(app).delete(`/api/v1/billing/invoices/${draft.id}`), ctx.adminToken)).status).toBe(200);
    expect((await authed(request(app).get(`/api/v1/billing/invoices/${draft.id}`), ctx.adminToken)).status).toBe(404);

    // Sent: refused without a reason, and for non-admins; allowed with one.
    expect((await authed(request(app).delete(`/api/v1/billing/invoices/${sent.id}`), ctx.adminToken)).status).toBe(422);
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).delete(`/api/v1/billing/invoices/${sent.id}`), (await loginAs(emp)).access_token).send({ reason: 'sneaky' })).status).toBeGreaterThanOrEqual(401);
    const gone = await authed(request(app).delete(`/api/v1/billing/invoices/${sent.id}`), ctx.adminToken).send({ reason: 'Raised against the wrong client' });
    expect(gone.status).toBe(200);
    expect((await authed(request(app).get(`/api/v1/billing/invoices/${sent.id}`), ctx.adminToken)).status).toBe(404);

    const audits = await prisma.auditLog.findMany({ where: { org_id: ctx.org.id, action: 'client_invoice_delete' } });
    expect(audits).toHaveLength(2);
    expect(audits.find((a) => a.entity_id === sent.id)).toMatchObject({ reason: 'Raised against the wrong client' });
    expect(audits.find((a) => a.entity_id === sent.id).snapshot).toMatchObject({ status: 'sent', invoice_number: sent.invoice_number });
    // The month can be invoiced again once the old one is gone.
    expect((await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: p2.id, ...AUG })).status).toBe(201);
  });

  test('cancel: needs a reason, leaves the list and the totals, shows in the Cancelled list with month and contract, and the month can be invoiced again', async () => {
    const ctx = await seed();
    const p1 = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    const api = (m, url) => authed(request(app)[m](`/api/v1/billing${url}`), ctx.adminToken);
    const inv = (await api('post', '/invoices').send({ client_account_id: p1.id, ...AUG })).body.data;
    expect((await api('post', `/invoices/${inv.id}/status`).send({ status: 'sent' })).status).toBe(200);

    // a reason is always required
    expect((await api('post', `/invoices/${inv.id}/cancel`).send({})).status).toBe(422);
    expect((await api('post', `/invoices/${inv.id}/cancel`).send({ reason: 'ab' })).status).toBe(422);
    // only admins
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).post(`/api/v1/billing/invoices/${inv.id}/cancel`), (await loginAs(emp)).access_token).send({ reason: 'sneaky one' })).status).toBeGreaterThanOrEqual(401);

    const done = await api('post', `/invoices/${inv.id}/cancel`).send({ reason: 'Wrong contract picked' });
    expect(done.status).toBe(200);
    // gone from the list, but listed as cancelled with the original number, month, contract, who and why
    const list = await api('get', `/invoices?period_month=${AUG.period_month}&period_year=${AUG.period_year}`);
    expect(list.body.data.map((r) => r.id)).not.toContain(inv.id);
    const cancelled = (await api('get', `/invoices-cancelled?period_month=${AUG.period_month}&period_year=${AUG.period_year}`)).body.data;
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ id: inv.id, invoice_number: inv.invoice_number, period_month: AUG.period_month, period_year: AUG.period_year, cancel_reason: 'Wrong contract picked', status_when_cancelled: 'sent' });
    expect(cancelled[0].contracts).toContain('Acme Support');
    expect(cancelled[0].cancelled_by_name).toBeTruthy();
    // another month's list does not show it
    expect((await api('get', '/invoices-cancelled?period_month=1&period_year=2020')).body.data).toHaveLength(0);
    // the same month and contract can be invoiced again
    const again = await api('post', '/invoices').send({ client_account_id: p1.id, ...AUG });
    expect(again.status).toBe(201);
    expect(again.body.data.id).not.toBe(inv.id);
    const audit = await prisma.auditLog.findFirst({ where: { org_id: ctx.org.id, action: 'client_invoice_cancel', entity_id: inv.id } });
    expect(audit).toMatchObject({ reason: 'Wrong contract picked' });
  });

  test('cancel is refused while the invoice has payments', async () => {
    const ctx = await seed();
    const p1 = await project(ctx, { name: 'Acme Support', client: ctx.acme, rate: 100000 });
    const api = (m, url) => authed(request(app)[m](`/api/v1/billing${url}`), ctx.adminToken);
    const inv = (await api('post', '/invoices').send({ client_account_id: p1.id, ...AUG })).body.data;
    await api('post', `/invoices/${inv.id}/status`).send({ status: 'sent' });
    const paid = await api('post', `/invoices/${inv.id}/payments`).send({ amount: 1000, paid_on: '2026-09-05' });
    expect(paid.status).toBeLessThan(300);
    const res = await api('post', `/invoices/${inv.id}/cancel`).send({ reason: 'Client changed plan' });
    expect(res.status).toBe(409);
    expect((await api('get', `/invoices/${inv.id}`)).status).toBe(200); // still there
  });

  test('vendor invoice: due date, next follow-up and follow-up notes work like a client invoice, and survive a regenerate', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const generate = (extra = {}) => api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'VND-1', ...extra });
    const first = (await generate({ due_date: '2026-09-10' })).body.data[0];
    const listed = async () => (await api('get', '/vendor-invoices').query(AUG)).body.data.find((r) => r.id === first.id || r.invoice_number === 'VND-1');

    // due date given at generation; unpaid and past its due date = overdue (the deadline is long gone)
    let row = await listed();
    expect(row).toMatchObject({ due_date: '2026-09-10', overdue: true, followup_count: 0, followup_due: false });
    expect(row.days_overdue).toBeGreaterThan(0);

    // change the due date, add a follow-up that sets the next follow-up date, read the log
    expect((await api('patch', `/vendor-invoices/${row.id}/collection`).send({ due_date: '2099-01-01' })).status).toBe(200);
    expect((await api('patch', `/vendor-invoices/${row.id}/collection`).send({})).status).toBe(422); // nothing to change
    expect((await api('post', `/vendor-invoices/${row.id}/followups`).send({ note: '' })).status).toBe(422); // a note is needed
    const chase = await api('post', `/vendor-invoices/${row.id}/followups`).send({ note: 'Vendor asked for 10 more days', next_followup_date: '2020-01-02' });
    expect(chase.status).toBe(201);
    const log = (await api('get', `/vendor-invoices/${row.id}/followups`)).body.data;
    expect(log.followups).toHaveLength(1);
    expect(log.terms).toMatchObject({ due_date: '2099-01-01', next_followup_date: '2020-01-02' });
    row = await listed();
    expect(row).toMatchObject({ due_date: '2099-01-01', overdue: false, followup_count: 1, last_followup_note: 'Vendor asked for 10 more days', followup_due: true });

    // only an admin of the same company can touch it
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).patch(`/api/v1/billing/vendor-invoices/${row.id}/collection`), (await loginAs(emp)).access_token).send({ due_date: '2030-01-01' })).status).toBeGreaterThanOrEqual(401);
    expect((await api('get', '/vendor-invoices/00000000-0000-4000-8000-000000000000/followups')).status).toBe(404);

    // generating the month again replaces the invoice but keeps its due date, next follow-up and notes
    await generate();
    row = await listed();
    expect(row).toMatchObject({ due_date: '2099-01-01', next_followup_date: '2020-01-02', followup_count: 1 });
  });

  test('paying a vendor invoice pays its net payable (GST added, TDS taken off) even when a month lock made the vendor payment first without them', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 100000, currency: 'INR', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 21000, vendor_rate_currency: 'INR', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const row = (await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'GT-1' })).body.data[0];
    const base = Number(row.amount);
    expect((await api('patch', `/vendor-invoices/${row.id}/tracking`).send({ gst_amount: 1800, tds_amount: 200 })).status).toBe(200);
    const net = base + 1800 - 200;
    // the vendor payment a month lock leaves behind holds only the plain amount
    const plain = await prisma.vendorPayment.create({ data: { org_id: ctx.org.id, vendor_name: 'ABC Vendor', vendor_type: 'contractor', vendor_account_id: ctx.vendor.id, amount: base, currency: 'INR', ...AUG, created_by: ctx.adminUser.id } });
    expect((await api('get', `/vendor-invoices/${row.id}/payment`)).body.data).toMatchObject({ amount: net, pending_amount: net, currency: 'INR' });
    const paid = await api('post', `/vendor-invoices/${row.id}/payment`).send({ bank_charges: '0', other_deductions: '0' });
    expect(paid.status).toBe(200);
    expect(paid.body.data.payment).toMatchObject({ amount: net, status: 'paid' });
    expect(Number((await prisma.vendorPayment.findUnique({ where: { id: plain.id } })).amount)).toBe(net);
  });

  test('Finance > Vendor Payments lists and pays the vendor invoices\' net payable (GST added, TDS taken off), not the plain amount a month lock left', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 100000, currency: 'INR', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev 2' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 21000, vendor_rate_currency: 'INR', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const row = (await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'GT-2' })).body.data[0];
    const base = Number(row.amount);
    expect((await api('patch', `/vendor-invoices/${row.id}/tracking`).send({ gst_amount: 1800, tds_amount: 200 })).status).toBe(200);
    const net = base + 1800 - 200;
    const plain = await prisma.vendorPayment.create({ data: { org_id: ctx.org.id, vendor_name: 'ABC Vendor', vendor_type: 'contractor', vendor_account_id: ctx.vendor.id, amount: base, currency: 'INR', status: 'approved', ...AUG, created_by: ctx.adminUser.id } });
    const exp = (m, url) => authed(request(app)[m]('/api/v1/expenses' + url), ctx.adminToken);
    const listed = (await exp('get', '/vendor-payments')).body.data.find((r) => r.id === plain.id);
    expect(Number(listed.amount)).toBe(net);
    expect(Number(listed.pending_amount)).toBe(net);
    const paid = await exp('post', `/vendor-payments/${plain.id}/pay`).send({ bank_charges: '0', other_deductions: '0' });
    expect(paid.status).toBe(200);
    expect(Number(paid.body.data.amount)).toBe(net);
    expect(paid.body.data.status).toBe('paid');
  });

  test('payment tracker: a contractor client invoice and vendor invoice side by side, with both due dates and the paid / unpaid state of each', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const tracker = async (extra = {}) => (await api('get', '/payment-tracker').query({ ...AUG, ...extra })).body.data;

    // nothing invoiced yet: the contractor is listed, both sides say "no invoice"
    let d = await tracker();
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ resource: 'Vendor Dev', vendor: { id: ctx.vendor.id }, client: { state: 'no_invoice' }, vendor_invoice: { state: 'no_invoice' } });
    expect(d.summary).toMatchObject({ resources: 1, client_paid_vendor_pending: 0 });
    expect(d.vendors.map((v) => v.id)).toEqual([ctx.vendor.id]);
    expect(d.clients).toHaveLength(1);

    // both invoices sent, each with its own due date
    const inv = (await api('post', '/invoices').send({ client_account_id: p.id, ...AUG })).body.data;
    await api('post', `/invoices/${inv.id}/status`).send({ status: 'sent' });
    await api('patch', `/invoices/${inv.id}/collection`).send({ due_date: '2026-09-15' });
    await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'VND-7', due_date: '2026-09-25' });
    d = await tracker();
    expect(d.rows[0].client).toMatchObject({ state: 'unpaid', due_date: '2026-09-15', overdue: true });
    expect(d.rows[0].vendor_invoice).toMatchObject({ state: 'unpaid', invoice_number: 'VND-7', due_date: '2026-09-25', overdue: true });
    expect(d.summary.client_invoices).toMatchObject({ total: 1, not_received: 1, overdue: 1 });
    expect(d.summary.vendor_invoices).toMatchObject({ total: 1, unpaid: 1, overdue: 1 });

    // the client pays in full, the vendor is not paid yet: the row to watch
    expect((await api('post', `/invoices/${inv.id}/payments`).send({ amount: Number(inv.total_amount ?? inv.amount), paid_on: '2026-09-05' })).status).toBeLessThan(300);
    d = await tracker();
    expect(d.rows[0].client.state).toBe('paid');
    expect(d.summary.client_paid_vendor_pending).toBe(1);
    expect((await tracker({ status: 'client_paid_vendor_pending' })).rows).toHaveLength(1);
    expect((await tracker({ status: 'client_pending' })).rows).toHaveLength(0);
    expect((await tracker({ status: 'vendor_pending' })).rows).toHaveLength(1);

    // then the vendor is paid too
    await prisma.vendorPayment.create({ data: { org_id: ctx.org.id, vendor_name: 'Vendor', vendor_type: 'contractor', vendor_account_id: ctx.vendor.id, amount: 100, currency: 'USD', period_month: AUG.period_month, period_year: AUG.period_year, status: 'paid', created_by: ctx.adminUser.id, paid_at: new Date() } });
    d = await tracker();
    expect(d.rows[0].vendor_invoice.state).toBe('paid');
    expect(d.summary.client_paid_vendor_pending).toBe(0);
    expect((await tracker({ status: 'vendor_pending' })).rows).toHaveLength(0);

    // client and vendor filters, and another month is empty
    expect((await tracker({ client_name: 'Nobody Ltd' })).rows).toHaveLength(0);
    expect((await tracker({ vendor_account_id: ctx.vendor.id })).rows).toHaveLength(1);
    expect((await tracker({ period_month: 1, period_year: 2020 })).rows).toHaveLength(0);
    // admins only
    const emp = await createUser({ role: 'employee' });
    await createOrgMembership(emp.id, ctx.org.id, { role: 'employee' });
    expect((await authed(request(app).get('/api/v1/billing/payment-tracker'), (await loginAs(emp)).access_token).query(AUG)).status).toBeGreaterThanOrEqual(401);
  });

  test('payment tracker: one vendor resource can be marked paid on its own, and unmarked; only a vendor resource of the company, and only by an admin', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const tracker = async () => (await api('get', '/payment-tracker').query(AUG)).body.data;
    const body = { org_membership_id: contractor.id, project_id: p.id, ...AUG };
    const mark = (extra = {}) => authed(request(app).put('/api/v1/billing/payment-tracker/resource-payment'), ctx.adminToken).send({ ...body, ...extra });

    let d = await tracker();
    expect(d.rows[0]).toMatchObject({ org_membership_id: contractor.id, vendor_paid: false, vendor_resource: { paid: false, source: null } });
    expect((await tracker()).summary.resources_paid).toBe(0);

    const done = await mark({ paid_on: '2026-09-12', note: 'UTR 123' });
    expect(done.status).toBe(200);
    d = await tracker();
    expect(d.rows[0].vendor_resource).toMatchObject({ paid: true, source: 'marked', paid_on: '2026-09-12', note: 'UTR 123' });
    expect(d.summary.resources_paid).toBe(1);
    // a paid resource leaves the "vendor not paid" view
    expect((await api('get', '/payment-tracker').query({ ...AUG, status: 'vendor_pending' })).body.data.rows).toHaveLength(0);
    // marking again only changes the date and note
    expect((await mark({ paid_on: '2026-09-14', note: 'UTR 124' })).status).toBe(200);
    expect((await tracker()).rows[0].vendor_resource).toMatchObject({ paid_on: '2026-09-14', note: 'UTR 124' });
    expect(await prisma.vendorResourcePayment.count()).toBe(1);

    const undo = () => authed(request(app).delete('/api/v1/billing/payment-tracker/resource-payment'), ctx.adminToken).query(body);
    expect((await undo()).status).toBe(200);
    expect((await undo()).status).toBe(404); // nothing left to remove
    expect((await tracker()).rows[0].vendor_resource.paid).toBe(false);

    // somebody who is not a vendor resource, and an employee login
    const other = await createUser({ role: 'employee', name: 'Plain Employee' });
    const plain = await createOrgMembership(other.id, ctx.org.id, { role: 'employee' });
    expect((await mark({ org_membership_id: plain.id })).status).toBe(404);
    expect((await authed(request(app).put('/api/v1/billing/payment-tracker/resource-payment'), (await loginAs(other)).access_token).send(body)).status).toBeGreaterThanOrEqual(401);
  });

  test('vendor invoice: the payment is recorded from Vendor Invoices (finds or creates the vendor payment of the month, pays it once)', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'VND-9' });
    const listed = async () => (await api('get', '/vendor-invoices').query(AUG)).body.data.find((r) => r.invoice_number === 'VND-9');
    const inv = await listed();
    expect(inv.paid).toBe(false);
    expect(inv).toHaveProperty('invoice_date');

    const preview = (await api('get', `/vendor-invoices/${inv.id}/payment`)).body.data;
    expect(preview).toMatchObject({ currency: inv.currency, status: null });
    expect(preview.amount).toBeCloseTo(inv.net_payable, 2);
    expect(preview.invoices.map((x) => x.id)).toEqual([inv.id]);

    const paid = await api('post', `/vendor-invoices/${inv.id}/payment`).send({ exchange_rate: '83' });
    expect(paid.status).toBe(200);
    expect(paid.body.data.payment.status).toBe('paid');
    expect((await listed()).paid).toBe(true);
    const vp = await prisma.vendorPayment.findFirst({ where: { vendor_account_id: ctx.vendor.id, ...AUG } });
    expect(vp).toMatchObject({ status: 'paid' });
    // a second time: already paid
    expect((await api('post', `/vendor-invoices/${inv.id}/payment`).send({ exchange_rate: '83' })).status).toBe(409);
    expect((await api('get', '/vendor-invoices/00000000-0000-4000-8000-000000000000/payment')).status).toBe(404);
  });

  test('vendor invoice: part payment from Vendor Invoices leaves the rest pending, the next payment clears it', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'VND-P' });
    const listed = async () => (await api('get', '/vendor-invoices').query(AUG)).body.data.find((r) => r.invoice_number === 'VND-P');
    const inv = await listed();
    const total = inv.net_payable;
    const half = (Math.round(total * 50) / 100).toFixed(2);

    const part = await api('post', `/vendor-invoices/${inv.id}/payment`).send({ amount: half, exchange_rate: '83' });
    expect(part.status).toBe(200);
    expect(part.body.data.payment).toMatchObject({ status: 'approved', payment_status: 'partly_paid' });
    const after = await listed();
    expect(after).toMatchObject({ paid: false, payment_status: 'partly_paid' });
    expect(after.month_paid_amount).toBeCloseTo(Number(half), 2);
    expect(after.month_pending_amount).toBeCloseTo(total - Number(half), 2);
    const preview = (await api('get', `/vendor-invoices/${inv.id}/payment`)).body.data;
    expect(preview.pending_amount).toBeCloseTo(total - Number(half), 2);

    expect((await api('post', `/vendor-invoices/${inv.id}/payment`).send({ amount: String(total), exchange_rate: '83' })).status).toBe(422);
    const rest = await api('post', `/vendor-invoices/${inv.id}/payment`).send({ exchange_rate: '83' });
    expect(rest.status).toBe(200);
    expect(rest.body.data.payment.status).toBe('paid');
    expect(await listed()).toMatchObject({ paid: true, payment_status: 'paid' });
  });

  test('payment tracker: a range from a start month to an end month lists each month with its own rows; a backwards or too long range is refused', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    const get = (q) => api('get', '/payment-tracker').query(q);
    const one = (await get(AUG)).body.data;
    expect(one).toMatchObject({ months: 1 });
    const next = AUG.period_month === 12 ? { to_month: 1, to_year: AUG.period_year + 1 } : { to_month: AUG.period_month + 1, to_year: AUG.period_year };
    const two = (await get({ ...AUG, ...next })).body.data;
    expect(two.months).toBe(2);
    expect(two.rows.filter((r) => r.period_month === AUG.period_month)).toHaveLength(one.rows.length);
    expect(new Set(two.rows.map((r) => r.key)).size).toBe(two.rows.length);
    expect(two.rows[0]).toHaveProperty('period');
    expect((await get({ ...AUG, to_month: AUG.period_month, to_year: AUG.period_year - 1 })).status).toBe(422);
    expect((await get({ ...AUG, to_month: AUG.period_month, to_year: AUG.period_year + 3 })).status).toBe(422);
  });

  test('credit notes: numbered per financial year, lower what is pending on a client invoice (paid once covered) and a vendor invoice; cancel re-opens', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    await prisma.creditNote.deleteMany({});
    const inv = (await api('post', '/invoices').send({ client_account_id: p.id, ...AUG })).body.data;
    await api('post', `/invoices/${inv.id}/status`).send({ status: 'sent' });
    const due = Number(inv.total_amount ?? inv.amount);
    const getInv = async () => (await api('get', '/invoices')).body.data.find((r) => r.id === inv.id);
    const cn = (body) => api('post', '/credit-notes').send({ party_type: 'client', account_id: p.id, issue_date: '2026-09-02', reason: 'Two days not billable', ...body });

    const first = await cn({ invoice_id: inv.id, amount: 100 });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ number: 'CN/2026-27/0001', amount: 100, status: 'issued', invoice: { id: inv.id } });
    let row = await getInv();
    expect(Number(row.credited_amount)).toBe(100);
    expect(Number(row.pending_amount)).toBeCloseTo(due - 100, 2);
    // more than is open is refused; the rest closes the invoice
    expect((await cn({ invoice_id: inv.id, amount: due })).status).toBe(422);
    const second = await cn({ invoice_id: inv.id, amount: due - 100 });
    expect(second.body.data.number).toBe('CN/2026-27/0002');
    row = await getInv();
    expect(row.status).toBe('paid');
    // cancelling one re-opens the invoice
    expect((await api('post', `/credit-notes/${second.body.data.id}/cancel`).send({ reason: 'Raised by mistake' })).status).toBe(200);
    expect((await getInv()).status).toBe('sent');
    expect((await api('post', `/credit-notes/${second.body.data.id}/cancel`).send({ reason: 'again' })).status).toBe(409);

    // a vendor credit note lowers the vendor invoice's net payable
    await api('post', '/vendor-invoices/generate').send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'VND-CN' });
    const vinv = (await api('get', '/vendor-invoices').query(AUG)).body.data.find((r) => r.invoice_number === 'VND-CN');
    const before = vinv.net_payable;
    const vcn = await api('post', '/credit-notes').send({ party_type: 'vendor', account_id: ctx.vendor.id, invoice_id: vinv.id, amount: 10, reason: 'Vendor discount' });
    expect(vcn.status).toBe(201);
    const after = (await api('get', '/vendor-invoices').query(AUG)).body.data.find((r) => r.id === vinv.id);
    expect(after.net_payable).toBeCloseTo(before - 10, 2);
    expect(after.credited_amount).toBe(10);
    // list and pdf
    expect((await api('get', '/credit-notes').query({ party_type: 'vendor' })).body.data).toHaveLength(1);
    const pdf = await api('get', `/credit-notes/${first.body.data.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    // the wrong account for an invoice
    expect((await api('post', '/credit-notes').send({ party_type: 'vendor', account_id: ctx.vendor.id, invoice_id: inv.id, amount: 1, reason: 'mismatch' })).status).toBe(404);
  });

  test('credit notes: optional GST and TDS make up the net credit, and an issued note can be edited (a cancelled one cannot)', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Dev One' });
    const member = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: member.id, created_by: ctx.adminUser.id } });
    await hours(ctx, member.id, p.id, WORK_10);
    const api = (m, url) => authed(request(app)[m]('/api/v1/billing' + url), ctx.adminToken);
    await prisma.creditNote.deleteMany({});
    const inv = (await api('post', '/invoices').send({ client_account_id: p.id, ...AUG })).body.data;
    await api('post', `/invoices/${inv.id}/status`).send({ status: 'sent' });
    const due = Number(inv.total_amount ?? inv.amount);
    const getInv = async () => (await api('get', '/invoices')).body.data.find((r) => r.id === inv.id);
    const body = { account_id: p.id, invoice_id: inv.id, issue_date: '2026-09-02', reason: 'Two days not billable' };

    const made = await api('post', '/credit-notes').send({ party_type: 'client', ...body, amount: 100, gst_rate: 18, tds_rate: 10 });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ base_amount: 100, gst_amount: 18, tds_amount: 10, amount: 108 });
    expect(Number((await getInv()).credited_amount)).toBe(108);

    const edit = (changes) => api('put', `/credit-notes/${made.body.data.id}`).send({ ...body, ...changes });
    // the whole invoice: the note's own 108 is open to it again, and it closes the invoice
    const full = await edit({ amount: due });
    expect(full.status).toBe(200);
    expect(full.body.data).toMatchObject({ number: made.body.data.number, amount: due, gst_amount: 0, tds_amount: 0 });
    expect((await getInv()).status).toBe('paid');
    expect((await edit({ amount: due + 1 })).status).toBe(422);
    // lowered again: the invoice it alone covered re-opens
    expect((await edit({ amount: 50 })).status).toBe(200);
    expect((await getInv()).status).toBe('sent');
    // taking the note off the invoice re-opens it too
    await edit({ amount: due });
    expect((await edit({ amount: due, invoice_id: undefined })).body.data.invoice).toBeNull();
    expect((await getInv()).status).toBe('sent');
    // and cancelling the only note on a covered invoice re-opens it
    await edit({ amount: due });
    expect((await getInv()).status).toBe('paid');
    expect((await edit({ amount: 10, issue_date: '2027-04-02' })).status).toBe(422);
    expect((await api('post', `/credit-notes/${made.body.data.id}/cancel`).send({ reason: 'Raised by mistake' })).status).toBe(200);
    expect((await getInv()).status).toBe('sent');
    expect((await edit({ amount: 10 })).status).toBe(409);
  });

  test('vendor invoice: delete is audited with a reason', async () => {
    const ctx = await seed();
    const p = await project(ctx, { name: 'Miicare Platform', client: ctx.miicare, rate: 5000, currency: 'USD', end: '2026-08-14' });
    const user = await createUser({ role: 'employee', name: 'Vendor Dev' });
    const contractor = await prisma.orgMembership.create({ data: { person_id: user.id, org_id: ctx.org.id, role: 'employee', worker_type: 'contractor', vendor_account_id: ctx.vendor.id, vendor_rate: 2100, vendor_rate_currency: 'USD', joined_at: new Date('2026-01-01') } });
    await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: p.id, org_membership_id: contractor.id, created_by: ctx.adminUser.id } });
    await hours(ctx, contractor.id, p.id, WORK_10);
    const row = (await authed(request(app).post('/api/v1/billing/vendor-invoices/generate'), ctx.adminToken).send({ vendor_account_id: ctx.vendor.id, ...AUG, invoice_number: 'ABC-0815' })).body.data[0];

    expect((await authed(request(app).delete(`/api/v1/billing/vendor-invoices/${row.id}`), ctx.adminToken).send({ reason: 'Vendor re-issued the bill' })).status).toBe(200);
    const list = await authed(request(app).get('/api/v1/billing/vendor-invoices'), ctx.adminToken).query(AUG);
    expect(list.body.data).toHaveLength(0);
    const audit = await prisma.auditLog.findFirst({ where: { org_id: ctx.org.id, action: 'vendor_invoice_delete', entity_id: row.id } });
    expect(audit).toMatchObject({ reason: 'Vendor re-issued the bill' });
  });
});

// Salary is calculated from attendance now: a salary can only be locked once every working day of the month is marked.
async function markMonthPresent(orgId, membershipId, year, month) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const data = [];
  for (let d = 1; d <= days; d += 1) {
    const date = new Date(Date.UTC(year, month - 1, d));
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) data.push({ org_id: orgId, org_membership_id: membershipId, date, status: 'present', source: 'manual' });
  }
  await prisma.attendanceRecord.createMany({ data, skipDuplicates: true });
}
