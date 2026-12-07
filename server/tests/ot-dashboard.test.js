jest.setTimeout(180000);

/** Payroll > OT & hours: normal and overtime hours paid per employee, month and project; payslip figures once the month is processed. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

const url = '/api/v1/payroll/ot-dashboard';
let org;
let admin;
let adminToken;
let staffToken;
let member;
let project;
const day = (s) => new Date(`${s}T00:00:00.000Z`);

beforeEach(async () => {
  await cleanDatabase();
  org = await createOrg({ name: 'Delphic Global' });
  admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  ({ access_token: adminToken } = await loginAs(admin));
  const staff = await createUser({ role: 'employee', withOrg: false });
  member = await createOrgMembership(staff.id, org.id, { role: 'employee' });
  member = await prisma.orgMembership.update({ where: { id: member.id }, data: { pay_basis: 'attendance', joined_at: day('2026-01-01') } });
  ({ access_token: staffToken } = await loginAs(staff));
  project = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Ginnar', project_name: 'Ginnar Portal', stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: member.id, effective_from: day('2026-01-01'), ctc: 198000, components: { basic: 198000 }, created_by: admin.id } });
  for (const date of ['2026-09-01', '2026-09-02']) {
    await prisma.attendanceRecord.create({ data: { org_id: org.id, org_membership_id: member.id, date: day(date), status: 'present' } });
    await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: member.id, date: day(date), account_id: project.id, hours: 8, status: 'approved' } });
  }
  const ticket = (date, hours, account_id, status = 'approved') => prisma.overtimeTicket.create({ data: { org_id: org.id, org_membership_id: member.id, date: day(date), hours, account_id, reason: 'Release', status } });
  await ticket('2026-09-01', 3, project.id);
  await ticket('2026-09-02', 1, null);
  await ticket('2026-09-03', 2, project.id, 'pending');
});

afterAll(async () => { await prisma.$disconnect(); });

const get = (query, token = adminToken) => authed(request(app).get(url), token).query({ from: '2026-09', to: '2026-09', ...query });
const mine = (res) => res.body.data.employees.find((e) => e.org_membership_id === member.id);

describe('OT dashboard', () => {
  test('admin only; the month range is checked', async () => {
    expect((await get({}, staffToken)).status).toBe(403);
    expect((await get({ from: '2026-10', to: '2026-09' })).status).toBe(422);
  });

  test('normal and OT hours per employee and month, split by project; pending OT is not paid', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const person = mine(res);
    expect(person.totals).toMatchObject({ ot_hours: 4, pending_ot_hours: 2 });
    expect(person.totals.normal_hours).toBeGreaterThan(0);
    expect(person.totals.ot_amount).toBeGreaterThan(0);
    expect(person.months).toHaveLength(1);
    expect(person.months[0]).toMatchObject({ key: '2026-09', processed: false, ot_hours: 4 });
    expect(person.projects.map((p) => [p.name, p.normal_hours, p.ot_hours])).toEqual([['Ginnar Portal', 16, 3], ['No project', 0, 1]]);
    expect(Math.round(person.projects[0].ot_amount + person.projects[1].ot_amount)).toBe(Math.round(person.totals.ot_amount));
    expect(res.body.data.projects[0]).toMatchObject({ name: 'Ginnar Portal', ot_hours: 3 });

    const one = await get({ account_id: project.id });
    expect(mine(one).totals).toMatchObject({ normal_hours: 16, ot_hours: 3 });
  });

  test('a processed month shows the payslip figures', async () => {
    const run = await prisma.payrollRun.create({ data: { org_id: org.id, period_month: 9, period_year: 2026, status: 'processed' } });
    await prisma.payslip.create({ data: { org_id: org.id, payroll_run_id: run.id, org_membership_id: member.id, gross: 1, deductions: 0, net: 1, breakdown: { paid_hours: 176, ot_approved_hours: 2, ot_amount: 2250 } } });
    const person = mine(await get());
    expect(person.months[0]).toMatchObject({ processed: true, normal_hours: 176, ot_hours: 2, ot_amount: 2250 });
    // the projects add up to what was paid (3 : 1 of the 2 paid hours)
    expect(person.projects.map((p) => p.ot_hours)).toEqual([1.5, 0.5]);
  });
});
