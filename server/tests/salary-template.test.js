// Payroll > Salary template: the company's component split and its PF / ESIC rules, who may change them, and the ESIC register.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { pfContribution, esiContribution } = require('../src/modules/payroll/payroll.service');

beforeEach(async () => { await cleanDatabase(); }, 60000);
afterAll(async () => { await prisma.$disconnect(); });

const api = (p) => `/api/v1${p}`;
async function member(org, role, name) {
  const user = await createUser({ role, name });
  const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2026-01-01'), employee_code: `E-${name.slice(0, 3)}` });
  return { user, membership, token: (await loginAs(user)).access_token };
}
const DEFAULT_PERCENT = { Basic: 30, HRA: 20, Conveyance: 5, Medical: 5, 'Special Allowance': 40 };

describe('salary template', () => {
  test('every company starts with the default split; the admin changes it; the percentages must add up to 100; an employee cannot change it', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const emp = await member(org, 'employee', 'Alice Employee');

    const first = (await authed(request(app).get(api('/payroll/salary-template')), admin.token)).body.data;
    expect(first.is_default).toBe(true);
    expect(Object.fromEntries(first.components.map((c) => [c.name, c.percent]))).toEqual(DEFAULT_PERCENT);
    expect(first).toMatchObject({ pf_enabled: true, pf_employee_rate: 12, pf_employer_rate: 12, esi_enabled: false, esi_employee_rate: 0.75, esi_employer_rate: 3.25, esi_gross_ceiling: 21000 });

    // the rupee split of a CTC, adding up exactly
    const split = (await authed(request(app).get(api('/payroll/salary-template/components?ctc=100000')), admin.token)).body.data.components;
    expect(split).toEqual({ Basic: 30000, HRA: 20000, Conveyance: 5000, Medical: 5000, 'Special Allowance': 40000 });
    const odd = (await authed(request(app).get(api('/payroll/salary-template/components?ctc=33333.33')), admin.token)).body.data.components;
    expect(Object.values(odd).reduce((s, v) => s + v, 0)).toBeCloseTo(33333.33, 2);

    const body = { ...first, components: [{ name: 'Basic', percent: 50 }, { name: 'HRA', percent: 25 }, { name: 'Special Allowance', percent: 25 }], esi_enabled: true };
    expect((await authed(request(app).put(api('/payroll/salary-template')), emp.token).send(body)).status).toBe(403);
    const bad = await authed(request(app).put(api('/payroll/salary-template')), admin.token).send({ ...body, components: [{ name: 'Basic', percent: 50 }, { name: 'HRA', percent: 25 }] });
    expect(bad.status).toBe(422);
    const dup = await authed(request(app).put(api('/payroll/salary-template')), admin.token).send({ ...body, components: [{ name: 'Basic', percent: 50 }, { name: 'basic', percent: 50 }] });
    expect(dup.status).toBe(422);
    const saved = await authed(request(app).put(api('/payroll/salary-template')), admin.token).send(body);
    expect(saved.status).toBe(200);
    const after = (await authed(request(app).get(api('/payroll/salary-template')), emp.token)).body.data; // anyone can read it
    expect(after).toMatchObject({ is_default: false, esi_enabled: true });
    expect(after.components.map((c) => c.name)).toEqual(['Basic', 'HRA', 'Special Allowance']);
    expect(await prisma.auditLog.count({ where: { org_id: org.id, action: 'salary_template_update' } })).toBe(1);
  });
});

describe('PF and ESIC follow the template', () => {
  const rules = { pf_enabled: true, pf_for_all: false, pf_employee_rate: 12, pf_employer_rate: 12, pf_wage_ceiling: 15000, esi_enabled: true, esi_employee_rate: 0.75, esi_employer_rate: 3.25, esi_gross_ceiling: 21000 };

  test('PF: off means none, on uses the company rates and ceiling, "for everyone" ignores the enrolment', () => {
    const base = { enrolled: true, components: { Basic: 30000 }, ctc: 100000 };
    expect(pfContribution({ ...base, rules: { ...rules, pf_enabled: false } })).toBeNull();
    expect(pfContribution({ ...base, rules })).toMatchObject({ wage: 15000, employee: 1800, employer: 1800 });
    expect(pfContribution({ ...base, rules: { ...rules, pf_employee_rate: 10, pf_employer_rate: 13, pf_wage_ceiling: 20000 } })).toMatchObject({ wage: 20000, employee: 2000, employer: 2600 });
    expect(pfContribution({ ...base, enrolled: false, rules })).toBeNull();
    expect(pfContribution({ ...base, enrolled: false, rules: { ...rules, pf_for_all: true } })).toMatchObject({ employee: 1800 });
    expect(pfContribution({ ...base })).toMatchObject({ employee: 1800 }); // no template given: the old fixed 12% / 15,000
  });

  test('ESIC: only when on and the gross is within the ceiling; 0.75% from the employee and 3.25% from the employer on the Basic', () => {
    const emp = { components: { Basic: 6000 }, ctc: 20000 };
    expect(esiContribution({ ...emp, rules })).toMatchObject({ wage: 6000, employee: 45, employer: 195 });
    expect(esiContribution({ ...emp, rules: { ...rules, esi_enabled: false } })).toBeNull();
    expect(esiContribution({ components: { Basic: 9000 }, ctc: 30000, rules })).toBeNull(); // gross above 21,000
    expect(esiContribution({ ...emp })).toBeNull(); // no template: ESIC is off
    // a month with loss of pay: the Basic is earned in proportion
    expect(esiContribution({ ...emp, lossOfPay: 10000, rules })).toMatchObject({ wage: 3000, employee: 23, employer: 98 });
  });

  test('the ESIC register lists the processed month, takes ESIC challans, and stays apart from the PF register', async () => {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await member(org, 'admin', 'Boss Admin');
    const a = await member(org, 'employee', 'Alice Employee');
    const run = await prisma.payrollRun.create({ data: { org_id: org.id, period_month: 9, period_year: 2026, status: 'processed' } });
    const esi = esiContribution({ components: { Basic: 6000 }, ctc: 20000, rules });
    await prisma.payslip.create({ data: { org_id: org.id, payroll_run_id: run.id, org_membership_id: a.membership.id, gross: 20000, deductions: 0, net: 20000 - esi.employee, breakdown: { esi } } });

    const month = (await authed(request(app).get(api('/payroll/esi/months/2026-09')), admin.token)).body.data;
    expect(month.totals).toMatchObject({ employees: 1, employee_share: 45, employer_share: 195, total: 240, outstanding: 240 });
    expect(month.rows[0]).toMatchObject({ name: 'Alice Employee', wage: 6000, employee: 45, employer: 195 });
    expect((await authed(request(app).get(api('/payroll/pf/months/2026-09')), admin.token)).body.data.totals.employees).toBe(0);

    const made = await authed(request(app).post(api('/payroll/esi/challans')), admin.token).send({ period_month: 9, period_year: 2026, amount: 240, paid_on: '2026-10-10', challan_number: 'ESIC-1' });
    expect(made.status).toBe(201);
    expect((await authed(request(app).get(api('/payroll/esi/months/2026-09')), admin.token)).body.data.status).toBe('paid');
    expect(await prisma.taxChallan.count({ where: { org_id: org.id, kind: 'esi', deleted_at: null } })).toBe(1);
    expect(await prisma.taxChallan.count({ where: { org_id: org.id, kind: 'pf' } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { org_id: org.id, action: 'esi_challan_add' } })).toBe(1);
  });
});
