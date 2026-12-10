/**
 * Adoption dashboard: the feature list is valid against the schema, screens are counted without anything private, usage is worked out
 * per company and person, and only an Admin (or the group admin) can open it.
 */
const { app, prisma, request, cleanDatabase, createUser, loginAs, authed } = require('./helpers');
const { FEATURES } = require('../src/modules/adoption/registry');
const { validateProbe } = require('../src/modules/adoption/probes');
const { normaliseScreen, featuresForScreen } = require('../src/modules/adoption/screens');

const get = (token, p, q) => authed(request(app).get(`/api/v1${p}`).query(q || {}), token);
const post = (token, p, b) => authed(request(app).post(`/api/v1${p}`), token).send(b);

describe('the feature list', () => {
  test('every feature has a key, a group, and a way to be counted', () => {
    const keys = new Set();
    for (const f of FEATURES) {
      expect(keys.has(f.key)).toBe(false);
      keys.add(f.key);
      expect(f.name && f.group && f.where).toBeTruthy();
      expect(['D', 'W', 'M', 'O']).toContain(f.use);
      expect(f.records.length + f.screens.length).toBeGreaterThan(0);
    }
    expect(FEATURES.length).toBeGreaterThan(200);
  });

  test('every record probe names a real table and column, and the right kind of person', () => {
    const problems = FEATURES.flatMap((f) => f.records.flatMap((p) => validateProbe(p).map((m) => `${f.key}: ${m}`)));
    expect(problems).toEqual([]);
  });

  test('a screen belongs to the feature that opens it', () => {
    expect(featuresForScreen('/attendance?section=leave')).toContain('ta.leave');
    expect(featuresForScreen('/requirements/:id')).toContain('rec.requirement-detail');
    expect(featuresForScreen('/finance?section=expenses&view=mine')).toContain('fi.my-claims');
  });
});

describe('screens are stored without anything private', () => {
  test('ids are removed, only tab choices are kept, public links are never counted', () => {
    expect(normaliseScreen('/requirements/3f2b8a1e-0c4d-4e6f-9a1b-2c3d4e5f6a7b?q=secret&page=2')).toBe('/requirements/:id');
    expect(normaliseScreen('/finance?section=Vendor-Invoices&search=acme')).toBe('/finance?section=vendor-invoices');
    expect(normaliseScreen('/letter-sign/abc123')).toBeNull();
    expect(normaliseScreen('/assessment/xyz')).toBeNull();
    expect(normaliseScreen('not a path')).toBeNull();
    expect(normaliseScreen('/a/' + 'b'.repeat(200))).toBeNull();
  });
});

describe('the dashboard', () => {
  let adminToken;
  let empToken;
  let emp;
  let org;

  beforeAll(async () => {
    await cleanDatabase();
    await prisma.$executeRawUnsafe('DELETE FROM feature_visits');
    const admin = await createUser({ role: 'admin', withOrg: true });
    emp = await createUser({ role: 'employee', withOrg: true });
    org = await prisma.org.findFirst({ where: { slug: 'test-org' } });
    adminToken = (await loginAs(admin)).access_token;
    empToken = (await loginAs(emp)).access_token;
  });

  test('opening a screen is counted once per tap, for anyone signed in', async () => {
    const a = await post(empToken, '/adoption/visit', { screen: '/calendar' });
    expect(a.status).toBe(200);
    await post(empToken, '/adoption/visit', { screen: '/calendar' });
    const rows = await prisma.$queryRawUnsafe(`SELECT hits FROM feature_visits WHERE screen = '/calendar'`);
    expect(rows.length).toBe(1);
    expect(rows[0].hits).toBe(2);
  });

  test('only an Admin can open the dashboard', async () => {
    expect((await get(empToken, '/adoption/overview')).status).toBe(403);
    expect((await get(adminToken, '/adoption/overview')).status).toBe(200);
  });

  test('usage is worked out per feature, with who used it and who did not', async () => {
    await prisma.$executeRawUnsafe('DELETE FROM feature_visits');
    await post(empToken, '/adoption/visit', { screen: '/calendar' });
    const res = await get(adminToken, '/adoption/overview', { days: 30 });
    expect(res.status).toBe(200);
    const all = res.body.data.groups.flatMap((g) => g.features);
    const calendar = all.find((f) => f.key === 'wb.calendar');
    expect(calendar.used).toBeGreaterThanOrEqual(1);
    expect(calendar.eligible).toBeGreaterThanOrEqual(calendar.used);
    expect(res.body.data.kpis.features).toBe(all.length);
    // a company without the module never sees its features
    expect(all.find((f) => f.key === 'zx.leads')).toBeUndefined();

    const people = await get(adminToken, '/adoption/features/wb.calendar/people', { days: 30 });
    expect(people.status).toBe(200);
    const mine = people.body.data.people.find((p) => p.person_id === emp.id);
    expect(mine.bucket).toBe('used');
    expect((await get(adminToken, '/adoption/features/nope/people')).status).toBe(404);
  });

  test('records count as use: a saved record makes its person a user of that feature', async () => {
    const mem = await prisma.orgMembership.findFirst({ where: { person_id: emp.id, org_id: org.id } });
    await prisma.$executeRawUnsafe(
      `INSERT INTO attendance_records (id, org_id, org_membership_id, date, check_in_at, status, updated_at) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, CURRENT_DATE, now(), 'present', now())`,
      org.id, mem.id
    );
    const res = await get(adminToken, '/adoption/overview', { days: 7 });
    const f = res.body.data.groups.flatMap((g) => g.features).find((x) => x.key === 'ta.attendance');
    expect(f.used).toBe(1);
    expect(f.records).toBe(1);
  });

  test('tickets, waiting requests and check-in answer in their own shape', async () => {
    const t = await get(adminToken, '/adoption/tickets');
    expect(t.status).toBe(200);
    expect(Array.isArray(t.body.data.categories)).toBe(true);
    const w = await get(adminToken, '/adoption/waiting');
    expect(w.status).toBe(200);
    expect(w.body.data.items.length).toBeGreaterThan(0);
    const c = await get(adminToken, '/adoption/checkin');
    expect(c.status).toBe(200);
    expect(c.body.data.orgs[0].people).toBeGreaterThan(0);
    const pv = await get(adminToken, '/adoption/people');
    expect(pv.status).toBe(200);
  });
});
