// Leave > Balances > Year-end (carry forward / pay in salary / lapse, per employee and type) and New year (yearly balance in one step).
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

const api = (p) => `/api/v1${p}`;

async function member(org, role, name, extra = {}) {
  const user = await createUser({ role, name });
  const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2025-01-01'), ...extra });
  return { user, membership, token: (await loginAs(user)).access_token };
}

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
  const admin = await member(org, 'admin', 'Boss Admin');
  const a = await member(org, 'employee', 'Alice Employee');
  const b = await member(org, 'employee', 'Bela NoSalary');
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Standard', kind: 'internal', is_default: true } });
  const types = await authed(request(app).get(api('/leave/types')), admin.token);
  const byName = Object.fromEntries(types.body.data.map((t) => [t.name, t]));
  // Alice earns 30,000 a month (1,000 a day); Bela has no salary structure yet
  await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: a.membership.id, effective_from: new Date('2025-01-01'), ctc: 30000, components: {}, created_by: admin.user.id } });
  // Alice took 2 casual days in March (Mon 2 - Tue 3)
  await prisma.leaveRequest.create({ data: { org_id: org.id, org_membership_id: a.membership.id, leave_type_id: byName['Casual Leave'].id, from_date: new Date('2026-03-02'), to_date: new Date('2026-03-03'), status: 'approved' } });
  return { org, admin, a, b, byName };
}

const get = (path, token, query = {}) => authed(request(app).get(api(path)), token).query(query);
const put = (path, token, body) => authed(request(app).put(api(path)), token).send(body);
const post = (path, token, body) => authed(request(app).post(api(path)), token).send(body);
const item = (view, membershipId, typeName) => view.employees.find((e) => e.org_membership_id === membershipId)?.items.find((i) => i.leave_type === typeName);

