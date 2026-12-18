/** Reports > Skills trend: requirements created and profiles added per skill, month by month; every number opens the records behind it. */
const { app, prisma, request, cleanDatabase, createUser, loginAs, authed, unique } = require('./helpers');

let admin;
let adminToken;
let org;

beforeEach(async () => {
  await cleanDatabase();
  admin = await createUser({ role: 'admin' });
  ({ access_token: adminToken } = await loginAs(admin));
  org = await prisma.org.findUnique({ where: { slug: 'test-org' } });
});
afterAll(async () => { await prisma.$disconnect(); });

const get = (path, token = adminToken) => authed(request(app).get(`/api/v1${path}`), token);
const RANGE = 'date_from=2026-01-01&date_to=2026-03-31';
const mkClient = (name) => prisma.account.create({ data: { org_id: org.id, type: 'client', name: name || unique('Client '), stage: 'active', owner_id: admin.id, origin_owner_id: admin.id } });
const mkReq = (client, at, primary, secondary = [], extra = {}) => prisma.requirement.create({
  data: { org_id: org.id, account_id: client.id, title: unique('Req '), req_type: 'recruitment', sales_owner_id: admin.id, seats_total: 1, created_at: new Date(at), primary_tech_stack: primary, secondary_tech_stack: secondary, ...extra },
});
const mkProfile = (at, primary, secondary = [], extra = {}) => prisma.profile.create({
  data: { name: unique('Cand '), total_experience_years: 4, source: 'direct', added_by: admin.id, created_at: new Date(at), primary_skills: primary, secondary_skills: secondary, ...extra },
});

async function seed() {
  const c1 = await mkClient('Alpha Client');
  const c2 = await mkClient('Beta Client');
  // January: Java x2 (one spelled "java "), Python x1; February: Python x2, AI/ML x1 (also lists Python as secondary); March: Salesforce x1
  const r = {};
  r.j1 = await mkReq(c1, '2026-01-10T06:00:00Z', ['Java', 'Spring']);
  r.j2 = await mkReq(c2, '2026-01-20T06:00:00Z', ['java ']);
  r.p1 = await mkReq(c1, '2026-01-25T06:00:00Z', ['Python']);
  r.p2 = await mkReq(c1, '2026-02-03T06:00:00Z', ['Python']);
  r.p3 = await mkReq(c2, '2026-02-12T06:00:00Z', ['PYTHON']);
  r.ai = await mkReq(c1, '2026-02-20T06:00:00Z', ['AI/ML'], ['Python']);
  r.sf = await mkReq(c2, '2026-03-05T06:00:00Z', ['Salesforce']);
  r.none = await mkReq(c1, '2026-03-06T06:00:00Z', []);
  await mkReq(c1, '2025-12-20T06:00:00Z', ['Java']); // outside the window
  await prisma.requirement.update({ where: { id: r.p3.id }, data: { deleted_at: new Date() } }); // a deleted one never counts
  // profiles
  await mkProfile('2026-01-15T06:00:00Z', ['Java']);
  await mkProfile('2026-02-10T06:00:00Z', ['Python', 'AI/ML']);
  await mkProfile('2026-02-11T06:00:00Z', ['python'], [], { source: 'vendor' });
  await mkProfile('2026-03-02T06:00:00Z', ['Salesforce']);
  await mkProfile('2026-03-03T06:00:00Z', []);
  return { c1, c2, ...r };
}

