// Dashboard > My timings (own shift and project hours) and the office / work type fields behind the Day schedule filters.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

test('a person sees their shift and project timing; the day schedule carries each person office and work type', async () => {
  const org = await createOrg();
  const office = await prisma.location.create({ data: { org_id: org.id, name: 'Indore' } });
  const shift = await prisma.shift.create({ data: { org_id: org.id, name: 'General', start_minutes: 570, end_minutes: 1110 } });
  const admin = await createUser({ role: 'admin' });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const user = await createUser({ role: 'recruiter', name: 'Asha' });
  const membership = await createOrgMembership(user.id, org.id, { role: 'recruiter' });
  await prisma.orgMembership.update({ where: { id: membership.id }, data: { shift_id: shift.id, location_id: office.id, work_mode: 'hybrid' } });
  const account = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Miicare', stage: 'active', owner_id: admin.id, origin_owner_id: admin.id, work_start_time: '14:00', work_end_time: '23:00' } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: account.id, org_membership_id: membership.id, created_by: admin.id } });

  const mine = await authed(request(app).get('/api/v1/timesheets/my-timings'), (await loginAs(user)).access_token);
  expect(mine.status).toBe(200);
  expect(mine.body.data.shift).toEqual({ name: 'General', start: '09:30', end: '18:30' });
  expect(mine.body.data.projects).toEqual([expect.objectContaining({ name: 'Miicare', start: '14:00', end: '23:00' })]);

  const report = await authed(request(app).get('/api/v1/reports/day-schedule'), (await loginAs(admin)).access_token);
  expect(report.body.data.offices).toEqual([{ id: office.id, name: 'Indore' }]);
  expect(report.body.data.shifts[0].people[0]).toMatchObject({ name: 'Asha', office_id: office.id, work_mode: 'hybrid' });
});
