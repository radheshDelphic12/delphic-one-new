const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const env = require('../src/config/env');

const KEY = 'test-automation-key-0123456789abcdef0123';

beforeAll(() => {
  env.zephyrAutomation.key = KEY;
  env.zephyrAutomation.orgSlug = 'zephyr-co';
});
beforeEach(async () => {
  await cleanDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function setupZephyr(slug = 'zephyr-co') {
  const org = await createOrg({ name: `Zephyr ${slug}`, slug });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['zephyr'] } });
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const { access_token } = await loginAs(admin);
  return { org, admin, token: access_token };
}
async function addMember(org, accessRole) {
  const user = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(user.id, org.id, { role: 'employee' });
  await prisma.zxPerson.create({ data: { org_id: org.id, name: user.name, user_id: user.id, access_role: accessRole } });
  const { access_token } = await loginAs(user);
  return { user, token: access_token };
}
const api = (token) => ({
  get: (path) => authed(request(app).get(`/api/v1/zephyr${path}`), token),
  post: (path, body) => authed(request(app).post(`/api/v1/zephyr${path}`), token).send(body),
  patch: (path, body) => authed(request(app).patch(`/api/v1/zephyr${path}`), token).send(body),
  del: (path) => authed(request(app).delete(`/api/v1/zephyr${path}`), token),
});
const bot = {
  post: (path, body, key = KEY) => request(app).post(`/api/v1/public/zephyr-automation${path}`).set('x-automation-key', key).send(body),
  get: (path, key = KEY) => request(app).get(`/api/v1/public/zephyr-automation${path}`).set('x-automation-key', key),
  patch: (path, body, key = KEY) => request(app).patch(`/api/v1/public/zephyr-automation${path}`).set('x-automation-key', key).send(body),
};
const row = (over = {}) => ({ company: 'Skyline Developers', website: 'https://www.skyline.example/about', person_name: 'Asha Rao', role: 'CEO', source_url: 'https://news.example/skyline', city: 'Gurugram', ...over });

describe('automation endpoints: key and org', () => {
  test('closed (404) when no key is configured, 401 on a wrong or missing key', async () => {
    await setupZephyr();
    env.zephyrAutomation.key = null;
    expect((await bot.get('/prospects')).status).toBe(404);
    env.zephyrAutomation.key = KEY;
    expect((await bot.get('/prospects', 'wrong-key')).status).toBe(401);
    expect((await request(app).get('/api/v1/public/zephyr-automation/prospects')).status).toBe(401);
    expect((await bot.get('/prospects')).status).toBe(200);
  });

  test('closed when the company has no Zephyr module', async () => {
    const { org } = await setupZephyr();
    await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: [] } });
    expect((await bot.get('/prospects')).status).toBe(404);
  });
});

