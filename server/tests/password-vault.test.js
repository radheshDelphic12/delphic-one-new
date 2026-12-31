// Password Logger: passwords are stored encrypted, seen only by those given access, and access can be taken back.
process.env.VAULT_KEY = 'test-vault-key-0123456789-abcdefghij';
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
  await prisma.vaultEntry.deleteMany();
  await prisma.vaultManager.deleteMany();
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
  expect((await authed(request(app).get(`${API}/${id}/history`), c.ria.token)).status).toBe(403);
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

const patch = (token, path, body) => authed(request(app).patch(`${API}${path}`), token).send(body);
const del = (token, path) => authed(request(app).delete(`${API}${path}`), token);

test('an employee adds, edits and removes their own login; nobody else at their level sees it; an admin can restore it', async () => {
  const c = await seed();
  const made = await add(c.ria.token, login(c));
  expect(made.status).toBe(201);
  const id = made.body.data.id;
  const mine = (await list(c.ria.token)).entries[0];
  expect(mine).toMatchObject({ is_mine: true, can_edit: true, can_remove: true, can_manage: false });
  expect(mine.grants).toBeUndefined();
  expect((await patch(c.ria.token, `/${id}`, { title: 'Acme Jira (ops)' })).status).toBe(200);
  expect((await list(c.sam.token)).entries).toHaveLength(0);
  expect((await patch(c.sam.token, `/${id}`, { title: 'x' })).status).toBe(404);
  // sharing stays with admins and managers, and a company she does not work in is closed to her
  expect((await post(c.ria.token, `/${id}/grants`, { user_ids: [c.sam.user.id] })).status).toBe(404);
  expect((await add(c.ria.token, { ...login(c), org_id: c.other.id })).status).toBe(403);
  expect((await list(c.admin.token)).entries[0].owner.name).toBe('Ria');
  expect((await del(c.ria.token, `/${id}`)).status).toBe(200);
  expect((await list(c.ria.token)).entries).toHaveLength(0);
  const gone = (await authed(request(app).get(`${API}?removed=1`), c.admin.token)).body.data.entries;
  expect(gone.map((e) => e.id)).toEqual([id]);
  expect((await post(c.ria.token, `/${id}/restore`)).status).toBe(404);
  expect((await post(c.admin.token, `/${id}/restore`)).status).toBe(200);
  expect((await post(c.admin.token, `/${id}/owner/revoke`)).status).toBe(200);
  expect((await list(c.ria.token)).entries).toHaveLength(0);
});

test('shared access is view or edit, can be given for many logins at once, and tells the person', async () => {
  const c = await seed();
  const first = (await add(c.admin.token, login(c))).body.data.id;
  const second = (await add(c.admin.token, { ...login(c), title: 'Acme VPN' })).body.data.id;
  const shared = await post(c.admin.token, '/grants/bulk', { entry_ids: [first, second], user_ids: [c.ria.user.id] });
  expect(shared.body.data).toEqual({ shared: 2, people: 1 });
  expect(await prisma.notification.count({ where: { user_id: c.ria.user.id, type: 'vault_access_given' } })).toBe(1);
  expect((await patch(c.ria.token, `/${first}`, { password: 'changed' })).status).toBe(403);
  const grant = (await list(c.admin.token)).entries.find((e) => e.id === first).grants[0];
  expect((await patch(c.ria.token, `/grants/${grant.id}`, { level: 'edit' })).status).toBe(404);
  expect((await patch(c.admin.token, `/grants/${grant.id}`, { level: 'edit' })).status).toBe(200);
  expect((await patch(c.ria.token, `/${first}`, { password: 'changed' })).status).toBe(200);
  expect((await post(c.ria.token, `/${first}/reveal`)).body.data.password).toBe('changed');
  expect((await del(c.ria.token, `/${first}`)).status).toBe(403);
});

test('an admin names a password manager for their company, and takes it back', async () => {
  const c = await seed();
  const id = (await add(c.admin.token, login(c))).body.data.id;
  expect((await post(c.ria.token, '/managers', { org_id: c.master.id, user_id: c.ria.user.id })).status).toBe(403);
  expect((await post(c.otherAdmin.token, '/managers', { org_id: c.master.id, user_id: c.sam.user.id })).status).toBe(403);
  expect((await post(c.admin.token, '/managers', { org_id: c.master.id, user_id: c.ria.user.id })).status).toBe(200);
  expect((await list(c.admin.token)).managers).toMatchObject([{ name: 'Ria', active: true }]);
  expect((await list(c.ria.token)).entries[0]).toMatchObject({ id, can_manage: true });
  expect((await post(c.ria.token, `/${id}/grants`, { user_ids: [c.sam.user.id] })).status).toBe(200);
  // a manager cannot name more managers
  expect((await post(c.ria.token, '/managers', { org_id: c.master.id, user_id: c.sam.user.id })).status).toBe(403);
  expect((await del(c.admin.token, `/managers/${c.master.id}/${c.ria.user.id}`)).status).toBe(200);
  expect((await list(c.ria.token)).entries).toHaveLength(0);
});
