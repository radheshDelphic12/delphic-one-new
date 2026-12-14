// Own pending logs: the employee may edit or delete them for up to 7 days, until an approver acts or the day locks.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { todayIst } = require('../src/lib/istDate');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const daysAgo = (n) => new Date(todayIst().getTime() - n * 86400000);

async function seed(role = 'recruiter') {
  const org = await createOrg();
  const user = await createUser({ role });
  const membership = await createOrgMembership(user.id, org.id, { role });
  const token = (await loginAs(user)).access_token;
  const account = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Miicare', stage: 'active', owner_id: user.id, origin_owner_id: user.id } });
  const entry = (age, extra = {}) =>
    prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: membership.id, account_id: account.id, date: daysAgo(age), hours: 8, ...extra } });
  return { org, user, token, entry };
}

const edit = (token, id) => authed(request(app).patch(`/api/v1/timesheets/entries/${id}`), token).send({ hours: 6 });
const remove = (token, id) => authed(request(app).delete(`/api/v1/timesheets/entries/${id}`), token);

test('a pending log up to 7 days old can be edited and deleted; an older one cannot', async () => {
  const ctx = await seed();
  const fresh = await ctx.entry(7);
  const old = await ctx.entry(8);

  expect((await edit(ctx.token, fresh.id)).status).toBe(200);
  expect((await edit(ctx.token, old.id)).status).toBe(409);
  expect((await remove(ctx.token, old.id)).status).toBe(409);
  expect((await remove(ctx.token, fresh.id)).status).toBe(200);
});

test('a log the manager has approved, or on a locked day, cannot be changed', async () => {
  const ctx = await seed();
  const stepped = await ctx.entry(0, { manager_approved_by: ctx.user.id, manager_approved_at: new Date() });
  const locked = await ctx.entry(1);
  await prisma.timesheetLock.create({ data: { org_id: ctx.org.id, date: daysAgo(1), is_auto: true } });

  for (const row of [stepped, locked]) {
    expect((await edit(ctx.token, row.id)).status).toBe(409);
    expect((await remove(ctx.token, row.id)).status).toBe(409);
  }
});

test('my log says which entries can still be changed', async () => {
  const ctx = await seed();
  const open = await ctx.entry(0);
  const approved = await ctx.entry(0, { status: 'approved' });
  const today = todayIst();

  const res = await authed(request(app).get('/api/v1/timesheets/my-log'), ctx.token).query({ month: today.getUTCMonth() + 1, year: today.getUTCFullYear() });
  const byId = new Map(res.body.data.flatMap((d) => d.entries).map((e) => [e.id, e]));
  expect(byId.get(open.id).can_change).toBe(true);
  expect(byId.get(approved.id).can_change).toBe(false);
});

test('an admin can delete their own pending log without a reason', async () => {
  const ctx = await seed('admin');
  const row = await ctx.entry(0);
  expect((await remove(ctx.token, row.id)).status).toBe(200);
});

test('a pending regularisation request for a locked day shows in my log as a pending row', async () => {
  const ctx = await seed();
  const date = daysAgo(3);
  const account = await prisma.account.findFirst({ where: { org_id: ctx.org.id } });
  const membership = await prisma.orgMembership.findFirst({ where: { org_id: ctx.org.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: ctx.org.id, account_id: account.id, org_membership_id: membership.id, created_by: ctx.user.id } });
  await prisma.timesheetLock.create({ data: { org_id: ctx.org.id, date, is_auto: true } });

  const sent = await authed(request(app).post('/api/v1/timesheets/regularization-requests'), ctx.token)
    .send({ date: date.toISOString().slice(0, 10), account_id: account.id, hours: 8, reason: 'Missed the weekly lock' });
  expect(sent.status).toBe(201);

  const res = await authed(request(app).get('/api/v1/timesheets/my-log'), ctx.token).query({ month: date.getUTCMonth() + 1, year: date.getUTCFullYear() });
  const day = res.body.data.find((d) => d.date === date.toISOString().slice(0, 10));
  expect(day.total_hours).toBe(8);
  expect(day.entries).toEqual([expect.objectContaining({ regularisation: true, status: 'submitted', hours: 8, can_change: false, notes: 'Missed the weekly lock' })]);
});
