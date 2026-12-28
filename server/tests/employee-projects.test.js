// Employee projects (People): a view-only register of which employee is on which project, since when, until when, with team and department.
// It shows no money; only admins and the people an admin names can open it; every filter works on the live allocations.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE employee_project_viewer');
});
afterAll(async () => {
  await prisma.$disconnect();
});

const E = '/api/v1/employee-projects';
const get = (path, token, query) => authed(request(app).get(`${E}${path}`), token).query(query || {});
const put = (path, token, body) => authed(request(app).put(`${E}${path}`), token).send(body);

const DAY = 86400000;
const ymd = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

async function seed() {
  const org = await createOrg();
  const adminUser = await createUser({ role: 'admin', name: 'Paras Admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const eng = await prisma.department.create({ data: { name: 'Engineering', org_id: org.id } });
  const ops = await prisma.department.create({ data: { name: 'Operations', org_id: org.id } });
  const alpha = await prisma.team.create({ data: { name: 'Alpha Team', org_id: org.id, department_id: eng.id } });
  const beta = await prisma.team.create({ data: { name: 'Beta Team', org_id: org.id, department_id: ops.id } });
  const clientA = await prisma.account.create({ data: { type: 'client', name: 'Client A', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const clientB = await prisma.account.create({ data: { type: 'client', name: 'Client B', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const proj = (name, code, client) => prisma.account.create({ data: { type: 'client', name, project_name: name, project_code: code, is_project: true, stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT', client_account_id: client.id } });
  const apollo = await proj('Apollo', 'P001', clientA);
  const borealis = await proj('Borealis', 'P002', clientB);
  const person = async (name, dept, team, code) => {
    const user = await createUser({ role: 'employee', name });
    const membership = await createOrgMembership(user.id, org.id, { role: 'employee', department_id: dept.id, employee_code: code });
    await prisma.orgMembership.update({ where: { id: membership.id }, data: { team_id: team.id } });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  const ria = await person('Ria Rao', eng, alpha, 'E001');
  const sam = await person('Sam Sen', eng, alpha, 'E002');
  const tia = await person('Tia Tan', ops, beta, 'E003');
  const assign = (who, project, start, end, extra = {}) => prisma.projectMemberAssignment.create({
    data: { org_id: org.id, account_id: project.id, org_membership_id: who.membership.id, created_by: adminUser.id, start_date: start ? new Date(start) : null, end_date: end ? new Date(end) : null, ...extra },
  });
  // Ria: Apollo running (with a cost rate that must never leak), Borealis ended. Sam: Borealis starts later. Tia: nothing.
  await assign(ria, apollo, ymd(-60), null, { cost_rate_per_hr: 987.65, allocation_percent: 50 });
  await assign(ria, borealis, ymd(-200), ymd(-100));
  await assign(sam, borealis, ymd(10), null);
  return { org, adminToken: (await loginAs(adminUser)).access_token, eng, ops, alpha, beta, clientA, clientB, apollo, borealis, ria, sam, tia };
}

const names = (res) => res.body.data.rows.map((r) => r.name).sort();

describe('employee projects register', () => {
  test('who can open it: admins, and only the people an admin names; nobody else', async () => {
    const c = await seed();
    expect((await get('/meta', c.ria.token)).body.data.can_view).toBe(false);
    expect((await get('/employees', c.ria.token)).status).toBe(403);
    expect((await get('/teams', c.ria.token)).status).toBe(403);
    expect((await get('/viewers', c.ria.token)).status).toBe(403);
    expect((await put('/viewers', c.ria.token, { membership_ids: [c.ria.membership.id] })).status).toBe(403);

    expect((await get('/meta', c.adminToken)).body.data).toMatchObject({ can_view: true, can_manage: true });
    expect((await put('/viewers', c.adminToken, { membership_ids: ['3d0d7a3e-9d3b-4b53-8f6c-0a9c7c3b1a11'] })).status).toBe(422);
    expect((await put('/viewers', c.adminToken, { membership_ids: [c.tia.membership.id] })).status).toBe(200);
    expect((await get('/viewers', c.adminToken)).body.data.members.map((m) => m.name)).toEqual(['Tia Tan']);

    // the named person reads it but cannot change who else can
    expect((await get('/meta', c.tia.token)).body.data).toMatchObject({ can_view: true, can_manage: false });
    expect((await get('/employees', c.tia.token)).status).toBe(200);
    expect((await get('/viewers', c.tia.token)).status).toBe(403);
    expect((await put('/viewers', c.tia.token, { membership_ids: [] })).status).toBe(403);
    // someone not named stays out
    expect((await get('/employees', c.sam.token)).status).toBe(403);
  });

  test('shows the projects of each employee with dates, status, team and department, and never any money', async () => {
    const c = await seed();
    const res = await get('/employees', c.adminToken);
    expect(res.status).toBe(200);
    expect(names(res)).toEqual(['Ria Rao', 'Sam Sen']); // default: people with a matching project
    const ria = res.body.data.rows.find((r) => r.name === 'Ria Rao');
    expect(ria).toMatchObject({ employee_code: 'E001', department: { name: 'Engineering' }, team: { name: 'Alpha Team' }, running_count: 1, ended_count: 1, total_count: 2 });
    expect(ria.projects.map((p) => [p.project.name, p.status])).toEqual([['Apollo', 'running'], ['Borealis', 'ended']]);
    expect(ria.projects[0]).toMatchObject({ start_date: ymd(-60), end_date: null });
    expect(ria.projects[1]).toMatchObject({ start_date: ymd(-200), end_date: ymd(-100) });
    expect(ria.projects[0].project).toMatchObject({ code: 'P001', client_name: 'Client A' });
    const text = JSON.stringify(res.body);
    for (const leak of ['987.65', 'cost_rate', 'allocation_percent', 'salary', 'billable', 'profit', 'ctc']) expect(text).not.toContain(leak);
    expect(res.body.data.summary).toMatchObject({ employees: 2, with_running: 1, without_running: 1, assignments: 3 });
  });

  test('every filter works on the live data', async () => {
    const c = await seed();
    const q = async (query) => names(await get('/employees', c.adminToken, query));
    // status
    expect(await q({ status: 'running' })).toEqual(['Ria Rao']);
    expect(await q({ status: 'upcoming' })).toEqual(['Sam Sen']);
    expect(await q({ status: 'ended' })).toEqual(['Ria Rao']);
    // project and client
    expect(await q({ account_id: c.borealis.id })).toEqual(['Ria Rao', 'Sam Sen']);
    expect(await q({ account_id: c.apollo.id })).toEqual(['Ria Rao']);
    expect(await q({ client_account_id: c.clientB.id, status: 'upcoming' })).toEqual(['Sam Sen']);
    // team and department (comma separated ids, and "none")
    expect(await q({ team_ids: c.alpha.id, show: 'all' })).toEqual(['Ria Rao', 'Sam Sen']);
    expect(await q({ team_ids: c.beta.id, show: 'all' })).toEqual(['Tia Tan']);
    expect(await q({ department_ids: `${c.ops.id},${c.eng.id}`, show: 'all' })).toEqual(['Ria Rao', 'Sam Sen', 'Tia Tan']);
    expect(await q({ department_ids: c.ops.id, show: 'with' })).toEqual([]);
    // who has none (the admin is a member of the company too and has no project): nobody is on a running project except Ria
    expect(await q({ status: 'running', show: 'without' })).toEqual(['Paras Admin', 'Sam Sen', 'Tia Tan']);
    expect(await q({ show: 'without' })).toEqual(['Paras Admin', 'Tia Tan']);
    // search by name or employee code
    expect(await q({ q: 'sam', show: 'all' })).toEqual(['Sam Sen']);
    expect(await q({ q: 'e003', show: 'all' })).toEqual(['Tia Tan']);
    // dates: an allocation that overlaps the window
    expect(await q({ from: ymd(-150), to: ymd(-120) })).toEqual(['Ria Rao']); // only the old Borealis span
    expect(await q({ from: ymd(-30), to: ymd(-20) })).toEqual(['Ria Rao']); // Apollo
    expect(await q({ from: ymd(-30), to: ymd(-20), account_id: c.borealis.id })).toEqual([]);

    // live: an allocation that is ended today is no longer "running"; moving a person to another team shows at once
    await prisma.projectMemberAssignment.updateMany({ where: { org_membership_id: c.ria.membership.id, account_id: c.apollo.id }, data: { end_date: new Date(ymd(-1)) } });
    expect(await q({ status: 'running' })).toEqual([]);
    await prisma.orgMembership.update({ where: { id: c.sam.membership.id }, data: { team_id: c.beta.id } });
    expect(await q({ team_ids: c.beta.id, show: 'all' })).toEqual(['Sam Sen', 'Tia Tan']);
    // someone who left is hidden unless asked for
    await prisma.orgMembership.update({ where: { id: c.sam.membership.id }, data: { left_at: new Date(ymd(-1)) } });
    expect(await q({})).toEqual(['Ria Rao']);
    expect(await q({ include_left: '1' })).toEqual(['Ria Rao', 'Sam Sen']);
  });

  test('by team: the projects each team is on and how many of its people are on them', async () => {
    const c = await seed();
    const res = await get('/teams', c.adminToken, { status: 'all' });
    expect(res.status).toBe(200);
    const alpha = res.body.data.teams.find((t) => t.name === 'Alpha Team');
    expect(alpha).toMatchObject({ member_count: 2, project_count: 2, department: { name: 'Engineering' } });
    expect(alpha.projects.map((p) => [p.name, p.people_count]).sort()).toEqual([['Apollo', 1], ['Borealis', 2]]);
    // the default is what is running now
    const running = await get('/teams', c.adminToken);
    expect(running.body.data.teams.find((t) => t.name === 'Alpha Team').projects.map((p) => p.name)).toEqual(['Apollo']);
    expect(running.body.data.teams.find((t) => t.name === 'Beta Team').project_count).toBe(0);
    // filter by department and by project
    expect((await get('/teams', c.adminToken, { department_ids: c.ops.id })).body.data.teams.map((t) => t.name)).toEqual(['Beta Team']);
    expect((await get('/teams', c.adminToken, { status: 'all', q: 'borealis' })).body.data.teams.map((t) => t.name)).toEqual(['Alpha Team']);
    expect(JSON.stringify(res.body)).not.toContain('987.65');
  });
});
