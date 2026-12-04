// Payroll > PF: who contributed how much each month (from the processed payslips) and whether it was deposited (PF challans,
// kept in the group's tax register so Group Dashboard > GST & TDS shows the same rows).
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { pfContribution } = require('../src/modules/payroll/payroll.service');

beforeEach(async () => {
  await cleanDatabase();
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
});

const api = (p) => `/api/v1${p}`;

async function member(org, role, name) {
  const user = await createUser({ role, name });
  const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2026-01-01'), employee_code: `E-${name.slice(0, 3)}` });
  return { user, membership, token: (await loginAs(user)).access_token };
}

async function setup() {
  const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
  const admin = await member(org, 'admin', 'Boss Admin');
  const a = await member(org, 'employee', 'Alice Employee');
  const b = await member(org, 'employee', 'Bob Employee');
  const c = await member(org, 'employee', 'Cara NotEnrolled');
  const run = await prisma.payrollRun.create({ data: { org_id: org.id, period_month: 9, period_year: 2026, status: 'processed' } });
  const pfA = pfContribution({ enrolled: true, components: { Basic: 60000 }, ctc: 60000 }); // 1800 + 1800
  const pfB = pfContribution({ enrolled: true, components: { Basic: 10000 }, ctc: 20000 }); // 1200 + 1200
  const slip = (m, pf, gross) => prisma.payslip.create({ data: { org_id: org.id, payroll_run_id: run.id, org_membership_id: m.membership.id, gross, deductions: 0, net: gross - (pf ? pf.employee : 0), breakdown: pf ? { pf } : {} } });
  await Promise.all([slip(a, pfA, 60000), slip(b, pfB, 20000), slip(c, null, 30000)]);
  // October prepared but not processed yet
  await prisma.payrollRun.create({ data: { org_id: org.id, period_month: 10, period_year: 2026, status: 'draft' } });
  return { org, admin, a, b, c };
}

