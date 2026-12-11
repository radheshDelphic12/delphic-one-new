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

afterAll(async () => {
  await prisma.$disconnect();
});

const get = (path, token = adminToken) => authed(request(app).get(`/api/v1${path}`), token);
const mkClient = (bda) => prisma.account.create({ data: { org_id: org.id, type: 'client', name: unique('Client '), stage: 'active', owner_id: bda.id, origin_owner_id: bda.id } });

// A requirement created at `createdAt` with `seats` seats of which `closed` are closed, owned by `sales`, for a client brought by `bda`.
async function mkReq({ createdAt, seats, closed, sales, bda, recruiters = [], type = 'recruitment', closedAt }) {
  const client = await mkClient(bda);
  const requirement = await prisma.requirement.create({
    data: { org_id: org.id, account_id: client.id, title: unique('Req '), req_type: type, sales_owner_id: sales.id, seats_total: seats, created_at: new Date(createdAt) },
  });
  for (let i = 0; i < seats; i += 1) {
    await prisma.requirementSeat.create({ data: { requirement_id: requirement.id, seat_status: i < closed ? 'closed' : 'open', closed_at: i < closed ? new Date(closedAt || createdAt) : null } });
  }
  for (const r of recruiters) {
    await prisma.requirementAssignment.create({ data: { requirement_id: requirement.id, user_id: r.id, role_on_req: 'recruiter', assigned_by: admin.id } });
  }
  return requirement;
}

async function seed() {
  const s1 = await createUser({ role: 'sales', name: 'Sales One' });
  const s2 = await createUser({ role: 'sales', name: 'Sales Two' });
  const b1 = await createUser({ role: 'bda', name: 'Bda One' });
  const b2 = await createUser({ role: 'bda', name: 'Bda Two' });
  const r1 = await createUser({ role: 'recruiter', name: 'Recruiter One' });
  const r2 = await createUser({ role: 'recruiter', name: 'Recruiter Two' });
  // January: A = 1 of 4 seats closed, B = 2 of 2; February: C = 0 of 1
  const a = await mkReq({ createdAt: '2026-01-10T06:00:00Z', seats: 4, closed: 1, sales: s1, bda: b1, recruiters: [r1] });
  const b = await mkReq({ createdAt: '2026-01-20T06:00:00Z', seats: 2, closed: 2, sales: s2, bda: b2, recruiters: [r1, r2] });
  const c = await mkReq({ createdAt: '2026-02-05T06:00:00Z', seats: 1, closed: 0, sales: s1, bda: b1, recruiters: [r2] });
  return { s1, s2, b1, b2, r1, r2, a, b, c };
}

