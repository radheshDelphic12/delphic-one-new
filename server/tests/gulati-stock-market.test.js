// Gulati > Stocks > Market: watchlist, live quotes, charts, signals and the price refresh, with Angel One's API replaced by a fake.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const env = require('../src/config/env');
const angel = require('../src/modules/gulati/angelOne.service');

beforeEach(async () => { await cleanDatabase(); angel._reset(); env.angelOne = { apiKey: null, clientCode: null, pin: null, totpSecret: null }; });
afterAll(async () => { await prisma.$disconnect(); });

const api = (p) => `/api/v1${p}`; // callers pass /gulati/...
const SCRIPS = [
  { token: '2885', symbol: 'RELIANCE-EQ', name: 'RELIANCE', exch_seg: 'NSE' },
  { token: '11536', symbol: 'TCS-EQ', name: 'TCS', exch_seg: 'NSE' },
  { token: '1', symbol: 'NIFTY', name: 'NIFTY', exch_seg: 'NSE' },
];
const resp = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// 300 daily candles of a gentle uptrend, dated back from today
function dailyRows() {
  const out = [];
  for (let i = 0; i < 300; i++) {
    const d = new Date(Date.now() - (299 - i) * 86400000).toISOString();
    const c = 100 + i * 0.4;
    out.push([d, c, c * 1.01, c * 0.99, c, 1000]);
  }
  return out;
}

function fakeAngel() {
  const calls = [];
  angel._setFetch(async (url, opts) => {
    calls.push(String(url));
    if (String(url).includes('OpenAPIScripMaster')) return resp(SCRIPS);
    if (String(url).includes('loginByPassword')) return resp({ status: true, data: { jwtToken: 'jwt-1' } });
    if (String(url).includes('market/v1/quote')) {
      const body = JSON.parse(opts.body);
      const fetched = Object.entries(body.exchangeTokens).flatMap(([exchange, toks]) => toks.map((t) => ({ exchange, symbolToken: t, ltp: t === '2885' ? 1500 : 3900, open: 1490, high: 1510, low: 1480, close: 1495, netChange: 5, percentChange: 0.33, tradeVolume: 5000, '52WeekHighPrice': 1600, '52WeekLowPrice': 1100 })));
      return resp({ status: true, data: { fetched, unfetched: [] } });
    }
    if (String(url).includes('getCandleData')) return resp({ status: true, data: dailyRows() });
    return resp({ status: false, message: 'unexpected' }, 404);
  });
  return calls;
}

async function seed() {
  const org = await createOrg({ name: 'Gulati market', slug: 'gulati-market' });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['gulati'] } });
  const adminUser = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  return { org, admin: (await loginAs(adminUser)).access_token };
}

