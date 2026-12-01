const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const calc = require('../src/modules/portfolio/portfolio.calc');

// A company Acconcy invests in gets its own workspace: made when it is added, in the group chart under Acconcy with the stake, its revenue /
// expenses by week / month / quarter / year, month locks, our share, and our share of the locked months in the group figures.
jest.setTimeout(120000);
beforeAll(async () => { await cleanDatabase(); }, 180000);
afterAll(async () => { await cleanDatabase(); await prisma.$disconnect(); }, 180000);

describe('period arithmetic (pure)', () => {
  test('a quarter / year spread evenly, a week shared by the days of each month, the parts add up', () => {
    expect(calc.spread('quarter', '2026-07-01', 300000)).toEqual([{ month: '2026-07', amount: 100000 }, { month: '2026-08', amount: 100000 }, { month: '2026-09', amount: 100000 }]);
    const yr = calc.spread('year', '2026-04-01', 100);
    expect(yr).toHaveLength(12);
    expect(yr[0].month).toBe('2026-04');
    expect(yr[11].month).toBe('2027-03');
    expect(yr.reduce((a, p) => a + p.amount, 0)).toBeCloseTo(100, 2);
    // Mon 28 Sep 2026: 3 days in September, 4 in October
    expect(calc.spread('week', '2026-09-28', 7000)).toEqual([{ month: '2026-09', amount: 3000 }, { month: '2026-10', amount: 4000 }]);
  });
  test('period starts are checked; FY quarters and years', () => {
    expect(calc.startProblem('week', '2026-09-29')).toMatch(/Monday/);
    expect(calc.startProblem('month', '2026-09-02')).toMatch(/1st/);
    expect(calc.startProblem('quarter', '2026-05-01')).toMatch(/quarter/);
    expect(calc.startProblem('year', '2026-01-01')).toMatch(/1 April/);
    expect(calc.startProblem('quarter', '2027-01-01')).toBeNull();
    expect(calc.bucketOf('2027-02', 'quarter')).toMatchObject({ label: 'FY2026-27 Q4' });
    expect(calc.bucketOf('2026-04', 'year')).toMatchObject({ label: 'FY2026-27' });
  });
});

