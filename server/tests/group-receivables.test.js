/**
 * Group Dashboard > GST & TDS "count months by" (invoice date or billing month) and Book Keeping > Receivables: switched on per holding group, every
 * client invoice from a billing month on, what is pending, GST / TDS to collect and what the group is left with.
 */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

let alpha;
let group;
let superUser;
let superToken;
let adminToken;
let client;
const base = '/api/v1/group-tax';

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE group_receivable_settings');
  alpha = await createOrg({ name: 'Delphic Global' });
  group = { id: alpha.org_group_id };
  superUser = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: superUser.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: superUser.id, org_group_id: group.id } });
  await createOrgMembership(superUser.id, alpha.id, { role: 'admin' });
  ({ access_token: superToken } = await loginAs(superUser));
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, alpha.id, { role: 'admin' });
  ({ access_token: adminToken } = await loginAs(admin));
  client = await prisma.account.create({ data: { org_id: alpha.id, type: 'client', name: 'Ginnar Tech', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const get = (path, query = {}, token = superToken) => authed(request(app).get(`${base}${path}`), token).query(query);
const put = (path, body, token = superToken) => authed(request(app).put(`${base}${path}`), token).send(body);

const GST18 = (b) => ({ label: 'GST 18%', mode: 'percent', value: 18, effect: 'add', amount: b * 0.18 });
async function invoice({ number, billing, date, base: baseAmount, paid = 0, status = 'sent', org = alpha, account = client }) {
  const charges = [GST18(baseAmount)];
  const total = baseAmount * 1.18;
  const row = await prisma.clientInvoice.create({
    data: {
      org_id: org.id, client_account_id: account.id, period_month: billing[1], period_year: billing[0], amount: baseAmount, currency: 'INR', status, invoice_number: number, invoice_date: new Date(date), created_by: superUser.id,
      line_items: { project: { name: 'Ginnar Project', client_name: 'Ginnar Tech' }, details: { subtotal: baseAmount, charges, total_amount: total } },
    },
  });
  if (paid) await prisma.paymentRecord.create({ data: { org_id: alpha.id, kind: 'client_invoice', reference_id: row.id, direction: 'in', paid_on: new Date(date), amount: paid, currency: 'INR', inr_amount: paid } });
  return row;
}

async function seed() {
  await invoice({ number: 'INV-AUG', billing: [2026, 8], date: '2026-08-30', base: 100000, status: 'paid', paid: 118000 });
  await invoice({ number: 'INV-SEP-LATE', billing: [2026, 9], date: '2026-10-08', base: 200000 }); // billed for September, generated in October
  await invoice({ number: 'INV-OCT', billing: [2026, 10], date: '2026-10-20', base: 100000, paid: 50000 });
}
const numbers = (res) => res.body.data.rows.map((r) => r.number).sort();

describe('count months by invoice date or billing month', () => {
  test('an invoice billed for September but generated in October counts in September only when counting by billing month', async () => {
    await seed();
    const byDate = await get('/invoices', { from: '2026-09', to: '2026-09' });
    expect(numbers(byDate)).toEqual([]); // by invoice date nothing is dated in September
    const byBilling = await get('/invoices', { from: '2026-09', to: '2026-09', basis: 'billing' });
    expect(numbers(byBilling)).toEqual(['INV-SEP-LATE']);
    const october = await get('/invoices', { from: '2026-10', to: '2026-10', basis: 'billing' });
    expect(numbers(october)).toEqual(['INV-OCT']);
    // the GST payable view buckets the same invoice under its billing month
    const gst = await get('/gst', { from: '2026-09', to: '2026-10', basis: 'billing' });
    const sept = gst.body.data.periods.find((p) => p.key === '2026-09');
    expect(sept.invoices.map((i) => i.number)).toEqual(['INV-SEP-LATE']);
    expect(sept.collected).toBe(36000);
  });
});

describe('Book Keeping receivables', () => {
  test('off for every group until a group admin switches it on; only the group superadmin can', async () => {
    await seed();
    expect((await get('/receivables')).body.data).toMatchObject({ enabled: false });
    const setting = await get('/receivable-setting');
    expect(setting.body.data.groups).toEqual([{ id: group.id, name: expect.any(String), enabled: false, since_month: '2026-09' }]);
    expect((await put('/receivable-setting', { org_group_id: group.id, enabled: true }, adminToken)).status).toBe(403);
    expect((await put('/receivable-setting', { org_group_id: '00000000-0000-4000-8000-000000000000', enabled: true })).status).toBe(404);
    expect((await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' })).status).toBe(200);
    expect((await get('/receivable-setting')).body.data.groups[0]).toMatchObject({ enabled: true, since_month: '2026-09' });
  });

  test('every invoice from the billing month on, with pending, GST and what the group is left with', async () => {
    await seed();
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    const res = await get('/receivables');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d).toMatchObject({ enabled: true, since_month: '2026-09' });
    expect(numbers(res)).toEqual(['INV-OCT', 'INV-SEP-LATE']); // the August-billed invoice is before the start
    const sep = d.rows.find((r) => r.number === 'INV-SEP-LATE');
    expect(sep).toMatchObject({ billing_label: 'Sep 2026', pending: 236000, paid: 0 });
    const oct = d.rows.find((r) => r.number === 'INV-OCT');
    expect(oct).toMatchObject({ billing_label: 'Oct 2026', total: 118000, paid: 50000, pending: 68000 });
    expect(d.funds).toMatchObject({ currency: 'INR', to_collect: 304000, in_hand: 0 });
    expect(d.funds.gst_in_pending).toBeCloseTo(304000 * (0.18 / 1.18), 1);
    // GST collected on every invoice (36000 + 18000 + the August invoice 18000) is still to be deposited; nothing is in hand
    expect(d.funds.gst_to_deposit).toBe(72000);
    expect(d.funds.left_now).toBe(-72000);
    expect(d.funds.left_after_collection).toBe(232000);
    // the whole-group balance: billed / received / to collect, TDS in its three states, GST and the net position
    expect(d.funds.balance).toMatchObject({ billed: 354000, received: 50000, to_collect: 304000, in_hand: 0, net_position: 232000 });
    expect(d.funds.balance.tds).toMatchObject({ expected: 0, deducted: 0, received_back: 0, to_claim: 0, yet_to_deduct: 0 });
    expect(d.funds.balance.gst).toMatchObject({ collected: 72000, deposited: 0, to_deposit: 72000 });
    // a later start month drops the September-billed invoice
    expect(numbers(await get('/receivables', { from: '2026-10' }))).toEqual(['INV-OCT']);
  });
});

describe('vendor money in the group balance', () => {
  test('what we still owe vendors (after the TDS we withhold) comes off the overall balance; paid and cancelled bills do not', async () => {
    await seed();
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    const vendor = await prisma.account.create({ data: { org_id: alpha.id, type: 'vendor', name: 'Acme Staffing', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
    const project = await prisma.account.create({ data: { org_id: alpha.id, type: 'client', name: 'Ginnar Project', project_name: 'Ginnar Project', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
    // project bill: 100000 + 18000 GST - 2000 TDS = 116000 payable; 16000 paid for that vendor and month
    await prisma.projectVendorInvoice.create({ data: { org_id: alpha.id, account_id: project.id, vendor_account_id: vendor.id, period_month: 10, period_year: 2026, amount: 100000, gst_amount: 18000, tds_amount: 2000, currency: 'INR', created_by: superUser.id } });
    await prisma.vendorPayment.create({ data: { org_id: alpha.id, vendor_name: 'Acme Staffing', vendor_type: 'third_party', vendor_account_id: vendor.id, amount: 16000, currency: 'INR', period_month: 10, period_year: 2026, status: 'paid', created_by: superUser.id } });
    // purchase: 10000 + 1800 GST - 1000 TDS = 10800 payable, unpaid; a paid one and a cancelled one add nothing to pay
    const purchase = (extra) => prisma.vendorPurchase.create({ data: { org_id: alpha.id, vendor_account_id: vendor.id, bill_number: `B-${Math.random()}`, bill_date: new Date('2026-10-05'), period_month: 10, period_year: 2026, amount: 10000, gst_amount: 1800, tds_amount: 1000, currency: 'INR', created_by: superUser.id, ...extra } });
    await purchase({});
    await purchase({ paid_on: new Date('2026-10-10'), paid_amount: 10800 });
    await purchase({ status: 'cancelled' });
    // a bill before the start month is left out
    await prisma.projectVendorInvoice.create({ data: { org_id: alpha.id, account_id: project.id, vendor_account_id: vendor.id, period_month: 8, period_year: 2026, amount: 50000, currency: 'INR', created_by: superUser.id } });

    const d = (await get('/receivables')).body.data;
    expect(d.funds.balance.vendors).toMatchObject({ bills: 3, unpaid_bills: 2, billed: 141600, gst: 21600, tds: 4000, paid: 26800, to_pay: 110800 });
    expect(d.funds.balance.tds_to_deposit).toBe(4000); // the TDS withheld from these vendors is owed to the government
    // the 21600 GST the vendors charged is input credit: it comes off the GST still to deposit (72000 -> 50400), so the group is left with it
    expect(d.funds.gst_to_deposit).toBe(72000 - 21600);
    expect(d.funds.balance.net_position).toBe(232000 + 21600 - 110800 - 4000);
    expect(d.funds.vendor_to_pay).toBe(110800);
  });
});

describe('the receivable figures follow the book keeping formulas', () => {
  // base 100000 + 18% GST - 10% TDS = 108000 payable
  async function tdsInvoice(number, paid) {
    const total = 108000;
    const row = await prisma.clientInvoice.create({
      data: {
        org_id: alpha.id, client_account_id: client.id, period_month: 10, period_year: 2026, amount: 100000, currency: 'INR', status: paid ? 'paid' : 'sent', invoice_number: number, invoice_date: new Date('2026-10-20'), created_by: superUser.id,
        line_items: { project: { name: 'Ginnar Project', client_name: 'Ginnar Tech' }, details: { subtotal: 100000, charges: [GST18(100000), { label: 'TDS 10%', mode: 'percent', value: 10, effect: 'subtract', amount: -10000 }], total_amount: total } },
      },
    });
    if (paid) await prisma.paymentRecord.create({ data: { org_id: alpha.id, kind: 'client_invoice', reference_id: row.id, direction: 'in', paid_on: new Date('2026-10-25'), amount: total, currency: 'INR', inr_amount: total } });
  }

  test('GST still to pay = collected - GST on vendor invoices - challans; TDS to deposit = vendor + salary TDS - challans; left after collecting adds the TDS', async () => {
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    await tdsInvoice('INV-TDS-OPEN', false); // TDS not deducted yet: 10000
    await tdsInvoice('INV-TDS-PAID', true); // TDS deducted by the client, to claim back: 10000
    const vendor = await prisma.account.create({ data: { org_id: alpha.id, type: 'vendor', name: 'Acme Staffing', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
    await prisma.vendorPurchase.create({ data: { org_id: alpha.id, vendor_account_id: vendor.id, bill_number: 'B-1', bill_date: new Date('2026-10-05'), period_month: 10, period_year: 2026, amount: 10000, gst_amount: 1800, tds_amount: 1000, currency: 'INR', created_by: superUser.id } });

    const f = (await get('/receivables')).body.data.funds;
    expect(f.to_collect_all_inr).toBe(108000); // the unpaid invoice, without its TDS
    expect(f.tds_to_receive).toBe(10000);
    expect(f.balance.tds.yet_to_deduct).toBe(10000);
    expect(f.gst_to_deposit).toBe(36000 - 1800); // collected 2 x 18000, less the GST on the vendor bill
    expect(f.tds_to_deposit).toBe(1000);
    expect(f.left_now).toBe(-(36000 - 1800) - 1000); // nothing in hand
    expect(f.left_after_collection).toBe(f.left_now + 108000 + 10000 + 10000);

    // the GST payable screen shows the same balance, with the vendor GST as its own column
    const gst = (await get('/gst', { from: '2026-10', to: '2026-10', basis: 'billing' })).body.data;
    expect(gst.totals).toMatchObject({ collected: 36000, vendor_gst: 1800, paid: 0, credits: 0, payable_in_range: 34200, balance: 34200 });
    expect(gst.periods[0]).toMatchObject({ collected: 36000, vendor_gst: 1800, payable: 34200 });
    const summary = (await get('/summary', { from: '2026-10', to: '2026-10', basis: 'billing' })).body.data;
    expect(summary.lines.find((l) => l.key === 'gst')).toMatchObject({ amount: 36000, deposited: 1800, balance: 34200 });
  });
});

describe('receivables in other currencies', () => {
  const usdInvoice = (number, amount) => prisma.clientInvoice.create({
    data: {
      org_id: alpha.id, client_account_id: client.id, period_month: 10, period_year: 2026, amount, currency: 'USD', status: 'sent', invoice_number: number, invoice_date: new Date('2026-10-20'), created_by: superUser.id,
      line_items: { project: { name: 'Ginnar Project', client_name: 'Ginnar Tech' }, details: { subtotal: amount, charges: [], total_amount: amount } },
    },
  });

  test('to collect is listed per currency; foreign amounts are converted to INR at the typed rate, else the saved rate, else left out', async () => {
    await seed();
    await usdInvoice('INV-USD', 1000);
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    const usd = (res) => res.body.data.funds.to_collect_by_currency.find((c) => c.currency === 'USD');

    // no rate anywhere: the dollars are listed but not in the INR total
    let res = await get('/receivables');
    expect(usd(res)).toMatchObject({ pending: 1000, pending_inr: 0, rate_source: 'none', unconverted: 1000 });
    expect(res.body.data.funds.to_collect_all_inr).toBe(304000);

    // a rate typed on the screen
    res = await get('/receivables', { rates: 'USD:80' });
    expect(usd(res)).toMatchObject({ pending: 1000, pending_inr: 80000, rate: 80, rate_source: 'typed', unconverted: 0 });
    expect(res.body.data.funds.to_collect_all_inr).toBe(384000);
    expect(res.body.data.funds.to_collect).toBe(304000); // INR invoices only, as before
    expect(res.body.data.funds.left_after_collection).toBe(384000 - 72000);

    // the rate finance saved for the company is the default; a typed rate wins over it
    await prisma.exchangeRate.create({ data: { org_id: alpha.id, currency: 'USD', rate_to_inr: 83 } });
    res = await get('/receivables');
    expect(usd(res)).toMatchObject({ pending_inr: 83000, rate: 83, rate_source: 'saved' });
    res = await get('/receivables', { rates: 'USD:85, junk, AED:abc' });
    expect(usd(res)).toMatchObject({ pending_inr: 85000, rate_source: 'typed' });
    expect(res.body.data.funds.to_collect_by_currency.map((c) => c.currency)).toEqual(['INR', 'USD']);
  });
});

describe('the Receivable wallet follows the pending invoices', () => {
  test('shows the difference and one audited entry brings the wallet to the pending amount', async () => {
    await seed();
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    const wallet = await prisma.wallet.create({ data: { org_group_id: group.id, owner_org_id: alpha.id, purpose: 'general', name: 'Receivable', currency: 'INR', opening_balance: 1000 } });
    await prisma.wallet.create({ data: { org_group_id: group.id, owner_org_id: alpha.id, purpose: 'general', name: 'Delphic INR', currency: 'INR', opening_balance: 5 } });
    const before = (await get('/receivables')).body.data.wallets;
    expect(before).toHaveLength(1); // only the wallet named Receivable
    expect(before[0]).toMatchObject({ id: wallet.id, balance: 1000, expected: 304000, difference: 303000, in_sync: false });
    const res = await authed(request(app).post(`${base}/receivables/sync-wallet`), superToken).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.synced).toBe(1);
    expect(res.body.data.wallets[0]).toMatchObject({ balance: 304000, difference: 0, in_sync: true });
    const tx = await prisma.walletTransaction.findFirst({ where: { wallet_id: wallet.id } });
    expect(tx).toMatchObject({ direction: 'in', category: 'Receivable sync' });
    expect(await prisma.walletAudit.count({ where: { entity_id: tx.id, action: 'create' } })).toBe(1);
    // a second call changes nothing
    expect((await authed(request(app).post(`${base}/receivables/sync-wallet`), superToken).send({})).body.data.synced).toBe(0);
  });

  test('refused while Receivables is switched off', async () => {
    const res = await authed(request(app).post(`${base}/receivables/sync-wallet`), superToken).send({});
    expect(res.status).toBe(409);
  });
});

describe('receivables company by company', () => {
  test('companies can be picked (several at once); a legal entity shows under its company name; each company has its own totals', async () => {
    await seed();
    await put('/receivable-setting', { org_group_id: group.id, enabled: true, since_month: '2026-09' });
    const beta = await createOrg({ name: 'Zephyr Infra' });
    await prisma.org.update({ where: { id: beta.id }, data: { org_group_id: group.id } });
    const betaClient = await prisma.account.create({ data: { org_id: beta.id, type: 'client', name: 'Beta Client', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
    await invoice({ number: 'ZX-1', billing: [2026, 10], date: '2026-10-12', base: 50000, org: beta, account: betaClient });
    // an invoice made in Book Keeping under the legal entity of the first company
    const entity = await prisma.legalEntity.create({ data: { org_group_id: group.id, workspace_id: alpha.id, name: 'Delphic Global Private Limited' } });
    await prisma.groupInvoice.create({ data: { org_group_id: group.id, legal_entity_id: entity.id, series: 'GI', seq: 1, number: 'GI-1', type: 'gst', status: 'issued', invoice_date: new Date('2026-10-05'), currency: 'INR', seller: {}, buyer_name: 'Buyer', lines: [], cgst: 0, sgst: 0, igst: 0, subtotal: 1000, total: 1000, receiving_wallet_id: entity.id } });

    const all = await get('/receivables');
    expect(all.body.data.rows.map((r) => r.company)).not.toContain('Delphic Global Private Limited'); // one name per company
    expect(all.body.data.companies.map((c) => c.name).sort()).toEqual(['Delphic Global', 'Zephyr Infra']);
    const byCompany = Object.fromEntries(all.body.data.funds.by_company.map((c) => [c.name, c]));
    expect(byCompany['Zephyr Infra']).toMatchObject({ invoices: 1, to_collect: 59000 });
    expect(byCompany['Delphic Global'].invoices).toBe(3); // two client invoices + the Book Keeping one

    const onlyBeta = await get('/receivables', { org_ids: beta.id });
    expect(numbers(onlyBeta)).toEqual(['ZX-1']);
    expect(onlyBeta.body.data.funds.to_collect_all_inr).toBe(59000); // 50000 + 18% GST
    const both = await get('/receivables', { org_ids: `${alpha.id},${beta.id}` });
    expect(both.body.data.rows).toHaveLength(all.body.data.rows.length);
    const onlyAlpha = await get('/receivables', { org_ids: alpha.id });
    expect(numbers(onlyAlpha)).not.toContain('ZX-1');
  });
});

describe('the GST and TDS to deposit read the tabs\' tracking, whatever order the groups are listed in', () => {
  test('a user in two groups: the first group\'s tracking start month decides, like on the GST payable and TDS payable tabs', async () => {
    const svc = require('../src/modules/groupTax/groupTax.service');
    const other = await prisma.orgGroup.create({ data: { name: 'AAA Other Group' } }); // sorts before the first group by name
    await prisma.groupReceivableSetting.create({ data: { org_group_id: group.id, enabled: true, since_month: '2026-09' } });
    await prisma.groupReceivableSetting.create({ data: { org_group_id: other.id, enabled: true, since_month: '2026-09' } });
    await prisma.groupTaxSettings.create({ data: { org_group_id: group.id, gst_tracking: true, gst_from: '2026-12', tds_tracking: true, tds_from: '2026-12' } });
    // GST collected in December (tracked) and a vendor bill from November (before the tracking start: left out)
    await prisma.clientInvoice.create({ data: { org_id: alpha.id, client_account_id: client.id, period_month: 12, period_year: 2026, amount: 100000, currency: 'INR', status: 'sent', invoice_number: 'INV-DEC', invoice_date: new Date('2026-12-05'), created_by: superUser.id, line_items: { project: { name: 'P', client_name: 'Ginnar Tech' }, details: { subtotal: 100000, charges: [GST18(100000)], total_amount: 118000 } } } });
    const vendor = await prisma.account.create({ data: { org_id: alpha.id, type: 'vendor', name: 'Acme Staffing', stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
    await prisma.vendorPurchase.create({ data: { org_id: alpha.id, vendor_account_id: vendor.id, bill_number: 'B-NOV', bill_date: new Date('2026-11-05'), period_month: 11, period_year: 2026, amount: 500000, gst_amount: 90000, tds_amount: 5000, currency: 'INR', created_by: superUser.id } });
    const res = await svc.receivables([group.id, other.id], {});
    expect(res.funds.gst_to_deposit).toBe(18000); // the November vendor bill is before the tracking start
    expect(res.funds.tds_to_deposit).toBe(0);
  });
});
