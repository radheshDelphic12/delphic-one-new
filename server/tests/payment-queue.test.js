jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

// Payment queue: everything due goes into one queue, approvals by amount (never by the person who queued it), a bank file, then paid
// with the bank reference (UTR) through the module's own payment code.

let org; let a1; let a2; let a3; let t1; let t2; let t3; let employee; let membershipId; let location;
const Q = '/api/v1/payment-queue';

beforeEach(async () => {
  await cleanDatabase();
  org = await createOrg({ name: 'Delphic Global', slug: 'delphic' });
  const mkAdmin = async () => { const u = await createUser({ role: 'admin', withOrg: false }); await createOrgMembership(u.id, org.id, { role: 'admin' }); return u; };
  a1 = await mkAdmin(); a2 = await mkAdmin(); a3 = await mkAdmin();
  t1 = (await loginAs(a1)).access_token; t2 = (await loginAs(a2)).access_token; t3 = (await loginAs(a3)).access_token;
  employee = await createUser({ role: 'employee', withOrg: false, name: 'Riya Employee' });
  const m = await createOrgMembership(employee.id, org.id, { role: 'employee' });
  membershipId = m.id;
  await prisma.orgMembership.update({ where: { id: m.id }, data: { bank_account_number: '123456789012', bank_ifsc: 'UTIB0000001', bank_name: 'Axis Bank' } });
  location = await prisma.location.create({ data: { org_id: org.id, name: 'HQ' } });
});
afterAll(async () => { await prisma.$disconnect(); });

const claim = (amount, over = {}) => prisma.expenseClaim.create({ data: { org_id: org.id, org_membership_id: membershipId, location_id: location.id, category: 'Travel', amount, currency: 'INR', status: 'approved', expense_date: new Date(), description: 'Client visit', ...over } });
const queue = (token, items) => authed(request(app).post(`${Q}/requests`), token).send({ items });
const act = (token, id, what, body = {}) => authed(request(app).post(`${Q}/requests/${id}/${what}`), token).send(body);
const one = async (token, id) => (await authed(request(app).get(`${Q}/requests`), token)).body.data.items.find((r) => r.id === id);

