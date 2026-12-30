jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

// Timesheet hours tagged with a Project Management task, and the hours report per project.

let org; let admin; let adminToken; let annToken; let annM; let account; let other; let project; let ticket;
const today = new Date().toISOString().slice(0, 10);

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE pm_activity, pm_ticket_comments, pm_tickets, pm_project_members, pm_project_contracts, pm_projects, pm_statuses RESTART IDENTITY CASCADE');
  org = await createOrg({ name: 'Delphic Global', slug: 'delphic' });
  admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  adminToken = (await loginAs(admin)).access_token;
  const a = await createUser({ role: 'employee', name: 'Ann', withOrg: false });
  annM = await createOrgMembership(a.id, org.id, { role: 'employee' });
  annToken = (await loginAs(a)).access_token;
  const mk = (name) => prisma.account.create({ data: { org_id: org.id, name, type: 'client', stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  account = await mk('Devlabs');
  other = await mk('Unlinked');
  for (const acc of [account, other]) await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: acc.id, org_membership_id: annM.id, created_by: admin.id } });
  project = (await post('/pm/projects', adminToken, { name: 'Website' })).body.data;
  await prisma.pmProjectContract.create({ data: { org_id: org.id, project_id: project.id, contract_id: account.id, linked_by: admin.id } });
  ticket = (await post(`/pm/projects/${project.id}/tickets`, adminToken, { title: 'Login page', estimated_hours: 8 })).body.data;
});
afterAll(async () => { await prisma.$disconnect(); });

const get = (url, t) => authed(request(app).get(`/api/v1${url}`), t);
function post(url, t, body) { return authed(request(app).post(`/api/v1${url}`), t).send(body); }
const patch = (url, t, body) => authed(request(app).patch(`/api/v1${url}`), t).send(body);
const log = (body) => post('/timesheets/entries', annToken, { date: today, hours: 2, ...body });

test('only projects linked to a PM project offer tasks', async () => {
  const linked = (await get(`/timesheets/tasks-for-project?account_id=${account.id}`, annToken)).body.data;
  expect(linked.linked).toBe(true);
  expect(linked.tasks.map((t) => t.title)).toEqual(['Login page']);
  const plain = (await get(`/timesheets/tasks-for-project?account_id=${other.id}`, annToken)).body.data;
  expect(plain).toMatchObject({ linked: false, tasks: [] });
});

test('hours carry the task, which must belong to the project, and it can be changed or removed', async () => {
  expect((await log({ account_id: other.id, pm_ticket_id: ticket.id })).status).toBe(422);
  const made = await log({ account_id: account.id, pm_ticket_id: ticket.id });
  expect(made.status).toBe(201);
  const days = (await get(`/timesheets/my-log?month=${Number(today.slice(5, 7))}&year=${today.slice(0, 4)}`, annToken)).body.data;
  expect(days[0].entries[0].pm_ticket).toMatchObject({ number: 1, title: 'Login page' });
  expect((await patch(`/timesheets/entries/${made.body.data.id}`, annToken, { pm_ticket_id: null })).body.data.pm_ticket_id).toBeNull();
  await patch(`/timesheets/entries/${made.body.data.id}`, annToken, { pm_ticket_id: ticket.id });
  // an admin moving the entry to another project drops the tag
  const moved = await patch(`/timesheets/entries/${made.body.data.id}/admin`, adminToken, { account_id: other.id, reason: 'wrong project' });
  expect(moved.body.data.entry.pm_ticket_id).toBeNull();
});

test('the hours report adds up hours per project and per task, leaving rejected logs out', async () => {
  await log({ account_id: account.id, pm_ticket_id: ticket.id, hours: 3 });
  await log({ account_id: account.id, hours: 1.5 });
  const bad = await log({ account_id: account.id, hours: 4 });
  await prisma.timesheetEntry.update({ where: { id: bad.body.data.id }, data: { status: 'rejected' } });

  const report = (await get('/pm/reports/hours', adminToken)).body.data;
  expect(report.projects[0]).toMatchObject({ name: 'Website', total_hours: 4.5, pending_hours: 4.5, tagged_hours: 3, untagged_hours: 1.5, ideal_hours: 8 });
  expect(report.projects[0].tasks).toEqual([expect.objectContaining({ title: 'Login page', logged_hours: 3 })]);
  expect(report.projects[0].people).toEqual([{ name: 'Ann', hours: 4.5 }]);
  expect((await get('/pm/reports/hours?to=2000-01-01', adminToken)).body.data.total_hours).toBe(0);
  expect((await get('/pm/reports/hours', annToken)).body.data.projects).toEqual([]);
  expect((await get(`/pm/tickets/${ticket.id}`, adminToken)).body.data.logged_hours).toBe(3);
});
