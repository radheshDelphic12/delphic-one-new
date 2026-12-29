/** Group Expenses > Requests: the wallet picked at approval is debited, and an approved, unpaid request can be marked paid once. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

afterAll(async () => { await prisma.$disconnect(); });

test('approve and pay from a wallet, or mark it paid later, without a Book Keeping go-live date', async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE group_billing_charges, group_expense_requests, wallet_transactions, wallet_audit_logs, wallets, group_cash_settings CASCADE').catch(async () => {
    await prisma.walletTransaction.deleteMany({});
    await prisma.wallet.deleteMany({});
  });
  const group = await prisma.orgGroup.create({ data: { name: 'Pay Group' } });
  const alpha = await createOrg({ name: 'Alpha Pay', slug: 'alpha-pay', org_group_id: group.id });
  const sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } });
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  const emp = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(emp.id, alpha.id, { role: 'employee' });
  const S = (await loginAs(sup)).access_token;
  const E = (await loginAs(emp)).access_token;
  const wallet = await prisma.wallet.create({ data: { org_group_id: group.id, name: 'HDFC', currency: 'INR', purpose: 'general' } });
  const url = '/api/v1/group-expenses/requests';
  const post = (p, t, body) => authed(request(app).post(`${url}${p}`), t).send(body);
  const category = (await authed(request(app).get(`${url}/options`), E)).body.data.categories[0];
  const file = async (title) => (await authed(request(app).post(url), E).field('category_id', category.id).field('expense_date', '2026-12-10').field('title', title).field('amount', '500').field('currency', 'INR')
    .attach('files', Buffer.from('%PDF-1.4 bill'), 'bill.pdf')).body.data.request.id;
  const out = () => prisma.walletTransaction.findMany({ where: { wallet_id: wallet.id, deleted_at: null } });
  const pay = { wallet_payment: { wallet_id: wallet.id, mode: 'neft' } };

  const first = await post(`/${await file('Paid at approval')}/decide`, S, { status: 'approved', ...pay });
  expect(first.body.data.request).toMatchObject({ can_pay: false, paid_from: { wallet: 'HDFC', mode: 'neft' } });
  expect(await out()).toHaveLength(1);
  expect((await out())[0]).toMatchObject({ direction: 'out' });

  const later = await file('Paid later');
  expect((await post(`/${later}/pay`, S, pay)).status).toBe(409); // not approved yet
  expect((await post(`/${later}/decide`, S, { status: 'approved' })).body.data.request).toMatchObject({ can_pay: true, paid_from: null });
  expect((await post(`/${later}/pay`, E, pay)).status).toBe(403);
  expect((await post(`/${later}/pay`, S, pay)).body.data.request).toMatchObject({ can_pay: false, paid_from: { wallet: 'HDFC' } });
  expect((await post(`/${later}/pay`, S, pay)).status).toBe(409);
  expect(await out()).toHaveLength(2);
});
