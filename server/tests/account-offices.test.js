/** Accounts: a client or vendor can have several offices, each with a latitude / longitude; whoever may edit the account manages them. */
const { app, prisma, request, cleanDatabase, createUser, loginAs, authed, unique } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); }, 60000);
afterAll(async () => { await prisma.$disconnect(); });

test('offices are added, changed and removed on client and vendor accounts; coordinates come in pairs', async () => {
  const admin = await createUser({ role: 'admin' });
  const { access_token: token } = await loginAs(admin);
  const org = await prisma.org.findUnique({ where: { slug: 'test-org' } });
  const vendor = await prisma.account.create({ data: { org_id: org.id, type: 'vendor', name: unique('Vendor '), stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
  const api = (m, url, t = token) => authed(request(app)[m](`/api/v1/accounts/${vendor.id}/offices${url}`), t);

  const pune = await api('post', '').send({ label: 'Pune', city: 'Pune', latitude: '18.5204', longitude: '73.8567' });
  expect(pune.status).toBe(201);
  expect(pune.body.data).toMatchObject({ label: 'Pune', latitude: 18.5204, longitude: 73.8567 });
  expect((await api('post', '').send({ label: 'Noida', latitude: '', longitude: '' })).body.data).toMatchObject({ latitude: null, longitude: null });
  expect((await api('post', '').send({ label: 'Half', latitude: 10 })).status).toBe(422);
  expect((await api('post', '').send({ label: 'Bad', latitude: 200, longitude: 1 })).status).toBe(422);
  expect((await api('get', '')).body.data.map((o) => o.label)).toEqual(['Pune', 'Noida']);

  expect((await api('patch', `/${pune.body.data.id}`).send({ label: 'Pune HQ', latitude: 18.6, longitude: 73.9 })).body.data).toMatchObject({ label: 'Pune HQ', latitude: 18.6 });
  // a recruiter reads them but cannot change them
  const { access_token: recruiter } = await loginAs(await createUser({ role: 'recruiter' }));
  expect((await api('get', '', recruiter)).status).toBe(200);
  expect((await api('delete', `/${pune.body.data.id}`, recruiter)).status).toBe(403);
  expect((await api('delete', `/${pune.body.data.id}`)).status).toBe(200);
  expect((await api('get', '')).body.data).toHaveLength(1);
});
