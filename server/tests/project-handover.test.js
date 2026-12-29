// A finished project: it is completed automatically once its end date passes, it stops showing as running in People > Employee projects,
// and an admin moves it on to "Handover Completed" by hand.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { contractState } = require('../src/lib/contractState');

beforeEach(async () => {
  await cleanDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const DAY = 86400000;
const day = (n) => new Date(new Date(Date.now() + n * DAY).toISOString().slice(0, 10));

async function seed() {
  const org = await createOrg();
  const adminUser = await createUser({ role: 'admin', name: 'Paras Admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const project = (name, extra = {}) => prisma.account.create({ data: { type: 'client', name, project_name: name, is_project: true, stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT', ...extra } });
  const staff = await createUser({ role: 'employee', name: 'Ria Rao' });
  const membership = await createOrgMembership(staff.id, org.id, { role: 'employee' });
  const assign = (account) => prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: account.id, org_membership_id: membership.id, created_by: adminUser.id, start_date: day(-60), end_date: null } });
  return { org, adminToken: (await loginAs(adminUser)).access_token, project, assign };
}

const patch = (token, id, body) => authed(request(app).patch(`/api/v1/billing/projects/${id}`), token).send(body);

describe('project status', () => {
  test('an end date in the past means completed, even for a project left on hold', () => {
    const past = { agreement_start_date: day(-30), agreement_end_date: day(-1) };
    expect(contractState(past).state).toBe('completed');
    expect(contractState({ ...past, contract_status: 'on_hold' }).state).toBe('completed');
    expect(contractState({ ...past, contract_status: 'handover_completed' }).state).toBe('handover_completed');
    expect(contractState({ agreement_start_date: day(-30), agreement_end_date: null, contract_status: 'on_hold' }).state).toBe('on_hold');
  });

  test('Employee projects shows a finished project as ended, not running', async () => {
    const c = await seed();
    await c.assign(await c.project('Ended by date', { agreement_start_date: day(-60), agreement_end_date: day(-5) }));
    await c.assign(await c.project('Marked completed', { contract_status: 'completed' }));
    await c.assign(await c.project('Handed over', { contract_status: 'handover_completed' }));
    await c.assign(await c.project('Still going', { agreement_start_date: day(-60) }));
    const res = await authed(request(app).get('/api/v1/employee-projects/employees'), c.adminToken).query({ status: 'all' });
    const projects = res.body.data.rows[0].projects;
    expect(Object.fromEntries(projects.map((p) => [p.project.name, p.status]))).toEqual({ 'Ended by date': 'ended', 'Marked completed': 'ended', 'Handed over': 'ended', 'Still going': 'running' });
    expect(projects.find((p) => p.project.name === 'Ended by date').end_date).toBe(day(-5).toISOString().slice(0, 10));
  });

  test('Handover Completed is set only on a completed project', async () => {
    const c = await seed();
    const open = await c.project('Open', { agreement_start_date: day(-60) });
    const done = await c.project('Done', { agreement_start_date: day(-60), agreement_end_date: day(-2) });
    expect((await patch(c.adminToken, open.id, { contract_status: 'handover_completed' })).status).toBe(422);
    const res = await patch(c.adminToken, done.id, { contract_status: 'handover_completed' });
    expect(res.status).toBe(200);
    expect(res.body.data.contract.state).toBe('handover_completed');
  });
});
