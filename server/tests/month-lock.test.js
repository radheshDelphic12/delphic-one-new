/** Group Dashboard > Month lock: a locked month (and every month before it) cannot be changed, for the whole group or one company. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');
const monthLock = require('../src/lib/monthLock');

let group; let alpha; let beta; let sup; let token; let memA; let memB;
const api = (m, url = '') => authed(request(app)[m](`/api/v1/month-locks${url}`), token);
const att = (mem, date) => prisma.attendanceRecord.create({ data: { org_id: mem.org_id, org_membership_id: mem.id, date: new Date(`${date}T00:00:00Z`), status: 'present' } });

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE month_locks');
  monthLock.clearCache();
  group = await prisma.orgGroup.create({ data: { name: 'Lock Group' } });
  alpha = await createOrg({ name: 'Alpha Lock', slug: 'alpha-lock', org_group_id: group.id });
  beta = await createOrg({ name: 'Beta Lock', slug: 'beta-lock', org_group_id: group.id });
  sup = await createUser({ role: 'admin', withOrg: false, name: 'Group Admin' });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true, is_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  token = (await loginAs(sup)).access_token;
  const ea = await createUser({ role: 'employee', withOrg: false, name: 'Emp A' });
  const eb = await createUser({ role: 'employee', withOrg: false, name: 'Emp B' });
  memA = await createOrgMembership(ea.id, alpha.id, { role: 'employee' });
  memB = await createOrgMembership(eb.id, beta.id, { role: 'employee' });
});
afterAll(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE month_locks');
  monthLock.clearCache();
  await prisma.$disconnect();
});

test('a locked month and every month before it cannot be added to, changed or deleted; later months still can', async () => {
  const oct = await att(memA, '2026-10-15');
  const lock = await api('post').send({ month: '2026-10', reason: 'October closed' });
  expect(lock.status).toBe(201);
  monthLock.clearCache();

  await expect(att(memA, '2026-10-20')).rejects.toMatchObject({ status: 423, code: 'month_locked' });
  await expect(att(memA, '2026-09-03')).rejects.toMatchObject({ status: 423 }); // an earlier month is locked too
  await expect(att(memB, '2026-10-20')).rejects.toMatchObject({ status: 423 }); // every company
  await expect(prisma.attendanceRecord.update({ where: { id: oct.id }, data: { status: 'absent' } })).rejects.toMatchObject({ status: 423 });
  await expect(prisma.attendanceRecord.delete({ where: { id: oct.id } })).rejects.toMatchObject({ status: 423 });
  await expect(prisma.attendanceRecord.deleteMany({ where: { org_membership_id: memA.id } })).rejects.toMatchObject({ status: 423 });
  const nov = await att(memA, '2026-11-02');
  expect(nov.id).toBeTruthy();
  // moving a November record back into October is a change of October
  await expect(prisma.attendanceRecord.update({ where: { id: nov.id }, data: { date: new Date('2026-10-30T00:00:00Z') } })).rejects.toMatchObject({ status: 423 });

  // a leave that crosses into the locked month is refused
  const lt = await prisma.leaveType.create({ data: { org_id: alpha.id, name: 'Casual', code: 'CL' } }).catch(() => null);
  if (lt) {
    await expect(prisma.leaveRequest.create({ data: { org_id: alpha.id, org_membership_id: memA.id, leave_type_id: lt.id, from_date: new Date('2026-10-31T00:00:00Z'), to_date: new Date('2026-11-01T00:00:00Z') } })).rejects.toMatchObject({ status: 423 });
  }

  // unlocking opens it again
  const list = (await api('get')).body.data;
  expect(list.locks).toHaveLength(1);
  expect(list.locks[0]).toMatchObject({ label: 'Oct 2026', company: 'All companies', reason: 'October closed' });
  expect((await api('delete', `/${lock.body.data.id}`).send({ reason: 'Fix October' })).status).toBe(200);
  monthLock.clearCache();
  expect((await prisma.attendanceRecord.update({ where: { id: oct.id }, data: { status: 'absent' } })).status).toBe('absent');
});

test('a lock for one company leaves the other companies open', async () => {
  expect((await api('post').send({ month: '2026-10', org_id: beta.id })).status).toBe(201);
  monthLock.clearCache();
  await expect(att(memB, '2026-10-05')).rejects.toMatchObject({ status: 423 });
  expect((await att(memA, '2026-10-05')).id).toBeTruthy();
});

test('a future month cannot be locked, a month is locked once, and only the Super Admin locks', async () => {
  const next = new Date(); next.setUTCMonth(next.getUTCMonth() + 2);
  expect((await api('post').send({ month: next.toISOString().slice(0, 7) })).status).toBe(422);
  expect((await api('post').send({ month: '2026-08' })).status).toBe(201);
  expect((await api('post').send({ month: '2026-08' })).status).toBe(409);
  const emp = await prisma.user.findFirst({ where: { name: 'Emp A' } });
  const empToken = (await loginAs(emp)).access_token;
  expect((await authed(request(app).post('/api/v1/month-locks'), empToken).send({ month: '2026-07' })).status).toBe(403);
});

test('a locked write through the API answers 423 with the reason', async () => {
  expect((await api('post').send({ month: '2026-10' })).status).toBe(201);
  monthLock.clearCache();
  const express = require('express');
  const errorHandler = require('../src/middleware/errorHandler');
  const probe = express();
  probe.get('/x', async (req, res, next) => { try { await att(memA, '2026-10-10'); res.json({ ok: true }); } catch (e) { next(e); } });
  probe.use(errorHandler.errorHandler || errorHandler);
  const res = await request(probe).get('/x');
  expect(res.status).toBe(423);
  expect(res.body.message).toMatch(/Oct 2026 is locked/);
});
