/** Time & Attendance > Timesheet gaps: a month in one table, per person and project; a working day with nothing logged is a gap. */
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

let org; let admin; let adminToken;
beforeEach(async () => {
  await cleanDatabase();
  admin = await createUser({ role: 'admin', name: 'Admin' });
  ({ access_token: adminToken } = await loginAs(admin));
  org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id } });
});
afterAll(async () => { await prisma.$disconnect(); });

test('logged days show their hours, working days with nothing logged on the project are gaps, days outside the allocation are not', async () => {
  const u = await createUser({ role: 'employee', name: 'Dev One', withOrg: false });
  const m = await createOrgMembership(u.id, org.id, { role: 'employee' });
  const p1 = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Proj A', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  const p2 = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Proj B', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: p1.id, org_membership_id: m.id, created_by: admin.id } });
  // project B only from the 17th
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: p2.id, org_membership_id: m.id, start_date: new Date('2026-08-17T00:00:00Z'), created_by: admin.id } });
  // August 2026: 3rd (Mon) and 4th (Tue) logged on A
  for (const d of ['2026-08-03', '2026-08-04']) await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: m.id, account_id: p1.id, date: new Date(`${d}T00:00:00Z`), hours: 8 } });

  const res = await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8 });
  expect(res.status).toBe(200);
  const d = res.body.data;
  expect(d.dates).toHaveLength(31);
  const a = d.rows.find((r) => r.project.name === 'Proj A');
  const b = d.rows.find((r) => r.project.name === 'Proj B');
  expect(a.days['2026-08-03']).toMatchObject({ hours: 8, state: 'logged' });
  expect(a.days['2026-08-05'].state).toBe('gap'); // Wednesday, nothing logged
  expect(a.days['2026-08-08'].state).not.toBe('gap'); // Saturday
  expect(a.gap_days).not.toContain('2026-08-03');
  expect(b.days['2026-08-05'].state).toBe('not_allocated');
  expect(b.days['2026-08-18'].state).toBe('gap');
  expect(a.gap_count).toBeGreaterThan(b.gap_count);
  expect(d.summary).toMatchObject({ rows: 2, with_gaps: 2 });
  // one project only
  const onlyB = (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8, project_id: p2.id })).body.data;
  expect(onlyB.rows.map((r) => r.project.name)).toEqual(['Proj B']);
  // by project type: managed services, projects, or no type set (the project list follows)
  await prisma.account.update({ where: { id: p1.id }, data: { service_category: 'managed_services' } });
  await prisma.account.update({ where: { id: p2.id }, data: { service_category: 'project' } });
  const byType = async (project_type) => (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8, project_type })).body.data;
  expect((await byType('managed_services')).rows.map((r) => r.project.name)).toEqual(['Proj A']);
  const onlyProjects = await byType('project');
  expect(onlyProjects.rows.map((r) => r.project.name)).toEqual(['Proj B']);
  expect(onlyProjects.projects.map((x) => x.name)).toEqual(['Proj B']);
  expect(onlyProjects.summary.rows).toBe(1);
  expect((await byType('none')).rows).toHaveLength(0);
  await prisma.account.update({ where: { id: p2.id }, data: { service_category: null } });
  expect((await byType('none')).rows.map((r) => r.project.name)).toEqual(['Proj B']);

  // an employee sees only their own rows
  const other = await createUser({ role: 'employee', name: 'Dev Two', withOrg: false });
  await createOrgMembership(other.id, org.id, { role: 'employee' });
  const mine = (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), (await loginAs(other)).access_token).query({ year: 2026, month: 8 })).body.data;
  expect(mine.rows).toHaveLength(0);
});

test('a project with no start date started when the first hours were logged: the days before are blank, not red', async () => {
  const u = await createUser({ role: 'employee', name: 'Dev Himanshi', withOrg: false });
  const m = await createOrgMembership(u.id, org.id, { role: 'employee' });
  const p = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Delta Airline', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: p.id, org_membership_id: m.id, created_by: admin.id } });
  for (const d of ['2026-08-14', '2026-08-17']) await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: m.id, account_id: p.id, date: new Date(`${d}T00:00:00Z`), hours: 8 } });
  const row = async () => (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8 })).body.data.rows.find((r) => r.project.name === 'Delta Airline');
  let r = await row();
  expect(r.days['2026-08-05'].state).toBe('not_allocated'); // before the first hours
  expect(r.days['2026-08-13'].state).toBe('not_allocated');
  expect(r.days['2026-08-14'].state).toBe('logged');
  expect(r.days['2026-08-18'].state).toBe('gap'); // after it, a missed day is red
  expect(r.gap_days).not.toContain('2026-08-05');
  // a start date entered on the project wins: from then on the days are red
  await prisma.account.update({ where: { id: p.id }, data: { agreement_start_date: new Date('2026-08-03T00:00:00Z') } });
  r = await row();
  expect(r.days['2026-08-05'].state).toBe('gap');
});

