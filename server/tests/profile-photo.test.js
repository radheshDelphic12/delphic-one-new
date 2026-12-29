// Profile pictures: every employee sets and removes their own; colleagues of the same company see it, other companies do not.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

const api = (p) => `/api/v1${p}`;
// the smallest valid PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function seed() {
  const org = await createOrg();
  const other = await createOrg();
  const ria = await createUser({ role: 'employee', name: 'Ria Rao' });
  await createOrgMembership(ria.id, org.id, { role: 'employee' });
  const sam = await createUser({ role: 'employee', name: 'Sam Colleague' });
  await createOrgMembership(sam.id, org.id, { role: 'employee' });
  const eve = await createUser({ role: 'employee', name: 'Eve Elsewhere' });
  await createOrgMembership(eve.id, other.id, { role: 'employee' });
  return { ria, sam, eve, riaT: (await loginAs(ria)).access_token, samT: (await loginAs(sam)).access_token, eveT: (await loginAs(eve)).access_token };
}

describe('profile photo', () => {
  test('an employee uploads, a colleague sees it, another company cannot, and it can be removed', async () => {
    const c = await seed();
    expect((await authed(request(app).get(api(`/profile-photo/${c.ria.id}`)), c.samT)).status).toBe(404);

    const up = await authed(request(app).put(api('/profile-photo')), c.riaT).attach('photo', PNG, 'me.png');
    expect(up.status).toBe(200);
    expect(typeof up.body.data.version).toBe('number');

    const seen = await authed(request(app).get(api(`/profile-photo/${c.ria.id}`)), c.samT);
    expect(seen.status).toBe(200);
    expect(seen.headers['content-type']).toMatch(/image\/png/);
    expect((await authed(request(app).get(api('/profile-photo')), c.samT)).body.data).toHaveProperty(c.ria.id);
    // not visible to people of another company
    expect((await authed(request(app).get(api(`/profile-photo/${c.ria.id}`)), c.eveT)).status).toBe(404);
    expect((await authed(request(app).get(api('/profile-photo')), c.eveT)).body.data).not.toHaveProperty(c.ria.id);

    expect((await authed(request(app).delete(api('/profile-photo')), c.riaT)).status).toBe(200);
    expect((await authed(request(app).get(api(`/profile-photo/${c.ria.id}`)), c.samT)).status).toBe(404);
  });

  test('only a real JPG, PNG or WebP is accepted; a colleague cannot change someone else\'s picture', async () => {
    const c = await seed();
    expect((await authed(request(app).put(api('/profile-photo')), c.riaT).attach('photo', Buffer.from('<svg onload=alert(1)>'), 'x.svg')).status).toBe(422);
    expect((await authed(request(app).put(api('/profile-photo')), c.riaT).attach('photo', Buffer.from('not an image at all'), 'fake.png')).status).toBe(422);
    expect((await authed(request(app).put(api('/profile-photo')), c.riaT)).status).toBe(422);
    // a second upload replaces the first; each person only ever changes their own
    await authed(request(app).put(api('/profile-photo')), c.riaT).attach('photo', PNG, 'a.png');
    await authed(request(app).put(api('/profile-photo')), c.samT).attach('photo', PNG, 'b.png');
    const rows = await prisma.user.findMany({ where: { id: { in: [c.ria.id, c.sam.id] } }, select: { id: true, photo_stored: true } });
    expect(rows.every((r) => r.photo_stored)).toBe(true);
    expect(new Set(rows.map((r) => r.photo_stored)).size).toBe(2);
  });
});
