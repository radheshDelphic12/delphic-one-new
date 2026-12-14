/**
 * Reimbursement clearance date: set automatically when a claim is approved, from the clearance policy (company default, or the category's own
 * days: 30 / 45 / 60 ...), changeable by Finance on an approved claim, and visible to the employee on their own claims.
 */
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const clearance = require('../src/modules/expenses/expenses.clearance');
const { dayKeyIst } = require('../src/lib/istDate');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const plusDays = (ymd, n) => new Date(new Date(`${ymd}T00:00:00.000Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

describe('clearance date (pure)', () => {
  test('counts from the India-time day of the approval', () => {
    // 20:00 UTC on 14 Dec is 01:30 IST on 15 Dec
    expect(clearance.clearanceDateFor(new Date('2026-12-14T20:00:00Z'), 30).toISOString().slice(0, 10)).toBe('2027-01-14');
    expect(clearance.clearanceDateFor(new Date('2026-12-14T10:00:00Z'), 45).toISOString().slice(0, 10)).toBe('2027-01-28');
    expect(clearance.clearanceDateFor(new Date('2026-12-14T10:00:00Z'), 60).toISOString().slice(0, 10)).toBe('2027-02-12');
  });
});

describe('clearance date (API)', () => {
  async function setup() {
    const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
    const admin = await createUser({ role: 'admin' });
    await createOrgMembership(admin.id, org.id, { role: 'admin' });
    const adminToken = (await loginAs(admin)).access_token;
    const emp = await createUser({ role: 'recruiter' });
    const empMembership = await createOrgMembership(emp.id, org.id, { role: 'recruiter' });
    const empToken = (await loginAs(emp)).access_token;
    const location = await prisma.location.create({ data: { org_id: org.id, name: 'Indore' } });
    const travel = await prisma.financeCategory.create({ data: { org_id: org.id, kind: 'expense', name: 'Travel' } });
    const file = async (extra = {}) => (await authed(request(app).post('/api/v1/expenses/claims'), empToken).send({ location_id: location.id, category: 'Meals', amount: 500, expense_date: '2026-12-10', ...extra })).body.data.id;
    const approve = (id) => authed(request(app).post(`/api/v1/expenses/claims/${id}/decision`), adminToken).send({ status: 'approved' });
    const mine = async (id) => (await authed(request(app).get('/api/v1/expenses/claims/me'), empToken)).body.data.find((c) => c.id === id);
    return { org, adminToken, empToken, empMembership, travel, file, approve, mine };
  }

  test('approval sets the clearance date from the policy: 30 by default, the category\'s own days when it has them', async () => {
    const { adminToken, empToken, travel, file, approve, mine } = await setup();
    const today = dayKeyIst(new Date());

    const plain = await file();
    expect(await approve(plain).then((r) => r.status)).toBe(200);
    const row = await mine(plain);
    expect(row).toMatchObject({ status: 'approved', clearance_days: 30 });
    expect(row.clearance_date.slice(0, 10)).toBe(plusDays(today, 30)); // the employee sees it on their own claims

    // company default 45, Travel 60
    const saved = await authed(request(app).put('/api/v1/expenses/clearance-policy'), adminToken).send({ default_days: 45, categories: [{ category_id: travel.id, clearance_days: 60 }] });
    expect(saved.status).toBe(200);
    expect(saved.body.data.default_days).toBe(45);
    expect(saved.body.data.categories.find((c) => c.name === 'Travel').clearance_days).toBe(60);

    const meals = await file();
    const trip = await file({ category_id: travel.id, category: undefined });
    await approve(meals);
    await approve(trip);
    expect(await mine(meals)).toMatchObject({ clearance_days: 45 });
    expect(await mine(trip)).toMatchObject({ clearance_days: 60 });
    expect((await mine(trip)).clearance_date.slice(0, 10)).toBe(plusDays(today, 60));

    // a pending claim has no clearance date yet; an earlier one keeps its own
    const pending = await file();
    expect(await mine(pending)).toMatchObject({ status: 'pending', clearance_date: null });
    expect((await mine(plain)).clearance_date.slice(0, 10)).toBe(plusDays(today, 30));
    expect((await authed(request(app).get('/api/v1/expenses/clearance-policy'), empToken)).status).toBe(403);
  });

  test('Finance changes the clearance date of an approved claim by days or by date, and only of an approved claim', async () => {
    const { adminToken, empToken, file, approve, mine } = await setup();
    const today = dayKeyIst(new Date());
    const id = await file();
    const patch = (token, body) => authed(request(app).patch(`/api/v1/expenses/claims/${id}/clearance`), token).send(body);

    expect((await patch(adminToken, { days: 45 })).status).toBe(422); // still pending
    await approve(id);
    expect((await patch(adminToken, { days: 45 })).status).toBe(200);
    expect(await mine(id)).toMatchObject({ clearance_days: 45 });
    expect((await mine(id)).clearance_date.slice(0, 10)).toBe(plusDays(today, 45));

    const byDate = await patch(adminToken, { date: '2027-03-31' });
    expect(byDate.status).toBe(200);
    expect(await mine(id)).toMatchObject({ clearance_days: null });
    expect((await mine(id)).clearance_date.slice(0, 10)).toBe('2027-03-31');

    expect((await patch(adminToken, {})).status).toBe(422);
    expect((await patch(adminToken, { days: 30, date: '2027-03-31' })).status).toBe(422);
    expect((await patch(adminToken, { days: 0 })).status).toBe(422);
    expect((await patch(empToken, { days: 30 })).status).toBe(403); // not the employee
  });

  test('policy validation, and an approved-back claim gets a fresh clearance date', async () => {
    const { adminToken, file, approve, mine } = await setup();
    const put = (body) => authed(request(app).put('/api/v1/expenses/clearance-policy'), adminToken).send(body);
    expect((await put({ default_days: 0 })).status).toBe(422);
    expect((await put({ default_days: 400 })).status).toBe(422);
    expect((await put({ default_days: 30, categories: [{ category_id: 'nope', clearance_days: 30 }] })).status).toBe(422);

    const id = await file();
    expect((await authed(request(app).post(`/api/v1/expenses/claims/${id}/decision`), adminToken).send({ status: 'rejected', reason: 'No bill attached' })).status).toBe(200);
    expect(await mine(id)).toMatchObject({ status: 'rejected', clearance_date: null });
    expect((await authed(request(app).post(`/api/v1/expenses/claims/${id}/reapprove`), adminToken).send({})).status).toBe(200);
    expect(await mine(id)).toMatchObject({ status: 'approved', clearance_days: 30 });
    await approve(id).catch(() => {});
  });
});
