/** Cross-functional teams: made on the Group Dashboard (description, companies, members from several companies); an employee's teams set from their company. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let group; let alpha; let beta; let superToken; let adminToken; let ann; let bob; let annAlpha;
beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE cross_functional_team_members, cross_functional_teams CASCADE');
  group = await prisma.orgGroup.create({ data: { name: 'Cross Group' } });
  alpha = await createOrg({ name: 'Alpha Co', slug: 'alpha-co', org_group_id: group.id });
  beta = await createOrg({ name: 'Beta Co', slug: 'beta-co', org_group_id: group.id });
  const sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  superToken = (await loginAs(sup)).access_token;
  adminToken = superToken;
  ann = await createUser({ role: 'employee', name: 'Ann Alpha', withOrg: false });
  annAlpha = await createOrgMembership(ann.id, alpha.id, { role: 'employee' });
  bob = await createUser({ role: 'employee', name: 'Bob Beta', withOrg: false });
  await createOrgMembership(bob.id, beta.id, { role: 'employee' });
});
afterAll(async () => { await prisma.$disconnect(); });

const g = (m, url) => authed(request(app)[m](`/api/v1/group-teams${url}`), superToken);

test('a team spanning two companies, members from both, edit and delete; members must be in the chosen companies', async () => {
  const created = await g('post', '').send({ name: 'Growth squad', description: 'Sales + tech', company_ids: [alpha.id, beta.id] });
  expect(created.status).toBe(201);
  const id = created.body.data.id;
  const people = (await g('get', '/people')).body.data.map((p) => p.name);
  expect(people).toEqual(expect.arrayContaining(['Ann Alpha', 'Bob Beta']));
  const set = await g('put', `/${id}/members`).send({ members: [{ user_id: ann.id }, { user_id: bob.id }] });
  expect(set.status).toBe(200);
  expect(set.body.data.members.map((m) => [m.name, m.company])).toEqual([['Ann Alpha', 'Alpha Co'], ['Bob Beta', 'Beta Co']]);
  // a team only for Alpha cannot take Bob
  const alphaOnly = (await g('post', '').send({ name: 'Alpha ops', company_ids: [alpha.id] })).body.data;
  expect((await g('put', `/${alphaOnly.id}/members`).send({ members: [{ user_id: bob.id }] })).status).toBe(422);
  expect((await g('patch', `/${id}`).send({ description: 'Updated' })).body.data.description).toBe('Updated');
  const list = (await g('get', '')).body.data;
  expect(list.teams.map((t) => t.name)).toEqual(['Alpha ops', 'Growth squad']);
  expect(list.companies.map((c) => c.name)).toEqual(['Alpha Co', 'Beta Co']);
  expect((await g('delete', `/${alphaOnly.id}`)).status).toBe(200);
  expect((await g('get', '')).body.data.teams).toHaveLength(1);
});

test('from a company: the teams open to it, and an employee in several teams', async () => {
  const t1 = (await g('post', '').send({ name: 'Growth squad', company_ids: [alpha.id, beta.id] })).body.data;
  const t2 = (await g('post', '').send({ name: 'Everyone club', company_ids: [] })).body.data;
  await g('post', '').send({ name: 'Beta only', company_ids: [beta.id] });
  const c = (url) => authed(request(app).get(`/api/v1/cross-teams${url}`), adminToken);
  expect((await c('')).body.data.map((t) => t.name)).toEqual(['Everyone club', 'Growth squad']);
  const put = await authed(request(app).put(`/api/v1/cross-teams/people/${annAlpha.id}`), adminToken).send({ team_ids: [t1.id, t2.id] });
  expect(put.status).toBe(200);
  expect(put.body.data.teams.map((t) => t.name).sort()).toEqual(['Everyone club', 'Growth squad']);
  const betaOnly = (await g('get', '')).body.data.teams.find((t) => t.name === 'Beta only');
  expect((await authed(request(app).put(`/api/v1/cross-teams/people/${annAlpha.id}`), adminToken).send({ team_ids: [betaOnly.id] })).status).toBe(422);
  // a plain employee cannot use the group screen
  expect((await authed(request(app).get('/api/v1/group-teams'), (await loginAs(ann)).access_token)).status).toBe(403);
});

test('an employee sees the teams they are part of (member or lead), with the lead, companies and other members', async () => {
  const t1 = (await g('post', '').send({ name: 'Growth squad', description: 'Sales + tech', company_ids: [alpha.id, beta.id], lead_user_id: bob.id })).body.data;
  await g('put', `/${t1.id}/members`).send({ members: [{ user_id: ann.id }, { user_id: bob.id }] });
  await g('post', '').send({ name: 'Not mine', company_ids: [] });
  const annToken = (await loginAs(ann)).access_token;
  const mine = await authed(request(app).get('/api/v1/cross-teams/mine'), annToken);
  expect(mine.status).toBe(200);
  expect(mine.body.data).toHaveLength(1);
  expect(mine.body.data[0]).toMatchObject({ name: 'Growth squad', description: 'Sales + tech', is_lead: false, member_count: 2, lead: { name: 'Bob Beta' } });
  expect(mine.body.data[0].companies.map((c) => c.name).sort()).toEqual(['Alpha Co', 'Beta Co']);
  expect(mine.body.data[0].members.map((m) => [m.name, m.is_me])).toEqual([['Ann Alpha', true], ['Bob Beta', false]]);
  const bobMine = (await authed(request(app).get('/api/v1/cross-teams/mine'), (await loginAs(bob)).access_token)).body.data;
  expect(bobMine.map((t) => [t.name, t.is_lead])).toEqual([['Growth squad', true]]);
  // someone in no team gets an empty list
  const sup = (await authed(request(app).get('/api/v1/cross-teams/mine'), superToken)).body.data;
  expect(sup).toEqual([]);
});

test('every employee sees all the teams open to their company (whom to reach for what), their own marked, with emails', async () => {
  const it = (await g('post', '').send({ name: 'Laptops & IT', description: 'New laptops, repairs, access', company_ids: [], lead_user_id: bob.id })).body.data;
  await g('put', `/${it.id}/members`).send({ members: [{ user_id: bob.id }] });
  const growth = (await g('post', '').send({ name: 'Growth squad', company_ids: [alpha.id] })).body.data;
  await g('put', `/${growth.id}/members`).send({ members: [{ user_id: ann.id }] });
  await g('post', '').send({ name: 'Beta only', company_ids: [beta.id] });

  const annDir = (await authed(request(app).get('/api/v1/cross-teams/directory'), (await loginAs(ann)).access_token));
  expect(annDir.status).toBe(200);
  // Ann (Alpha) sees the group-wide team and Alpha's, not Beta's
  expect(annDir.body.data.map((t) => [t.name, t.is_member])).toEqual([['Growth squad', true], ['Laptops & IT', false]]);
  const laptops = annDir.body.data.find((t) => t.name === 'Laptops & IT');
  expect(laptops).toMatchObject({ description: 'New laptops, repairs, access', all_companies: true, lead: { name: 'Bob Beta' } });
  expect(laptops.lead.email).toMatch(/@/);
  expect(laptops.members[0]).toMatchObject({ name: 'Bob Beta', is_me: false });
  expect(laptops.members[0].email).toMatch(/@/);
  // "mine" stays the person's own teams only
  expect((await authed(request(app).get('/api/v1/cross-teams/mine'), (await loginAs(ann)).access_token)).body.data.map((t) => t.name)).toEqual(['Growth squad']);
});
