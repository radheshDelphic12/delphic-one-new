/** Group Dashboard > Settings: a workspace can be removed from the group (soft delete) and restored; nothing is erased. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let group; let alpha; let beta; let sup; let token; let worker;
beforeEach(async () => {
  await cleanDatabase();
  group = await prisma.orgGroup.create({ data: { name: 'Remove Group' } });
  alpha = await createOrg({ name: 'Alpha Co', slug: 'alpha-rm', org_group_id: group.id });
  beta = await createOrg({ name: 'Beta Co', slug: 'beta-rm', org_group_id: group.id, is_master_workspace: false });
  sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  token = (await loginAs(sup)).access_token;
  worker = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(worker.id, beta.id, { role: 'employee' });
}, 60000);
afterAll(async () => { await prisma.$disconnect(); });

const api = (m, url, t = token) => authed(request(app)[m](`/api/v1${url}`), t);
const names = async () => (await api('get', '/orgs')).body.data.map((o) => o.name);

test('removing needs the exact name and a reason; the company leaves the lists and the sign-in, and restore brings it back', async () => {
  const workerToken = (await loginAs(worker)).access_token;
  const remove = (id, body) => api('delete', `/orgs/${id}/workspace`).send(body);
  expect((await remove(beta.id, { confirm_name: 'Beta', reason: 'closed down' })).status).toBe(422);
  expect((await remove(beta.id, { confirm_name: 'Beta Co', reason: '' })).status).toBe(422);
  expect((await remove(alpha.id, { confirm_name: 'Alpha Co', reason: 'closed down' })).status).toBe(409); // the one you are in
  expect((await api('delete', `/orgs/${beta.id}/workspace`, workerToken).send({ confirm_name: 'Beta Co', reason: 'closed down' })).status).toBe(403);

  expect((await remove(beta.id, { confirm_name: 'beta co', reason: 'closed down' })).status).toBe(200);
  expect(await names()).toEqual(['Alpha Co']);
  expect((await api('get', '/orgs/removed')).body.data).toMatchObject([{ name: 'Beta Co', reason: 'closed down' }]);
  // nothing is erased, but nobody can work in it
  expect(await prisma.orgMembership.count({ where: { org_id: beta.id, person_id: worker.id } })).toBe(1);
  expect((await api('get', '/orgs/memberships', workerToken)).status).toBeGreaterThanOrEqual(401);
  await expect(loginAs(worker)).rejects.toThrow(/login failed/);
  expect((await api('post', '/auth/switch-org').send({ org_id: beta.id })).status).not.toBe(200);

  expect((await api('post', `/orgs/${beta.id}/restore`)).status).toBe(200);
  expect(await names()).toEqual(['Alpha Co', 'Beta Co']);
  expect((await api('get', '/orgs/removed')).body.data).toEqual([]);
});