describe('Gulati stocks market', () => {
  test('without Angel One credentials the page says so and the watchlist still works', async () => {
    const c = await seed();
    const m = await authed(request(app).get(api('/gulati/stocks/market')), c.admin);
    expect(m.status).toBe(200);
    expect(m.body.data.status.configured).toBe(false);
    expect((await authed(request(app).get(api('/gulati/stocks/market/RELIANCE')), c.admin)).status).toBe(503);
    expect((await authed(request(app).post(api('/gulati/stocks/watch')), c.admin).send({ symbol: 'reliance' })).status).toBe(200);
    const again = await authed(request(app).get(api('/gulati/stocks/market')), c.admin);
    expect(again.body.data.rows.map((r) => r.symbol)).toEqual(['RELIANCE']);
    expect((await authed(request(app).delete(api('/gulati/stocks/watch/RELIANCE')), c.admin)).status).toBe(200);
  });

  test('with credentials: quotes, detail with parameters and signal, recommendations and the price refresh', async () => {
    const c = await seed();
    env.angelOne = { apiKey: 'k', clientCode: 'A1', pin: '1234', totpSecret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' };
    const calls = fakeAngel();
    // a share held (trade) and one only followed
    expect((await authed(request(app).post(api('/gulati/stocks/trades')), c.admin).send({ trade_date: '2026-01-05', side: 'buy', symbol: 'RELIANCE', quantity: 10, price: 1200 })).status).toBe(201);
    expect((await authed(request(app).post(api('/gulati/stocks/watch')), c.admin).send({ symbol: 'TCS' })).status).toBe(200);
    expect((await authed(request(app).post(api('/gulati/stocks/watch')), c.admin).send({ symbol: 'NOTASHARE' })).status).toBe(422);

    const m = await authed(request(app).get(api('/gulati/stocks/market')), c.admin);
    expect(m.status).toBe(200);
    const rel = m.body.data.rows.find((r) => r.symbol === 'RELIANCE');
    expect(rel.held).toBe(true);
    expect(rel.quote.ltp).toBe(1500);
    expect(rel.profit_pct).toBe(25);
    expect(m.body.data.rows.find((r) => r.symbol === 'TCS').quote.ltp).toBe(3900);
    expect(calls.filter((u) => u.includes('loginByPassword')).length).toBe(1); // one sign-in for everything

    const d = await authed(request(app).get(api('/gulati/stocks/market/RELIANCE?range=6m')), c.admin);
    expect(d.status).toBe(200);
    expect(d.body.data.indicators.sma200).not.toBeNull();
    expect(['buy', 'hold', 'sell']).toContain(d.body.data.signal.action);
    expect(d.body.data.signal.reasons.length).toBeGreaterThan(0);
    expect(d.body.data.position.profit).toBe(3000); // (1500 - 1200) x 10
    expect(d.body.data.candles.length).toBeGreaterThan(100);
    expect((await authed(request(app).get(api('/gulati/stocks/market/RELIANCE?range=9y')), c.admin)).status).toBeGreaterThanOrEqual(400);

    const rec = await authed(request(app).get(api('/gulati/stocks/market/recommendations')), c.admin);
    expect(rec.status).toBe(200);
    expect(rec.body.data.rows.map((r) => r.symbol).sort()).toEqual(['RELIANCE', 'TCS']);
    expect(rec.body.data.rows[0].signal.label).toBeTruthy();

    const up = await authed(request(app).post(api('/gulati/stocks/market/refresh-prices')), c.admin);
    expect(up.body.data.updated).toEqual([{ symbol: 'RELIANCE', price: 1500 }]);
    const h = await authed(request(app).get(api('/gulati/stocks/holdings')), c.admin);
    expect(h.body.data.holdings[0].price).toBe(1500);
  });

  test('a stale session is signed in again once; a refused sign-in and rate limits come back as clear errors', async () => {
    const c = await seed();
    env.angelOne = { apiKey: 'k', clientCode: 'A1', pin: '1234', totpSecret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' };
    let quoteTries = 0;
    angel._setFetch(async (url) => {
      if (String(url).includes('OpenAPIScripMaster')) return resp(SCRIPS);
      if (String(url).includes('loginByPassword')) return resp({ status: true, data: { jwtToken: `jwt-${Math.random()}` } });
      if (String(url).includes('market/v1/quote')) { quoteTries += 1; return quoteTries === 1 ? resp({ status: false, errorcode: 'AG8001', message: 'Invalid Token' }) : resp({ status: true, data: { fetched: [{ exchange: 'NSE', symbolToken: '2885', ltp: 10 }] } }); }
      return resp({}, 404);
    });
    await authed(request(app).post(api('/gulati/stocks/watch')), c.admin).send({ symbol: 'RELIANCE' });
    const ok1 = await authed(request(app).get(api('/gulati/stocks/market')), c.admin);
    expect(ok1.status).toBe(200);
    expect(ok1.body.data.rows[0].quote.ltp).toBe(10);
    expect(quoteTries).toBe(2);

    angel._reset();
    angel._setFetch(async (url) => (String(url).includes('OpenAPIScripMaster') ? resp(SCRIPS) : resp({ status: false, message: 'Access denied because of exceeding access rate' })));
    const limited = await authed(request(app).get(api('/gulati/stocks/market')), c.admin);
    expect(limited.status).toBe(429);
  });

  test('time-based code matches the RFC 6238 test value', () => {
    expect(angel.totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000)).toBe('287082');
  });
});
