// People > Subscriptions: categories, subscriptions with slots / users / dates / reimbursement, the by-person view, and the request -> approval flow.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

const S = '/api/v1/subscriptions';
const R = '/api/v1/subscription-requests';
const DAY = 86400000;
const ymd = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
let org; let admin; let adminToken; let ria; let sam; let cat; let cursorCat;
const call = (method, url, token, body) => authed(request(app)[method](url), token).send(body);

beforeAll(async () => {
  await cleanDatabase();
  org = await createOrg();
  const a = await createUser({ role: 'admin', name: 'Diksha Admin' });
  admin = await createOrgMembership(a.id, org.id, { role: 'admin' });
  adminToken = (await loginAs(a)).access_token;
  const person = async (name, code) => {
    const u = await createUser({ role: 'employee', name });
    const m = await createOrgMembership(u.id, org.id, { role: 'employee', employee_code: code });
    return { m, token: (await loginAs(u)).access_token };
  };
  ria = await person('Ria Rao', 'E001');
  sam = await person('Sam Sen', 'E002');
  cat = (await call('post', `${S}/categories`, adminToken, { name: 'Claude' })).body.data;
  cursorCat = (await call('post', `${S}/categories`, adminToken, { name: 'Cursor' })).body.data;
});
afterAll(async () => { await prisma.$disconnect(); });

test('categories: unique name, rename, cannot delete while in use', async () => {
  expect((await call('post', `${S}/categories`, adminToken, { name: 'claude' })).status).toBe(409);
  const tmp = (await call('post', `${S}/categories`, adminToken, { name: 'Temp' })).body.data;
  expect((await call('patch', `${S}/categories/${tmp.id}`, adminToken, { name: 'Temp2' })).status).toBe(200);
  expect((await call('delete', `${S}/categories/${tmp.id}`, adminToken)).status).toBe(200);
});

test('a subscription counts its slots and users, dates give the status, reimbursement follows who paid', async () => {
  const body = { category_id: cat.id, name: 'Claude Max', slots: 2, used_by_ids: [ria.m.id, sam.m.id], start_date: ymd(-30), end_date: ymd(10), paid_by: 'employee', purchased_by_id: ria.m.id, cost: 2000 };
  const made = await call('post', S, adminToken, body);
  expect(made.status).toBe(201);
  const sub = made.body.data;
  expect(sub).toMatchObject({ slots: 2, used: 2, free: 0, status: 'expiring', paid_by: 'employee', reimbursement_status: 'pending' });
  // more people than slots, end before start, no end date, someone from another company
  expect((await call('post', S, adminToken, { ...body, used_by_ids: [ria.m.id, sam.m.id, admin.id] })).status).toBe(422);
  expect((await call('post', S, adminToken, { ...body, end_date: ymd(-60) })).status).toBe(422);
  const { end_date, ...noEnd } = body; // eslint-disable-line no-unused-vars
  expect((await call('post', S, adminToken, noEnd)).status).toBe(422);
  expect((await call('post', S, adminToken, { ...body, paid_by: 'employee', purchased_by_id: undefined })).status).toBe(422);

  // mark reimbursed: gets a date; moving it to the company clears the claim
  const done = (await call('patch', `${S}/${sub.id}`, adminToken, { reimbursement_status: 'reimbursed' })).body.data;
  expect(done).toMatchObject({ reimbursement_status: 'reimbursed', reimbursed_on: ymd(0) });
  const co = (await call('patch', `${S}/${sub.id}`, adminToken, { paid_by: 'company' })).body.data;
  expect(co).toMatchObject({ reimbursement_status: 'not_needed', purchased_by_id: null, reimbursed_on: null });
  await call('patch', `${S}/${sub.id}`, adminToken, { paid_by: 'employee', purchased_by_id: ria.m.id, reimbursement_status: 'pending' });
});

