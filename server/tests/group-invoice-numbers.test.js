jest.setTimeout(120000);

/** Group Dashboard > Invoice numbers: the latest invoice number of every company by invoice date (Finance + Book Keeping). Super admin only. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

const url = '/api/v1/super-dashboard/group/invoice-numbers';
let alpha;
let beta;
let superUser;
let superToken;
let adminToken;
let client;

beforeEach(async () => {
  await cleanDatabase();
  alpha = await createOrg({ name: 'Alpha Global' });
  beta = await createOrg({ name: 'Beta Infra', org_group_id: alpha.org_group_id });
  if (beta.org_group_id !== alpha.org_group_id) beta = await prisma.org.update({ where: { id: beta.id }, data: { org_group_id: alpha.org_group_id } });
  superUser = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: superUser.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: superUser.id, org_group_id: alpha.org_group_id } });
  await createOrgMembership(superUser.id, alpha.id, { role: 'admin' });
  ({ access_token: superToken } = await loginAs(superUser));
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, alpha.id, { role: 'admin' });
  ({ access_token: adminToken } = await loginAs(admin));
  const account = { org_id: alpha.id, type: 'client', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id };
  const customer = await prisma.account.create({ data: { ...account, name: 'Ginnar Tech' } });
  // an invoice hangs on the project; the page must name its client, not the project
  client = await prisma.account.create({ data: { ...account, name: 'Ginnar Portal', project_name: 'Ginnar Portal', client_account_id: customer.id } });
});

afterAll(async () => { await prisma.$disconnect(); });

const finance = (number, date, extra = {}) => prisma.clientInvoice.create({
  data: { org_id: alpha.id, client_account_id: client.id, period_month: 9, period_year: 2026, amount: 1000, invoice_number: number, invoice_date: date ? new Date(date) : null, line_items: {}, created_by: superUser.id, ...extra },
});

const bookKeeping = (entity, series, seq, date, extra = {}) => prisma.groupInvoice.create({
  data: {
    org_group_id: alpha.org_group_id, legal_entity_id: entity.id, series, seq, number: `${series}-${seq}`, type: 'non_gst', invoice_date: new Date(date), currency: 'INR', seller: {},
    buyer_name: 'Buyer Ltd', lines: [], subtotal: 500, total: 500, receiving_wallet_id: entity.id, ...extra,
  },
});

describe('group invoice numbers', () => {
  test('only a group super admin can read it', async () => {
    expect((await authed(request(app).get(url), adminToken)).status).toBe(403);
    expect((await authed(request(app).get(url), superToken)).status).toBe(200);
  });

  test('latest number per company is picked by invoice date, per series, with cancelled invoices marked', async () => {
    await finance('INV-9', '2026-09-30');
    await finance('INV-10', '2026-09-12'); // raised later, dated earlier: not the latest
    await finance(null, '2026-12-01'); // no number: not listed
    await finance('GONE', '2026-12-02', { deleted_at: new Date() }); // plain deleted: not listed
    await finance(null, '2026-10-02', { deleted_at: new Date(), cancelled_at: new Date(), cancelled_number: 'INV-11' });
    const own = await prisma.legalEntity.create({ data: { org_group_id: alpha.org_group_id, workspace_id: alpha.id, name: 'Alpha Pvt Ltd' } });
    await bookKeeping(own, 'GI', 1, '2026-08-01');
    await bookKeeping(own, 'GI', 2, '2026-09-01');
    await bookKeeping(own, 'EXP', 1, '2026-07-01');
    const outside = await prisma.legalEntity.create({ data: { org_group_id: alpha.org_group_id, name: 'Holding LLP' } });
    await bookKeeping(outside, 'HL', 1, '2026-11-05');

    const res = await authed(request(app).get(url), superToken);
    expect(res.status).toBe(200);
    const { companies } = res.body.data;
    expect(companies.map((c) => c.name)).toEqual(['Holding LLP', 'Alpha Global', 'Beta Infra']);
    const [holding, a, b] = companies;
    expect(holding).toMatchObject({ org_id: null, count: 1, latest: { number: 'HL-1', source: 'book_keeping', invoice_date: '2026-11-05' } });
    expect(a).toMatchObject({ org_id: alpha.id, count: 6, latest: { number: 'INV-11', cancelled: true, source: 'finance', party: 'Ginnar Tech', project: 'Ginnar Portal' } });
    expect(a.recent.map((r) => r.number)).toEqual(['INV-11', 'INV-9', 'INV-10', 'GI-2', 'GI-1', 'EXP-1']);
    expect(a.series.map((r) => [r.source, r.number, r.count])).toEqual([['finance', 'INV-11', 3], ['book_keeping', 'GI-2', 2], ['book_keeping', 'EXP-1', 1]]);
    expect(b).toMatchObject({ count: 0, latest: null, series: [], recent: [] });
  });
});