describe('Year-end leave decisions', () => {
  test('lists the unused days of every employee; only an admin may see or save them', async () => {
    const { admin, a, b } = await seed();
    const res = await get('/leave/year-end', admin.token, { year: 2026 });
    expect(res.status).toBe(200);
    const view = res.body.data;
    expect(view).toMatchObject({ year: 2026, pay_month: 1, pay_year: 2027, next_year: 2027 });
    expect(item(view, a.membership.id, 'Casual Leave')).toMatchObject({ allocated: 12, used: 2, unused: 10, decided: false, carry_days: 0, pay_days: 0 });
    expect(item(view, a.membership.id, 'Sick Leave')).toMatchObject({ unused: 12 });
    expect(view.employees.find((e) => e.org_membership_id === a.membership.id)).toMatchObject({ daily_rate: 1000, monthly_ctc: 30000 });
    expect(view.employees.find((e) => e.org_membership_id === b.membership.id).daily_rate).toBeNull();
    expect(view.types.map((t) => t.name)).not.toContain('Unpaid Leave');
    expect(view.types.map((t) => t.name)).not.toContain('Comp Off');
    expect((await get('/leave/year-end', a.token, { year: 2026 })).status).toBe(403);
    expect((await put('/leave/year-end', a.token, { year: 2026, decisions: [{ org_membership_id: a.membership.id, leave_type_id: a.membership.id, carry_days: 1 }] })).status).toBe(403);
  });

  test('carry forward adds to next year, pay in salary makes a salary addition, the rest lapses; a changed decision changes both', async () => {
    const { admin, a, byName } = await seed();
    const casual = byName['Casual Leave'].id;
    const save = (decisions, extra = {}) => put('/leave/year-end', admin.token, { year: 2026, decisions, ...extra });

    const first = await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 4, pay_days: 3, note: 'Board approved' }]);
    expect(first.status).toBe(200);
    expect(first.body.data.saved).toBe(1);
    const row = item(first.body.data.view, a.membership.id, 'Casual Leave');
    expect(row).toMatchObject({ decided: true, carry_days: 4, pay_days: 3, pay_amount: 3000, in_payroll: true, unused: 10, note: 'Board approved' });
    expect(first.body.data.view.summary).toMatchObject({ carry_days: 4, pay_days: 3, pay_amount: 3000, decided_rows: 1 });
    const adj = await prisma.salaryAdjustment.findMany({ where: { org_membership_id: a.membership.id } });
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ kind: 'addition', period_month: 1, period_year: 2027 });
    expect(Number(adj[0].amount)).toBe(3000);
    expect(adj[0].note).toContain('3 days of Casual Leave 2026');
    expect(await prisma.auditLog.count({ where: { action: 'leave_year_end_decide' } })).toBe(1);

    // next year: the 4 carried days are on top of the 12 allotted, and say where they came from
    const next = (await get('/leave/balances/me', a.token, { year: 2027 })).body.data.find((x) => x.leave_type_name === 'Casual Leave');
    expect(next).toMatchObject({ allocated: 16, carried_forward: 4, remaining: 16 });
    const hist = (await get('/leave/balances/history/me', a.token, { year: 2027 })).body.data;
    expect(JSON.stringify(hist)).toContain('Carried forward from 2026');
    // this year is not touched by the decision
    expect((await get('/leave/balances/me', a.token, { year: 2026 })).body.data.find((x) => x.leave_type_name === 'Casual Leave')).toMatchObject({ allocated: 12, carried_forward: 0, remaining: 10 });

    // decided again: pay 2 days with a typed amount; the same salary addition changes (not a second one)
    const again = await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 8, pay_days: 2, pay_amount: 2500 }], { pay_month: 2, pay_year: 2027 });
    expect(again.status).toBe(200);
    const adj2 = await prisma.salaryAdjustment.findMany({ where: { org_membership_id: a.membership.id } });
    expect(adj2).toHaveLength(1);
    expect(adj2[0]).toMatchObject({ id: adj[0].id, period_month: 2, period_year: 2027 });
    expect(Number(adj2[0].amount)).toBe(2500);
    expect((await get('/leave/balances/me', a.token, { year: 2027 })).body.data.find((x) => x.leave_type_name === 'Casual Leave').allocated).toBe(20);

    // nothing paid any more: the salary addition is removed; everything lapses with 0 / 0 but the decision is on record
    await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 0, pay_days: 0 }]);
    expect(await prisma.salaryAdjustment.count({ where: { org_membership_id: a.membership.id } })).toBe(0);
    expect(item((await get('/leave/year-end', admin.token, { year: 2026 })).body.data, a.membership.id, 'Casual Leave')).toMatchObject({ decided: true, carry_days: 0, pay_days: 0, in_payroll: false });
    expect((await get('/leave/balances/me', a.token, { year: 2027 })).body.data.find((x) => x.leave_type_name === 'Casual Leave')).toMatchObject({ allocated: 12, carried_forward: 0 });
  });

  test('wrong decisions are refused as a whole: more than unused, no salary to work an amount from, a salary month before the year ended', async () => {
    const { admin, a, b, byName } = await seed();
    const casual = byName['Casual Leave'].id;
    const save = (decisions, extra = {}) => put('/leave/year-end', admin.token, { year: 2026, decisions, ...extra });
    expect((await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 8, pay_days: 3 }])).status).toBe(422); // 11 of 10
    expect((await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 1.3 }])).status).toBe(422); // halves only
    const noSalary = await save([{ org_membership_id: b.membership.id, leave_type_id: casual, pay_days: 2 }]);
    expect(noSalary.status).toBe(422);
    expect(noSalary.body.message).toContain('Bela NoSalary');
    // with the amount typed it works
    expect((await save([{ org_membership_id: b.membership.id, leave_type_id: casual, pay_days: 2, pay_amount: 1800 }])).status).toBe(200);
    expect((await save([{ org_membership_id: a.membership.id, leave_type_id: casual, pay_days: 1 }], { pay_month: 6, pay_year: 2026 })).status).toBe(422);
    // one bad row stops the whole save: Alice's good row is not stored either
    expect((await save([{ org_membership_id: a.membership.id, leave_type_id: casual, carry_days: 1 }, { org_membership_id: b.membership.id, leave_type_id: casual, carry_days: 99 }])).status).toBe(422);
    expect(await prisma.leaveYearEndDecision.count({ where: { org_membership_id: a.membership.id } })).toBe(0);
    // Unpaid leave has no balance to decide
    expect((await save([{ org_membership_id: a.membership.id, leave_type_id: byName['Unpaid Leave'].id, carry_days: 1 }])).status).toBe(422);
  });
});