test('a day on which someone else logged on the project is covered, not a gap (a manager is allocated, the team logs)', async () => {
  const mgr = await createUser({ role: 'employee', name: 'Manager Vee', withOrg: false });
  const mm = await createOrgMembership(mgr.id, org.id, { role: 'employee' });
  const dev = await createUser({ role: 'employee', name: 'Dev Aisha', withOrg: false });
  const dm = await createOrgMembership(dev.id, org.id, { role: 'employee' });
  const proj = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Proj C', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: proj.id, org_membership_id: mm.id, created_by: admin.id } });
  // Aisha is not allocated at all, but logs on the project on the 3rd and 4th
  for (const d of ['2026-08-03', '2026-08-04']) await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: dm.id, account_id: proj.id, date: new Date(`${d}T00:00:00Z`), hours: 8 } });
  const row = (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8 })).body.data.rows.find((r) => r.name === 'Manager Vee');
  expect(row.days['2026-08-03']).toMatchObject({ state: 'covered', hours: 0, others_hours: 8, others: [{ name: 'Dev Aisha', hours: 8 }] });
  expect(row.gap_days).not.toContain('2026-08-03');
  expect(row.days['2026-08-05'].state).toBe('gap'); // nobody logged that day
});

test('two people on the same project on the same days: a day nobody logged is ONE gap, counted on the person who is on the project now', async () => {
  const old = await createUser({ role: 'employee', name: 'Rahul Old', withOrg: false });
  const om = await createOrgMembership(old.id, org.id, { role: 'employee' });
  const cur = await createUser({ role: 'employee', name: 'Sujal Now', withOrg: false });
  const cm = await createOrgMembership(cur.id, org.id, { role: 'employee' });
  const proj = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Proj D', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  // Rahul was on it until the 6th; Sujal took over from the 3rd (both on it the 3rd to the 6th)
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: proj.id, org_membership_id: om.id, end_date: new Date('2026-08-06T00:00:00Z'), created_by: admin.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: proj.id, org_membership_id: cm.id, start_date: new Date('2026-08-03T00:00:00Z'), created_by: admin.id } });
  // the project has been running for a while (hours logged in July), so August is not its first month
  await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: om.id, account_id: proj.id, date: new Date('2026-07-20T00:00:00Z'), hours: 8 } });
  await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: cm.id, account_id: proj.id, date: new Date('2026-08-04T00:00:00Z'), hours: 8 } });
  const rows = (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8 })).body.data.rows.filter((r) => r.project.name === 'Proj D');
  const rahul = rows.find((r) => r.name === 'Rahul Old');
  const sujal = rows.find((r) => r.name === 'Sujal Now');
  expect(rahul.days['2026-08-04'].state).toBe('covered'); // Sujal logged
  expect(rahul.days['2026-08-05']).toMatchObject({ state: 'shared', with: 'Sujal Now' }); // nobody logged: the gap is Sujal's, once
  expect(sujal.days['2026-08-05'].state).toBe('gap');
  expect(rahul.gap_days).not.toContain('2026-08-05');
  expect(rahul.days['2026-08-03'].state).toBe('shared');
  expect(rahul.days['2026-08-03'].with).toBe('Sujal Now');
  expect(sujal.gap_days).toEqual(expect.arrayContaining(['2026-08-03', '2026-08-05']));
});

test('the gap goes to the person whose allocation is still open, even when the one who left started later', async () => {
  const old = await createUser({ role: 'employee', name: 'Rahul Left', withOrg: false });
  const om = await createOrgMembership(old.id, org.id, { role: 'employee' });
  const cur = await createUser({ role: 'employee', name: 'Sujal Open', withOrg: false });
  const cm = await createOrgMembership(cur.id, org.id, { role: 'employee' });
  const proj = await prisma.account.create({ data: { org_id: org.id, type: 'client', name: 'Proj E', is_project: true, stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  // Rahul: from the 1st to the 6th. Sujal: no dates at all (on the project from the start, still on it)
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: proj.id, org_membership_id: om.id, start_date: new Date('2026-08-03T00:00:00Z'), end_date: new Date('2026-08-06T00:00:00Z'), created_by: admin.id } });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: proj.id, org_membership_id: cm.id, created_by: admin.id } });
  const rows = (await authed(request(app).get('/api/v1/timesheets/missing-matrix'), adminToken).query({ year: 2026, month: 8 })).body.data.rows.filter((r) => r.project.name === 'Proj E');
  const rahul = rows.find((r) => r.name === 'Rahul Left');
  const sujal = rows.find((r) => r.name === 'Sujal Open');
  expect(sujal.days['2026-08-05'].state).toBe('gap');
  expect(rahul.days['2026-08-05']).toMatchObject({ state: 'shared', with: 'Sujal Open' });
  expect(rahul.gap_count).toBe(0);
});
