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
  expect(Object.keys(data.companies[0]).sort()).toEqual(['can_manage', 'description', 'headcount', 'id', 'industry', 'logo_url', 'milestones', 'name', 'slug', 'tagline']);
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

test('milestones are read by all; only admins of that company add, achieve and remove them', async () => {
  const c = await seed();
  const { companies } = await overview(c.otherAdmin.token);
  const idOf = (name) => companies.find((x) => x.name === name).id;
  const add = (token, name, body) => authed(request(app).post(`${API}/companies/${idOf(name)}/milestones`), token).send(body);
  expect((await add(c.ria.token, 'Gulati Foods', { title: 'x', projected_date: '2027-03-31' })).status).toBe(403);
  expect((await add(c.otherAdmin.token, 'Delphic Global', { title: 'x', projected_date: '2027-03-31' })).status).toBe(403);
  expect((await add(c.otherAdmin.token, 'Gulati Foods', { title: 'No date' })).status).toBe(422);
  const made = await add(c.otherAdmin.token, 'Gulati Foods', { title: 'First plant', projected_date: '2027-03-31' });
  expect(made.status).toBe(201);
  await add(c.admin.token, 'Gulati Foods', { title: 'Company formed', achieved_date: '2025-04-01' });
  const url = `${API}/milestones/${made.body.data.id}`;
  expect((await authed(request(app).patch(url), c.ria.token).send({ achieved_date: '2026-12-01' })).status).toBe(403);
  expect((await authed(request(app).patch(url), c.otherAdmin.token).send({ projected_date: null })).status).toBe(422);
  expect((await authed(request(app).patch(url), c.otherAdmin.token).send({ achieved_date: '2026-12-01' })).status).toBe(200);
  const seen = (await overview(c.ria.token)).companies.find((x) => x.name === 'Gulati Foods').milestones;
  expect(seen.map((m) => [m.title, m.projected_date, m.achieved_date])).toEqual([['Company formed', null, '2025-04-01'], ['First plant', '2027-03-31', '2026-12-01']]);
  expect((await authed(request(app).delete(url), c.ria.token)).status).toBe(403);
  expect((await authed(request(app).delete(url), c.otherAdmin.token)).status).toBe(200);
  expect((await overview(c.ria.token)).companies.find((x) => x.name === 'Gulati Foods').milestones).toHaveLength(1);
});

test('companies of our other holding groups are seen by all, but not managed by the master admin; a customer group is not ours', async () => {
  const c = await seed();
  const sister = await prisma.orgGroup.create({ data: { name: 'Sister Group' } });
  const customer = await prisma.orgGroup.create({ data: { name: 'Buyer Group', kind: 'customer' } });
  await createOrg({ name: 'Sister Mining', org_group_id: sister.id, is_master_workspace: false });
  await createOrg({ name: 'Buyer Co', org_group_id: customer.id, is_master_workspace: false });
  const names = async (token) => (await overview(token)).companies.map((x) => x.name);
  expect(await names(c.ria.token)).toEqual(['Delphic Global', 'Gulati Foods', 'Sister Mining']);
  expect(await names(c.sam.token)).toContain('Sister Mining');
  const forAdmin = (await overview(c.admin.token)).companies;
  expect(forAdmin.find((x) => x.name === 'Sister Mining').can_manage).toBe(false);
  expect(forAdmin.find((x) => x.name === 'Gulati Foods').can_manage).toBe(true);
});

test('a group milestone is for those who manage everything; announced milestones reach every employee between the dates', async () => {
  const c = await seed();
  const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  const add = (token, body) => authed(request(app).post(`${API}/milestones`), token).send(body);
  const base = { title: 'Ten companies', achieved_date: day(-3) };
  expect((await add(c.otherAdmin.token, base)).status).toBe(403);
  expect((await add(c.admin.token, { ...base, announce_from: day(0) })).status).toBe(422);
  expect((await add(c.admin.token, { ...base, announce_from: day(2), announce_until: day(1) })).status).toBe(422);
  const live = await add(c.admin.token, { ...base, announce_from: day(-2), announce_until: day(5) });
  expect(live.status).toBe(201);
  await add(c.admin.token, { ...base, title: 'Later', announce_from: day(10), announce_until: day(12) });
  const announced = async (token) => (await authed(request(app).get(`${API}/announcements`), token)).body.data.items.map((i) => i.title);
  expect(await announced(c.sam.token)).toEqual(['Ten companies']);
  expect((await overview(c.ria.token)).group_milestones.map((m) => m.title).sort()).toEqual(['Later', 'Ten companies']);
  expect((await authed(request(app).patch(`${API}/milestones/${live.body.data.id}`), c.admin.token).send({ announce_from: null, announce_until: null })).status).toBe(200);
  expect(await announced(c.sam.token)).toEqual([]);
});

test('headcount growth is given month by month for the group and each company, as numbers only', async () => {
  const c = await seed();
  const data = await overview(c.ria.token);
  expect(data.growth.months).toHaveLength(12);
  expect(data.growth.group[11]).toBe(4);
  const gulati = data.companies.find((x) => x.name === 'Gulati Foods');
  expect(gulati.headcount).toHaveLength(12);
  expect(gulati.headcount[11]).toBe(2);
});
