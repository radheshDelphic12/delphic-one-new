// People > Door access: several entry / exit doors per office, and who may use each.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const API = '/api/v1/door-access';

async function seed() {
  const org = await createOrg();
  const office = await prisma.location.create({ data: { org_id: org.id, name: 'Indore' } });
  const person = async (name, role) => {
    const user = await createUser({ role, name });
    const m = await createOrgMembership(user.id, org.id, { role });
    return { m, token: (await loginAs(user)).access_token };
  };
  return { office, admin: await person('Paras', 'admin'), ria: await person('Ria', 'employee') };
}

test('an office holds several doors; a selected door keeps its people; names do not repeat', async () => {
  const c = await seed();
  const add = (body) => authed(request(app).post(`${API}/doors`), c.admin.token).send({ location_id: c.office.id, ...body });
  expect((await add({ name: 'Main gate', direction: 'entry' })).status).toBe(201);
  expect((await add({ name: 'Back door', direction: 'exit' })).status).toBe(201);
  const server = await add({ name: 'Server room', access_mode: 'selected', person_ids: [c.ria.m.id] });
  expect(server.status).toBe(201);
  expect((await add({ name: 'Main gate' })).status).toBe(409);
  const { body } = await authed(request(app).get(API), c.admin.token);
  expect(body.data.doors.map((d) => [d.name, d.direction])).toEqual([['Back door', 'exit'], ['Main gate', 'entry'], ['Server room', 'both']]);
  expect(body.data.doors.find((d) => d.name === 'Server room').person_ids).toEqual([c.ria.m.id]);
  expect((await authed(request(app).delete(`${API}/doors/${server.body.data.id}`), c.admin.token)).status).toBe(200);
});

test('employees cannot see or change doors', async () => {
  const c = await seed();
  expect((await authed(request(app).get(API), c.ria.token)).status).toBe(403);
  expect((await authed(request(app).post(`${API}/doors`), c.ria.token).send({ location_id: c.office.id, name: 'x' })).status).toBe(403);
});
