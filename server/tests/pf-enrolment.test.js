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
