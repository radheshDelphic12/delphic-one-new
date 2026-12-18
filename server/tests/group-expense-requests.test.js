/** Office (group) expense requests: only listed people file them, with a document; the group superadmin approves (one group expense) or rejects. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

afterAll(async () => { await prisma.$disconnect(); });

test('request, approve, reject, cancel and who is allowed', async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE group_billing_charges, group_expenses, group_expense_categories, group_expense_requests, group_expense_requesters CASCADE');
  const group = await prisma.orgGroup.create({ data: { name: 'Req Group' } });
  const alpha = await createOrg({ name: 'Alpha Req', slug: 'alpha-req', org_group_id: group.id });
  const sup = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: sup.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: sup.id, org_group_id: group.id } });
  await createOrgMembership(sup.id, alpha.id, { role: 'admin' });
  const officeAdmin = await createUser({ role: 'employee', withOrg: false });
  const other = await createUser({ role: 'employee', withOrg: false });
  for (const u of [officeAdmin, other]) await createOrgMembership(u.id, alpha.id, { role: 'employee' });
  const [S, A, O] = [(await loginAs(sup)).access_token, (await loginAs(officeAdmin)).access_token, (await loginAs(other)).access_token];
  const url = '/api/v1/group-expenses/requests';
  const get = (p, t) => authed(request(app).get(`${url}${p}`), t);
  const post = (p, t, body) => authed(request(app).post(`${url}${p}`), t).send(body);
  const file = (t, fields, attach = true) => {
    const r = authed(request(app).post(url), t);
    for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
    return attach ? r.attach('files', Buffer.from('%PDF-1.4 bill'), 'bill.pdf') : r;
  };

  // with "only listed people" switched on, nobody but the superadmin until the email is added
  expect((await authed(request(app).put(`${url}/open`), S).send({ open: false })).body.data.open).toBe(false);
  expect((await authed(request(app).put(`${url}/open`), A).send({ open: true })).status).toBe(403);
  expect((await get('/access', A)).body.data).toMatchObject({ allowed: false, approver: false });
  expect((await get('/options', A)).status).toBe(403);
  expect((await post('/people', A, { email: officeAdmin.email })).status).toBe(403);
  expect((await post('/people', S, { email: 'nobody@nowhere.test' })).status).toBe(422);
  expect((await post('/people', S, { email: officeAdmin.email.toUpperCase() })).status).toBe(201);
  expect((await get('/access', A)).body.data).toMatchObject({ allowed: true, approver: false });
  expect((await get('/access', O)).body.data.allowed).toBe(false);

  const opts = (await get('/options', A)).body.data;
  // the form offers the Group Charge categories (Finance > Categories), not the group's own expense categories
  expect(opts.categories.map((c) => c.name)).toEqual(expect.arrayContaining(['Electricity', 'Internet']));
  expect(opts.categories.map((c) => c.name)).not.toContain('Office & rent');
  const category = opts.categories.find((c) => c.name === 'Electricity');
  const bill = { category_id: category.id, expense_date: '2026-12-10', title: 'Electricity bill', amount: 4200, currency: 'INR', company_id: alpha.id };
  expect((await file(O, bill)).status).toBe(403);
  expect((await file(A, bill, false)).status).toBe(422); // a document is required
  expect((await file(A, { ...bill, amount: 0 })).status).toBe(422);
  const made = await file(A, bill);
  expect(made.status).toBe(201);
  const id = made.body.data.request.id;
  expect(made.body.data.request.files).toEqual([{ index: 0, name: 'bill.pdf' }]);
  expect(await prisma.groupExpense.count()).toBe(0); // nothing counts until approved
  // a deactivated Group Charge category is no longer offered or accepted
  const retired = opts.categories.find((c) => c.name === 'Internet');
  await prisma.financeCategory.update({ where: { id: retired.id }, data: { is_active: false } });
  expect((await get('/options', A)).body.data.categories.map((c) => c.name)).not.toContain('Internet');
  expect((await file(A, { ...bill, category_id: retired.id })).status).toBe(422);

  // the listed person cannot approve, see everyone's, or reach the group expenses themselves
  expect((await post(`/${id}/decide`, A, { status: 'approved' })).status).toBe(403);
  expect((await get('?scope=all', A)).status).toBe(403);
  expect((await authed(request(app).get('/api/v1/group-expenses'), A)).status).toBe(403);
  expect((await get(`/${id}/files/0`, A)).status).toBe(200);
  expect((await get(`/${id}/files/0`, S)).status).toBe(200);
  expect((await get(`/${id}/files/0`, O)).status).toBe(404);

  expect((await get('/access', S)).body.data).toMatchObject({ approver: true, pending: 1 });
  const done = await post(`/${id}/decide`, S, { status: 'approved' });
  expect(done.body.data.request.status).toBe('approved');
  expect((await post(`/${id}/decide`, S, { status: 'approved' })).status).toBe(409);
  // approval books a Group Charge in the requester's company (Finance), not a Group Dashboard group expense
  expect(await prisma.groupExpense.count()).toBe(0);
  const charges = await prisma.groupBillingCharge.findMany({ where: { org_id: alpha.id }, include: { category: true } });
  expect(charges).toHaveLength(1);
  expect(charges[0]).toMatchObject({ kind: 'Electricity', currency: 'INR', period_month: 12, period_year: 2026 });
  expect(Number(charges[0].amount)).toBe(4200);
  expect(charges[0].category.name).toBe('Electricity');
  expect(charges[0].notes).toContain('Electricity bill');
  expect(await prisma.groupExpenseRequest.findUnique({ where: { id } })).toMatchObject({ charge_id: charges[0].id, org_id: alpha.id });
  // and it shows in the company's Finance > Group Charges list
  const mine = await authed(request(app).get('/api/v1/billing/group-charges?period_month=12&period_year=2026'), (await loginAs(sup)).access_token);
  expect(mine.status).toBe(200);
  expect(JSON.stringify(mine.body)).toContain('Electricity');

  // rejection needs a reason and creates nothing; the requester can cancel a pending one
  const second = (await file(A, { ...bill, title: 'Water' })).body.data.request.id;
  expect((await post(`/${second}/decide`, S, { status: 'rejected' })).status).toBe(422);
  expect((await post(`/${second}/decide`, S, { status: 'rejected', reason: 'Already paid' })).body.data.request).toMatchObject({ status: 'rejected', decision_reason: 'Already paid' });
  const third = (await file(A, { ...bill, title: 'Internet' })).body.data.request.id;
  expect((await post(`/${third}/cancel`, O, {})).status).toBe(409);
  expect((await post(`/${third}/cancel`, A, {})).status).toBe(200);
  expect(await prisma.groupBillingCharge.count({ where: { org_id: alpha.id } })).toBe(1); // only the approved one (before it is deleted below)

  // edit: the requester changes details and documents until it is approved; a corrected rejected request goes back to waiting
  const patch = (rid, t, fields, attach = []) => {
    const r = authed(request(app).patch(`${url}/${rid}`), t);
    for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
    attach.forEach((n) => r.attach('files', Buffer.from('%PDF-1.4 more'), n));
    return r;
  };
  const draft = (await file(A, { ...bill, title: 'Draft' })).body.data.request;
  const fields = { ...bill, title: 'Draft, corrected', amount: 999 };
  expect((await patch(draft.id, O, fields)).status).toBe(403); // not listed
  const changed = await patch(draft.id, A, { ...fields, remove_files: '0' }, ['new-bill.pdf']);
  expect(changed.status).toBe(200);
  expect(changed.body.data.request).toMatchObject({ title: 'Draft, corrected', amount: 999, status: 'pending' });
  expect(changed.body.data.request.files.map((f) => f.name)).toEqual(['new-bill.pdf']);
  expect((await patch(draft.id, A, { ...fields, remove_files: '0' })).status).toBe(422); // would leave no document
  expect((await patch(id, A, fields)).status).toBe(409); // approved: no more changes
  await post(`/${draft.id}/decide`, S, { status: 'rejected', reason: 'Wrong amount' });
  expect((await patch(draft.id, A, { ...fields, amount: 1000 })).body.data.request).toMatchObject({ status: 'pending', amount: 1000, decision_reason: null });
  await authed(request(app).delete(`${url}/${draft.id}`), A);

  // delete: the requester may delete a request that is not approved; only the approver may delete an approved one (its Group Charge goes too)
  const del = (rid, t) => authed(request(app).delete(`${url}/${rid}`), t);
  const mistake = (await file(A, { ...bill, title: 'Mistake' })).body.data.request.id;
  expect((await del(mistake, O)).status).toBe(404); // not theirs
  expect((await del(mistake, A)).status).toBe(200);
  expect(await prisma.groupExpenseRequest.count({ where: { id: mistake } })).toBe(0);
  expect((await del(id, A)).status).toBe(404); // approved: the requester cannot
  expect((await del(id, S)).status).toBe(200);
  expect(await prisma.groupBillingCharge.count({ where: { org_id: alpha.id } })).toBe(0);
  expect(await prisma.groupExpenseRequest.count({ where: { id } })).toBe(0);

  // taken off the list again
  const person = (await get('/people', S)).body.data.people[0];
  await authed(request(app).delete(`${url}/people/${person.id}`), S);
  expect((await get('/access', A)).body.data.allowed).toBe(false);
  expect((await file(A, bill)).status).toBe(403);

  // open to every employee of the group (the default): no listing needed, and the list is only a restriction when switched on
  expect((await authed(request(app).put(`${url}/open`), S).send({ open: true })).body.data.open).toBe(true);
  expect((await get('/access', O)).body.data).toMatchObject({ allowed: true, approver: false });
  expect((await file(O, { ...bill, title: 'By anyone' })).status).toBe(201);
});
