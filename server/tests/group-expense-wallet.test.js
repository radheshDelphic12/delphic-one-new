jest.setTimeout(120000);

/** Group expenses paid from a wallet (one 'out' entry kept in step), and hidden wallets (left out of the pickers, balance still counts). */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

const base = '/api/v1/group-expenses';
let alpha; let token; let category; let hdfc; let usd;

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE group_expenses, group_expense_categories, group_expense_settings CASCADE');
  alpha = await createOrg({ name: 'Delphic Global' });
  const superUser = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: superUser.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: superUser.id, org_group_id: alpha.org_group_id } });
  await createOrgMembership(superUser.id, alpha.id, { role: 'admin' });
  ({ access_token: token } = await loginAs(superUser));
  const wallet = (name, currency, opening) => prisma.wallet.create({ data: { org_group_id: alpha.org_group_id, owner_org_id: alpha.id, name, currency, purpose: 'general', opening_balance: opening } });
  hdfc = await wallet('HDFC current', 'INR', 100000);
  usd = await wallet('Wise USD', 'USD', 500);
  category = (await authed(request(app).get(`${base}/categories`), token)).body.data.categories?.[0] || (await authed(request(app).get(`${base}/categories`), token)).body.data[0];
});
afterAll(async () => { await prisma.$disconnect(); });

const post = (b) => authed(request(app).post(base), token).send({ category_id: category.id, expense_date: '2026-12-10', title: 'Office rent', amount: 25000, ...b });
const patch = (id, b) => authed(request(app).patch(`${base}/${id}`), token).send(b);
const live = (id) => prisma.walletTransaction.findMany({ where: { reference_type: 'group_expense', reference_id: id, deleted_at: null } });
const balanceOf = async (w) => {
  const rows = await prisma.walletTransaction.findMany({ where: { wallet_id: w.id, deleted_at: null } });
  return Number(w.opening_balance) + rows.reduce((s, r) => s + (r.direction === 'in' ? 1 : -1) * Number(r.amount), 0);
};

describe('group expense paid from a wallet', () => {
  test('the expense takes the money out of the wallet; edits and delete keep it in step', async () => {
    const res = await post({ wallet_payment: { wallet_id: hdfc.id, mode: 'neft' } });
    expect(res.status).toBe(201);
    expect(res.body.data.paid_from).toMatchObject({ wallet_id: hdfc.id, name: 'HDFC current', mode: 'neft' });
    expect(await balanceOf(hdfc)).toBe(75000);

    expect((await patch(res.body.data.id, { amount: 30000, title: 'Office rent, December' })).status).toBe(200);
    const [entry] = await live(res.body.data.id);
    expect(Number(entry.amount)).toBe(30000);
    expect(await balanceOf(hdfc)).toBe(70000);

    // taking the wallet off the expense gives the money back; the expense stays
    expect((await patch(res.body.data.id, { wallet_payment: null })).body.data.paid_from).toBeNull();
    expect(await balanceOf(hdfc)).toBe(100000);
    expect((await patch(res.body.data.id, { wallet_payment: { wallet_id: hdfc.id, mode: 'upi' } })).body.data.paid_from.mode).toBe('upi');
    expect((await authed(request(app).delete(`${base}/${res.body.data.id}`), token)).status).toBe(200);
    expect(await balanceOf(hdfc)).toBe(100000);
  });

  test('an expense without a wallet moves no money; the wallet must match the currency and the group', async () => {
    const plain = await post({});
    expect(plain.status).toBe(201);
    expect(plain.body.data.paid_from).toBeNull();
    expect(await balanceOf(hdfc)).toBe(100000);
    expect((await post({ wallet_payment: { wallet_id: usd.id, mode: 'swift' } })).status).toBe(422); // INR expense, USD wallet
    expect((await post({ currency: 'USD', amount: 100, wallet_payment: { wallet_id: usd.id, mode: 'swift' } })).status).toBe(201);
    expect(await balanceOf(usd)).toBe(400);
    const stranger = await prisma.wallet.create({ data: { org_group_id: (await prisma.orgGroup.create({ data: { name: 'Other' } })).id, name: 'Elsewhere', currency: 'INR', purpose: 'general', opening_balance: 0 } });
    expect((await post({ wallet_payment: { wallet_id: stranger.id, mode: 'cash' } })).status).toBe(403);
    // the list says which wallet paid
    const list = (await authed(request(app).get(base), token).query({ from: '2026-12', to: '2026-12' })).body.data.expenses;
    expect(list.filter((e) => e.paid_from).map((e) => e.paid_from.name)).toEqual(['Wise USD']);
  });

  test('a hidden wallet is left out of the pickers but its balance still counts; it can be shown again', async () => {
    expect((await authed(request(app).get(`${base}/wallets`), token).query({ currency: 'INR' })).body.data.map((w) => w.name)).toEqual(['HDFC current']);
    expect((await authed(request(app).patch(`/api/v1/group-cash/wallets/${hdfc.id}`), token).send({ hidden: true })).status).toBe(200);
    expect((await authed(request(app).get(`${base}/wallets`), token).query({ currency: 'INR' })).body.data).toEqual([]);
    const pos = (await authed(request(app).get('/api/v1/group-cash/position'), token)).body.data;
    const w = pos.funds.flatMap((f) => f.wallets).find((x) => x.id === hdfc.id);
    expect(w).toMatchObject({ hidden: true, balance: '100000.00' });
    expect((await authed(request(app).patch(`/api/v1/group-cash/wallets/${hdfc.id}`), token).send({ hidden: false })).status).toBe(200);
    expect((await authed(request(app).get(`${base}/wallets`), token).query({ currency: 'INR' })).body.data).toHaveLength(1);
  });
});
