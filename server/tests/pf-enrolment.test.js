// Provident Fund: a per-employee "enrolled in PF" choice on the salary structure. When enrolled, payroll takes the employee's
// 12% of the earned Basic (PF wage capped at 15,000) from net pay; the employer's 12% is shown on the payslip, not deducted.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { pfContribution } = require('../src/modules/payroll/payroll.service');
const salaryEngine = require('../src/modules/calculations/engines/salary.engine');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const api = (p) => `/api/v1${p}`;
const PERIOD = { period_month: 9, period_year: 2026 };

async function member(org, role, name) {
  const user = await createUser({ role, name });
  const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2026-01-01'), employee_code: `E-${name.slice(0, 3)}` });
  return { user, membership, token: (await loginAs(user)).access_token };
}

describe('PF contribution rule', () => {
  test('not enrolled: nothing; enrolled: 12% of the earned Basic, PF wage capped at 15,000; no Basic line: the CTC', () => {
    expect(pfContribution({ enrolled: false, components: { Basic: 30000 }, ctc: 60000 })).toBeNull();
    expect(pfContribution({ enrolled: true, components: { Basic: 30000, HRA: 30000 }, ctc: 60000 })).toMatchObject({ basis: 'basic', wage: 15000, employee: 1800, employer: 1800 });
    // half the month lost: Basic 10,000 earns 5,000 -> 600
    expect(pfContribution({ enrolled: true, components: { basic: 10000, hra: 10000 }, ctc: 20000, lossOfPay: 10000 })).toMatchObject({ earned_basic: 5000, wage: 5000, employee: 600 });
    expect(pfContribution({ enrolled: true, components: { Allowances: 12000 }, ctc: 12000 })).toMatchObject({ basis: 'ctc', wage: 12000, employee: 1440 });
  });
});

describe('PF enrolment', () => {
  test('the admin ticks PF on the salary structure; the month\'s salary takes the employee share from net pay; unticking removes it', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const a = await member(org, 'employee', 'Alice Employee');

    const created = await authed(request(app).post(api('/payroll/salary-structures')), admin.token)
      .send({ org_membership_id: a.membership.id, effective_from: '2026-01-01', ctc: 60000, components: { Basic: 30000, HRA: 20000, Allowances: 10000 }, pf_enrolled: true });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const list = await authed(request(app).get(api('/payroll/salary-structures')), admin.token);
    expect(list.body.data.find((s) => s.id === id)).toMatchObject({ pf_enrolled: true });

    let line = (await salaryEngine.computeSalary(org.id, PERIOD)).lines.find((l) => l.org_membership_id === a.membership.id);
    const expected = pfContribution({ enrolled: true, components: { Basic: 30000 }, ctc: 60000, lossOfPay: line.deductions }).employee;
    expect(line.pf_employee).toBe(expected);
    expect(line.breakdown.pf).toMatchObject({ enrolled: true, rate: 0.12, ceiling: 15000 });
    expect(line.base_net).toBeCloseTo(line.gross - line.deductions - expected, 2);

    const off = await authed(request(app).patch(api(`/payroll/salary-structures/${id}`)), admin.token).send({ pf_enrolled: false });
    expect(off.status).toBe(200);
    line = (await salaryEngine.computeSalary(org.id, PERIOD)).lines.find((l) => l.org_membership_id === a.membership.id);
    expect(line.pf_employee).toBe(0);
    expect(line.breakdown.pf).toBeUndefined();
    expect(line.base_net).toBeCloseTo(line.gross - line.deductions, 2);
  });

  test('the payslip shows the PF deduction and the employer share, and its net adds up with it', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const a = await member(org, 'employee', 'Alice Employee');
    await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: a.membership.id, effective_from: new Date('2026-01-01'), ctc: 60000, components: { Basic: 60000 }, pf_enrolled: true, created_by: admin.user.id } });
    const run = await prisma.payrollRun.create({ data: { org_id: org.id, ...PERIOD, status: 'processed' } });
    const pf = pfContribution({ enrolled: true, components: { Basic: 60000 }, ctc: 60000 });
    const slip = await prisma.payslip.create({ data: { org_id: org.id, payroll_run_id: run.id, org_membership_id: a.membership.id, gross: 60000, deductions: 0, net: 60000 - pf.employee, breakdown: { pf } } });

    const d = (await authed(request(app).get(api(`/payroll/payslips/${slip.id}`)), a.token)).body.data.detail;
    expect(d.pf).toMatchObject({ wage: 15000, employee: 1800, employer: 1800 });
    expect(d.salary.pf_enrolled).toBe(true);
    expect(d.totals).toMatchObject({ pf_employee: 1800, net_paid: 58200, expected_net: 58200 });
    expect(d.needs_refresh).toBe(false);
  });
});

