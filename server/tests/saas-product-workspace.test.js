jest.setTimeout(180000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed, unique } = require('./helpers');
const switches = require('../src/modules/platform/switches.service');
const saasGate = require('../src/modules/platform/saasGate');
const credits = require('../src/modules/platform/credits.service');
const tenantGuard = require('../src/config/tenantGuard');

// A paying Delphic One customer runs the product modules (recruitment, reports, interviews, ...) in its own workspace: the admin slot has every
// module while the admin fee's days last, nothing once they run out. Its data and ours never meet: lists, child rows (seats), people pickers,
// interview templates and admin notifications all stay inside their own company. Our other group companies stay out of these modules.

let master; let cust; let other;
const hit = (token, path, method = 'get') => authed(request(app)[method](`/api/v1${path}`), token);
const GATE = /module is not active for your user/;

async function member(org, role = 'admin') {
  const u = await createUser({ role, withOrg: false });
  await createOrgMembership(u.id, org.id, { role });
  const login = await loginAs(u);
  return { user: u, token: login.access_token, login };
}

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE saas_customers, interview_templates CASCADE');
  await prisma.saasSetting.deleteMany({ where: { key: { startsWith: 'switch.' } } });
  switches.clearCache(); saasGate.clearCache(); tenantGuard.clearCache();

  const masterOrg = await createOrg({ name: 'Delphic Global', slug: unique('master-') });
  master = { org: masterOrg, admin: await member(masterOrg) };

  const custOrg = await createOrg({ name: 'Acme', slug: unique('acme-'), is_master_workspace: false });
  await prisma.orgGroup.update({ where: { id: custOrg.org_group_id }, data: { kind: 'customer' } });
  const customer = await prisma.saasCustomer.create({ data: { org_group_id: custOrg.org_group_id, org_id: custOrg.id, name: 'Acme', status: 'active', max_users: 10 } });
  const admin = await member(custOrg);
  const slot = await prisma.saasSlot.create({ data: { customer_id: customer.id, email: admin.user.email.toLowerCase(), user_id: admin.user.id, is_admin: true } });
  await credits.addCredit({ slotId: slot.id, code: 'BASC', days: 30 }); // the paid admin fee
  cust = { org: custOrg, customer, admin, slot };

  const groupCo = await createOrg({ name: 'Zephyr-like', slug: unique('grp-'), is_master_workspace: false });
  other = { org: groupCo, admin: await member(groupCo) };

  await switches.setSwitch('enforce', true, null);
  tenantGuard.clearCache();
});
afterEach(async () => {
  await prisma.saasSetting.deleteMany({ where: { key: { startsWith: 'switch.' } } });
  switches.clearCache(); saasGate.clearCache();
});
afterAll(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE saas_customers CASCADE');
  tenantGuard.clearCache();
  await prisma.$disconnect();
});

const PRODUCT_PATHS = ['/accounts', '/requirements', '/profiles', '/submissions', '/interview-templates', '/reports/aging', '/dashboard/summary',
  `/interviews?from=${new Date(Date.now() - 86400000).toISOString()}&to=${new Date().toISOString()}`];

describe('who runs the product modules', () => {
  test('a paid customer admin opens every product module; the sign-in marks the workspace as a customer one', async () => {
    for (const p of PRODUCT_PATHS) {
      const res = await hit(cust.admin.token, p);
      expect({ path: p, status: res.status, message: res.body.message }).toMatchObject({ status: 200 });
    }
    expect(cust.admin.login.active_org).toMatchObject({ is_customer_workspace: true, is_master_workspace: false });
    expect(master.admin.login.active_org).toMatchObject({ is_customer_workspace: false, is_master_workspace: true });
    const mine = (await hit(cust.admin.token, '/orgs/me/memberships')).body.data;
    expect(mine.find((m) => m.org.id === cust.org.id).org.is_customer_workspace).toBe(true);
    expect((await hit(cust.admin.token, '/platform/my-modules')).body.data.locked).toEqual([]); // nothing hidden from a paid admin
  });

  test('when the admin fee days run out the modules close (basic pages stay); our other group companies never had them', async () => {
    await credits.addCredit({ slotId: cust.slot.id, code: 'BASC', days: -30 });
    const res = await hit(cust.admin.token, '/requirements');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(GATE);
    expect((await hit(cust.admin.token, '/users')).status).toBe(200); // People etc. are not product modules
    expect((await hit(cust.admin.token, '/platform/my-modules')).body.data.locked).toContain('/requirements');

    const grp = await hit(other.admin.token, '/requirements');
    expect(grp.status).toBe(403);
    expect(grp.body.message).toMatch(/not part of this company/);
  });

  test('Delphic-only pages stay ours: the website and AI client suggestions refuse a customer', async () => {
    expect((await hit(cust.admin.token, '/website/status')).status).toBe(403);
    expect((await hit(cust.admin.token, '/lead-suggestions')).status).toBe(403);
  });
});