describe('PF register', () => {
  test('the month lists every enrolled employee with both shares; unpaid until a challan covers it, then paid', async () => {
    const { org, admin, a, b } = await setup();

    let month = (await authed(request(app).get(api('/payroll/pf/months/2026-09')), admin.token)).body.data;
    expect(month.status).toBe('unpaid');
    expect(month.totals).toMatchObject({ employees: 2, employee_share: 3000, employer_share: 3000, total: 6000, deposited: 0, outstanding: 6000 });
    expect(month.rows.map((r) => [r.name, r.wage, r.employee, r.employer, r.total, r.deposited])).toEqual([
      ['Alice Employee', 15000, 1800, 1800, 3600, false],
      ['Bob Employee', 10000, 1200, 1200, 2400, false],
    ]);

    // a challan for Alice only: the month is partly paid, Alice is deposited, Bob is not
    const first = await authed(request(app).post(api('/payroll/pf/challans')), admin.token)
      .field('period_month', '9').field('period_year', '2026').field('amount', '3600').field('paid_on', '2026-10-10')
      .field('challan_number', 'TRRN-1').field('parties', JSON.stringify([{ id: a.membership.id, amount: 3600 }]))
      .attach('file', Buffer.from('%PDF-1.4 challan'), 'challan.pdf');
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ challan_number: 'TRRN-1', amount: 3600, has_file: true, parties: [{ kind: 'employee', id: a.membership.id, label: 'Alice Employee', amount: 3600 }] });
    month = (await authed(request(app).get(api('/payroll/pf/months/2026-09')), admin.token)).body.data;
    expect(month.status).toBe('partly_paid');
    expect(month.rows.find((r) => r.name === 'Alice Employee')).toMatchObject({ deposited: true, challan_numbers: ['TRRN-1'] });
    expect(month.rows.find((r) => r.name === 'Bob Employee')).toMatchObject({ deposited: false });

    // the rest (with admin charges, so a little more): the month is paid and everyone is deposited
    await authed(request(app).post(api('/payroll/pf/challans')), admin.token)
      .send({ period_month: 9, period_year: 2026, amount: 2500, paid_on: '2026-10-12', challan_number: 'TRRN-2' });
    month = (await authed(request(app).get(api('/payroll/pf/months/2026-09')), admin.token)).body.data;
    expect(month.status).toBe('paid');
    expect(month.rows.every((r) => r.deposited)).toBe(true);
    expect(month.challans).toHaveLength(2);

    // the file comes back; the challan is also in the group's tax register as a PF challan of this company
    const file = await authed(request(app).get(api(`/payroll/pf/challans/${first.body.data.id}/file`)), admin.token);
    expect(file.status).toBe(200);
    const inRegister = await prisma.taxChallan.findMany({ where: { org_id: org.id, kind: 'pf', deleted_at: null } });
    expect(inRegister).toHaveLength(2);

    // filter by employee
    const only = (await authed(request(app).get(api(`/payroll/pf/months/2026-09?org_membership_id=${b.membership.id}`)), admin.token)).body.data;
    expect(only.rows.map((r) => r.name)).toEqual(['Bob Employee']);
    expect(only.totals.total).toBe(6000); // the month's totals stay whole
  });

  test('summary by month: shares, deposited, outstanding and status; a month not processed says so', async () => {
    const { admin } = await setup();
    await authed(request(app).post(api('/payroll/pf/challans')), admin.token).send({ period_month: 9, period_year: 2026, amount: 1000, paid_on: '2026-10-10' });
    const res = await authed(request(app).get(api('/payroll/pf?from=2026-08&to=2026-10')), admin.token);
    expect(res.status).toBe(200);
    const by = Object.fromEntries(res.body.data.months.map((m) => [m.key, m]));
    expect(res.body.data.months.map((m) => m.key)).toEqual(['2026-10', '2026-09', '2026-08']);
    expect(by['2026-09']).toMatchObject({ employees: 2, employee_share: 3000, employer_share: 3000, total: 6000, deposited: 1000, outstanding: 5000, status: 'partly_paid' });
    expect(by['2026-10']).toMatchObject({ payroll: 'draft', status: 'not_processed', total: 0 });
    expect(by['2026-08']).toMatchObject({ payroll: 'none', status: 'not_processed' });
    expect(res.body.data.totals).toMatchObject({ total: 6000, deposited: 1000, outstanding: 5000 });
    expect((await authed(request(app).get(api('/payroll/pf?from=2026-10&to=2026-08')), admin.token)).status).toBe(422);
  });

  test('edit and remove a challan; an employee of another company or a future date is refused; employees cannot see it', async () => {
    const { org, admin, a } = await setup();
    const other = await createOrg({ name: 'Other', slug: 'other' });
    const outsider = await member(other, 'employee', 'Olga Outsider');

    const bad = await authed(request(app).post(api('/payroll/pf/challans')), admin.token)
      .send({ period_month: 9, period_year: 2026, amount: 100, paid_on: '2026-10-10', parties: [{ id: outsider.membership.id }] });
    expect(bad.status).toBe(422);
    const future = await authed(request(app).post(api('/payroll/pf/challans')), admin.token).send({ period_month: 9, period_year: 2026, amount: 100, paid_on: '2099-01-01' });
    expect(future.status).toBe(422);

    const made = await authed(request(app).post(api('/payroll/pf/challans')), admin.token).send({ period_month: 9, period_year: 2026, amount: 6000, paid_on: '2026-10-10' });
    const id = made.body.data.id;
    const edited = await authed(request(app).patch(api(`/payroll/pf/challans/${id}`)), admin.token).send({ challan_number: 'TRRN-9', amount: 6100 });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ challan_number: 'TRRN-9', amount: 6100 });

    expect((await authed(request(app).get(api('/payroll/pf/months/2026-09')), a.token)).status).toBe(403);

    const removed = await authed(request(app).delete(api(`/payroll/pf/challans/${id}`)), admin.token).send({ reason: 'entered twice' });
    expect(removed.status).toBe(200);
    const month = (await authed(request(app).get(api('/payroll/pf/months/2026-09')), admin.token)).body.data;
    expect(month).toMatchObject({ status: 'unpaid', challans: [] });
    expect(await prisma.auditLog.count({ where: { org_id: org.id, action: { startsWith: 'pf_challan_' } } })).toBe(3);
  });
});