describe('automation ingest', () => {
  test('stores rows, refuses a row without a source link, and skips duplicates', async () => {
    const { org } = await setupZephyr();
    const res = await bot.post('/prospects/bulk', {
      run_id: 'run-1',
      industry: 'Real estate',
      prospects: [
        row(),
        row({ person_name: 'Vikram Sethi', role: 'MD' }),
        row({ person_name: 'No Source', source_url: undefined }),
        row({ website: 'http://skyline.example', person_name: 'ASHA  RAO' }), // same company domain + same person
        { person_name: 'No company' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ created: 2, updated: 0, duplicates: 1 });
    expect(res.body.data.rejected.map((r) => r.index).sort()).toEqual([2, 4]);
    const rows = await prisma.zxLeadProspect.findMany({ where: { org_id: org.id }, orderBy: { person_name: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: 'new', run_id: 'run-1', industry: 'Real estate', city: 'Gurugram' });
  });

  test('a repeat run fills only the empty fields and never changes the status or a person edit', async () => {
    const { org } = await setupZephyr();
    await bot.post('/prospects/bulk', { prospects: [row()] });
    const first = await prisma.zxLeadProspect.findFirst({ where: { org_id: org.id } });
    await prisma.zxLeadProspect.update({ where: { id: first.id }, data: { role: 'Founder and CEO', status: 'reviewed' } });
    const again = await bot.post('/prospects/bulk', { prospects: [row({ role: 'CEO', email: 'Asha@Skyline.example' })] });
    expect(again.body.data).toMatchObject({ created: 0, updated: 1 });
    const after = await prisma.zxLeadProspect.findUnique({ where: { id: first.id } });
    expect(after).toMatchObject({ role: 'Founder and CEO', status: 'reviewed', email: 'asha@skyline.example' });
    const third = await bot.post('/prospects/bulk', { prospects: [row({ person_name: 'Someone Else', email: 'asha@skyline.example' })] });
    expect(third.body.data.duplicates).toBe(1); // same email = same person
  });

  test('a batch over the limit is refused', async () => {
    await setupZephyr();
    const res = await bot.post('/prospects/bulk', { prospects: Array.from({ length: 201 }, (_, i) => row({ person_name: `P${i}` })) });
    expect(res.status).toBe(422);
  });
});

describe('automation report-back', () => {
  test('mail is recorded only after a person reviewed the prospect', async () => {
    const { org, token } = await setupZephyr();
    await bot.post('/prospects/bulk', { prospects: [row()] });
    const p = await prisma.zxLeadProspect.findFirst({ where: { org_id: org.id } });
    const enrich = await bot.patch(`/prospects/${p.id}`, { email: 'asha@skyline.example', phone: '+91 99999 00000' });
    expect(enrich.status).toBe(200);
    expect(enrich.body.data).toMatchObject({ email: 'asha@skyline.example', needs_contact: false });
    expect((await bot.patch(`/prospects/${p.id}`, { status: 'mailed' })).status).toBe(409);
    expect((await bot.patch(`/prospects/${p.id}`, { status: 'replied' })).status).toBe(409);
    expect((await bot.patch(`/prospects/${p.id}`, { status: 'promoted' })).status).toBe(422); // the automation cannot set any other status
    await api(token).post('/prospects/bulk-action', { ids: [p.id], action: 'review' });
    const mailed = await bot.patch(`/prospects/${p.id}`, { status: 'mailed', channel: 'email' });
    expect(mailed.status).toBe(200);
    expect(mailed.body.data).toMatchObject({ status: 'mailed', channel: 'email' });
    expect(mailed.body.data.last_contacted_at).toBeTruthy();
    expect((await bot.patch(`/prospects/${p.id}`, { status: 'replied' })).body.data.status).toBe('replied');
    const queue = (await bot.get('/prospects?status=reviewed')).body.data;
    expect(queue).toHaveLength(0);
  });

  test('needs_contact lists only the prospects without an email', async () => {
    const { org } = await setupZephyr();
    await bot.post('/prospects/bulk', { prospects: [row(), row({ person_name: 'Has Mail', email: 'has@skyline.example' })] });
    const list = (await bot.get('/prospects?status=new&needs_contact=true')).body.data;
    expect(list).toHaveLength(1);
    expect(list[0].person_name).toBe('Asha Rao');
    expect(await prisma.zxLeadProspect.count({ where: { org_id: org.id } })).toBe(2);
  });
});

describe('real estate investors: companies and individuals', () => {
  const investor = (over = {}) => ({ kind: 'individual', person_name: 'Rohan Mehta', role: 'Angel investor', investor_type: 'HNI', interest: 'Bought two Grade A office floors in BKC (2025)', source_url: 'https://news.example/rohan-bkc', linkedin_url: 'https://www.linkedin.com/in/rohan-mehta/', city: 'Mumbai', ...over });

  test('an individual investor needs no company, a company still needs one, and the type is kept', async () => {
    const { token } = await setupZephyr();
    const res = await bot.post('/prospects/bulk', { prospects: [investor(), { kind: 'individual', source_url: 'https://x.example/a' }, { kind: 'company', person_name: 'No Company', source_url: 'https://x.example/b' }, row({ company: 'Fund One', kind: 'company', investor_type: 'Fund', interest: 'REIT sponsor' })] });
    expect(res.status).toBe(201);
    expect(res.body.data.created).toBe(2);
    expect(res.body.data.rejected.map((r) => r.reason).join(' ')).toMatch(/person name/);
    expect(res.body.data.rejected.map((r) => r.reason).join(' ')).toMatch(/company name/);
    const list = (await api(token).get('/prospects')).body.data;
    const person = list.find((r) => r.kind === 'individual');
    expect(person).toMatchObject({ company: null, display_name: 'Rohan Mehta', investor_type: 'HNI', interest: expect.stringMatching(/BKC/) });
    expect(list.find((r) => r.kind === 'company').display_name).toBe('Fund One');
    expect((await api(token).get('/prospects?kind=individual')).body.data).toHaveLength(1);
    expect((await api(token).get('/prospects/summary')).body.data.by_kind).toEqual({ company: 1, individual: 1 });
    expect((await api(token).get('/prospects?q=HNI')).body.data).toHaveLength(1);
  });

  test('the same individual is never stored twice: same LinkedIn profile, or the same name in the same city', async () => {
    await setupZephyr();
    const first = await bot.post('/prospects/bulk', { prospects: [investor()] });
    expect(first.body.data.created).toBe(1);
    // same profile written differently; same name and city without a profile; another city is another person
    const again = await bot.post('/prospects/bulk', { prospects: [investor({ linkedin_url: 'https://linkedin.com/in/rohan-mehta?utm=1' })] });
    expect(again.body.data.created).toBe(0);
    expect(again.body.data.duplicates).toBe(1);
    const noProfile = await bot.post('/prospects/bulk', { prospects: [investor({ person_name: 'Priya Shah', linkedin_url: undefined }), investor({ person_name: 'Priya Shah', linkedin_url: undefined, source_url: 'https://other.example/p' }), investor({ person_name: 'Priya Shah', linkedin_url: undefined, city: 'Pune', source_url: 'https://other.example/q' })] });
    expect(noProfile.body.data.created).toBe(2);
    expect(noProfile.body.data.duplicates).toBe(1);
  });

  test('an old row without a kind is still a company; moving an individual to Leads names the lead after the person', async () => {
    const { token } = await setupZephyr();
    await bot.post('/prospects/bulk', { prospects: [row(), investor()] });
    const list = (await api(token).get('/prospects')).body.data;
    expect(list.find((r) => r.company === 'Skyline Developers').kind).toBe('company');
    const p = list.find((r) => r.kind === 'individual');
    const res = await api(token).post(`/prospects/${p.id}/promote`, { service_type: 'civil_construction' });
    expect(res.status).toBe(201);
    expect(res.body.data.lead).toMatchObject({ name: 'Rohan Mehta', company: null, contact_name: 'Rohan Mehta' });
    expect(res.body.data.lead.details.map((d) => d.label)).toEqual(expect.arrayContaining(['Investor type', 'Real estate interest', 'Type']));
    // a person edit cannot leave an individual without a name
    const q = (await api(token).get('/prospects?kind=company')).body.data[0];
    expect((await api(token).patch(`/prospects/${q.id}`, { company: null })).status).toBe(422);
  });
});

describe('review in Zephyr and move to Leads', () => {
  async function seed() {
    const ctx = await setupZephyr();
    await bot.post('/prospects/bulk', { prospects: [row(), row({ person_name: 'Vikram Sethi', role: 'MD', email: 'vikram@skyline.example' })] });
    const list = (await api(ctx.token).get('/prospects')).body.data;
    return { ...ctx, list };
  }

  test('summary, review, reject and un-review', async () => {
    const { token, list } = await seed();
    const a = api(token);
    expect((await a.get('/prospects/summary')).body.data).toMatchObject({ total: 2, needs_contact: 1, by_status: { new: 2, reviewed: 0 } });
    const [x, y] = list;
    expect((await a.post('/prospects/bulk-action', { ids: [x.id, y.id], action: 'review' })).body.data.changed).toBe(2);
    expect((await a.post('/prospects/bulk-action', { ids: [y.id], action: 'reject', reason: 'Wrong person' })).body.data.changed).toBe(1);
    expect((await a.post('/prospects/bulk-action', { ids: [y.id], action: 'review' })).body.data.changed).toBe(0); // rejected stays rejected
    expect((await a.get('/prospects?status=reviewed')).body.data).toHaveLength(1);
    expect((await a.post('/prospects/bulk-action', { ids: [x.id], action: 'unreview' })).body.data.changed).toBe(1);
  });

  test('move to Leads creates one Zephyr lead and cannot be done twice', async () => {
    const { token, admin, list } = await seed();
    const a = api(token);
    const p = list.find((r) => r.person_name === 'Vikram Sethi');
    const res = await a.post(`/prospects/${p.id}/promote`, { service_type: 'civil_construction' });
    expect(res.status).toBe(201);
    expect(res.body.data.lead).toMatchObject({ name: 'Skyline Developers', company: 'Skyline Developers', contact_name: 'Vikram Sethi', email: 'vikram@skyline.example', source: 'Automation', stage: 'new', owner_id: admin.id });
    expect(res.body.data.lead.details.map((d) => d.label)).toEqual(expect.arrayContaining(['Role', 'Source link']));
    expect((await a.post(`/prospects/${p.id}/promote`, { service_type: 'civil_construction' })).status).toBe(409);
    expect((await a.get('/leads')).body.data).toHaveLength(1);
    const after = await prisma.zxLeadProspect.findUnique({ where: { id: p.id } });
    expect(after).toMatchObject({ status: 'promoted', lead_id: res.body.data.lead.id });
    expect((await a.patch(`/prospects/${p.id}`, { role: 'Chairman' })).status).toBe(409);
  });

  test('a rejected prospect cannot be moved to Leads, and an unknown service is refused', async () => {
    const { token, list } = await seed();
    const a = api(token);
    await a.post('/prospects/bulk-action', { ids: [list[0].id], action: 'reject' });
    expect((await a.post(`/prospects/${list[0].id}/promote`, { service_type: 'civil_construction' })).status).toBe(409);
    expect((await a.post(`/prospects/${list[1].id}/promote`, { service_type: 'no_such_service' })).status).toBe(422);
    expect((await prisma.zxLeadProspect.findUnique({ where: { id: list[1].id } })).status).toBe('new');
  });

  test('a person can correct a prospect, but not into a duplicate', async () => {
    const { token, list } = await seed();
    const a = api(token);
    const [x, y] = list;
    expect((await a.patch(`/prospects/${x.id}`, { role: 'Chairman', notes: 'Met at expo' })).body.data).toMatchObject({ role: 'Chairman', notes: 'Met at expo' });
    expect((await a.patch(`/prospects/${x.id}`, { person_name: y.person_name })).status).toBe(409);
  });

  test('only a manager or admin may use prospects; delete is admin only', async () => {
    const { org, token, list } = await seed();
    const staff = await addMember(org, 'staff');
    const manager = await addMember(org, 'manager');
    expect((await api(staff.token).get('/prospects')).status).toBe(403);
    expect((await api(manager.token).get('/prospects')).status).toBe(200);
    expect((await api(manager.token).del(`/prospects/${list[0].id}`)).status).toBe(403);
    expect((await api(token).del(`/prospects/${list[0].id}`)).status).toBe(200);
    expect((await api(token).get('/prospects')).body.data).toHaveLength(1);
  });

  test("another company's prospects are not visible", async () => {
    const { list } = await seed();
    expect(list).toHaveLength(2);
    const other = await setupZephyr('zephyr-two');
    expect((await api(other.token).get('/prospects')).body.data).toHaveLength(0);
    expect((await api(other.token).patch(`/prospects/${list[0].id}`, { role: 'X' })).status).toBe(404);
  });
});
