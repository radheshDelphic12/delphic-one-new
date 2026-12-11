/** Group Dashboard > Map: places with coordinates from every group company, tagged with the company; the others listed to be placed. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let group; let alpha; let beta; let outsider; let superToken; let employeeToken; let sup;
beforeEach(async () => {
  await cleanDatabase();
  group = await prisma.orgGroup.create({ data: { name: 'Map Group' } });
  alpha = await createOrg({ name: 'Alpha Co', slug: 'alpha-map', org_group_id: group.id });
  beta = await createOrg({ name: 'Beta Co', slug: 'beta-map', org_group_id: group.id });
  outsider = await createOrg({ name: 'Other Co', slug: 'other-map' });
  sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  superToken = (await loginAs(sup)).access_token;
  const emp = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(emp.id, alpha.id, { role: 'employee' });
  employeeToken = (await loginAs(emp)).access_token;
}, 60000); // the database wipe alone can take most of the default 20 s
afterAll(async () => { await prisma.$disconnect(); });

const g = (m, url, token = superToken) => authed(request(app)[m](`/api/v1/group-map${url}`), token);

test('offices, clients and projects of every group company with coordinates are on the map; the rest can be placed from the list', async () => {
  const hq = await prisma.location.create({ data: { org_id: alpha.id, name: 'Noida HQ', city: 'Noida', latitude: 28.5355, longitude: 77.391 } });
  const pune = await prisma.location.create({ data: { org_id: beta.id, name: 'Pune', city: 'Pune' } });
  await prisma.location.create({ data: { org_id: outsider.id, name: 'Not ours', latitude: 1, longitude: 1 } });
  const client = await prisma.account.create({ data: { org_id: beta.id, type: 'client', name: 'Ginnar Tech', stage: 'active', owner_id: sup.id, origin_owner_id: sup.id } });
  await prisma.account.create({ data: { org_id: beta.id, type: 'client', name: 'Just a lead', stage: 'lead', owner_id: sup.id, origin_owner_id: sup.id } });
  const project = await prisma.account.create({ data: { org_id: alpha.id, type: 'client', name: 'Ginnar Tech', is_project: true, project_name: 'Data Lake', project_code: 'P01', stage: 'active', owner_id: sup.id, origin_owner_id: sup.id, latitude: 12.97, longitude: 77.59 } });

  let d = (await g('get', '')).body.data;
  expect(d.companies.map((c) => c.name)).toEqual(['Alpha Co', 'Beta Co']);
  expect(d.points.map((p) => [p.kind, p.name, p.company, p.lat])).toEqual([['office', 'Noida HQ', 'Alpha Co', 28.5355], ['project', 'P01 Data Lake', 'Alpha Co', 12.97]]); // sorted by name
  // active clients and offices without a point are listed; leads are not
  expect(d.missing.map((m) => [m.kind, m.name])).toEqual(expect.arrayContaining([['office', 'Pune'], ['client', 'Ginnar Tech']]));
  expect(d.missing.map((m) => m.name)).not.toContain('Just a lead');

  expect((await g('put', '/coordinates').send({ kind: 'office', id: pune.id, latitude: 18.52, longitude: 73.85 })).status).toBe(200);
  expect((await g('put', '/coordinates').send({ kind: 'client', id: client.id, latitude: 19.07, longitude: 72.88 })).status).toBe(200);
  d = (await g('get', '')).body.data;
  expect(d.points.find((p) => p.id === pune.id)).toMatchObject({ kind: 'office', company: 'Beta Co', lat: 18.52, lng: 73.85 });
  expect(d.points.find((p) => p.id === client.id)).toMatchObject({ kind: 'client', company: 'Beta Co' });

  // clearing takes it off the map
  expect((await g('put', '/coordinates').send({ kind: 'project', id: project.id, latitude: null, longitude: null })).status).toBe(200);
  expect((await g('get', '')).body.data.points.map((p) => p.id)).not.toContain(project.id);
  // the wrong kind, a place outside the group, half a pair and bad values are refused
  expect((await g('put', '/coordinates').send({ kind: 'project', id: client.id, latitude: 1, longitude: 1 })).status).toBe(404);
  const foreign = await prisma.location.findFirst({ where: { org_id: outsider.id } });
  expect((await g('put', '/coordinates').send({ kind: 'office', id: foreign.id, latitude: 1, longitude: 1 })).status).toBe(404);
  expect((await g('put', '/coordinates').send({ kind: 'office', id: hq.id, latitude: 1, longitude: null })).status).toBe(422);
  expect((await g('put', '/coordinates').send({ kind: 'office', id: hq.id, latitude: 95, longitude: 1 })).status).toBe(422);
  // group superadmins only
  expect((await g('get', '', employeeToken)).status).toBe(403);
});

test('every office of a client or vendor with coordinates is its own point, and that client is no longer listed as missing', async () => {
  const mk = (type, name) => prisma.account.create({ data: { org_id: alpha.id, type, name, stage: 'active', owner_id: sup.id, origin_owner_id: sup.id } });
  const client = await mk('client', 'Acme');
  const vendor = await mk('vendor', 'Staffer');
  await prisma.accountOffice.createMany({ data: [
    { account_id: client.id, label: 'Delhi', latitude: 28.6, longitude: 77.2 },
    { account_id: client.id, label: 'Pune', latitude: 18.5, longitude: 73.8 },
    { account_id: client.id, label: 'No point yet' },
    { account_id: vendor.id, label: 'Indore', latitude: 22.7, longitude: 75.8 },
  ] });
  const d = (await g('get', '')).body.data;
  expect(d.points.map((p) => [p.kind, p.name, p.editable])).toEqual([['client', 'Acme - Delhi', false], ['client', 'Acme - Pune', false], ['vendor', 'Staffer - Indore', false]]);
  expect(d.missing.map((m) => m.name)).not.toContain('Acme');
});