describe('portfolio workspaces', () => {
  test('adding a company makes its workspace; funding, P&L by period, locks, our share and the group figures follow', async () => {
    const acconcy = await createOrg({ name: 'Acconcy Finance', slug: `acconcy-${Date.now()}` });
    await prisma.org.update({ where: { id: acconcy.id }, data: { enabled_modules: ['acconcy'] } });
    const admin = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(admin.id, acconcy.id, { role: 'admin' });
    const { access_token: axToken } = await loginAs(admin);
    const ax = (m, p, b) => authed(request(app)[m](`/api/v1/acconcy${p}`), axToken).send(b);

    // 1. add the company under discussion: its workspace and its place in the group chart (proposed stake) are made at once
    const made = await ax('post', '/investees', { name: 'Fresh Funding Co', sector: 'Fintech', stage: 'discussion', proposed_amount: 1000000, proposed_stake_pct: 10, expected_return_pct: 20 });
    expect(made.status).toBe(201);
    const inv = made.body.data;
    expect(inv.portfolio_org_id).toBeTruthy();
    const ws = await prisma.org.findUnique({ where: { id: inv.portfolio_org_id } });
    expect(ws).toMatchObject({ name: 'Fresh Funding Co', org_group_id: acconcy.org_group_id, status: 'active', enabled_modules: ['portfolio'] });
    expect(await prisma.orgMembership.findUnique({ where: { person_id_org_id: { person_id: admin.id, org_id: ws.id } } })).toMatchObject({ role: 'admin' });
    const row = await prisma.groupCompany.findUnique({ where: { org_id: ws.id }, include: { holders: { include: { holder_company: true } } } });
    expect(row).toMatchObject({ status: 'planning', sector: 'Fintech' });
    expect(row.holders.map((h) => [h.holder_company.name, Number(h.pct)])).toEqual([['Acconcy Finance', 10]]);

    // 2. funded for 8%: the chart shows the stake held, the company is operational
    expect((await ax('post', `/investees/${inv.id}/fund`, { investment_date: '2026-07-01', amount: 800000, equity_pct: 8 })).status).toBe(200);
    const after = await prisma.groupCompany.findUnique({ where: { org_id: ws.id }, include: { holders: true } });
    expect(after.status).toBe('operational');
    expect(after.holders.map((h) => Number(h.pct))).toEqual([8]);

    // 3. inside the workspace: figures by quarter, month and week
    const sw = await authed(request(app).post('/api/v1/auth/switch-org'), axToken).send({ org_id: ws.id });
    expect(sw.status).toBe(200);
    const pfToken = sw.body.data.access_token;
    const pf = (m, p, b) => authed(request(app)[m](`/api/v1/portfolio${p}`), pfToken).send(b);
    expect((await pf('post', '/entries', { period: 'quarter', period_start: '2026-07-01', revenue: 300000, expense: 150000 })).status).toBe(201);
    expect((await pf('post', '/entries', { period: 'month', period_start: '2026-10-01', revenue: 100000, expense: 60000, category: 'Operations' })).status).toBe(201);
    expect((await pf('post', '/entries', { period: 'week', period_start: '2026-09-28', expense: 7000 })).status).toBe(201);
    expect((await pf('post', '/entries', { period: 'week', period_start: '2026-09-29', revenue: 10 })).status).toBe(422); // not a Monday
    expect((await pf('post', '/entries', { period: 'month', period_start: '2026-10-01' })).status).toBe(422); // no amount

    let s = (await pf('get', '/summary?from=2026-07&to=2026-10')).body.data;
    const m = (k) => s.rows.find((r) => r.month === k);
    expect(m('2026-07')).toMatchObject({ revenue: 100000, expenses: 50000, profit: 50000, our_profit: 4000, locked: false });
    expect(m('2026-09')).toMatchObject({ revenue: 100000, expenses: 53000, profit: 47000 });
    expect(m('2026-10')).toMatchObject({ revenue: 100000, expenses: 64000, profit: 36000, our_revenue: 8000, our_profit: 2880 });
    expect(s.stake).toMatchObject({ holder: { name: 'Acconcy Finance' }, stage: 'funded', stake_pct: 8, share_pct: 8, invested: 800000, expected_yearly_return: 160000 });
    expect(s.totals).toMatchObject({ revenue: 400000, profit: 183000, our_profit: 14640 });
    const q = (await pf('get', '/summary?from=2026-07&to=2026-10&granularity=quarter')).body.data;
    expect(q.rows.map((r) => [r.label, r.revenue])).toEqual([['FY2026-27 Q2', 300000], ['FY2026-27 Q3', 100000]]);

    // 4. lock October: it can no longer be changed; unlocking needs a reason
    expect((await pf('post', '/locks/2026-10')).status).toBe(200);
    expect((await pf('post', '/entries', { period: 'month', period_start: '2026-10-01', revenue: 5 })).status).toBe(409);
    const entries = (await pf('get', '/entries?from=2026-07&to=2026-10')).body.data;
    const weekEntry = entries.find((e) => e.period === 'week');
    expect(weekEntry.locked).toBe(true); // it reaches into October
    expect((await pf('delete', `/entries/${weekEntry.id}`)).status).toBe(409);
    expect((await pf('post', '/locks/2026-10')).status).toBe(409);
    s = (await pf('get', '/summary?from=2026-07&to=2026-10')).body.data;
    expect(s.totals).toMatchObject({ locked_months: 1, our_locked_profit: 2880 });

    // 5. the group counts our share of the LOCKED months only (by default), with the stake value as the valuation
    const pfService = require('../src/modules/portfolio/portfolio.service');
    const locked = await pfService.valuationTrend(ws.id, { from: '2026-07', to: '2026-10', state: 'locked' });
    expect(locked.months.map((x) => [x.month, x.profit])).toEqual([['2026-07', 0], ['2026-08', 0], ['2026-09', 0], ['2026-10', 2880]]);
    expect(locked.months[3]).toMatchObject({ revenue: 8000, expenses: 5120, valuation: 800000, closed: true });

    // 6. Acconcy sees the workspace and what it reports
    const detail = (await ax('get', `/investees/${inv.id}`)).body.data;
    expect(detail.workspace).toMatchObject({ id: ws.id, name: 'Fresh Funding Co', status: 'active' });

    // 7. renamed on the Acconcy side: the workspace and the chart follow; dropped: the workspace goes inactive and the stake goes
    expect((await pf('post', '/locks/2026-10/unlock', { reason: 'Correction from the founder' })).status).toBe(200);
    await ax('patch', `/investees/${inv.id}`, { name: 'Fresh Funding Pvt Ltd' });
    expect((await prisma.org.findUnique({ where: { id: ws.id } })).name).toBe('Fresh Funding Pvt Ltd');
    expect((await prisma.groupCompany.findUnique({ where: { org_id: ws.id } })).name).toBe('Fresh Funding Pvt Ltd');
    await ax('patch', `/investees/${inv.id}`, { stage: 'dropped' });
    expect((await prisma.org.findUnique({ where: { id: ws.id } })).status).toBe('inactive');
    expect(await prisma.groupCompanyStake.count({ where: { held_company: { org_id: ws.id } } })).toBe(0);
  });

  test('only an admin of the workspace enters figures; the API is only for portfolio workspaces', async () => {
    const acconcy = await createOrg({ name: 'Acconcy Two', slug: `acconcy2-${Date.now()}` });
    await prisma.org.update({ where: { id: acconcy.id }, data: { enabled_modules: ['acconcy'] } });
    const admin = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(admin.id, acconcy.id, { role: 'admin' });
    const { access_token } = await loginAs(admin);
    const inv = (await authed(request(app).post('/api/v1/acconcy/investees'), access_token).send({ name: 'Second Co' })).body.data;
    // the Acconcy workspace itself has no portfolio module
    expect((await authed(request(app).get('/api/v1/portfolio/summary'), access_token)).status).toBe(403);
    // an employee of the portfolio workspace reads but cannot enter figures
    const emp = await createUser({ role: 'employee', withOrg: false });
    await createOrgMembership(emp.id, inv.portfolio_org_id, { role: 'employee' });
    const empLogin = await loginAs(emp);
    const sw = await authed(request(app).post('/api/v1/auth/switch-org'), empLogin.access_token).send({ org_id: inv.portfolio_org_id });
    const t = sw.body.data.access_token;
    expect((await authed(request(app).get('/api/v1/portfolio/summary'), t)).status).toBe(200);
    expect((await authed(request(app).post('/api/v1/portfolio/entries'), t).send({ period: 'month', period_start: '2026-10-01', revenue: 1 })).status).toBe(403);
  });
});