describe('payment queue', () => {
  test('approved claims and vendor payments show as ready; queueing takes them out of the ready list', async () => {
    const c = await claim(1200);
    const v = await prisma.vendorPayment.create({ data: { org_id: org.id, vendor_name: 'Pixel Studio', vendor_type: 'third_party', amount: 5000, currency: 'INR', period_month: 5, period_year: 2026, status: 'approved', created_by: a1.id } });
    await claim(300, { status: 'pending' }); // not approved: never ready
    const ready = (await authed(request(app).get(`${Q}/eligible`), t1)).body.data;
    expect(ready.reimbursements.map((r) => r.key)).toEqual([c.id]);
    expect(ready.reimbursements[0]).toMatchObject({ payee_name: 'Riya Employee', amount: 1200, payee_account_number: '123456789012' });
    expect(ready.vendor_payments.map((r) => r.key)).toEqual([v.id]);
    const made = await queue(t1, [{ kind: 'reimbursement', key: c.id }, { kind: 'vendor_payment', key: v.id }]);
    expect(made.status).toBe(201);
    expect(made.body.data.created).toHaveLength(2);
    expect((await authed(request(app).get(`${Q}/eligible`), t1)).body.data.reimbursements).toEqual([]);
    // the same item cannot be queued twice
    expect((await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.skipped).toHaveLength(1);
  });

  test('approval levels by amount: the one who queued cannot approve, two approvers above the limit, the same person only once', async () => {
    const small = await claim(1000);
    const big = await claim(90000);
    const ids = (await queue(t1, [{ kind: 'reimbursement', key: small.id }, { kind: 'reimbursement', key: big.id }])).body.data.created;
    const s = ids.find((r) => r.amount === 1000); const b = ids.find((r) => r.amount === 90000);
    expect([s.approvals_required, b.approvals_required]).toEqual([1, 2]); // default: up to 50,000 one, above two

    expect((await act(t1, s.id, 'approve')).status).toBe(403); // maker is not checker
    expect((await act(t2, s.id, 'approve')).body.data.status).toBe('approved');

    expect((await act(t2, b.id, 'approve')).body.data.status).toBe('pending_approval'); // one of two
    expect((await act(t2, b.id, 'approve')).status).toBe(409); // not twice
    expect((await act(t3, b.id, 'approve', { comment: 'ok' })).body.data).toMatchObject({ status: 'approved', approvals_given: 2 });
  });

  test('an admin changes the levels; a reject closes the payment with its reason', async () => {
    expect((await authed(request(app).put(`${Q}/tiers`), t1).send({ tiers: [{ up_to: 1000, approvals_required: 1 }, { up_to: 5000, approvals_required: 1 }] })).status).toBe(422); // no open top level
    const set = await authed(request(app).put(`${Q}/tiers`), t1).send({ tiers: [{ up_to: 500, approvals_required: 1 }, { up_to: null, approvals_required: 3 }] });
    expect(set.body.data.custom).toBe(true);
    const c = await claim(800);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    expect(made.approvals_required).toBe(3);
    expect((await act(t2, made.id, 'reject', { reason: 'x' })).status).toBe(422); // a reason is needed
    const rejected = await act(t2, made.id, 'reject', { reason: 'Receipt is missing' });
    expect(rejected.body.data).toMatchObject({ status: 'rejected', closed_reason: 'Receipt is missing' });
    // a rejected payment can be queued again
    expect((await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created).toHaveLength(1);
  });

  test('bank file: only approved INR payments with bank details; then paid with the UTR through the claim itself', async () => {
    const c = await claim(2500);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    const early = await authed(request(app).post(`${Q}/export`), t1).send({ ids: [made.id] });
    expect(early.status).toBe(422);
    expect(early.body.error.problems[0]).toMatch(/not approved yet/);
    await act(t2, made.id, 'approve');
    await authed(request(app).put(`${Q}/settings`), t1).send({ bank_name: 'Axis Bank', account_name: 'Delphic Global', account_number: '920020000000', ifsc: 'UTIB0000001' });

    const file = await authed(request(app).post(`${Q}/export`), t1).send({ ids: [made.id] }).buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (d) => chunks.push(d)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/spreadsheetml/);
    const ExcelJS = require('exceljs');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(file.body);
    const row = wb.getWorksheet('Payments').getRow(2);
    expect([row.getCell(2).value, row.getCell(3).value, row.getCell(4).value, row.getCell(7).value, row.getCell(10).value]).toEqual(['NEFT', 'Riya Employee', '123456789012', 2500, '920020000000']);
    const after = await one(t1, made.id);
    expect(after).toMatchObject({ status: 'exported' });
    expect(after.batch_ref).toMatch(/^PB-\d{8}-1$/);
    expect((await authed(request(app).get(`${Q}/batches/${after.batch_ref}/file`), t1)).status).toBe(200); // download again

    expect((await act(t1, made.id, 'paid', { utr: 'ab' })).status).toBe(422);
    const paid = await act(t1, made.id, 'paid', { utr: 'AXISN123456', paid_on: '2026-12-30' });
    expect(paid.body.data).toMatchObject({ status: 'paid', utr: 'AXISN123456', paid_on: '2026-12-30' });
    expect((await prisma.expenseClaim.findUnique({ where: { id: c.id } })).status).toBe('reimbursed');
    const rec = await prisma.paymentRecord.findFirst({ where: { reference_id: c.id, deleted_at: null } });
    expect(rec.notes).toMatch(/AXISN123456/);
    expect((await act(t1, made.id, 'paid', { utr: 'AXISN123456' })).status).toBe(409); // not twice
  });

  test('a payment with no bank details cannot go in the file; a payment can be cancelled before it is paid', async () => {
    await prisma.orgMembership.update({ where: { id: membershipId }, data: { bank_account_number: null } });
    const c = await claim(900);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    expect(made.bank_missing).toBe(true);
    await act(t2, made.id, 'approve');
    const res = await authed(request(app).post(`${Q}/export`), t1).send({ ids: [made.id] });
    expect(res.status).toBe(422);
    expect(res.body.error.problems[0]).toMatch(/bank account number or IFSC is missing/);
    expect((await act(t1, made.id, 'cancel', { reason: 'Paid by cash instead' })).body.data.status).toBe('cancelled');
    expect((await act(t1, made.id, 'cancel', { reason: 'again please' })).status).toBe(409);
    expect((await prisma.expenseClaim.findUnique({ where: { id: c.id } })).status).toBe('approved'); // the claim itself is untouched
  });

  test('a vendor payment is paid through the vendor payment itself, with the UTR on its payment record', async () => {
    const v = await prisma.vendorPayment.create({ data: { org_id: org.id, vendor_name: 'Pixel Studio', vendor_type: 'third_party', amount: 5000, currency: 'INR', period_month: 5, period_year: 2026, status: 'approved', created_by: a1.id } });
    const made = (await queue(t1, [{ kind: 'vendor_payment', key: v.id }])).body.data.created[0];
    await act(t2, made.id, 'approve');
    const paid = await act(t3, made.id, 'paid', { utr: 'AXISV778899', paid_on: '2026-12-30' });
    expect(paid.body.data.status).toBe('paid');
    expect((await prisma.vendorPayment.findUnique({ where: { id: v.id } })).status).toBe('paid');
    expect((await prisma.paymentRecord.findFirst({ where: { reference_id: v.id, deleted_at: null } })).notes).toMatch(/AXISV778899/);
  });

  test('only admins use the queue', async () => {
    const t = (await loginAs(employee)).access_token;
    expect((await authed(request(app).get(`${Q}/requests`), t)).status).toBe(403);
  });
});
