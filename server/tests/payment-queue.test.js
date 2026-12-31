jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

// Payment queue: everything due goes into one queue, approvals by amount (never by the person who queued it), a bank file, then paid
// with the bank reference (UTR) through the module's own payment code.

let org; let a1; let a2; let a3; let t1; let t2; let t3; let employee; let membershipId; let location;
const Q = '/api/v1/payment-queue';

beforeEach(async () => {
  // these tables have no link to orgs, so cleanDatabase() leaves them
  await Promise.all(['payRequest', 'payTier', 'paySetting', 'payApprover', 'payWalletEntry'].map((m) => prisma[m].deleteMany()));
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
    // an Axis paying account gets Axis's own bulk file; a payee with an Axis account is "I"
    expect(file.headers['content-type']).toMatch(/text\/csv/);
    const [head, line] = file.body.toString().split('\r\n');
    expect(head).toBe('Payment Method Name,Payment Amount (Request),Activation Date,Beneficiary Name (Request),Account No,Email,Email Body,Debit Account No,CRN No,RECEIVER IFSC Code,RECEIVER Account Type,Remarks,Phone No');
    expect(line).toMatch(/^I,2500,\d{1,2}-[A-Z][a-z]{2}-\d{4},Riya Employee,123456789012,,,920020000000,PB\d{9}L1,UTIB0000001,10,Client visit,$/);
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

  test('Axis file: salary reference from the employee code, N for another bank, and the paying account is required', async () => {
    const service = require('../src/modules/paymentQueue/paymentQueue.service');
    await prisma.orgMembership.update({ where: { id: membershipId }, data: { employee_code: 'E0013', bank_ifsc: 'HDFC0000001' } });
    const row = await prisma.payRequest.create({ data: { org_id: org.id, source_kind: 'salary', source_key: `${membershipId}:2026-10`, payee_name: 'Riya Employee', payee_account_number: '123456789012', payee_ifsc: 'HDFC0000001', amount: 79166, currency: 'INR', status: 'approved', created_by: a1.id } });
    const blocked = await service.exportBatch(org.id, a1, [row.id]);
    expect(blocked.problems).toEqual(['Add the paying account number under Approvals and account']);
    await service.setSettings(org.id, a1, { bank_name: 'Axis Bank', account_number: '925020040140810' });
    const made = await service.exportBatch(org.id, a1, [row.id]);
    expect(made.buffer.toString().split('\r\n')[1]).toMatch(/^N,79166,[^,]+,Riya Employee,123456789012,,,925020040140810,E0013SalaryOct2026,HDFC0000001,10,Oct 2026 Salary,$/);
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

describe('named approvers, management approval, due dates and mails', () => {
  const approversPut = (body) => authed(request(app).put(`${Q}/approvers`), t1).send(body);

  test('a named approver who is not an admin approves; an admin who is not named cannot; management approves above the amount', async () => {
    const approver = await createUser({ role: 'employee', withOrg: false, name: 'Asha Approver' });
    await createOrgMembership(approver.id, org.id, { role: 'employee' });
    const ta = (await loginAs(approver)).access_token;
    expect((await authed(request(app).get(`${Q}/requests`), ta)).status).toBe(403);
    expect((await approversPut({ approvers: [approver.id], final: [], management_above: null })).status).toBe(422); // the top level needs two
    expect((await approversPut({ approvers: [approver.id, a2.id], final: [], management_above: 1000 })).status).toBe(422); // nobody named for management
    expect((await approversPut({ approvers: [approver.id, a2.id], final: [a3.id], management_above: 1000 })).status).toBe(200);

    const c = await claim(5000);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    expect((await authed(request(app).get(`${Q}/me`), ta)).body.data).toMatchObject({ is_admin: false, approver: true, can_view: true });
    expect((await one(ta, made.id)).can_decide).toBe(true);
    expect((await queue(ta, [{ kind: 'reimbursement', key: c.id }])).status).toBe(403);
    expect((await act(ta, made.id, 'paid', { utr: 'AXIS0000' })).status).toBe(403);
    expect((await act(t3, made.id, 'approve')).status).toBe(403); // an admin, but not a payment approver
    expect((await act(ta, made.id, 'approve')).body.data.status).toBe('pending_final');
    expect((await act(t2, made.id, 'approve')).status).toBe(403); // a payment approver, but not for management
    const done = await act(t3, made.id, 'approve');
    expect(done.body.data).toMatchObject({ status: 'approved', approvals_given: 1 });
    expect(done.body.data.approvals.map((a) => a.stage)).toEqual(['approver', 'final']);
  });

  test('due dates show what is due, approvers are told once a day, and the payee is mailed when paid', async () => {
    const c = await claim(700);
    const later = await claim(800);
    const made = (await authed(request(app).post(`${Q}/requests`), t1).send({ items: [{ kind: 'reimbursement', key: c.id }], due_date: '2020-01-01' })).body.data.created[0];
    await authed(request(app).post(`${Q}/requests`), t1).send({ items: [{ kind: 'reimbursement', key: later.id }], due_date: '2099-01-01' });
    expect(made.due_state).toBe('overdue');
    const due = (await authed(request(app).get(`${Q}/requests?status=due`), t2)).body.data;
    expect(due.items.map((r) => r.id)).toEqual([made.id]);
    expect(due.due).toEqual({ count: 1, amount: 700 });

    const service = require('../src/modules/paymentQueue/paymentQueue.service');
    expect((await service.notifyDue()).sent).toBe(3); // the three admins (nobody is named)
    expect((await service.notifyDue()).sent).toBe(0);
    expect(await prisma.notification.count({ where: { type: 'payments_due_approval', user_id: a2.id } })).toBe(1);

    await act(t2, made.id, 'approve');
    const paid = await act(t1, made.id, 'paid', { utr: 'AXISN555555', paid_on: '2026-12-30' });
    expect(paid.body.data.payee_emailed).toBe(true);
    const mail = await prisma.emailOutbox.findFirst({ where: { kind: 'payment_sent', to_email: employee.email } });
    expect(mail.body_text).toContain('Paid by Delphic Global using Delphic One.');
    expect(mail.body_text).toContain('AXISN555555');
    expect(mail.body_text).toContain('account ending 9012');
    expect(mail.body_text).not.toContain('123456789012');

    const moved = await authed(request(app).patch(`${Q}/requests/${made.id}/due`), t1).send({ due_date: '2027-01-05' });
    expect(moved.status).toBe(409); // paid: the date stays
  });
});

describe('company wallet and hand-entered payments', () => {
  test('off by default; a reported transfer counts only after the platform confirms it; approval needs money and holds it', async () => {
    const root = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(root.id, org.id, { role: 'admin' });
    await prisma.platformAdmin.create({ data: { user_id: root.id } });
    const tr = (await loginAs(root)).access_token;
    const P = '/api/v1/platform-wallets';
    const reload = (amount, reference) => authed(request(app).post(`${Q}/wallet/reloads`), t1).send({ amount, reference });
    expect((await reload(1000, 'UTR0001')).status).toBe(409); // wallet not switched on
    expect((await authed(request(app).get(P), t1)).status).toBe(403); // a company admin is not the platform
    expect((await authed(request(app).put(`${P}/companies/${org.id}`), tr).send({ enabled: true, note: 'Transfer to the paying account' })).status).toBe(200);

    const manual = await authed(request(app).post(`${Q}/requests/manual`), t1).send({ payee_name: 'City Power', amount: 3000, narration: 'Electricity bill', payee_account_number: '99887766', payee_ifsc: 'utib0000002', payee_email: 'bills@citypower.test' });
    expect(manual.status).toBe(201);
    const id = manual.body.data.id;
    const short = await act(t2, id, 'approve');
    expect(short.status).toBe(409);
    expect((await one(t1, id)).approvals).toHaveLength(0); // nothing recorded

    const sent = await reload(5000, 'UTR0002');
    expect((await reload(5000, 'utr0002')).status).toBe(409); // the same transfer once only
    expect((await authed(request(app).get(`${Q}/wallet`), t1)).body.data.balance).toBe(0);
    expect((await authed(request(app).post(`${P}/reloads/${sent.body.data.id}/confirm`), t1)).status).toBe(403);
    expect((await authed(request(app).post(`${P}/reloads/${sent.body.data.id}/confirm`), tr)).status).toBe(200);
    expect((await act(t2, id, 'approve')).body.data.status).toBe('approved');
    expect((await authed(request(app).get(`${Q}/wallet`), t1)).body.data).toMatchObject({ balance: 5000, held: 3000, available: 2000 });

    const paid = await act(t1, id, 'paid', { utr: 'AXISE100', paid_on: '2026-12-30' });
    expect(paid.body.data).toMatchObject({ status: 'paid', payee_emailed: true });
    expect((await authed(request(app).get(`${Q}/wallet`), t1)).body.data).toMatchObject({ balance: 2000, held: 0, available: 2000 });
  });
});

describe('bank template and subscription price', () => {
  const binary = (req) => req.buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (d) => chunks.push(d)); res.on('end', () => cb(null, Buffer.concat(chunks))); });

  test('the bank file is written into the uploaded template', async () => {
    const template = Buffer.from('Payment Type,Beneficiary Name,Beneficiary Account No,IFSC Code,Amount,Corp Code\nN,sample,000,XXXX0000000,1,ABC\n');
    const up = await authed(request(app).post(`${Q}/template`), t1).attach('file', template, 'axis.csv');
    expect(up.status).toBe(200);
    const map = up.body.data.template.map;
    expect(map.map((m) => m.field)).toEqual(['mode', 'name', 'account', 'ifsc', 'amount', '']);
    map[0] = { field: 'mode_code' }; map[5] = { field: 'fixed', value: 'DELPHIC' };
    expect((await authed(request(app).put(`${Q}/template`), t1).send({ map: map.map(() => ({ field: '' })) })).status).toBe(422);
    expect((await authed(request(app).put(`${Q}/template`), t1).send({ map })).status).toBe(200);
    const c = await claim(2500);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    await act(t2, made.id, 'approve');
    const file = await binary(authed(request(app).post(`${Q}/export`), t1).send({ ids: [made.id] }));
    expect(file.headers['content-disposition']).toMatch(/\.csv"/);
    expect(file.body.toString()).toBe('Payment Type,Beneficiary Name,Beneficiary Account No,IFSC Code,Amount,Corp Code\r\nI,Riya Employee,123456789012,UTIB0000001,2500,DELPHIC');
  });

  test('the platform sets the price and charges a month from the wallet once', async () => {
    const root = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(root.id, org.id, { role: 'admin' });
    await prisma.platformAdmin.create({ data: { user_id: root.id } });
    const tr = (await loginAs(root)).access_token;
    const P = `/api/v1/platform-wallets/companies/${org.id}`;
    const mine = async () => (await authed(request(app).get('/api/v1/platform-wallets'), tr)).body.data.companies.find((x) => x.id === org.id);
    expect((await authed(request(app).put(`${P}/subscription`), t1).send({ basis: 'per_employee', rate: 100 })).status).toBe(403);
    expect((await authed(request(app).put(`${P}/subscription`), tr).send({ basis: 'per_employee', rate: 100 })).status).toBe(200);
    const sub = (await mine()).subscription;
    expect(sub.amount).toBe(sub.employees * 100);
    await authed(request(app).put(P), tr).send({ enabled: true });
    expect((await authed(request(app).post(`${P}/charge`), tr)).status).toBe(409); // empty wallet
    await prisma.payWalletEntry.create({ data: { org_id: org.id, type: 'reload', amount: 10000, status: 'confirmed', reference: 'UTRSUB1', created_by: a1.id } });
    expect((await authed(request(app).post(`${P}/charge`), tr)).status).toBe(200);
    expect((await authed(request(app).post(`${P}/charge`), tr)).status).toBe(409);
    expect((await mine()).balance).toBe(10000 - sub.amount);
  });
});

describe('customer wallets switch', () => {
  test('off by default for a company outside our groups; our own companies are not affected', async () => {
    const root = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(root.id, org.id, { role: 'admin' });
    await prisma.platformAdmin.create({ data: { user_id: root.id } });
    const tr = (await loginAs(root)).access_token;
    const switches = require('../src/modules/platform/switches.service');
    await prisma.saasSetting.deleteMany({ where: { key: 'switch.customer_wallets' } });
    switches.clearCache();
    const wallet = () => authed(request(app).put(`/api/v1/platform-wallets/companies/${org.id}`), tr).send({ enabled: true });
    const mine = async () => (await authed(request(app).get(`${Q}/wallet`), t1)).body.data.enabled;
    const flip = (on) => authed(request(app).put('/api/v1/platform/switches/customer_wallets'), tr).send({ on, confirm: true });

    const { org_group_id: groupId } = await prisma.org.findUnique({ where: { id: org.id } });
    expect((await wallet()).status).toBe(200); // our own group needs no switch
    await prisma.orgGroup.update({ where: { id: groupId }, data: { kind: 'customer' } });
    expect(await mine()).toBe(false);
    expect((await wallet()).status).toBe(409);
    expect((await flip(true)).status).toBe(200);
    expect((await wallet()).status).toBe(200);
    expect(await mine()).toBe(true);
    expect((await flip(false)).status).toBe(200);
    expect(await mine()).toBe(false);
    await prisma.orgGroup.update({ where: { id: groupId }, data: { kind: 'owner' } });
  });
});

describe('due payments, receipts and payments made for a company', () => {
  const service = () => require('../src/modules/paymentQueue/paymentQueue.service');
  const settings = (body) => authed(request(app).put(`${Q}/settings`), t1).send({ bank_name: 'Axis Bank', ...body });
  const sync = async () => (await authed(request(app).post(`${Q}/requests/sync`), t1)).body.data;

  test('what is due is listed; with automatic adding on it enters the queue once, and any approver may approve it', async () => {
    const c = await claim(1500);
    const unqueued = (await authed(request(app).get(`${Q}/due-unqueued`), t1)).body.data;
    expect(unqueued.map((e) => e.key)).toEqual([c.id]);
    expect((await sync()).added).toBe(0); // off by default
    expect((await settings({ auto_due: true })).status).toBe(200);
    expect((await sync()).added).toBe(1);
    expect((await sync()).added).toBe(0);
    const [row] = (await authed(request(app).get(`${Q}/requests`), t1)).body.data.items;
    expect(row).toMatchObject({ added_automatically: true, amount: 1500, status: 'pending_approval' });
    expect((await act(t1, row.id, 'approve')).body.data.status).toBe('approved'); // no person queued it
    // paid from the claim's own screen in the meantime: the queue line closes and never goes to the bank
    await prisma.expenseClaim.update({ where: { id: c.id }, data: { status: 'reimbursed' } });
    expect((await service().exportBatch(org.id, a1, [row.id])).error).toBe('cannot_export');
    expect((await sync()).closed).toBe(1);
  });

  test('a full and final settlement falls due on its date and is settled when paid', async () => {
    await prisma.orgMembership.update({ where: { id: membershipId }, data: { employment_status: 'terminated' } });
    const record = await prisma.fnfRecord.create({ data: { org_id: org.id, org_membership_id: membershipId, amount: 45000, fnf_date: new Date('2026-01-10') } });
    const ready = (await authed(request(app).get(`${Q}/eligible`), t1)).body.data;
    expect(ready.fnf).toMatchObject([{ key: record.id, amount: 45000, due_date: '2026-01-10' }]);
    const made = (await queue(t1, [{ kind: 'fnf', key: record.id }])).body.data.created[0];
    await act(t2, made.id, 'approve');
    expect((await act(t1, made.id, 'paid', { utr: 'AXISF100', paid_on: '2026-12-30' })).body.data.status).toBe('paid');
    expect((await prisma.fnfRecord.findUnique({ where: { id: record.id } })).status).toBe('settled');
  });

  test('a customer attaches the receipt; the platform confirms, makes the bank file and enters the UTR', async () => {
    const root = await createUser({ role: 'admin', withOrg: false });
    await prisma.platformAdmin.create({ data: { user_id: root.id } });
    const home = await createOrg({ name: 'Home Co', slug: 'home' });
    await createOrgMembership(root.id, home.id, { role: 'admin' });
    const tr = (await loginAs(root)).access_token;
    const P = '/api/v1/platform-wallets';
    const group = await prisma.orgGroup.create({ data: { name: 'Customer group', kind: 'customer' } });
    await prisma.org.update({ where: { id: org.id }, data: { org_group_id: group.id } });
    await authed(request(app).put('/api/v1/platform/switches/customer_wallets'), tr).send({ on: true, confirm: true });
    expect((await authed(request(app).put(`${P}/companies/${org.id}`), tr).send({ enabled: true })).status).toBe(200);

    const send = (content, name, reference) => authed(request(app).post(`${Q}/wallet/reloads`), t1).field('amount', '5000').field('reference', reference).attach('receipt', Buffer.from(content), name);
    expect((await send('<html>', 'receipt.png', 'UTRBAD1')).status).toBe(422);
    const sent = await send('%PDF-1.4 receipt', 'receipt.pdf', 'UTRGOOD1');
    expect(sent.status).toBe(201);
    expect(sent.body.data.receipt_name).toBe('receipt.pdf');
    expect(await prisma.notification.count({ where: { type: 'wallet_reload_reported', user_id: root.id } })).toBe(1);
    expect((await authed(request(app).get(`${P}/reloads/${sent.body.data.id}/receipt`), tr)).headers['content-type']).toMatch(/pdf/);
    await authed(request(app).post(`${P}/reloads/${sent.body.data.id}/confirm`), tr);

    const c = await claim(1200);
    const made = (await queue(t1, [{ kind: 'reimbursement', key: c.id }])).body.data.created[0];
    await act(t2, made.id, 'approve');
    expect((await authed(request(app).post(`${Q}/export`), t1).send({ ids: [made.id] })).status).toBe(409); // Delphic pays it
    expect((await act(t1, made.id, 'paid', { utr: 'AXISX1000' })).status).toBe(409);
    expect((await authed(request(app).get(`${P}/payments`), t1)).status).toBe(403);
    expect((await authed(request(app).get(`${P}/payments`), tr)).body.data.items).toMatchObject([{ id: made.id, company: 'Delphic Global', amount: 1200 }]);
    expect((await authed(request(app).post(`${P}/payments/export`), tr).send({ ids: [made.id] })).status).toBe(422); // no account yet
    await authed(request(app).put(`${P}/pay-account`), tr).send({ account_number: '925020040140810' });
    const file = await authed(request(app).post(`${P}/payments/export`), tr).send({ ids: [made.id] });
    expect(file.status).toBe(200);
    expect(file.text).toContain('925020040140810');
    const paid = await authed(request(app).post(`${P}/payments/${made.id}/paid`), tr).send({ utr: 'AXISP2000', paid_on: '2026-12-30' });
    expect(paid.status).toBe(200);
    expect((await prisma.expenseClaim.findUnique({ where: { id: c.id } })).status).toBe('reimbursed');
    expect((await authed(request(app).get(`${Q}/wallet`), t1)).body.data.balance).toBe(3800);
    await prisma.saasSetting.deleteMany({ where: { key: { in: ['switch.customer_wallets', 'payments.pay_account'] } } });
    require('../src/modules/platform/switches.service').clearCache();
  });
});
