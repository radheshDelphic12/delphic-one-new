const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

// Aurenza Advisory runs on the Acconcy workspace (module `acconcy`, marked `aurenza`): its own three consulting services,
// no investments; Acconcy Finance keeps its six services and investments.
jest.setTimeout(120000);

beforeAll(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function setup(modules) {
  const slug = `${modules.join('-')}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const org = await createOrg({ name: slug, slug });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: modules } });
  const admin = await createUser({ role: 'admin' });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const { access_token } = await loginAs(admin);
  const api = (method, url) => authed(request(app)[method](`/api/v1/acconcy${url}`), access_token);
  return { org, api };
}

describe('Aurenza Advisory workspace', () => {
  test('consulting services only, no investments; leads take its services and refuse Acconcy ones', async () => {
    const { api } = await setup(['acconcy', 'aurenza']);
    const me = await api('get', '/me');
    expect(me.status).toBe(200);
    expect(me.body.data.brand).toBe('aurenza');
    expect(me.body.data.service_types.map((s) => s.key)).toEqual(['management_consulting', 'strategy_consulting', 'operations_consulting', 'statutory_compliance', 'finance_accounting', 'tax_regulatory_compliance']);
    expect(me.body.data.caps).not.toContain('investments');
    expect(me.body.data.caps).toContain('leads');
    expect((await api('get', '/service-types')).body.data).toHaveLength(6);
    expect((await api('get', '/investments')).status).toBe(403);

    expect((await api('post', '/leads').send({ name: 'Gold desk', service_type: 'gold_silver' })).status).toBe(422);
    const lead = await api('post', '/leads').send({ name: 'Market entry plan', service_type: 'strategy_consulting', expected_amount: 500000 });
    expect(lead.status).toBe(201);
    expect(lead.body.data.service_label).toBe('Strategy Consulting');

    const dash = await api('get', '/dashboard');
    expect(dash.status).toBe(200);
    expect(Object.keys(dash.body.data.pipeline.by_service_type)).toEqual(['management_consulting', 'strategy_consulting', 'operations_consulting', 'statutory_compliance', 'finance_accounting', 'tax_regulatory_compliance']);
    expect(dash.body.data.pipeline.by_service_type.strategy_consulting.total).toBe(1);
  });

  test('Acconcy Finance is unchanged: six services, investments, and consulting keys refused', async () => {
    const { api } = await setup(['acconcy']);
    const me = await api('get', '/me');
    expect(me.body.data.brand).toBe('acconcy');
    expect(me.body.data.service_types).toHaveLength(6);
    expect(me.body.data.caps).toContain('investments');
    expect((await api('get', '/investments')).status).toBe(200);
    expect((await api('post', '/leads').send({ name: 'Ops review', service_type: 'operations_consulting' })).status).toBe(422);
    expect((await api('post', '/leads').send({ name: 'Bullion', service_type: 'gold_silver' })).status).toBe(201);
  });
});
