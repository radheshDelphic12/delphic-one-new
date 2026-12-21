const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const { replay, valueHoldings } = require('../src/modules/gulati/stock.calc');

beforeEach(async () => {
  await cleanDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function setup() {
  const org = await createOrg({ name: 'Gulati stocks', slug: 'gulati-stocks' });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['gulati'] } });
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const { access_token } = await loginAs(admin);
  return { org, token: access_token };
}
async function member(org, accessRole) {
  const user = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(user.id, org.id, { role: 'employee' });
  await prisma.gxPerson.create({ data: { org_id: org.id, name: user.name, user_id: user.id, access_role: accessRole, kind: 'employee' } });
  return (await loginAs(user)).access_token;
}
const api = (token) => ({
  post: (p, b) => authed(request(app).post(`/api/v1/gulati${p}`), token).send(b),
  get: (p) => authed(request(app).get(`/api/v1/gulati${p}`), token),
  put: (p, b) => authed(request(app).put(`/api/v1/gulati${p}`), token).send(b),
  patch: (p, b) => authed(request(app).patch(`/api/v1/gulati${p}`), token).send(b),
  del: (p) => authed(request(app).delete(`/api/v1/gulati${p}`), token),
});
const buy = (a, extra = {}) => a.post('/stocks/trades', { trade_date: '2026-03-02', side: 'buy', symbol: 'tcs', quantity: 100, price: 3000, charges: 100, ...extra });
const sell = (a, extra = {}) => a.post('/stocks/trades', { trade_date: '2026-03-10', side: 'sell', symbol: 'TCS', quantity: 40, price: 3300, charges: 50, ...extra });

describe('stock.calc (weighted average cost)', () => {
  const t = (id, date, side, quantity, price, charges = 0) => ({ id, trade_date: date, side, symbol: 'X', quantity, price, charges, created_at: `${date}T00:00:00Z` });
  test('average cost carries buy charges; a sell does not change it; realized profit nets sell charges', () => {
    const r = replay([t('a', '2026-01-01', 'buy', 100, 100, 100), t('b', '2026-01-05', 'buy', 100, 120, 100), t('c', '2026-01-09', 'sell', 50, 150, 50)]);
    expect(r.error).toBeNull();
    // cost 10100 + 12100 = 22200 for 200 shares -> 111 each; sold 50 -> cost 5550, proceeds 7500 - 50
    expect(r.realized[0]).toMatchObject({ average_cost: 111, cost_of_sold: 5550, proceeds: 7450, profit: 1900 });
    expect(r.holdings).toEqual([{ symbol: 'X', quantity: 150, average_cost: 111, invested: 16650 }]);
  });
  test('selling more than is held on that day is the error, even if bought later', () => {
    const r = replay([t('a', '2026-01-01', 'buy', 10, 100), t('b', '2026-01-02', 'sell', 20, 100), t('c', '2026-01-03', 'buy', 50, 100)]);
    expect(r.error).toMatchObject({ trade_id: 'b', held: 10, wanted: 20 });
  });
  test('unrealized profit needs a price; shares without one are counted apart', () => {
    const { holdings } = replay([t('a', '2026-01-01', 'buy', 10, 100)]);
    expect(valueHoldings(holdings, {}).totals).toMatchObject({ unpriced: 1, market_value: 0, unrealized: 0 });
    const v = valueHoldings(holdings, { X: { price: 130, as_of: '2026-01-02' } });
    expect(v.rows[0]).toMatchObject({ market_value: 1300, unrealized: 300, unrealized_pct: 30 });
  });
});

describe('gulati stock trading API', () => {
  test('buy, sell, price: holdings, realized and unrealized profit', async () => {
    const { token } = await setup();
    const a = api(token);
    const first = await buy(a);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ symbol: 'TCS', amount: 300000, charges: 100 });
    expect((await sell(a)).status).toBe(201);
    // avg cost = (100*3000+100)/100 = 3001; sold 40 -> cost 120040; proceeds 132000-50 = 131950; profit 11910
    expect((await a.put('/stocks/prices/tcs', { price: 3500, as_of: '2026-03-11' })).status).toBe(200);
    const h = (await a.get('/stocks/holdings')).body.data;
    expect(h.holdings[0]).toMatchObject({ symbol: 'TCS', quantity: 60, average_cost: 3001, invested: 180060, market_value: 210000, unrealized: 29940 });
    const s = (await a.get('/stocks/summary')).body.data;
    expect(s).toMatchObject({ realized_profit: 11910, realized_trades: 1, winning: 1, charges: 150, unrealized: 29940, total_pnl: 41850, holdings_count: 1 });
    expect((await a.get('/stocks/summary?from=2026-04-01')).body.data.realized_profit).toBe(0);
    const list = (await a.get('/stocks/trades')).body.data;
    expect(list.data).toHaveLength(2);
    expect(list.symbols).toEqual(['TCS']);
  });

  test('refuses overselling, future dates, a price for an unknown share; edits and deletes keep the book valid', async () => {
    const { token } = await setup();
    const a = api(token);
    const b = await buy(a);
    expect((await sell(a, { quantity: 101 })).status).toBe(422);
    expect((await buy(a, { trade_date: '2999-01-01' })).status).toBe(422);
    expect((await a.put('/stocks/prices/nothing', { price: 10 })).status).toBe(422);
    const sl = await sell(a);
    // cutting the buy below the sell would leave the sell without shares
    expect((await a.patch(`/stocks/trades/${b.body.data.id}`, { quantity: 30 })).status).toBe(422);
    expect((await a.del(`/stocks/trades/${b.body.data.id}`)).status).toBe(409);
    expect((await a.patch(`/stocks/trades/${b.body.data.id}`, { quantity: 50 })).status).toBe(200);
    expect((await a.del(`/stocks/trades/${sl.body.data.id}`)).status).toBe(200);
    expect((await a.del(`/stocks/trades/${b.body.data.id}`)).status).toBe(200);
    expect((await a.get('/stocks/holdings')).body.data.holdings).toHaveLength(0);
  });

  test('another company never sees these trades; managers and staff are kept out, finance is in', async () => {
    const { org, token } = await setup();
    const a = api(token);
    await buy(a);
    expect((await api(await member(org, 'manager')).get('/stocks/trades')).status).toBe(403);
    expect((await api(await member(org, 'staff')).get('/stocks/holdings')).status).toBe(403);
    const fin = api(await member(org, 'finance'));
    expect((await fin.get('/stocks/trades')).body.data.data).toHaveLength(1);
    const other = await createOrg({ name: 'Other co', slug: 'other-co' });
    await prisma.org.update({ where: { id: other.id }, data: { enabled_modules: ['gulati'] } });
    const admin2 = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(admin2.id, other.id, { role: 'admin' });
    const b = api((await loginAs(admin2)).access_token);
    expect((await b.get('/stocks/trades')).body.data.data).toHaveLength(0);
  });
});
