// People > ID cards: cards for employees, contractors and staff, office by office, managed by admins only.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const API = '/api/v1/id-cards';

async function seed() {
  const org = await createOrg();
  const office = await prisma.location.create({ data: { org_id: org.id, name: 'Indore', legal_name: 'Delphic Pvt Ltd' } });
  const person = async (name, role, extra = {}) => {
    const user = await createUser({ role, name });
    const m = await createOrgMembership(user.id, org.id, { role, employee_code: extra.code });
    await prisma.orgMembership.update({ where: { id: m.id }, data: { location_id: office.id, worker_type: extra.worker_type || 'full_time_employee' } });
    return { user, m, token: (await loginAs(user)).access_token };
  };
  return { org, office, admin: await person('Paras', 'admin'), ria: await person('Ria', 'employee', { code: 'DLP-001' }), con: await person('Carl', 'employee', { worker_type: 'contractor' }) };
}

const save = (token, body) => authed(request(app).put(API), token).send(body);

test('employees and contractors are listed with their office; staff without an account are added by hand', async () => {
  const c = await seed();
  expect((await save(c.admin.token, { name: 'Sunil', designation: 'Security guard', location_id: c.office.id })).status).toBe(200);
  const { body } = await authed(request(app).get(API), c.admin.token);
  expect(body.data.offices[0].legal_name).toBe('Delphic Pvt Ltd');
  expect(Object.fromEntries(body.data.people.map((p) => [p.name, p.holder_type]))).toEqual({ Carl: 'contractor', Paras: 'employee', Ria: 'employee', Sunil: 'staff' });
  expect(body.data.people.find((p) => p.name === 'Ria').code).toBe('DLP-001');
});

test('an employee cannot list or change cards', async () => {
  const c = await seed();
  expect((await authed(request(app).get(API), c.ria.token)).status).toBe(403);
  expect((await save(c.ria.token, { name: 'x' })).status).toBe(403);
});

test('a photo is served to admins only; an access card number is used once', async () => {
  const c = await seed();
  const { body } = await save(c.admin.token, { membership_id: c.ria.m.id, access_card_no: 'RF-1', blood_group: 'B+' });
  const url = `${API}/${body.data.id}/photo`;
  expect((await authed(request(app).post(url), c.admin.token).attach('photo', Buffer.from('img'), 'ria.png')).status).toBe(201);
  expect((await authed(request(app).get(url), c.admin.token)).status).toBe(200);
  expect((await authed(request(app).get(url), c.ria.token)).status).toBe(403);
  expect((await save(c.admin.token, { membership_id: c.con.m.id, access_card_no: 'RF-1' })).status).toBe(409);
});

test('each person reads their own card only, contractors too', async () => {
  const c = await seed();
  await save(c.admin.token, { membership_id: c.ria.m.id, blood_group: 'O+', access_card_no: 'A-1' });
  const mine = (token) => authed(request(app).get(`${API}/mine`), token);
  const ria = (await mine(c.ria.token)).body.data;
  expect(ria.person).toMatchObject({ name: 'Ria', blood_group: 'O+', code: 'DLP-001' });
  expect(ria.person.access_card_no).toBeUndefined();
  expect(ria.office.legal_name).toBe('Delphic Pvt Ltd');
  expect((await mine(c.con.token)).body.data.person.name).toBe('Carl');
  expect((await authed(request(app).get(`${API}/mine/photo`), c.ria.token)).status).toBe(404);
});

test('the card takes the profile picture by default; a photo HR adds to the card wins', async () => {
  const c = await seed();
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const row = async () => (await authed(request(app).get(API), c.admin.token)).body.data.people.find((p) => p.membership_id === c.ria.m.id);
  expect((await row()).has_photo).toBe(false);
  expect((await authed(request(app).get(`${API}/mine/photo`), c.ria.token)).status).toBe(404);

  // Ria sets her profile picture (Settings > Account): no card row exists yet, and her card now has a photo
  expect((await authed(request(app).put('/api/v1/profile-photo'), c.ria.token).attach('photo', PNG, 'me.png')).status).toBe(200);
  expect(await row()).toMatchObject({ has_photo: true, photo_source: 'profile', id: null });
  expect((await authed(request(app).get(`${API}/mine/photo`), c.ria.token)).status).toBe(200);
  expect((await authed(request(app).get(`${API}/${c.ria.m.id}/photo`), c.admin.token)).status).toBe(200); // admin print, by membership
  expect((await authed(request(app).get(`${API}/mine`), c.ria.token)).body.data.person.has_photo).toBe(true);

  // HR adds a card photo: it wins, and removing nothing else changes
  const saved = await save(c.admin.token, { membership_id: c.ria.m.id, blood_group: 'B+' });
  expect((await authed(request(app).post(`${API}/${saved.body.data.id}/photo`), c.admin.token).attach('photo', Buffer.from('card-img'), 'card.png')).status).toBe(201);
  expect((await row()).photo_source).toBe('card');
  const served = await authed(request(app).get(`${API}/mine/photo`), c.ria.token).buffer(true).parse((res, cb) => { const d = []; res.on('data', (x) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); });
  expect(served.body.toString()).toBe('card-img');
  // someone without a profile picture or card photo still has none
  expect((await authed(request(app).get(`${API}/mine/photo`), c.con.token)).status).toBe(404);
});
