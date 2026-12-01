const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrgMembership, authed } = require('./helpers');

// Settings > Company: the Admin of the open workspace sets or removes its logo; anyone else is refused; only small images are taken.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

test('an Admin sets and removes the workspace logo; an employee cannot; only a small PNG / JPEG / WebP is taken', async () => {
  const admin = await createUser({ role: 'admin' });
  const { access_token: adminToken } = await loginAs(admin);
  const orgId = (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id;
  const set = await authed(request(app).patch('/api/v1/orgs/current/logo'), adminToken).send({ logo_url: PNG });
  expect(set.status).toBe(200);
  expect((await prisma.org.findUnique({ where: { id: orgId } })).logo_url).toBe(PNG);
  expect((await authed(request(app).patch('/api/v1/orgs/current/logo'), adminToken).send({ logo_url: 'https://evil.example/x.svg' })).status).toBe(422);
  expect((await authed(request(app).patch('/api/v1/orgs/current/logo'), adminToken).send({ logo_url: `data:image/png;base64,${'A'.repeat(95000)}` })).status).toBe(422);

  const emp = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(emp.id, orgId, { role: 'employee' });
  expect((await authed(request(app).patch('/api/v1/orgs/current/logo'), (await loginAs(emp)).access_token).send({ logo_url: null })).status).toBe(403);

  expect((await authed(request(app).patch('/api/v1/orgs/current/logo'), adminToken).send({ logo_url: null })).status).toBe(200);
  expect((await prisma.org.findUnique({ where: { id: orgId } })).logo_url).toBeNull();
});
