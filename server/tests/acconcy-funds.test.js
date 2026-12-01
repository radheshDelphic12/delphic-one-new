const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');
const calc = require('../src/modules/acconcy/fund.calc');

// Acconcy funds (VC funds it manages): investors commit, capital is called pro rata, the fund invests in companies, cash goes back out.
jest.setTimeout(120000);
beforeAll(async () => { await cleanDatabase(); }, 180000);
afterAll(async () => { await cleanDatabase(); await prisma.$disconnect(); }, 180000);

describe('fund arithmetic (pure)', () => {
  test('pro rata split adds up to the paisa, the rounding on the largest share; no weight gets nothing', () => {
    const rows = [{ w: 1 }, { w: 1 }, { w: 1 }];
    const parts = calc.splitProRata(100, rows, (r) => r.w);
    expect(parts.reduce((a, p) => a + p, 0)).toBeCloseTo(100, 2);
    expect(parts).toEqual([33.34, 33.33, 33.33]);
    expect(calc.splitProRata(50, [{ w: 0 }, { w: 3 }, { w: 1 }], (r) => r.w)).toEqual([0, 37.5, 12.5]);
    expect(calc.splitProRata(10, [{ w: 0 }], (r) => r.w)).toEqual([0]);
  });

  test('committed, called, cash, NAV and multiples', () => {
    const m = calc.fundMetrics({
      fund: { target_size: 2000, management_fee_pct: 2 },
      investors: [{ id: 'a', commitment: 600 }, { id: 'b', commitment: 400 }],
      transactions: [
        { investor_id: 'a', kind: 'call', amount: 300 }, { investor_id: 'b', kind: 'call', amount: 200 },
        { investor_id: 'a', kind: 'distribution', amount: 60 }, { investor_id: 'b', kind: 'distribution', amount: 40 },
      ],
      holdings: [{ amount: 400, current_value: 500, amount_received: 150, gain_loss: 250 }],
    });
    // cash = 500 called - 400 invested + 150 back - 100 paid out = 150; NAV = 500 + 150
    expect(m).toMatchObject({ committed: 1000, called: 500, uncalled: 500, called_pct: 50, invested: 400, current_value: 500, received: 150, distributed: 100, cash: 150, nav: 650, dpi: 0.2, rvpi: 1.3, tvpi: 1.5, raised_pct: 50, yearly_management_fee: 20 });
    expect(m.investors.find((i) => i.investor_id === 'a')).toMatchObject({ share_pct: 60, called: 300, uncalled: 300, distributed: 60, nav: 390, tvpi: 1.5 });
  });
});

async function setup() {
  const slug = `ax-fund-${Date.now()}`;
  const org = await createOrg({ name: `Acconcy ${slug}`, slug });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['acconcy'] } });
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const { access_token } = await loginAs(admin);
  const at = (m) => (p, b) => authed(request(app)[m](`/api/v1/acconcy${p}`), access_token).send(b);
  return { org, post: at('post'), get: at('get'), patch: at('patch'), del: at('delete') };
}

