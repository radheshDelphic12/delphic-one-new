jest.setTimeout(120000);

/** Challans: paid from a wallet (tax + interest + late fee) and mapped to sales invoices / vendor invoices / salary TDS. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

const base = '/api/v1/group-tax';
let alpha;
let superUser;
let token;
let client;
let vendor;
let wallet;
let sale;
let bill;
let salary;

beforeEach(async () => {
  await cleanDatabase();
  alpha = await createOrg({ name: 'Delphic Global' });
  superUser = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: superUser.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: superUser.id, org_group_id: alpha.org_group_id } });
  const membership = await createOrgMembership(superUser.id, alpha.id, { role: 'admin' });
  ({ access_token: token } = await loginAs(superUser));
  const account = (type, name) => prisma.account.create({ data: { org_id: alpha.id, type, name, stage: 'active', owner_id: superUser.id, origin_owner_id: superUser.id } });
  client = await account('client', 'Ginnar Tech');
  vendor = await account('vendor', 'EkamNext');
  wallet = await prisma.wallet.create({ data: { org_group_id: alpha.org_group_id, owner_org_id: alpha.id, name: 'HDFC current', currency: 'INR', purpose: 'general' } });
  sale = await prisma.clientInvoice.create({
    data: {
      org_id: alpha.id, client_account_id: client.id, period_month: 9, period_year: 2026, amount: 100000, status: 'sent', invoice_number: 'INV-1', invoice_date: new Date('2026-09-10'), created_by: superUser.id,
      line_items: { details: { subtotal: 100000, total_amount: 118000, charges: [{ label: 'GST 18%', amount: 18000 }] } },
    },
  });
  bill = await prisma.vendorPurchase.create({
    data: { org_id: alpha.id, vendor_account_id: vendor.id, bill_number: 'B-7', bill_date: new Date('2026-09-15'), period_month: 9, period_year: 2026, amount: 50000, gst_amount: 9000, tds_amount: 5000, created_by: superUser.id },
  });
  salary = await prisma.salaryAdjustment.create({ data: { org_id: alpha.id, org_membership_id: membership.id, kind: 'tds', amount: 2500, period_month: 9, period_year: 2026, created_by: superUser.id } });
});

afterAll(async () => { await prisma.$disconnect(); });

const form = (req, fields) => {
  for (const [k, v] of Object.entries(fields)) req.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  return req;
};
const add = (fields) => form(authed(request(app).post(`${base}/challans`), token), { period_month: 9, period_year: 2026, paid_on: '2026-10-18', ...fields });
const edit = (id, fields) => form(authed(request(app).patch(`${base}/challans/${id}`), token), fields);
const get = (path, query = {}) => authed(request(app).get(`${base}${path}`), token).query(query);
const entries = () => prisma.walletTransaction.findMany({ where: { reference_type: 'tax_challan', deleted_at: null } });

describe('challan wallet and mapping', () => {
  test('the tax, interest and late fee leave the wallet; edits keep one entry in step; removing the challan puts it back', async () => {
    expect((await get('/wallets')).body.data).toEqual([{ id: wallet.id, name: 'HDFC current', bank_account_name: null }]);
    const made = await add({ kind: 'gst', amount: 9000, interest_amount: 150, fee_amount: 50, challan_number: 'CPIN-1', wallet_payment: { wallet_id: wallet.id, mode: 'neft' } });
    expect(made.status).toBe(201);
    let rows = await entries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ wallet_id: wallet.id, direction: 'out', party: 'Challan CPIN-1', reference_id: made.body.data.id });
    expect(Number(rows[0].amount)).toBe(9200);

    expect((await edit(made.body.data.id, { amount: 10000 })).status).toBe(200);
    rows = await entries();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(10200);
    const listed = (await get('/challans')).body.data;
    expect(listed.items[0]).toMatchObject({ amount: 10000, interest_amount: 150, fee_amount: 50, total_paid: 10200, wallet: { name: 'HDFC current', mode: 'neft' } });

    expect((await edit(made.body.data.id, { wallet_payment: 'none' })).status).toBe(200);
    expect(await entries()).toHaveLength(0);
    expect((await edit(made.body.data.id, { wallet_payment: { wallet_id: wallet.id, mode: 'upi' } })).status).toBe(200);
    expect(await entries()).toHaveLength(1);
    expect((await authed(request(app).delete(`${base}/challans/${made.body.data.id}`), token).send({})).status).toBe(200);
    expect(await entries()).toHaveLength(0);
  });

  test('a challan saved without a wallet, and a GST credit, move no money', async () => {
    expect((await add({ kind: 'gst', amount: 100 })).status).toBe(201);
    expect((await add({ kind: 'gst_credit', amount: 100, wallet_payment: { wallet_id: wallet.id, mode: 'neft' } })).status).toBe(201);
    expect(await entries()).toHaveLength(0);
  });

  test('a GST challan pays sales GST minus vendor GST; the vendor GST counts as set off; an invoice cannot be paid twice', async () => {
    const candidates = (await get('/challan-candidates', { kind: 'gst', period_month: 9, period_year: 2026 })).body.data.items;
    expect(candidates.map((c) => [c.source, c.side, c.amount, c.taken_by])).toEqual([['client_invoice', 'output', 18000, null], ['vendor_purchase', 'input', 9000, null]]);
    const mappings = candidates.map((c) => ({ source: c.source, id: c.id }));
    const made = await add({ kind: 'gst', amount: 9000, challan_number: 'CPIN-2', mappings });
    expect(made.status).toBe(201);
    const [row] = (await get('/challans')).body.data.items;
    expect(row.mapped).toEqual({ output: 18000, input: 9000, withheld: 0, net: 9000 });

    const gst = (await get('/gst', { from: '2026-09', to: '2026-09' })).body.data;
    expect(gst.totals).toMatchObject({ collected: 18000, paid: 9000, vendor_gst: 9000, credits: 0, balance: 0 });

    const twice = await add({ kind: 'gst', amount: 1, mappings: [{ source: 'client_invoice', id: sale.id }] });
    expect(twice.status).toBe(409);
    expect(twice.body.message).toContain('CPIN-2');
    // editing the same challan keeps its own records
    expect((await edit(made.body.data.id, { mappings })).status).toBe(200);
  });

  test('TDS challans map vendor invoices and salaries to the matching kind only', async () => {
    const vendorTds = await add({ kind: 'tds_vendor', amount: 5000, mappings: [{ source: 'vendor_purchase', id: bill.id }] });
    expect(vendorTds.status).toBe(201);
    expect((await add({ kind: 'tds_vendor', amount: 2500, mappings: [{ source: 'salary_tds', id: salary.id }] })).status).toBe(422);
    const salaryTds = await add({ kind: 'tds_salary', amount: 2500, interest_amount: 25, mappings: [{ source: 'salary_tds', id: salary.id }] });
    expect(salaryTds.status).toBe(201);
    expect((await add({ kind: 'advance_tax', amount: 10, mappings: [{ source: 'salary_tds', id: salary.id }] })).status).toBe(422);
    const payable = (await get('/tds-payable', { from: '2026-09', to: '2026-10' })).body.data;
    expect(payable.employees).toMatchObject({ withheld: 2500, deposited: 2500, to_deposit: 0 });
    expect(payable.inr).toMatchObject({ withheld: 5000, deposited: 5000, to_deposit: 0 });
  });
});

describe('which records a challan already pays', () => {
  test('GST and TDS lists mark each record, and mark it again as left when the challan is removed', async () => {
    const range = { from: '2026-09', to: '2026-09' };
    const marks = async () => {
      const gst = (await get('/gst', range)).body.data;
      const tds = (await get('/tds-payable', range)).body.data;
      const list = (await get('/invoices', range)).body.data;
      return { sale: gst.periods[0].invoices[0].challan, listed: list.rows[0].gst_challan, billGst: gst.vendor_gst.rows[0].challan, billTds: tds.rows[0].challan, salary: tds.employee_rows[0].challan };
    };
    expect(await marks()).toEqual({ sale: null, listed: null, billGst: null, billTds: null, salary: null });

    const paid = await add({ kind: 'gst', amount: 9000, challan_number: 'CPIN-9', mappings: [{ source: 'client_invoice', id: sale.id }, { source: 'vendor_purchase', id: bill.id }] });
    expect(paid.status).toBe(201);
    let now = await marks();
    const mark = { id: paid.body.data.id, number: 'CPIN-9', paid_on: '2026-10-18' };
    // the GST of the bill is paid; its TDS is a separate deposit and stays open
    expect(now).toEqual({ sale: mark, listed: mark, billGst: mark, billTds: null, salary: null });

    expect((await add({ kind: 'tds_salary', amount: 2500, mappings: [{ source: 'salary_tds', id: salary.id }] })).status).toBe(201);
    expect((await add({ kind: 'tds_vendor', amount: 5000, mappings: [{ source: 'vendor_purchase', id: bill.id }] })).status).toBe(201);
    now = await marks();
    expect(now.billTds).toMatchObject({ number: null, paid_on: '2026-10-18' });
    expect(now.salary).toMatchObject({ paid_on: '2026-10-18' });

    expect((await authed(request(app).delete(`${base}/challans/${paid.body.data.id}`), token).send({})).status).toBe(200);
    now = await marks();
    expect(now).toMatchObject({ sale: null, listed: null, billGst: null });
    expect(now.billTds).not.toBeNull();
  });
});

describe('skip one sales invoice from GST challans', () => {
  const skip = (on, id = sale.id) => authed(request(app).post(`${base}/gst-skip`), token).send({ source_type: 'client_invoice', source_id: id, on });
  const candidates = async () => (await get('/challan-candidates', { kind: 'gst', period_month: 9, period_year: 2026 })).body.data.items.filter((i) => i.side === 'output');
  const row = async () => (await get('/invoices', { from: '2026-09', to: '2026-09' })).body.data.rows.find((r) => r.id === sale.id);
  const collected = async () => (await get('/gst', { from: '2026-09', to: '2026-09' })).body.data.totals.collected;

  test('a skipped invoice leaves the challan list and the GST payable balance until the skip is undone', async () => {
    expect(await candidates()).toHaveLength(1);
    expect(await collected()).toBe(18000);

    expect((await skip(true)).status).toBe(200);
    expect(await row()).toMatchObject({ gst_skipped: 'invoice' });
    expect((await row()).gst_challan).toBeUndefined();
    expect(await candidates()).toHaveLength(0);
    expect(await collected()).toBe(0);
    expect((await add({ kind: 'gst', amount: 9000, mappings: [{ source: 'client_invoice', id: sale.id }] })).status).toBe(422);

    expect((await skip(false)).status).toBe(200);
    expect(await row()).toMatchObject({ gst_challan: null });
    expect(await candidates()).toHaveLength(1);
    expect(await collected()).toBe(18000);
  });

  test('an invoice a challan already pays cannot be skipped; an unknown invoice is refused', async () => {
    expect((await add({ kind: 'gst', amount: 18000, mappings: [{ source: 'client_invoice', id: sale.id }] })).status).toBe(201);
    expect((await skip(true)).status).toBe(409);
    expect((await skip(true, bill.id)).status).toBe(404);
  });
});

describe('skip vendor GST and TDS (salary and vendor) from challan tracking', () => {
  const skip = (tax, source_type, id, on = true) => authed(request(app).post(`${base}/skip`), token).send({ tax, source_type, source_id: id, on });
  const range = { from: '2026-09', to: '2026-09' };
  const tds = async () => (await get('/tds-payable', range)).body.data;
  const gst = async () => (await get('/gst', range)).body.data;
  const total = async () => (await get('/summary', range)).body.data;

  test('a skipped vendor bill stays listed, marked, but leaves the vendor GST total and the challan list', async () => {
    expect((await gst()).vendor_gst.total).toBe(9000);
    expect((await skip('gst', 'vendor_purchase', bill.id)).status).toBe(200);
    const g = await gst();
    expect(g.vendor_gst.total).toBe(0);
    expect(g.vendor_gst.skipped_total).toBe(9000);
    expect(g.vendor_gst.rows[0]).toMatchObject({ skipped: true });
    const list = (await get('/challan-candidates', { kind: 'gst', period_month: 9, period_year: 2026 })).body.data.items;
    expect(list.filter((i) => i.side === 'input')).toHaveLength(0);
    // its TDS is a different tax: it is still tracked
    expect((await tds()).rows[0]).toMatchObject({ skipped: false });
    expect((await skip('gst', 'vendor_purchase', bill.id, false)).status).toBe(200);
    expect((await gst()).vendor_gst.total).toBe(9000);
  });

  test('a skipped salary or vendor TDS leaves the withheld totals and the Total tax summary; undo brings it back', async () => {
    const before = await total();
    const tdsLine = (s, k) => s.lines.find((l) => l.key === k).amount;
    expect(tdsLine(before, 'tds_salary')).toBe(2500);
    expect(tdsLine(before, 'tds_vendor')).toBe(5000);
    expect((await skip('tds', 'salary_tds', salary.id)).status).toBe(200);
    expect((await skip('tds', 'vendor_purchase', bill.id)).status).toBe(200);
    const d = await tds();
    expect(d.employees.withheld).toBe(0);
    expect(d.inr.withheld).toBe(0);
    expect(d.employee_rows[0]).toMatchObject({ skipped: true });
    expect(d.rows[0]).toMatchObject({ skipped: true });
    const after = await total();
    expect(tdsLine(after, 'tds_salary')).toBe(0);
    expect(tdsLine(after, 'tds_vendor')).toBe(0);
    expect((await skip('tds', 'salary_tds', salary.id, false)).status).toBe(200);
    expect(tdsLine(await total(), 'tds_salary')).toBe(2500);
  });

  test('refuses a tax the record does not have, a paid record and an unknown record', async () => {
    expect((await skip('gst', 'salary_tds', salary.id)).status).toBe(422);
    expect((await add({ kind: 'tds_salary', amount: 2500, mappings: [{ source: 'salary_tds', id: salary.id }] })).status).toBe(201);
    expect((await skip('tds', 'salary_tds', salary.id)).status).toBe(409);
    expect((await skip('tds', 'vendor_invoice', sale.id)).status).toBe(404);
  });
});
