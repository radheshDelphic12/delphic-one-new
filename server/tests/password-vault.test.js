// Password Logger: passwords are stored encrypted, seen only by those given access, and access can be taken back.
process.env.VAULT_KEY = 'test-vault-key-0123456789-abcdefghij';
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
  await prisma.vaultEntry.deleteMany();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const API = '/api/v1/vault';

async function seed() {
  const master = await createOrg({ name: 'Delphic Global' });
  const other = await createOrg({ name: 'Gulati Foods', org_group_id: master.org_group_id, is_master_workspace: false });
  const person = async (name, role, org) => {
    const user = await createUser({ role, name });
    const membership = await createOrgMembership(user.id, org.id, { role });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  return {
    master, other,
    admin: await person('Paras', 'admin', master),
    otherAdmin: await person('Omi', 'admin', other),
    ria: await person('Ria', 'employee', master),
    sam: await person('Sam', 'employee', other),
  };
}

const list = async (token) => (await authed(request(app).get(API), token)).body.data;
const add = (token, body) => authed(request(app).post(API), token).send(body);
const post = (token, path, body = {}) => authed(request(app).post(`${API}${path}`), token).send(body);
const login = (c) => ({ org_id: c.master.id, kind: 'client', client_name: 'Acme', title: 'Acme Jira', username: 'ops@delphic.test', password: 'S3cret pass ' });

test('a password is stored encrypted and never listed; only those given access can open it', async () => {
  const c = await seed();
  expect((await add(c.ria.token, login(c))).status).toBe(403);
  const made = await add(c.admin.token, login(c));
  expect(made.status).toBe(201);
  const id = made.body.data.id;
  const row = await prisma.vaultEntry.findUnique({ where: { id } });
  expect(row.secret_enc).not.toContain('S3cret');
  expect(JSON.stringify(await list(c.admin.token))).not.toContain('S3cret');
  expect((await list(c.ria.token)).entries).toHaveLength(0);
  expect((await post(c.ria.token, `/${id}/reveal`)).status).toBe(404);
  expect((await post(c.otherAdmin.token, `/${id}/reveal`)).status).toBe(404);
  expect((await post(c.admin.token, `/${id}/grants`, { user_ids: [c.ria.user.id] })).status).toBe(200);
  const mine = (await list(c.ria.token)).entries;
  expect(mine).toHaveLength(1);
  expect(mine[0].grants).toBeUndefined();
  const shown = await post(c.ria.token, `/${id}/reveal`);
  expect(shown.body.data.password).toBe('S3cret pass ');
  expect(shown.headers['cache-control']).toContain('no-store');
  const history = (await authed(request(app).get(`${API}/${id}/history`), c.admin.token)).body.data.events;
  expect(history.some((e) => e.action === 'revealed' && e.by === 'Ria')).toBe(true);
  expect((await authed(request(app).get(`${API}/${id}/history`), c.ria.token)).status).toBe(404);
});

test('removing access stops it at once and asks for a new password until one is saved', async () => {
  const c = await seed();
  const { body } = await add(c.admin.token, login(c));
  const id = body.data.id;
  await post(c.admin.token, `/${id}/grants`, { user_ids: [c.ria.user.id, c.sam.user.id] });
  await post(c.ria.token, `/${id}/reveal`);
  const grant = (await list(c.admin.token)).entries[0].grants.find((g) => g.name === 'Ria');
  expect((await post(c.ria.token, `/grants/${grant.id}/revoke`)).status).toBe(404);
  expect((await post(c.admin.token, `/grants/${grant.id}/revoke`, { reason: 'Project over' })).status).toBe(200);
  expect((await post(c.ria.token, `/${id}/reveal`)).status).toBe(404);
  expect((await list(c.admin.token)).entries[0].change_password_because).toEqual(['Ria']);
  await authed(request(app).patch(`${API}/${id}`), c.admin.token).send({ password: 'new-one' });
  expect((await list(c.admin.token)).entries[0].change_password_because).toEqual([]);
});

test('access ends by itself when the person leaves or the last day passes; everything of a person can be removed at once', async () => {
  const c = await seed();
  const { body } = await add(c.admin.token, login(c));
  const id = body.data.id;
  expect((await post(c.admin.token, `/${id}/grants`, { user_ids: [c.ria.user.id], expires_at: '2020-01-01' })).status).toBe(422);
  await post(c.admin.token, `/${id}/grants`, { user_ids: [c.ria.user.id, c.sam.user.id] });
  await post(c.ria.token, `/${id}/reveal`);
  await prisma.orgMembership.update({ where: { id: c.ria.membership.id }, data: { employment_status: 'terminated' } });
  const entry = (await list(c.admin.token)).entries[0];
  expect(entry.grants.find((g) => g.name === 'Ria').status).toBe('left');
  expect(entry.change_password_because).toEqual(['Ria']);
  expect((await post(c.admin.token, `/people/${c.sam.user.id}/revoke`)).body.data.revoked).toBe(1);
  expect((await post(c.sam.token, `/${id}/reveal`)).status).toBe(404);
});

test('a company admin manages only their own company', async () => {
  const c = await seed();
  expect((await add(c.otherAdmin.token, login(c))).status).toBe(403);
  const { body } = await add(c.admin.token, login(c));
  expect((await list(c.otherAdmin.token)).entries).toHaveLength(0);
  expect((await authed(request(app).delete(`${API}/${body.data.id}`), c.otherAdmin.token)).status).toBe(404);
  expect((await authed(request(app).delete(`${API}/${body.data.id}`), c.admin.token)).status).toBe(200);
  expect((await list(c.admin.token)).entries).toHaveLength(0);
});
