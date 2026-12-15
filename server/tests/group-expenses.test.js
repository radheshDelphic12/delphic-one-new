/** Group Dashboard > Group Expenses: categories, expenses, caps and alerts, daily targets, and the money check. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');
const money = require('../src/modules/groupExpenses/groupMoney.service');

const settings = (o = {}) => ({ cap_pct: null, cap_basis: 'revenue', daily_profit_target: null, daily_expense_limit: null, opening_month: null, opening_balance: 0, ...o });
const summary = (o = {}) => ({ total: 0, other_currencies: [], by_category: [], ...o });

describe('position (pure)', () => {
  const totals = { revenue: 1000000, profit: 500000, currency: 'INR', mixed_currency: false };

  test('profit after group expenses, the share of revenue, and the daily figures per calendar day', () => {
    const p = money.buildPosition({ settings: settings(), totals, expenses: summary({ total: 100000 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(p).toMatchObject({ available: true, profit_after_expenses: 400000, expense_pct_of_revenue: 10, expense_pct_of_profit: 20 });
    expect(p.daily).toMatchObject({ days: 30, revenue: 33333.33, profit: 16666.67, expenses: 3333.33 });
  });

  test('the overall cap warns near 80% and alerts above 100%', () => {
    const near = money.buildPosition({ settings: settings({ cap_pct: 10 }), totals, expenses: summary({ total: 85000 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(near.overall_cap).toMatchObject({ limit_amount: 100000, used_pct: 85, status: 'near' });
    expect(near.alerts.map((a) => a.code)).toEqual(['cap_near']);
    const over = money.buildPosition({ settings: settings({ cap_pct: 10 }), totals, expenses: summary({ total: 120000 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(over.overall_cap.status).toBe('over');
    expect(over.alerts[0]).toMatchObject({ code: 'cap_over', level: 'danger' });
    const fine = money.buildPosition({ settings: settings({ cap_pct: 10 }), totals, expenses: summary({ total: 20000 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(fine.overall_cap.status).toBe('ok');
    expect(fine.alerts).toEqual([]);
  });

  test('a category cap is checked on its own, and the cap can be on profit', () => {
    const cats = [{ id: 'c1', name: 'Salary withdrawal', active: true, cap_pct: 5 }, { id: 'c2', name: 'Travel', active: true, cap_pct: null }];
    const p = money.buildPosition({ settings: settings({ cap_basis: 'profit' }), totals, expenses: summary({ total: 60000, by_category: [{ id: 'c1', total: 60000 }] }), categories: cats, from: '2026-11', to: '2026-11' });
    expect(p.category_caps).toHaveLength(1);
    expect(p.category_caps[0]).toMatchObject({ name: 'Salary withdrawal', limit_amount: 25000, status: 'over' });
    expect(p.alerts.map((a) => a.code)).toEqual(['category_over']);
  });

  test('daily targets: profit after expenses against the target, expenses against the limit', () => {
    const p = money.buildPosition({ settings: settings({ daily_profit_target: 20000, daily_expense_limit: 2000 }), totals, expenses: summary({ total: 100000 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(p.daily).toMatchObject({ profit_after_expenses: 13333.33, profit_status: 'short', expense_status: 'over' });
    expect(p.alerts.map((a) => a.code).sort()).toEqual(['daily_expense_over', 'daily_profit_short']);
  });

  test('mixed currencies are not compared with INR expenses', () => {
    const p = money.buildPosition({ settings: settings(), totals: { ...totals, mixed_currency: true, currency: null }, expenses: summary({ total: 5 }), categories: [], from: '2026-11', to: '2026-11' });
    expect(p.available).toBe(false);
  });

  test('money check: opening + profit - expenses against what sits in bank, TDS, receivables less what is owed', () => {
    const locations = [
      { side: 'asset', amount: 3000000 }, { side: 'asset', amount: 400000 }, { side: 'liability', amount: 150000 },
    ];
    const r = money.reconcile({ settings: settings({ opening_balance: 1000000 }), profit: 3000000, expensesTotal: 500000, locations });
    expect(r).toMatchObject({ expected: 3500000, assets: 3400000, liabilities: 150000, accounted: 3250000, difference: 250000, status: 'unexplained_short' });
    expect(money.reconcile({ settings: settings(), profit: 100, expensesTotal: 0, locations: [{ side: 'asset', amount: 100 }] }).status).toBe('matched');
  });
});

describe('monthly profit table and balance match (pure)', () => {
  const balance = require('../src/modules/groupExpenses/groupBalance.service');

  test('monthly table: profit before and after group expenses, with TDS counted as profit', () => {
    const rows = money.monthlyTable({
      monthly: [{ month: '2026-10', revenue: 1000, profit: 400 }, { month: '2026-11', revenue: 2000, profit: 900 }],
      expenses: { by_month: [{ month: '2026-11', total: 250 }] },
      tdsRows: [{ month: '2026-10', amount: 50 }, { month: '2026-12', amount: 20 }],
    });
    expect(rows).toEqual([
      { month: '2026-10', revenue: 1000, profit_before: 400, group_expenses: 0, tds_profit: 50, profit_after: 450 },
      { month: '2026-11', revenue: 2000, profit_before: 900, group_expenses: 250, tds_profit: 0, profit_after: 650 },
      { month: '2026-12', revenue: 0, profit_before: 0, group_expenses: 0, tds_profit: 20, profit_after: 20 },
    ]);
  });

  test('caps month by month: a month over the cap is named even when the whole period averages below it', () => {
    // cap 15% of profit: Oct 16%, Nov 10%, Dec 14% -> the period averages 13.3%, but October is over
    const rows = [
      { month: '2026-10', revenue: 2000, profit_before: 1000, group_expenses: 160, tds_profit: 0, profit_after: 840 },
      { month: '2026-11', revenue: 2200, profit_before: 1000, group_expenses: 100, tds_profit: 0, profit_after: 900 },
      { month: '2026-12', revenue: 1800, profit_before: 1000, group_expenses: 140, tds_profit: 0, profit_after: 860 },
    ];
    const categories = [{ id: 'c1', name: 'Travel', cap_pct: 5, active: true }, { id: 'c2', name: 'Misc', cap_pct: null, active: true }];
    const expenses = { total: 400, other_currencies: [], by_category: [{ id: 'c1', total: 90 }], by_category_month: [{ month: '2026-10', category_id: 'c1', total: 60 }, { month: '2026-11', category_id: 'c1', total: 10 }, { month: '2026-12', category_id: 'c1', total: 20 }] };
    const cfg = settings({ cap_pct: 15, cap_basis: 'profit' });
    const position = money.buildPosition({ settings: cfg, totals: { revenue: 6000, profit: 3000, currency: 'INR', mixed_currency: false }, expenses, categories, from: '2026-10', to: '2026-12' });
    expect(position.overall_cap.status).not.toBe('over'); // 400 of 450 is 88.89%, close to the cap but not over it
    const caps = money.monthlyCaps({ settings: cfg, rows, expenses, categories, position });
    expect(caps.months.map((m) => m.overall.used_pct)).toEqual([106.67, 66.67, 93.33]);
    expect(caps.months.map((m) => m.overall.status)).toEqual(['over', 'ok', 'near']);
    expect(caps.months_over).toBe(1);
    expect(caps.months[1].profit_change_pct).toBe(0);
    expect(caps.months[0].profit_change_pct).toBeNull();
    // only the capped category is listed; October's travel (60 of 50) is over its 5% cap
    expect(caps.categories).toEqual([{ id: 'c1', name: 'Travel', cap_pct: 5 }]);
    expect(caps.months[0].categories[0]).toMatchObject({ spent: 60, status: 'over' });
    expect(caps.alerts).toHaveLength(2);
    expect(caps.alerts[0]).toMatchObject({ code: 'month_cap_over', level: 'warn' });
    expect(caps.alerts[0].message).toMatch(/Oct 2026 106\.67%/);
  });

  test('caps month by month: no extra alert when the whole period is over already, and a month with no profit uses its cap up', () => {
    const cfg = settings({ cap_pct: 10, cap_basis: 'profit' });
    const rows = [{ month: '2026-11', revenue: 500, profit_before: -50, group_expenses: 30, tds_profit: 0, profit_after: -80 }];
    const expenses = { total: 30, other_currencies: [], by_category: [], by_category_month: [] };
    const position = money.buildPosition({ settings: cfg, totals: { revenue: 500, profit: -50, currency: 'INR', mixed_currency: false }, expenses, categories: [], from: '2026-11', to: '2026-11' });
    const caps = money.monthlyCaps({ settings: cfg, rows, expenses, categories: [], position });
    expect(caps.months[0].overall).toMatchObject({ used_pct: null, status: 'over' });
    expect(caps.alerts).toEqual([]); // the period alert already says it
    expect(money.capUse(1000, 100, null)).toEqual({ limit_amount: null, used_pct: null, status: 'none' });
  });

  test('TDS counted as profit raises the profit after group expenses', () => {
    const totals = { revenue: 1000, profit: 500, currency: 'INR', mixed_currency: false };
    const p = money.buildPosition({ settings: settings(), totals, expenses: summary({ total: 100 }), categories: [], from: '2026-11', to: '2026-11', tdsProfit: 40 });
    expect(p).toMatchObject({ profit_before_expenses: 500, tds_profit: 40, profit_after_expenses: 440 });
  });

  test('balance: wallets + receivable - payable + GST and TDS parts, no rupee counted twice', () => {
    const r = balance.systemParts({ wallets: 1000, clientPending: 600, clientGst: 100, vendorToPay: 300, vendorGst: 50, governmentGst: 70, vendorTds: 30, clientTds: 20 });
    // 1000 + (600-100) - (300-50) + 100 - 50 - 70 - 30 + 20
    expect(r.total).toBe(1220);
    expect(r.parts.map((x) => x.key)).toEqual(['wallets', 'client_receivable', 'vendor_payable', 'client_gst_receivable', 'vendor_gst_payable', 'government_gst_payable', 'vendor_tds_payable', 'salary_tds_payable', 'client_tds_receivable']);
    expect(r.parts.find((x) => x.key === 'client_receivable').amount).toBe(500);
  });

  test('salary TDS withheld and not yet deposited is a payable of the books, like the vendor TDS', () => {
    const r = balance.systemParts({ wallets: 1000, clientPending: 0, clientGst: 0, vendorToPay: 0, vendorGst: 0, governmentGst: 0, vendorTds: 30, salaryTds: 200, clientTds: 0 });
    expect(r.total).toBe(770);
    expect(r.parts.find((x) => x.key === 'salary_tds_payable')).toMatchObject({ sign: -1, amount: 200 });
  });

  test('the opening date starts the balance mid-month: that month counts pro rata from the day, the 1st counts the whole month', () => {
    const rows = [{ month: '2026-11', revenue: 3000, profit_before: 3000, group_expenses: 600, tds_profit: 0, profit_after: 2400 }, { month: '2026-12', revenue: 100, profit_before: 100, group_expenses: 0, tds_profit: 0, profit_after: 100 }];
    // 16 Nov: 15 of 30 days left = half of November
    const half = money.fromOpeningDate(rows, '2026-11-16');
    expect(half[0]).toMatchObject({ month: '2026-11', profit_before: 1500, group_expenses: 300, profit_after: 1200, prorated: 50 });
    expect(half[1]).toEqual(rows[1]);
    expect(money.fromOpeningDate(rows, '2026-11-01')).toEqual(rows);
    // earlier months are left out
    expect(money.fromOpeningDate(rows, '2026-12-01').map((r) => r.month)).toEqual(['2026-12']);
    expect(money.fromOpeningDate(rows, null)).toBe(rows);
  });

  test('reports balance month by month from the opening balance, and the match status', () => {
    expect(balance.reportsByMonth(1000, [{ month: '2026-10', profit_after: 200 }, { month: '2026-11', profit_after: -50 }])).toEqual([
      { month: '2026-10', balance: 1200, change: 200 }, { month: '2026-11', balance: 1150, change: -50 },
    ]);
    expect(balance.status(0.4)).toBe('matched');
    expect(balance.status(500)).toBe('system_higher');
    expect(balance.status(-500)).toBe('reports_higher');
  });
});
describe('group expenses API', () => {
  test('categories you manage, expenses, settings, locations, and the money check', async () => {
    await cleanDatabase();
    await prisma.$executeRawUnsafe('TRUNCATE TABLE group_expenses, group_expense_categories, group_expense_settings, group_fund_locations CASCADE');
    const group = await prisma.orgGroup.create({ data: { name: 'Exp Group' } });
    const alpha = await createOrg({ name: 'Alpha Exp', slug: 'alpha-exp', org_group_id: group.id });
    const other = await createOrg({ name: 'Other Exp', slug: 'other-exp' });
    const sup = await createUser({ role: 'admin', withOrg: false });
    await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
    await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } }).catch(() => null);
    await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
    const token = (await loginAs(sup)).access_token;
    const m = (method, url = '') => authed(request(app)[method](`/api/v1/group-expenses${url}`), token);

    // a normal employee cannot reach it
    const emp = await createUser({ role: 'employee', org: alpha });
    expect((await authed(request(app).get('/api/v1/group-expenses'), (await loginAs(emp)).access_token)).status).toBeGreaterThanOrEqual(403);

    const cats = (await m('get', '/categories')).body.data;
    expect(cats.map((c) => c.name)).toContain('Travel');
    const salary = (await m('post', '/categories').send({ name: 'Salary withdrawal', cap_pct: 5 })).body.data;
    expect(salary).toMatchObject({ name: 'Salary withdrawal', cap_pct: 5 });
    expect((await m('post', '/categories').send({ name: 'salary withdrawal' })).status).toBe(409);
    expect((await m('post', '/categories').send({ name: 'X', cap_pct: 150 })).status).toBe(422);
    const travel = cats.find((c) => c.name === 'Travel');

    const e1 = (await m('post').send({ category_id: salary.id, expense_date: '2026-11-05', title: 'Salary - November', amount: 100000 })).body.data;
    await m('post').send({ category_id: travel.id, expense_date: '2026-11-10', title: 'Mumbai trip', amount: 25000, company_id: alpha.id });
    await m('post').send({ category_id: travel.id, expense_date: '2026-11-12', title: 'Dubai trip', amount: 900, currency: 'USD' });
    expect((await m('post').send({ category_id: travel.id, expense_date: '2026-11-12', title: 'Bad company', amount: 5, company_id: other.id })).status).toBe(422);
    expect((await m('post').send({ category_id: travel.id, expense_date: '2026-11-12', title: 'No amount', amount: 0 })).status).toBe(422);

    const list = (await m('get').query({ from: '2026-11', to: '2026-11' })).body.data;
    expect(list.expenses).toHaveLength(3);
    expect(list.summary).toMatchObject({ total: 125000, count: 3 });
    expect(list.summary.other_currencies).toEqual([{ currency: 'USD', total: 900 }]);
    expect(list.summary.by_category[0]).toMatchObject({ name: 'Salary withdrawal', total: 100000 });
    expect((await m('get').query({ from: '2026-11', to: '2026-11', category_id: travel.id })).body.data.expenses).toHaveLength(2);

    expect((await m('patch', `/${e1.id}`).send({ amount: 110000 })).body.data.amount).toBe(110000);
    expect((await m('delete', `/categories/${salary.id}`)).status).toBe(409); // used: hide it instead
    expect((await m('patch', `/categories/${salary.id}`).send({ active: false })).body.data.active).toBe(false);
    expect((await m('post').send({ category_id: salary.id, expense_date: '2026-11-20', title: 'Hidden', amount: 1 })).status).toBe(422);
    expect((await m('delete', `/${e1.id}`)).status).toBe(200);
    expect((await m('get').query({ from: '2026-11', to: '2026-11' })).body.data.summary.total).toBe(25000);
    const spare = (await m('post', '/categories').send({ name: 'Spare' })).body.data;
    expect((await m('delete', `/categories/${spare.id}`)).status).toBe(200);

    // settings + Group Finance carries the group money
    expect((await m('put', '/settings').send({ cap_pct: 10, daily_expense_limit: 500, opening_month: '2026-11', opening_balance: 50000 })).body.data).toMatchObject({ cap_pct: 10, opening_balance: 50000 });
    expect((await m('put', '/settings').send({ cap_pct: 140 })).status).toBe(422);
    // the start is a date; an old client sending only a month means the 1st of it
    expect((await m('get', '/settings')).body.data).toMatchObject({ opening_month: '2026-11', opening_date: '2026-11-01' });
    expect((await m('put', '/settings').send({ opening_date: '2026-11-16' })).body.data).toMatchObject({ opening_month: '2026-11', opening_date: '2026-11-16' });
    expect((await m('put', '/settings').send({ opening_date: 'soon' })).status).toBe(422);
    expect((await m('put', '/settings').send({ opening_month: '2026-11' })).body.data).toMatchObject({ opening_date: '2026-11-01' });
    const groupFinance = require('../src/modules/superDashboard/groupFinance.service');
    const ov = await groupFinance.overview([group.id], { from: '2026-11', to: '2026-11' });
    expect(ov.group_money.summary.total).toBe(25000);

    // money check
    const bank = (await m('post', '/locations').send({ kind: 'bank', name: 'HDFC current', amount: 40000, as_of: '2026-11-30' })).body.data;
    await m('post', '/locations').send({ kind: 'tds_receivable', name: 'TDS FY26', amount: 5000, as_of: '2026-11-30' });
    await m('post', '/locations').send({ kind: 'payable', name: 'Owed to CA', amount: 2000, as_of: '2026-11-30' });
    expect((await m('post', '/locations').send({ kind: 'nonsense', name: 'x', amount: 1, as_of: '2026-11-30' })).status).toBe(422);
    const rec = (await m('get', '/reconciliation')).body.data;
    expect(rec.assets).toBe(45000);
    expect(rec.liabilities).toBe(2000);
    expect(rec.accounted).toBe(43000);
    expect(rec.opening_balance).toBe(50000);
    expect(rec.expenses).toBe(25000);
    expect(Math.round((rec.expected - rec.profit - 50000 + 25000) * 100) / 100).toBe(0);
    expect((await m('patch', `/locations/${bank.id}`).send({ amount: 41000 })).body.data.amount).toBe(41000);
    expect((await m('delete', `/locations/${bank.id}`)).status).toBe(200);
    expect((await m('get', '/locations')).body.data.locations).toHaveLength(2);
    // the monthly table and the balance match
    expect(Array.isArray(ov.group_money.monthly)).toBe(true);
    expect((await m('get', '/balance-match/records').query({ part: 'wallets' })).status).toBe(409); // receivables are off
    expect((await m('get', '/balance-match/records').query({ part: 'nonsense' })).status).toBe(404);
    expect((await m('get', '/balance-match')).status).toBe(200);
    expect((await m('get', '/balance-match')).body.data).toMatchObject({ available: false });
    expect(await prisma.groupBalanceSnapshot.count()).toBe(0);
    await prisma.$disconnect();
  });
});