describe('a customer and we never see each other', () => {
  async function seed(side, tag) {
    const account = await hit(side.admin.token, '/accounts', 'post').send({ type: 'client', name: `${tag} Client ${unique('')}` });
    expect(account.status).toBe(201);
    await prisma.account.update({ where: { id: account.body.data.id }, data: { stage: 'active' } }); // a requirement needs an active client
    const req = await hit(side.admin.token, '/requirements', 'post').send({ account_id: account.body.data.id, title: `${tag} Role`, req_type: 'recruitment', seats_total: 2 });
    expect(req.status).toBe(201);
    const tpl = await hit(side.admin.token, '/interview-templates', 'post').send({ name: `${tag} Template`, service_types: ['recruitment'], rounds: [{ name: 'Round 1' }] });
    return { account: account.body.data, requirement: req.body.data, template: tpl.body?.data };
  }

  test('lists, details, seats, templates and people stay inside their own company', async () => {
    const ours = await seed(master, 'OURS');
    await prisma.interviewTemplate.create({ data: { name: 'OURS old template', service_types: ['recruitment'] } }); // made before customers: org_id null
    const theirs = await seed(cust, 'ACME');

    const names = async (token, path, key) => ((await hit(token, path)).body.data || []).map((r) => r[key]).join('|');
    expect(await names(cust.admin.token, '/accounts', 'name')).not.toMatch(/OURS/);
    expect(await names(cust.admin.token, '/requirements', 'title')).not.toMatch(/OURS/);
    expect(await names(cust.admin.token, '/requirements', 'title')).toMatch(/ACME/);
    expect(await names(cust.admin.token, '/interview-templates', 'name')).not.toMatch(/OURS/);
    expect(await names(master.admin.token, '/accounts', 'name')).not.toMatch(/ACME/);
    expect(await names(master.admin.token, '/requirements', 'title')).not.toMatch(/ACME/);
    expect(await names(master.admin.token, '/interview-templates', 'name')).not.toMatch(/ACME/);
    expect(await names(master.admin.token, '/interview-templates', 'name')).toMatch(/OURS old template/);

    // one record of the other side, opened by its id: not found
    expect([403, 404]).toContain((await hit(cust.admin.token, `/requirements/${ours.requirement.id}`)).status);
    expect([403, 404]).toContain((await hit(master.admin.token, `/requirements/${theirs.requirement.id}`)).status);
    // child rows with no company of their own (seats) follow their requirement
    const theirSeats = await hit(cust.admin.token, `/requirements/${ours.requirement.id}/seats`);
    expect(theirSeats.status === 200 ? theirSeats.body.data.length : 0).toBe(0);

    // people: a customer lists only its own members, we never list a customer-only person
    const custPeople = (await hit(cust.admin.token, '/users')).body.data.map((u) => u.id);
    expect(custPeople).toContain(cust.admin.user.id);
    expect(custPeople).not.toContain(master.admin.user.id);
    const ourPeople = (await hit(master.admin.token, '/users')).body.data.map((u) => u.id);
    expect(ourPeople).not.toContain(cust.admin.user.id);
  });

  test("admin notifications of a customer's action reach its own admins only", async () => {
    const before = await prisma.notification.count({ where: { user_id: master.admin.user.id } });
    await seed(cust, 'ACME');
    expect(await prisma.notification.count({ where: { user_id: master.admin.user.id } })).toBe(before);
  });
});
