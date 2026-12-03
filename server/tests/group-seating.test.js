/** Group Dashboard > Seating: one seating plan for the offices of every group company; anybody of any group company can sit in a shared office. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let group; let alpha; let beta; let outsider; let superToken; let employeeToken; let office; let annAlpha; let bobBeta; let zedOutside;
beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE office_seats CASCADE');
  group = await prisma.orgGroup.create({ data: { name: 'Seat Group' } });
  alpha = await createOrg({ name: 'Alpha Co', slug: 'alpha-seat', org_group_id: group.id });
  beta = await createOrg({ name: 'Beta Co', slug: 'beta-seat', org_group_id: group.id });
  outsider = await createOrg({ name: 'Other Group Co', slug: 'other-seat' });
  const sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  superToken = (await loginAs(sup)).access_token;
  office = await prisma.location.create({ data: { org_id: alpha.id, name: 'Noida HQ', city: 'Noida' } });
  const ann = await createUser({ role: 'employee', name: 'Ann Alpha', withOrg: false });
  annAlpha = await createOrgMembership(ann.id, alpha.id, { role: 'employee' });
  await prisma.orgMembership.update({ where: { id: annAlpha.id }, data: { location_id: office.id } });
  employeeToken = (await loginAs(ann)).access_token;
  const bob = await createUser({ role: 'employee', name: 'Bob Beta', withOrg: false });
  bobBeta = await createOrgMembership(bob.id, beta.id, { role: 'employee' });
  const zed = await createUser({ role: 'employee', name: 'Zed Outside', withOrg: false });
  zedOutside = await createOrgMembership(zed.id, outsider.id, { role: 'employee' });
}, 60000); // the database wipe alone can take most of the default 20 s
afterAll(async () => { await prisma.$disconnect(); });

const g = (m, url, token = superToken) => authed(request(app)[m](`/api/v1/group-seating${url}`), token);

test('desks in a shared office take people from any group company; the company is shown; people outside the group are refused', async () => {
  const added = await g('post', '/seats').send({ location_id: office.id, prefix: 'D-', count: 3, zone: 'Floor 1' });
  expect(added.status).toBe(201);
  expect(added.body.data).toMatchObject({ added: 3 });

  let d = (await g('get', '')).body.data;
  expect(d.location).toMatchObject({ id: office.id, company: 'Alpha Co' });
  expect(d.seats.map((x) => x.label)).toEqual(['D-1', 'D-2', 'D-3']);
  expect(d.unseated.map((p) => p.name)).toEqual(['Ann Alpha']); // the office's own people
  expect(d.candidates.map((p) => p.name)).toEqual(expect.arrayContaining(['Ann Alpha', 'Bob Beta']));
  expect(d.candidates.map((p) => p.name)).not.toContain('Zed Outside');

  const [d1, d2] = d.seats;
  expect((await g('put', `/seats/${d1.id}/person`).send({ org_membership_id: annAlpha.id })).status).toBe(200);
  expect((await g('put', `/seats/${d2.id}/person`).send({ org_membership_id: bobBeta.id })).status).toBe(200); // Beta person in Alpha's office
  expect((await g('put', `/seats/${d2.id}/person`).send({ org_membership_id: zedOutside.id })).status).toBe(404);

  d = (await g('get', `?location_id=${office.id}`)).body.data;
  expect(d.seats.filter((x) => x.people.length).map((x) => [x.label, x.people[0].name, x.people[0].company])).toEqual([['D-1', 'Ann Alpha', 'Alpha Co'], ['D-2', 'Bob Beta', 'Beta Co']]);
  expect(d.summary).toMatchObject({ seats: 3, occupied: 2, free: 1, unseated: 0 });
  expect(d.summary.by_company).toEqual(expect.arrayContaining([{ company: 'Alpha Co', count: 1 }, { company: 'Beta Co', count: 1 }]));
  expect(d.candidates.map((p) => p.name)).not.toContain('Bob Beta'); // has a desk now

  // the company's own People > Seating shows the same desks
  const own = await prisma.officeSeat.findMany({ where: { location_id: office.id } });
  expect(own.every((x) => x.org_id === alpha.id)).toBe(true);

  // a taken desk cannot be deleted; a free one can; rename works
  expect((await g('delete', `/seats/${d2.id}`)).status).toBe(409);
  expect((await g('patch', `/seats/${d.seats[2].id}`).send({ label: 'D-9' })).body.data.label).toBe('D-9');
  expect((await g('delete', `/seats/${d.seats[2].id}`)).status).toBe(200);
  expect((await g('put', `/seats/${d2.id}/person`).send({ org_membership_id: null })).status).toBe(200);

  // an office of a company outside the group is not reachable
  const foreign = await prisma.location.create({ data: { org_id: outsider.id, name: 'Elsewhere' } });
  expect((await g('post', '/seats').send({ location_id: foreign.id, count: 1 })).status).toBe(404);
  // group superadmins only
  expect((await g('get', '', employeeToken)).status).toBe(403);
});
