jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

// Referred by (employees), project on an asset, ticket hours and dates, employment status on salary structures.

let org; let admin; let token; let ann; let bob;

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE pm_activity, pm_ticket_comments, pm_tickets, pm_project_members, pm_project_contracts, pm_projects, pm_statuses RESTART IDENTITY CASCADE');
  org = await createOrg({ name: 'Delphic Global', slug: 'delphic' });
  admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  token = (await loginAs(admin)).access_token;
  const a = await createUser({ role: 'employee', name: 'Ann', withOrg: false });
  ann = await createOrgMembership(a.id, org.id, { role: 'employee' });
  const b = await createUser({ role: 'employee', name: 'Bob', withOrg: false });
  bob = await createOrgMembership(b.id, org.id, { role: 'employee' });
});
afterAll(async () => { await prisma.$disconnect(); });

const get = (url) => authed(request(app).get(`/api/v1${url}`), token);
const post = (url, body) => authed(request(app).post(`/api/v1${url}`), token).send(body);
const patch = (url, body) => authed(request(app).patch(`/api/v1${url}`), token).send(body);

test('referred by is saved, listed and can be cleared', async () => {
  const saved = await patch(`/orgs/memberships/${ann.id}`, { referred_by: '  Bob  ' });
  expect(saved.status).toBe(200);
  expect(saved.body.data.referred_by).toBe('Bob');
  const list = await get('/orgs/memberships');
  expect(list.body.data.find((m) => m.id === ann.id).referred_by).toBe('Bob');
  expect((await patch(`/orgs/memberships/${ann.id}`, { referred_by: '' })).body.data.referred_by).toBeNull();
});

test('an asset can name the project it is used on, only of its own company', async () => {
  const project = await prisma.account.create({ data: { org_id: org.id, name: 'Devlabs', type: 'client', stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  const res = await post('/assets', { asset_type: 'Windows Laptop', project_account_id: project.id });
  expect(res.status).toBe(201);
  expect(res.body.data.project_account.name).toBe('Devlabs');
  expect((await patch(`/assets/${res.body.data.id}`, { project_account_id: null })).body.data.project_account).toBeNull();

  const other = await createOrg({ name: 'Other Co', slug: 'other', org_group_id: org.org_group_id, is_master_workspace: false });
  const foreign = await prisma.account.create({ data: { org_id: other.id, name: 'Theirs', type: 'client', stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  expect((await post('/assets', { asset_type: 'Mac Book', project_account_id: foreign.id })).status).toBe(422);
});

test('a ticket keeps ideal and actual hours with start and end dates', async () => {
  const project = (await post('/pm/projects', { name: 'Website' })).body.data;
  const made = await post(`/pm/projects/${project.id}/tickets`, { title: 'Login page', estimated_hours: 8, start_date: '2026-12-01', end_date: '2026-12-03' });
  expect(made.status).toBe(201);
  expect(made.body.data).toMatchObject({ estimated_hours: 8, actual_hours: null, start_date: '2026-12-01', end_date: '2026-12-03' });

  const id = made.body.data.id;
  const updated = await patch(`/pm/tickets/${id}`, { actual_hours: 10.5, end_date: '2026-12-04' });
  expect(updated.status).toBe(200);
  expect(updated.body.data).toMatchObject({ actual_hours: 10.5, end_date: '2026-12-04' });
  expect(updated.body.data.activity.map((a) => a.action)).toEqual(expect.arrayContaining(['actual_hours_changed', 'end_date_changed']));

  expect((await patch(`/pm/tickets/${id}`, { end_date: '2026-11-30' })).status).toBe(422);
  expect((await post(`/pm/projects/${project.id}/tickets`, { title: 'Bad dates', start_date: '2026-12-05', end_date: '2026-12-01' })).status).toBe(422);
  expect((await patch(`/pm/tickets/${id}`, { estimated_hours: null })).body.data.estimated_hours).toBeNull();
});

test('salary structures filter by employment status, and a date filter never makes an old version current', async () => {
  const structure = (membership, from, ctc) => prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: membership.id, effective_from: new Date(from), ctc, components: { basic: ctc }, created_by: admin.id } });
  await structure(ann, '2024-01-01', 1000);
  await structure(ann, '2025-01-01', 2000);
  await structure(bob, '2025-01-01', 3000);
  await prisma.orgMembership.update({ where: { id: bob.id }, data: { employment_status: 'notice_period' } });

  const rows = async (query) => (await get(`/payroll/salary-structures${query}`)).body.data;
  expect(await rows('')).toHaveLength(3);
  expect((await rows('?employment_status=notice_period')).map((r) => r.org_membership_id)).toEqual([bob.id]);
  expect((await rows('?employment_status=active')).map((r) => r.org_membership_id)).toEqual([ann.id, ann.id]);
  const old = await rows('?to=2024-12-31');
  expect(old).toHaveLength(1);
  expect(old[0].is_current).toBe(false);
  expect((await rows('?as_on=2024-06-01'))[0].is_current).toBe(true);
  expect((await get('/payroll/salary-structures?employment_status=nope')).status).toBeGreaterThanOrEqual(400);
  expect((await get('/payroll/salary-structures/missing?employment_status=terminated')).body.data).toEqual([]);
});
