const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function setupZephyr() {
  const org = await createOrg({ name: 'Zephyr builders', slug: 'zephyr-builders' });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['zephyr'] } });
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const { access_token } = await loginAs(admin);
  return { org, token: access_token };
}

const api = (token) => ({
  post: (path, body) => authed(request(app).post(`/api/v1/zephyr${path}`), token).send(body || {}),
  patch: (path, body) => authed(request(app).patch(`/api/v1/zephyr${path}`), token).send(body || {}),
  get: (path) => authed(request(app).get(`/api/v1/zephyr${path}`), token),
  del: (path) => authed(request(app).delete(`/api/v1/zephyr${path}`), token),
});
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function builderProject(a, builderId, extra = {}) {
  const r = await a.post('/properties', { name: 'Green Heights', property_type: 'building', city: 'Indore', builder_party_id: builderId, listing_type: 'sale', deal_mode: 'commission', commission_pct: 2, rera_number: 'RERA-1', ...extra });
  expect(r.status).toBe(201);
  return r.body.data;
}

describe('Zephyr builder projects (listings for sale / purchase / rent)', () => {
  test('a builder is a party kind; its project is a listing that stays out of the own portfolio figures', async () => {
    const { token } = await setupZephyr();
    const a = api(token);
    const builder = (await a.post('/parties', { kind: 'builder', name: 'Skyline Developers' })).body.data;
    expect(builder.kind).toBe('builder');
    expect((await a.get('/parties?tab=builder')).body.data.map((p) => p.name)).toEqual(['Skyline Developers']);
    expect((await a.get('/parties?tab=vendor')).body.data).toHaveLength(0);

    await a.post('/properties', { name: 'Own plot', property_type: 'plot', purchase_cost: 500000 });
    const p = await builderProject(a, builder.id);
    expect(p).toMatchObject({ listing_type: 'sale', deal_mode: 'commission', commission_pct: 2, rera_number: 'RERA-1', builder: { name: 'Skyline Developers' } });

    const summary = (await a.get('/properties/summary')).body.data;
    expect(summary.properties).toBe(1);
    const list = (await a.get(`/properties?builders_only=yes&builder_party_id=${builder.id}`)).body.data;
    expect(list.map((r) => r.name)).toEqual(['Green Heights']);
    expect((await a.get('/properties?listing_type=rent')).body.data).toHaveLength(0);
  });

  test('refuses a non-builder as builder, and a commission deal without percentage or listing type', async () => {
    const { token } = await setupZephyr();
    const a = api(token);
    const client = (await a.post('/parties', { kind: 'client', name: 'A client' })).body.data;
    expect((await a.post('/properties', { name: 'X', builder_party_id: client.id, listing_type: 'sale' })).status).toBe(422);
    const builder = (await a.post('/parties', { kind: 'builder', name: 'B' })).body.data;
    expect((await a.post('/properties', { name: 'Y', builder_party_id: builder.id, listing_type: 'sale', deal_mode: 'commission' })).status).toBe(422);
    expect((await a.post('/properties', { name: 'Z', builder_party_id: builder.id, deal_mode: 'commission', commission_pct: 2 })).status).toBe(422);
  });

  test('vendors involved: only vendors, no duplicates, removable', async () => {
    const { token } = await setupZephyr();
    const a = api(token);
    const builder = (await a.post('/parties', { kind: 'builder', name: 'B' })).body.data;
    const vendor = (await a.post('/parties', { kind: 'vendor', name: 'Legal LLP' })).body.data;
    const p = await builderProject(a, builder.id);
    expect((await a.post(`/properties/${p.id}/vendors`, { vendor_party_id: builder.id, role: 'x' })).status).toBe(422);
    const added = await a.post(`/properties/${p.id}/vendors`, { vendor_party_id: vendor.id, role: 'Legal' });
    expect(added.status).toBe(201);
    expect(added.body.data.vendors).toMatchObject([{ role: 'Legal', vendor: { name: 'Legal LLP' } }]);
    expect((await a.post(`/properties/${p.id}/vendors`, { vendor_party_id: vendor.id, role: 'Legal' })).status).toBe(409);
    const removed = await a.del(`/properties/${p.id}/vendors/${added.body.data.vendors[0].id}`);
    expect(removed.body.data.vendors).toHaveLength(0);
  });

  test('a deal on a commission project books only the commission; reversing it restores the unit', async () => {
    const { org, token } = await setupZephyr();
    const a = api(token);
    const builder = (await a.post('/parties', { kind: 'builder', name: 'B' })).body.data;
    const p = await builderProject(a, builder.id);
    const withUnit = await a.post(`/properties/${p.id}/units`, { name: 'A-101', ownership: 'third_party', list_price: 5000000 });
    expect(withUnit.body.data.units[0]).toMatchObject({ list_price: 5000000, ownership: 'third_party' });
    const unitId = withUnit.body.data.units[0].id;

    const sold = await a.post(`/properties/${p.id}/sales`, { unit_id: unitId, sale_value: 5000000, sale_date: day(-1), selling_costs: 2000 });
    expect(sold.status).toBe(201);
    const entries = await prisma.zxLedgerEntry.findMany({ where: { org_id: org.id, property_id: p.id, deleted_at: null } });
    const revenue = entries.filter((e) => e.type === 'revenue');
    expect(revenue).toHaveLength(1);
    expect(Number(revenue[0].amount)).toBe(100000);
    expect(entries.filter((e) => e.category === 'Cost of property sold')).toHaveLength(0);
    const sale = await prisma.zxPropertySale.findFirst({ where: { property_id: p.id } });
    expect(Number(sale.realized_profit)).toBe(98000);
    expect(Number(sale.cost_basis)).toBe(0);
    expect((await a.get(`/properties/${p.id}`)).body.data.units[0].status).toBe('sold');

    const b = (await a.get('/properties/builders')).body.data.builders[0];
    expect(b).toMatchObject({ name: 'B', projects: 1, for_sale: 1, deals: 1, deal_value: 5000000, earned: 98000 });
    expect(b.units).toMatchObject({ total: 1, sold: 1 });

    const rev = await a.del(`/properties/${p.id}/sales/${sale.id}?reason=test`);
    expect(rev.status).toBe(200);
    expect((await a.get(`/properties/${p.id}`)).body.data.units[0].status).toBe('available');
    expect(await prisma.zxLedgerEntry.count({ where: { org_id: org.id, property_id: p.id, deleted_at: null, type: 'revenue' } })).toBe(0);
  });

  test('a rent deal marks the unit rented without a lease and does not close the project', async () => {
    const { token } = await setupZephyr();
    const a = api(token);
    const builder = (await a.post('/parties', { kind: 'builder', name: 'B' })).body.data;
    const p = await builderProject(a, builder.id, { listing_type: 'rent', commission_pct: 50 });
    const unitId = (await a.post(`/properties/${p.id}/units`, { name: 'Shop 1', ownership: 'third_party', list_rent: 30000 })).body.data.units[0].id;
    const deal = await a.post(`/properties/${p.id}/sales`, { unit_id: unitId, sale_value: 30000, sale_date: day(-1) });
    expect(deal.status).toBe(201);
    const after = (await a.get(`/properties/${p.id}`)).body.data;
    expect(after.units[0].status).toBe('rented');
    expect(after.status).not.toBe('sold');
    expect((await a.post(`/properties/${p.id}/sales`, { unit_id: unitId, sale_value: 30000, sale_date: day(-1) })).status).toBe(409);
  });
});
