jest.setTimeout(120000);

/** Group Expenses > Balance match: every currency counts (wallets and invoices at the saved rates), salary TDS is a payable, and each line opens its records. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let alpha;
let token;
let membership;
let superUser;
let client;

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE group_receivable_settings, group_expense_settings, group_balance_snapshots, exchange_rates CASCADE');
  alpha = await createOrg({ name: 'Delphic Global' });
  superUser = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: superUser.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: superUser.id, org_group_id: alpha.org_group_id } });
  membership = await createOrgMembership(superUser.id, alpha.id, { role: 'admin' });
  ({ access_token: token } = await loginAs(superUser));
  client = await prisma.account.create({ data: { org_id: alpha.id, type: 'client', name: 'Ginnar Tech', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
  const wallet = (name, currency, opening) => prisma.wallet.create({ data: { org_group_id: alpha.org_group_id, owner_org_id: alpha.id, name, currency, purpose: 'general', opening_balance: opening } });
  await wallet('HDFC current', 'INR', 100000);
  await wallet('Wise USD', 'USD', 1000);
  await prisma.clientInvoice.create({
    data: { org_id: alpha.id, client_account_id: client.id, period_month: 10, period_year: 2026, amount: 1000, currency: 'USD', status: 'sent', invoice_number: 'US-1', invoice_date: new Date('2026-10-20'), created_by: superUser.id, line_items: { details: { subtotal: 1000, total_amount: 1000, charges: [] } } },
  });
  await prisma.clientInvoice.create({
    data: { org_id: alpha.id, client_account_id: client.id, period_month: 10, period_year: 2026, amount: 50000, currency: 'INR', status: 'sent', invoice_number: 'IN-1', invoice_date: new Date('2026-10-21'), created_by: superUser.id, line_items: { details: { subtotal: 50000, total_amount: 59000, charges: [{ label: 'GST 18%', amount: 9000 }] } } },
  });
  await prisma.salaryAdjustment.create({ data: { org_id: alpha.id, org_membership_id: membership.id, kind: 'tds', amount: 2500, period_month: 10, period_year: 2026, created_by: superUser.id } });
  await authed(request(app).put('/api/v1/group-tax/receivable-setting'), token).send({ org_group_id: alpha.org_group_id, enabled: true, since_month: '2026-09' });
});

afterAll(async () => { await prisma.$disconnect(); });

const match = async () => (await authed(request(app).get('/api/v1/group-expenses/balance-match'), token)).body.data;
const records = (part) => authed(request(app).get('/api/v1/group-expenses/balance-match/records'), token).query({ part });
const part = (d, key) => d.parts.find((p) => p.key === key);

describe('balance match with other currencies', () => {
  test('without a rate, a USD wallet and a USD invoice are listed but not added; the missing currency is named', async () => {
    const d = await match();
    expect(part(d, 'wallets').amount).toBe(100000);
    expect(part(d, 'client_receivable').amount).toBe(50000); // 59,000 INR pending - 9,000 GST; the USD invoice has no rate yet
    expect(d.currencies.missing_rate).toEqual(['USD']);
    expect(d.currencies.wallets.find((w) => w.currency === 'USD')).toMatchObject({ amount: 1000, rate: null, amount_inr: 0 });
  });

  test('with a saved USD rate they count at that rate, and every line opens the records behind it', async () => {
    await prisma.exchangeRate.create({ data: { org_id: alpha.id, currency: 'USD', rate_to_inr: 80 } });
    const d = await match();
    expect(part(d, 'wallets').amount).toBe(180000); // 100,000 + 1,000 USD x 80
    expect(part(d, 'client_receivable').amount).toBe(130000); // 50,000 + 1,000 USD x 80
    expect(part(d, 'client_gst_receivable').amount).toBe(9000);
    expect(part(d, 'salary_tds_payable').amount).toBe(2500);
    expect(d.currencies.missing_rate).toEqual([]);

    const w = (await records('wallets')).body.data;
    expect(w.total).toBe(180000);
    expect(w.rows.find((r) => r.currency === 'USD')).toMatchObject({ party: 'Wise USD', amount: 1000, rate: 80, amount_inr: 80000 });
    const c = (await records('client_receivable')).body.data;
    expect(c.total).toBe(130000);
    expect(c.rows.map((r) => [r.ref, r.currency, r.amount_inr])).toEqual([['US-1', 'USD', 80000], ['IN-1', 'INR', 50000]]);
    const s = (await records('salary_tds_payable')).body.data;
    expect(s.rows).toHaveLength(1);
    expect(s.total).toBe(2500);
    // every line of the balance has its records, and they add up to the line
    for (const p of d.parts) expect((await records(p.key)).body.data.total).toBe(p.amount);
  });
});