describe('New year: add the yearly leave balance', () => {
  test('sets the year\'s balance for everyone, new joiners pro-rata, skips what admin already set, can overwrite, and can set the standing quota', async () => {
    const { org, admin, a, byName } = await seed();
    const joiner = await member(org, 'employee', 'Carl Joiner', { joined_at: new Date('2027-03-15') });
    const casual = byName['Casual Leave'].id;
    const sick = byName['Sick Leave'].id;
    const body = { year: 2027, types: [{ leave_type_id: casual, days: 14 }, { leave_type_id: sick, days: 10 }] };

    expect((await post('/leave/new-year', a.token, body)).status).toBe(403);
    const dry = await post('/leave/new-year', admin.token, { ...body, dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.body.data).toMatchObject({ dry_run: true, year: 2027, employees: 4, balances_to_set: 8, skipped_already_set: 0 });
    expect(await prisma.leaveBalance.count({ where: { year: 2027 } })).toBe(0); // a dry run writes nothing

    // Bela already has a hand-set Sick balance for 2027
    await put(`/leave/balances/${a.membership.id}`, admin.token, { leave_type_id: sick, year: 2027, allocated: 7 });
    const done = await post('/leave/new-year', admin.token, body);
    expect(done.body.data).toMatchObject({ dry_run: false, set: 7, skipped_already_set: 1 });
    const mine = (await get('/leave/balances/me', a.token, { year: 2027 })).body.data;
    expect(mine.find((x) => x.leave_type_name === 'Casual Leave')).toMatchObject({ allocated: 14, customised: true });
    expect(mine.find((x) => x.leave_type_name === 'Sick Leave').allocated).toBe(7); // kept
    // a joiner of March 2027 gets the joiner rule (10 months left, shared by the two types): 5 + 5
    const joined = (await get('/leave/balances/me', joiner.token, { year: 2027 })).body.data;
    expect(joined.find((x) => x.leave_type_name === 'Casual Leave').allocated).toBe(5);
    expect(joined.find((x) => x.leave_type_name === 'Sick Leave').allocated).toBe(5);
    expect(await prisma.leaveBalanceChange.count({ where: { year: 2027, note: 'New year 2027 balance' } })).toBe(7);
    expect(await prisma.auditLog.count({ where: { action: 'leave_new_year_balances' } })).toBe(1);

    // overwrite replaces the hand-set one; without pro-rata the joiner gets the full days; the standing quota can follow
    const over = await post('/leave/new-year', admin.token, { ...body, overwrite: true, pro_rata: false, set_quota: true });
    expect(over.body.data.skipped_already_set).toBeGreaterThanOrEqual(0);
    expect((await get('/leave/balances/me', a.token, { year: 2027 })).body.data.find((x) => x.leave_type_name === 'Sick Leave').allocated).toBe(10);
    expect((await get('/leave/balances/me', joiner.token, { year: 2027 })).body.data.find((x) => x.leave_type_name === 'Casual Leave').allocated).toBe(14);
    expect((await prisma.leaveType.findUnique({ where: { id: casual } })).annual_quota).toBe(14);

    // wrong types are refused
    expect((await post('/leave/new-year', admin.token, { year: 2027, types: [{ leave_type_id: byName['Unpaid Leave'].id, days: 5 }] })).status).toBe(422);
    expect((await post('/leave/new-year', admin.token, { year: 2027, types: [{ leave_type_id: byName['Comp Off'].id, days: 5 }] })).status).toBe(422);
    expect((await post('/leave/new-year', admin.token, { year: 2027, types: [{ leave_type_id: '00000000-0000-4000-8000-0000000000aa', days: 5 }] })).status).toBe(404);
    expect((await post('/leave/new-year', admin.token, { year: 2027, types: [{ leave_type_id: casual, days: 3.3 }] })).status).toBe(422);
  });
});