describe('GET /reports/closure-rate', () => {
  test('a closure counts in the month the seat closed and the numbers match Client-wise closures', async () => {
    const { s1, b1 } = await seed();
    // created in January, closed in March; one more seat closed in March with nothing new created that month
    await mkReq({ createdAt: '2026-01-12T06:00:00Z', closedAt: '2026-03-10T06:00:00Z', seats: 3, closed: 2, sales: s1, bda: b1 });
    // created before the period, closed inside it
    const old = await mkReq({ createdAt: '2025-11-02T06:00:00Z', closedAt: '2026-02-15T06:00:00Z', seats: 1, closed: 1, sales: s1, bda: b1 });
    const range = 'date_from=2026-01-01&date_to=2026-03-31';
    const rate = (await get(`/reports/closure-rate?${range}`)).body.data;
    const clients = (await get(`/reports/closure-matrix?kind=client&${range}`)).body.data;
    for (const m of rate.months) expect(rate.totals.months[m.key].seats_closed).toBe(clients.totals[m.key] || 0);
    expect(rate.totals.all.seats_closed).toBe(clients.grand_total);
    expect(rate.totals.months['2026-03']).toEqual({ requirements: 0, seats_total: 0, seats_closed: 2, rate: null });
    expect(rate.totals.months['2026-02']).toMatchObject({ seats_total: 1, seats_closed: 1, rate: 100 });
    const feb = (await get(`/reports/closure-rate/records?${range}&month=2026-02`)).body.data;
    expect(feb.records.find((r) => r.id === old.id)).toMatchObject({ seats_total: 0, seats_closed: 1 });
    expect(feb.seats_closed).toBe(1);
  });

  test('rate per month = seats closed in the month / seats of the requirements created in it', async () => {
    await seed();
    const res = await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-03-31');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.months.map((m) => m.key)).toEqual(['2026-01', '2026-02', '2026-03']);
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0].name).toBe('All requirements');
    expect(d.rows[0].months['2026-01']).toEqual({ requirements: 2, seats_total: 6, seats_closed: 3, rate: 50 });
    expect(d.rows[0].months['2026-02']).toEqual({ requirements: 1, seats_total: 1, seats_closed: 0, rate: 0 });
    expect(d.rows[0].months['2026-03']).toBeUndefined();
    expect(d.totals.all).toEqual({ requirements: 3, seats_total: 7, seats_closed: 3, rate: 42.86 });
  });

  test('a requirement is counted in the month it was created in IST, not UTC', async () => {
    const { s1, b1 } = await seed();
    await mkReq({ createdAt: '2026-01-31T19:00:00Z', closedAt: '2026-02-10T06:00:00Z', seats: 1, closed: 1, sales: s1, bda: b1 }); // created 1 Feb, 00:30 IST
    const d = (await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28')).body.data;
    expect(d.rows[0].months['2026-01'].requirements).toBe(2);
    expect(d.rows[0].months['2026-02']).toMatchObject({ requirements: 2, seats_total: 2, seats_closed: 1, rate: 50 });
  });

  test('group by recruiter: a requirement counts for every recruiter assigned to it; nobody assigned gets its own row', async () => {
    const { s1, b1, r1, r2 } = await seed();
    await mkReq({ createdAt: '2026-01-15T06:00:00Z', seats: 2, closed: 1, sales: s1, bda: b1 });
    const d = (await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28&group_by=recruiter')).body.data;
    expect(d.rows.map((r) => r.name)).toEqual(['Recruiter One', 'Recruiter Two', 'No recruiter assigned']);
    const one = d.rows.find((r) => r.id === r1.id);
    const two = d.rows.find((r) => r.id === r2.id);
    expect(one.months['2026-01']).toMatchObject({ requirements: 2, seats_total: 6, seats_closed: 3, rate: 50 });
    expect(two.months['2026-01']).toMatchObject({ requirements: 1, seats_total: 2, seats_closed: 2, rate: 100 });
    expect(two.months['2026-02']).toMatchObject({ requirements: 1, seats_total: 1, seats_closed: 0, rate: 0 });
    expect(d.rows[2].months['2026-01']).toMatchObject({ seats_total: 2, seats_closed: 1, rate: 50 });
    // the totals row counts each requirement once
    expect(d.totals.months['2026-01']).toMatchObject({ requirements: 3, seats_total: 8, seats_closed: 4, rate: 50 });
  });

  test('group by sales POC and by BDA POC', async () => {
    const { s1, s2, b1, b2 } = await seed();
    const sales = (await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28&group_by=sales')).body.data;
    expect(sales.rows.find((r) => r.id === s1.id).all).toMatchObject({ requirements: 2, seats_total: 5, seats_closed: 1, rate: 20 });
    expect(sales.rows.find((r) => r.id === s2.id).all).toMatchObject({ requirements: 1, seats_total: 2, seats_closed: 2, rate: 100 });
    const bda = (await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28&group_by=bda')).body.data;
    expect(bda.rows.find((r) => r.id === b1.id).all).toMatchObject({ requirements: 2, seats_closed: 1 });
    expect(bda.rows.find((r) => r.id === b2.id).all).toMatchObject({ requirements: 1, seats_closed: 2 });
  });

  test('filters: sales POC, BDA POC, recruiter and requirement type; the people lists keep everyone of the period', async () => {
    const { s1, b2, r2 } = await seed();
    const base = '/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28';
    const bySales = (await get(`${base}&sales_id=${s1.id}`)).body.data;
    expect(bySales.rows[0].months['2026-01']).toMatchObject({ requirements: 1, seats_total: 4, seats_closed: 1, rate: 25 });
    expect(bySales.people.sales.map((p) => p.name)).toEqual(['Sales One', 'Sales Two']);
    const byBda = (await get(`${base}&bda_id=${b2.id}`)).body.data;
    expect(byBda.totals.all).toMatchObject({ requirements: 1, seats_total: 2, seats_closed: 2, rate: 100 });
    const byRecruiter = (await get(`${base}&recruiter_id=${r2.id}&group_by=recruiter`)).body.data;
    expect(byRecruiter.rows.map((r) => r.name)).toEqual(['Recruiter Two']);
    expect(byRecruiter.totals.all).toMatchObject({ requirements: 2, seats_total: 3, seats_closed: 2 });
    const none = (await get(`${base}&req_type=project`)).body.data;
    expect(none.rows).toEqual([]);
    expect(none.totals.all.requirements).toBe(0);
  });

  test('a number opens the requirements behind it and they add up to that number', async () => {
    const { r1 } = await seed();
    const rec = (await get(`/reports/closure-rate/records?date_from=2026-01-01&date_to=2026-02-28&group_by=recruiter&row=${r1.id}&month=2026-01`)).body.data;
    expect(rec.total).toBe(2);
    expect(rec.seats_total).toBe(6);
    expect(rec.seats_closed).toBe(3);
    expect(rec.records.map((r) => [r.seats_total, r.seats_closed]).sort()).toEqual([[2, 2], [4, 1]]);
    expect(rec.records[0].path).toMatch(/^\/requirements\//);
    const all = (await get('/reports/closure-rate/records?date_from=2026-01-01&date_to=2026-02-28')).body.data;
    expect(all.total).toBe(3);
  });

  test('a recruiter sees only the requirements they are assigned to', async () => {
    const { r1 } = await seed();
    const { access_token: token } = await loginAs(r1);
    const d = (await get('/reports/closure-rate?date_from=2026-01-01&date_to=2026-02-28', token)).body.data;
    expect(d.totals.all).toMatchObject({ requirements: 2, seats_total: 6, seats_closed: 3 });
  });

  test('a bad date is refused', async () => {
    expect((await get('/reports/closure-rate?date_from=nope&date_to=2026-02-28')).status).toBe(422);
  });
});