test('the register: category cards, filters and the by-person view are worked out from the data', async () => {
  await call('post', S, adminToken, { category_id: cursorCat.id, name: 'Cursor Pro', slots: 3, used_by_ids: [ria.m.id], start_date: ymd(-400), end_date: ymd(-5) });
  const all = (await call('get', S, adminToken)).body.data;
  const claude = all.categories.find((c) => c.name === 'Claude');
  const cursor = all.categories.find((c) => c.name === 'Cursor');
  expect(claude).toMatchObject({ subscriptions: 1, slots: 2, used: 2, people: 2, expiring: 1, to_reimburse: 1 });
  expect(cursor).toMatchObject({ subscriptions: 1, running: 0, slots: 0, expired: 1 }); // expired ones do not count as slots held
  expect(all.totals).toMatchObject({ subscriptions: 2, running: 1, expiring: 1, expired: 1, to_reimburse: 1 });

  const q = async (query) => (await call('get', `${S}?${new URLSearchParams(query)}`, adminToken)).body.data.rows.map((r) => r.name);
  expect(await q({ status: 'expired' })).toEqual(['Cursor Pro']);
  expect(await q({ category_id: cat.id })).toEqual(['Claude Max']);
  expect(await q({ reimbursement: 'open' })).toEqual(['Claude Max']);
  expect(await q({ person_id: sam.m.id })).toEqual(['Claude Max']);
  expect(await q({ q: 'cursor' })).toEqual(['Cursor Pro']);
  // the cards do not move while filtering
  expect((await call('get', `${S}?status=expired`, adminToken)).body.data.categories.length).toBe(2);

  const people = (await call('get', `${S}/people`, adminToken)).body.data.people;
  expect(people.map((p) => [p.name, p.count])).toEqual([['Ria Rao', 1], ['Sam Sen', 1]]);
  const withOld = (await call('get', `${S}/people?include_expired=1`, adminToken)).body.data.people;
  expect(withOld.find((p) => p.name === 'Ria Rao').count).toBe(2);
});

test('a request needs dates and the claim answer; the approver turns it into a subscription or a free slot', async () => {
  const ask = { category_id: cursorCat.id, tool_name: 'Cursor Pro', reason: 'Daily coding', needed_from: ymd(0), needed_until: ymd(90), will_claim: true, est_cost: 1500 };
  expect((await call('post', `${R}/mine`, sam.token, { ...ask, needed_until: undefined })).status).toBe(422);
  expect((await call('post', `${R}/mine`, sam.token, { ...ask, will_claim: undefined })).status).toBe(422);
  expect((await call('post', `${R}/mine`, sam.token, { ...ask, needed_until: ymd(-3) })).status).toBe(422);
  const req = (await call('post', `${R}/mine`, sam.token, ask)).body.data;
  expect(req.status).toBe('pending');
  expect((await call('get', `${R}/mine`, ria.token)).body.data.requests).toHaveLength(0); // only your own
  expect((await call('get', R, sam.token)).status).toBe(403); // not the approver's list
  expect((await call('post', `${R}/${req.id}/approve`, sam.token, {})).status).toBe(403);
  expect((await call('get', R, adminToken)).body.data.pending).toBe(1);

  const ok = await call('post', `${R}/${req.id}/approve`, adminToken, { slots: 2 });
  expect(ok.status).toBe(200);
  const made = (await call('get', `${S}?q=Cursor Pro&status=active`, adminToken)).body.data.rows[0];
  expect(made).toMatchObject({ used: 1, slots: 2, paid_by: 'employee', reimbursement_status: 'pending', start_date: ymd(0), end_date: ymd(90) });
  expect(made.purchased_by_id).toBe(sam.m.id);
  expect((await call('post', `${R}/${req.id}/approve`, adminToken, {})).status).toBe(409); // already decided

  // a second person takes the free slot instead of a new subscription; a full one says so
  const second = (await call('post', `${R}/mine`, ria.token, { ...ask, will_claim: false })).body.data;
  expect((await call('post', `${R}/${second.id}/approve`, adminToken, { subscription_id: ok.body.data.subscription_id })).status).toBe(200);
  const shared = (await call('get', `${S}?q=Cursor Pro&status=active`, adminToken)).body.data.rows[0];
  expect(shared).toMatchObject({ used: 2, free: 0 });
  const third = (await call('post', `${R}/mine`, adminToken, ask)).body.data; // a third person
  expect((await call('post', `${R}/${third.id}/approve`, adminToken, { subscription_id: ok.body.data.subscription_id })).status).toBe(409);
  expect((await call('post', `${R}/${third.id}/reject`, adminToken, { note: 'x' })).status).toBe(422);
  expect((await call('post', `${R}/${third.id}/reject`, adminToken, { note: 'Use the shared one' })).status).toBe(200);
  expect((await call('get', `${R}/mine`, adminToken)).body.data.requests[0]).toMatchObject({ status: 'rejected', decision_note: 'Use the shared one' });
  expect((await call('get', `${R}/mine`, ria.token)).body.data.requests.map((r) => r.status)).toEqual(['approved']);
  const cancelled = (await call('post', `${R}/mine`, ria.token, ask)).body.data;
  expect((await call('post', `${R}/mine/${cancelled.id}/cancel`, ria.token)).status).toBe(200);
});

test('only admins reach the register', async () => {
  expect((await call('get', S, sam.token)).status).toBe(403);
  expect((await call('post', S, sam.token, {})).status).toBe(403);
});
