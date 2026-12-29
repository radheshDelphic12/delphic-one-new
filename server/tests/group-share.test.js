// Our Group: every employee of the group sees the operating companies and the documents shared with them; only those who manage them upload.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
  await prisma.groupShareDoc.deleteMany();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const API = '/api/v1/our-group';

async function seed() {
  const master = await createOrg({ name: 'Delphic Global' });
  const other = await createOrg({ name: 'Gulati Foods', org_group_id: master.org_group_id, is_master_workspace: false });
  const person = async (name, role, org) => {
    const user = await createUser({ role, name });
    await createOrgMembership(user.id, org.id, { role });
    return { user, token: (await loginAs(user)).access_token };
  };
  return {
    master, other,
    admin: await person('Paras', 'admin', master),
    otherAdmin: await person('Omi', 'admin', other),
    ria: await person('Ria', 'employee', master),
    sam: await person('Sam', 'employee', other),
  };
}

const overview = async (token) => (await authed(request(app).get(API), token)).body.data;
const upload = (token, fields, name = 'deck.pptx') => {
  let req = authed(request(app).post(`${API}/documents`), token);
  Object.entries(fields).forEach(([k, v]) => { req = req.field(k, v); });
  return req.attach('file', Buffer.from('demo'), name);
};

test('employees of every company see the operating companies, with no ownership or money', async () => {
  const c = await seed();
  const data = await overview(c.sam.token);
  expect(data.companies.map((x) => x.name)).toEqual(['Delphic Global', 'Gulati Foods']);
  expect(Object.keys(data.companies[0]).sort()).toEqual(['can_manage', 'description', 'id', 'industry', 'logo_url', 'name', 'slug', 'tagline']);
  expect(data.can_manage_common).toBe(false);
});

test('a document is visible to all, to the chosen people, or to none', async () => {
  const c = await seed();
  expect((await upload(c.admin.token, { title: 'For all', visibility: 'all' })).status).toBe(201);
  expect((await upload(c.admin.token, { title: 'For Ria', visibility: 'some', viewer_ids: JSON.stringify([c.ria.user.id]) })).status).toBe(201);
  const hidden = await upload(c.admin.token, { title: 'Hidden', visibility: 'none' });
  const titles = async (token) => (await overview(token)).documents.map((d) => d.title).sort();
  expect(await titles(c.ria.token)).toEqual(['For Ria', 'For all']);
  expect(await titles(c.sam.token)).toEqual(['For all']);
  expect(await titles(c.admin.token)).toEqual(['For Ria', 'For all', 'Hidden']);
  expect((await authed(request(app).get(`${API}/documents/${hidden.body.data.id}/file`), c.ria.token)).status).toBe(404);
});

test('employees cannot upload; a company admin manages only their own company', async () => {
  const c = await seed();
  expect((await upload(c.ria.token, { title: 'x' })).status).toBe(403);
  expect((await upload(c.otherAdmin.token, { title: 'common' })).status).toBe(403);
  const { companies } = await overview(c.otherAdmin.token);
  const idOf = (name) => companies.find((x) => x.name === name).id;
  expect((await upload(c.otherAdmin.token, { title: 'ours', company_id: idOf('Gulati Foods') })).status).toBe(201);
  expect((await upload(c.otherAdmin.token, { title: 'theirs', company_id: idOf('Delphic Global') })).status).toBe(403);
});

test('access can be changed and a document removed by those who manage it only', async () => {
  const c = await seed();
  const { body } = await upload(c.admin.token, { title: 'Deck' });
  const url = `${API}/documents/${body.data.id}`;
  expect((await authed(request(app).patch(url), c.ria.token).send({ visibility: 'none' })).status).toBe(403);
  expect((await authed(request(app).patch(url), c.admin.token).send({ visibility: 'some', viewer_ids: [c.sam.user.id] })).status).toBe(200);
  expect((await overview(c.ria.token)).documents).toHaveLength(0);
  expect((await authed(request(app).get(`${url}/file`), c.sam.token)).status).toBe(200);
  expect((await authed(request(app).delete(url), c.admin.token)).status).toBe(200);
  expect((await overview(c.sam.token)).documents).toHaveLength(0);
});

test('a company description is read by all and edited by admins of that company only', async () => {
  const c = await seed();
  const { companies } = await overview(c.otherAdmin.token);
  const idOf = (name) => companies.find((x) => x.name === name).id;
  const put = (token, name, description) => authed(request(app).put(`${API}/companies/${idOf(name)}`), token).send({ description });
  expect((await put(c.ria.token, 'Gulati Foods', 'no')).status).toBe(403);
  expect((await put(c.otherAdmin.token, 'Delphic Global', 'no')).status).toBe(403);
  expect((await put(c.otherAdmin.token, 'Gulati Foods', 'We make food.')).status).toBe(200);
  expect((await overview(c.ria.token)).companies.find((x) => x.name === 'Gulati Foods').description).toBe('We make food.');
});