describe('GET /reports/skills-trend', () => {
  test('counts requirements and profiles per skill and month, spelling-insensitive, deleted and out-of-window excluded', async () => {
    await seed();
    const d = (await get(`/reports/skills-trend?${RANGE}`)).body.data;
    expect(d.months.map((m) => m.key)).toEqual(['2026-01', '2026-02', '2026-03']);
    const by = Object.fromEntries(d.skills.map((s) => [s.key, s]));
    expect(by.java.requirements).toMatchObject({ total: 2, by_month: { '2026-01': 2 } });
    expect(by.python.requirements).toMatchObject({ total: 2, by_month: { '2026-01': 1, '2026-02': 1 } }); // p3 is deleted; AI/ML lists Python only as secondary
    expect(by.python.profiles).toMatchObject({ total: 2, by_month: { '2026-02': 2 } });
    expect(by['ai/ml'].profiles.total).toBe(1);
    expect(by.salesforce).toMatchObject({ requirements: { total: 1, by_month: { '2026-03': 1 } }, profiles: { total: 1 } });
    expect(by.spring.requirements.total).toBe(1);
    expect(d.skills.find((s) => s.key === 'java').label).toBe('Java'); // the commonest spelling
    expect(d.summary).toMatchObject({ requirements: 7, profiles: 5, no_skills: { requirements: 1, profiles: 1 } });
    expect(d.clients.map((c) => c.name)).toEqual(['Alpha Client', 'Beta Client']);
  });

  test('"All skills" adds the secondary ones; Top N, skill search, client, type and source filters narrow the same data', async () => {
    const s = await seed();
    const all = (await get(`/reports/skills-trend?${RANGE}&skill_scope=all`)).body.data;
    expect(all.skills.find((x) => x.key === 'python').requirements.total).toBe(3);
    const top2 = (await get(`/reports/skills-trend?${RANGE}&top=3`)).body.data;
    expect(top2.skills).toHaveLength(3);
    expect(top2.summary.skills_matching).toBeGreaterThan(3);
    const found = (await get(`/reports/skills-trend?${RANGE}&search=sales`)).body.data;
    expect(found.skills.map((x) => x.key)).toEqual(['salesforce']);
    const beta = (await get(`/reports/skills-trend?${RANGE}&account_id=${s.c2.id}`)).body.data;
    expect(beta.summary.requirements).toBe(2); // j2 and sf (p3 is deleted)
    expect(beta.summary.profiles).toBe(5); // profiles are not tied to a client
    const vendor = (await get(`/reports/skills-trend?${RANGE}&source=vendor`)).body.data;
    expect(vendor.summary.profiles).toBe(1);
    expect((await get(`/reports/skills-trend?${RANGE}&req_type=project`)).body.data.summary.requirements).toBe(0);
    expect((await get('/reports/skills-trend?date_from=2026-03-01&date_to=2026-01-31')).status).toBe(422);
  });

  test('every number opens exactly the records it counts', async () => {
    const s = await seed();
    const d = (await get(`/reports/skills-trend?${RANGE}`)).body.data;
    const rec = async (q) => (await get(`/reports/skills-trend/records?${RANGE}&${q}`)).body.data;
    for (const sk of d.skills) {
      for (const metric of ['requirements', 'profiles']) {
        expect((await rec(`metric=${metric}&skill=${encodeURIComponent(sk.key)}`)).total).toBe(sk[metric].total);
        for (const [month, n] of Object.entries(sk[metric].by_month)) expect((await rec(`metric=${metric}&skill=${encodeURIComponent(sk.key)}&month=${month}`)).total).toBe(n);
      }
    }
    expect((await rec('metric=requirements&skill=*')).total).toBe(d.totals.requirements.total);
    expect((await rec('metric=profiles&skill=*&month=2026-02')).total).toBe(d.totals.profiles.by_month['2026-02']);
    const none = await rec('metric=requirements&skill=none');
    expect(none.total).toBe(1);
    expect(none.records[0].id).toBe(s.none.id);
    const java = await rec('metric=requirements&skill=java&month=2026-01');
    expect(java.records.map((r) => r.path).sort()).toEqual([`/requirements/${s.j1.id}`, `/requirements/${s.j2.id}`].sort());
    expect(java.records[0]).toMatchObject({ client: expect.objectContaining({ name: expect.any(String) }), seats_total: 1 });
    const prof = await rec('metric=profiles&skill=python');
    expect(prof.records.every((r) => r.path.startsWith('/profiles/'))).toBe(true);
    expect((await rec('metric=requirements')).total).toBe(d.summary.requirements);
  });

  test('open to admin, sales, BDA and recruiter; not to an employee', async () => {
    await seed();
    for (const role of ['sales', 'bda', 'recruiter']) {
      const u = await createUser({ role });
      const { access_token: t } = await loginAs(u);
      expect((await get(`/reports/skills-trend?${RANGE}`, t)).status).toBe(200);
    }
    const emp = await createUser({ role: 'employee' });
    const { access_token: t } = await loginAs(emp);
    expect((await get(`/reports/skills-trend?${RANGE}`, t)).status).toBe(403);
  });
});
