// Finance > Projects > Delete project: a soft delete (password + reason, restorable) that takes the project out of the project and
// timesheet lists, and is refused while the project has invoices.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');
jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  await prisma.user.update({ where: { id: adminUser.id }, data: { is_superadmin: true } });
  const token = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  const made = await authed(request(app).post('/api/v1/calendars/projects'), token).send({ name: 'Acme Support', service_category: 'managed_services', client_account_id: client.id });
  const person = await createUser({ role: 'employee' });
  const member = await createOrgMembership(person.id, org.id, { role: 'employee' });
  await prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id: made.body.data.id, org_membership_id: member.id, created_by: adminUser.id } });
  const employee = (await loginAs(person)).access_token;
  return { org, adminUser, token, employee, client, id: made.body.data.id };
}

const remove = (ctx, id = ctx.id) => authed(request(app).post(`/api/v1/admin/project/${id}/delete`), ctx.token).send({ password: 'Password123!', reason: 'Added by mistake' });
const projects = async (ctx) => (await authed(request(app).get('/api/v1/billing/projects'), ctx.token)).body.data.map((p) => p.id);
const mine = async (ctx) => (await authed(request(app).get('/api/v1/timesheets/my-projects'), ctx.employee)).body.data.map((p) => p.id);

test('a deleted project leaves the lists, the client stays, and a restore brings it back', async () => {
  const ctx = await seed();
  expect(await projects(ctx)).toContain(ctx.id);
  expect(await mine(ctx)).toEqual([ctx.id]);

  const gone = await remove(ctx);
  expect(gone.status).toBe(200);
  expect(await projects(ctx)).not.toContain(ctx.id);
  expect(await mine(ctx)).toEqual([]);
  expect(await prisma.account.findFirst({ where: { id: ctx.client.id } })).not.toBeNull();

  expect((await authed(request(app).post(`/api/v1/admin/project/${ctx.id}/restore`), ctx.token).send({ reason: 'Needed after all' })).status).toBe(200);
  expect(await projects(ctx)).toContain(ctx.id);
  expect(await mine(ctx)).toEqual([ctx.id]);
});

test('a project with an invoice is not deleted, and a client account is not deleted as a project', async () => {
  const ctx = await seed();
  await prisma.clientInvoice.create({ data: { org_id: ctx.org.id, client_account_id: ctx.id, period_month: 9, period_year: 2026, amount: 1000, line_items: {}, created_by: ctx.adminUser.id } });
  const refused = await remove(ctx);
  expect(refused.status).toBe(409);
  expect(refused.body.error?.message || refused.body.message).toMatch(/invoices/);
  expect(await projects(ctx)).toContain(ctx.id);
  expect((await remove(ctx, ctx.client.id)).status).toBe(409);
});