describe('Salary change in the middle of a month', () => {
  test('the new CTC applies from its effective date, not to the whole month', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const a = await member(org, 'employee', 'Alice Employee');
    // September 2026: 22 working days (Mon-Fri). Present on all of them.
    for (let d = 1; d <= 30; d += 1) {
      const date = new Date(Date.UTC(2026, 8, d));
      if ([0, 6].includes(date.getUTCDay())) continue;
      await prisma.attendanceRecord.create({ data: { org_id: org.id, org_membership_id: a.membership.id, date, status: 'present', source: 'manual' } });
    }
    await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: a.membership.id, effective_from: new Date('2026-01-01'), ctc: 44000, components: { Basic: 44000 }, created_by: admin.user.id } });
    const line = async () => (await salaryEngine.computeSalary(org.id, PERIOD)).lines.find((l) => l.org_membership_id === a.membership.id);
    const before = await line();
    expect(before).toMatchObject({ gross: 44000, deductions: 0 });

    // raised to 66,000 from Wed 16 Sep: 1-15 Sep has 11 working days, 16-30 Sep has 11
    await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: a.membership.id, effective_from: new Date('2026-09-16'), ctc: 66000, components: { Basic: 66000 }, created_by: admin.user.id } });
    const after = await line();
    expect(after.ctc).toBe(66000);
    expect(after.gross).toBeCloseTo(22000 + 33000, 0);
    expect(after.deductions).toBeCloseTo(0, 2);
    expect(after.breakdown.structure_segments).toEqual([
      expect.objectContaining({ from: '2026-09-01', to: '2026-09-15', monthly_ctc: 44000, pay_for_days: 22000 }),
      expect.objectContaining({ from: '2026-09-16', to: '2026-09-30', monthly_ctc: 66000, pay_for_days: 33000 }),
    ]);

    // an absent day in the second part costs that part's daily rate (66,000 / 22 = 3,000)
    await prisma.attendanceRecord.update({ where: { org_membership_id_date: { org_membership_id: a.membership.id, date: new Date('2026-09-22') } }, data: { status: 'absent' } });
    const absent = await line();
    expect(absent.deductions).toBeCloseTo(3000, 0);
    expect(absent.base_net).toBeCloseTo(52000, 0);
    // next month is all at the new figure
    const oct = (await salaryEngine.computeSalary(org.id, { period_month: 10, period_year: 2026 })).lines.find((l) => l.org_membership_id === a.membership.id);
    expect(oct.breakdown.structure_segments).toBeUndefined();
  });
});

describe('salary structures: PF / ESIC filters and applicable dates', () => {
  test('PF and ESIC status, "from" dates, as-on and date-range filters', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const a = await member(org, 'employee', 'Alice Employee');
    const b = await member(org, 'employee', 'Bob Employee');
    const c = await member(org, 'employee', 'Cara Employee');
    await prisma.payrollSalaryTemplate.create({ data: { org_id: org.id, components: [{ name: 'Basic', percent: 100 }], pf_enabled: true, pf_for_all: false, esi_enabled: true, esi_gross_ceiling: 21000 } });
    const make = (who, from, ctc, pf) => prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: who.membership.id, effective_from: new Date(from), ctc, components: { Basic: ctc }, pf_enrolled: pf, created_by: admin.user.id } });
    // Alice: PF from Jan, pay rise in July takes her above the ESIC ceiling. Bob: no PF, low pay (ESIC). Cara: PF off in Jan, on from May.
    await make(a, '2026-01-01', 20000, true);
    await make(a, '2026-07-01', 40000, true);
    await make(b, '2026-02-01', 15000, false);
    await make(c, '2026-01-01', 50000, false);
    await make(c, '2026-05-01', 50000, true);
    const list = async (query) => (await authed(request(app).get(api('/payroll/salary-structures')), admin.token).query(query || {})).body.data;
    const names = (rows) => rows.map((r) => `${r.org_membership.person.name.split(' ')[0]}@${r.effective_from.slice(0, 10)}`).sort();

    const all = await list();
    expect(all).toHaveLength(5);
    const alice1 = all.find((r) => names([r])[0] === 'Alice@2026-01-01');
    const alice2 = all.find((r) => names([r])[0] === 'Alice@2026-07-01');
    expect(alice1).toMatchObject({ pf_applies: true, pf_from: '2026-01-01', esi_applies: true, esi_from: '2026-01-01' });
    expect(alice2).toMatchObject({ pf_applies: true, pf_from: '2026-01-01', esi_applies: false, esi_from: null }); // PF unbroken since January; ESIC stopped
    expect(all.find((r) => names([r])[0] === 'Cara@2026-05-01')).toMatchObject({ pf_applies: true, pf_from: '2026-05-01' });

    expect(names(await list({ pf: 'enrolled' }))).toEqual(['Alice@2026-01-01', 'Alice@2026-07-01', 'Cara@2026-05-01']);
    expect(names(await list({ pf: 'not_enrolled' }))).toEqual(['Bob@2026-02-01', 'Cara@2026-01-01']);
    expect(names(await list({ esi: 'enrolled' }))).toEqual(['Alice@2026-01-01', 'Bob@2026-02-01']);
    expect(names(await list({ esi: 'not_enrolled', pf: 'enrolled' }))).toEqual(['Alice@2026-07-01', 'Cara@2026-05-01']);
    // as on a day: one version per employee, the one in force then
    expect(names(await list({ as_on: '2026-06-15' }))).toEqual(['Alice@2026-01-01', 'Bob@2026-02-01', 'Cara@2026-05-01']);
    expect(names(await list({ as_on: '2026-06-15', pf: 'enrolled' }))).toEqual(['Alice@2026-01-01', 'Cara@2026-05-01']);
    expect(names(await list({ as_on: '2026-01-15' }))).toEqual(['Alice@2026-01-01', 'Cara@2026-01-01']); // Bob has none yet
    // applicable-from range (the version's own date)
    expect(names(await list({ from: '2026-05-01', to: '2026-07-31' }))).toEqual(['Alice@2026-07-01', 'Cara@2026-05-01']);
    // combined with the person filter
    expect(names(await list({ org_membership_id: a.membership.id, esi: 'enrolled' }))).toEqual(['Alice@2026-01-01']);
    // company with PF for everyone: everybody is enrolled
    await prisma.payrollSalaryTemplate.update({ where: { org_id: org.id }, data: { pf_for_all: true } });
    expect(names(await list({ pf: 'not_enrolled' }))).toEqual([]);
  });
});