describe('Acconcy funds', () => {
  test('a fund with two investors: capital call, invest in a company, a return, a distribution, and the figures per investor', async () => {
    const a = await setup();
    const made = await a.post('/funds', { name: 'Acconcy Growth Fund I', code: 'AGF-I', vintage_year: 2026, target_size: 10000000, management_fee_pct: 2, carry_pct: 20 });
    expect(made.status).toBe(201);
    const id = made.body.data.id;
    expect(made.body.data).toMatchObject({ status: 'raising', investors: [], metrics: { committed: 0, cash: 0 } });

    // no capital can be called before there are investors
    expect((await a.post(`/funds/${id}/calls`, { date: '2026-10-01', amount: 100 })).status).toBe(422);
    await a.post(`/funds/${id}/investors`, { name: 'Mehta Family Office', investor_type: 'family_office', commitment: 6000000, committed_on: '2026-09-15' });
    const two = await a.post(`/funds/${id}/investors`, { name: 'R. Kapoor', commitment: 4000000 });
    expect(two.status).toBe(201);
    expect(two.body.data.metrics).toMatchObject({ committed: 10000000, uncalled: 10000000, raised_pct: 100, yearly_management_fee: 200000 });
    const [mehta, kapoor] = two.body.data.investors;

    // call 40%: split 60 / 40; more than is uncalled is refused
    expect((await a.post(`/funds/${id}/calls`, { date: '2026-10-01', amount: 10000001 })).status).toBe(422);
    const call = await a.post(`/funds/${id}/calls`, { date: '2026-10-01', amount: 4000000, notes: 'First close' });
    expect(call.status).toBe(201);
    let f = call.body.data;
    expect(f.metrics).toMatchObject({ called: 4000000, uncalled: 6000000, cash: 4000000, nav: 4000000, called_pct: 40 });
    expect(f.investors.find((i) => i.id === mehta.id)).toMatchObject({ called: 2400000, uncalled: 3600000, share_pct: 60 });
    expect(f.investors.find((i) => i.id === kapoor.id)).toMatchObject({ called: 1600000 });
    expect(f.events).toHaveLength(1);
    expect(f.events[0]).toMatchObject({ kind: 'call', amount: 4000000, date: '2026-10-01' });

    // invest from the fund: more than its cash is refused, then 30 lakh into a company
    const co = (await a.post('/investees', { name: 'Fresh Funding Co', sector: 'Fintech' })).body.data;
    expect((await a.post(`/investees/${co.id}/fund`, { investment_date: '2026-10-05', amount: 5000000, fund_id: id })).status).toBe(409);
    const funded = await a.post(`/investees/${co.id}/fund`, { investment_date: '2026-10-05', amount: 3000000, equity_pct: 10, fund_id: id });
    expect(funded.status).toBe(200);
    expect(funded.body.data.rounds[0].fund).toMatchObject({ id, name: 'Acconcy Growth Fund I' });
    f = (await a.get(`/funds/${id}`)).body.data;
    expect(f.metrics).toMatchObject({ invested: 3000000, cash: 1000000, nav: 4000000 });
    expect(f.portfolio).toHaveLength(1);
    expect(f.portfolio[0]).toMatchObject({ investee: { name: 'Fresh Funding Co' }, amount: 3000000 });

    // the company is revalued and pays a dividend: the gain is the fund's, not posted to Acconcy's ledger
    const roundId = f.portfolio[0].id;
    await a.patch(`/investments/${roundId}`, { current_value: 4500000 });
    expect((await a.post(`/investments/${roundId}/realise`, { realised_date: '2026-11-10', amount_received: 500000, cost_released: 0 })).status).toBe(200);
    expect(await prisma.axLedgerEntry.count({ where: { org_id: a.org.id, source_type: 'investment_realisation' } })).toBe(0);
    f = (await a.get(`/funds/${id}`)).body.data;
    expect(f.metrics).toMatchObject({ received: 500000, cash: 1500000, current_value: 4500000, nav: 6000000 });

    // distribute 10 lakh pro rata to what each paid in; more than the cash is refused
    expect((await a.post(`/funds/${id}/distributions`, { date: '2026-11-15', amount: 2000000 })).status).toBe(422);
    f = (await a.post(`/funds/${id}/distributions`, { date: '2026-11-15', amount: 1000000 })).body.data;
    expect(f.metrics).toMatchObject({ distributed: 1000000, cash: 500000, nav: 5000000, dpi: 0.25, rvpi: 1.25, tvpi: 1.5 });
    expect(f.investors.find((i) => i.id === mehta.id)).toMatchObject({ distributed: 600000, nav: 3000000, tvpi: 1.5 });

    // the list sums every fund
    const list = await a.get('/funds');
    expect(list.body.totals).toMatchObject({ funds: 1, committed: 10000000, called: 4000000, distributed: 1000000, investors: 2, tvpi: 1.5 });
    expect((await a.get('/funds/options')).body.data).toEqual([expect.objectContaining({ id, cash: 500000 })]);

    // undo: the distribution can go; the call cannot (its money is invested); an investor with activity cannot be removed
    const dist = f.events.find((e) => e.kind === 'distribution');
    expect((await a.del(`/funds/${id}/events/${dist.event_id}`)).status).toBe(200);
    expect((await a.get(`/funds/${id}`)).body.data.metrics.cash).toBe(1500000);
    const callEvent = f.events.find((e) => e.kind === 'call');
    expect((await a.del(`/funds/${id}/events/${callEvent.event_id}`)).status).toBe(409);
    expect((await a.del(`/funds/${id}/investors/${kapoor.id}`)).status).toBe(409);
    expect((await a.patch(`/funds/${id}/investors/${kapoor.id}`, { commitment: 1000000 })).status).toBe(422); // below the 16 lakh paid in
    expect((await a.del(`/funds/${id}`)).status).toBe(409);

    // every step is on the audit trail
    const actions = (await prisma.axAudit.findMany({ where: { org_id: a.org.id, entity: 'fund' } })).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'capital_call', 'distribution', 'distribution_undo']));
  });

  test('an empty fund can be edited and deleted; Acconcy\'s own investments still post their gain', async () => {
    const a = await setup();
    const id = (await a.post('/funds', { name: 'Seed Fund' })).body.data.id;
    expect((await a.patch(`/funds/${id}`, { status: 'investing', hurdle_pct: 8 })).body.data).toMatchObject({ status: 'investing', hurdle_pct: 8 });
    expect((await a.post('/funds', { name: '' })).status).toBe(422);
    expect((await a.del(`/funds/${id}`)).status).toBe(200);
    expect((await a.get(`/funds/${id}`)).status).toBe(404);

    const co = (await a.post('/investees', { name: 'Own Money Co' })).body.data;
    const r = (await a.post(`/investees/${co.id}/fund`, { investment_date: '2026-10-05', amount: 100000 })).body.data.rounds[0];
    expect(r.fund).toBeNull();
    await a.post(`/investments/${r.id}/realise`, { realised_date: '2026-11-10', amount_received: 150000, full: true });
    expect(await prisma.axLedgerEntry.count({ where: { org_id: a.org.id, source_type: 'investment_realisation' } })).toBe(1);
  });
});
