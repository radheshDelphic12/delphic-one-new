// People > Capacity & Allocation > Projects without resources: open projects with nobody allocated on the date.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');

jest.setTimeout(300000);

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

test('lists open projects with no one on them, with the last and the next resource', async () => {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin' });
  const me = await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const token = (await loginAs(adminUser)).access_token;
  const client = await prisma.account.create({ data: { type: 'client', name: 'Acme Ltd', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT' } });
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const project = async (name, extra = {}) => {
    const res = await authed(request(app).post('/api/v1/calendars/projects'), token).send({ name, service_category: 'managed_services', client_account_id: client.id });
    expect(res.status).toBe(201);
    if (Object.keys(extra).length) await prisma.account.update({ where: { id: res.body.data.id }, data: extra });
    return res.body.data.id;
  };
  const staffed = await project('Staffed');
  const empty = await project('Empty');
  const moved = await project('Moved');
  await project('Finished', { contract_status: 'completed' });
  await project('Expired', { agreement_end_date: new Date('2026-01-31') });
  const span = (account_id, start_date, end_date) => prisma.projectMemberAssignment.create({ data: { org_id: org.id, account_id, org_membership_id: me.id, created_by: adminUser.id, start_date: start_date && new Date(start_date), end_date: end_date && new Date(end_date) } });
  await span(staffed, '2026-01-01', null);
  await span(moved, '2026-01-01', '2026-03-31');
  await span(moved, '2026-09-01', null);

  const res = await authed(request(app).get('/api/v1/allocations/reports/unallocated-projects'), token).query({ date: '2026-06-15' });
  expect(res.status).toBe(200);
  expect(res.body.data.projects.map((p) => p.id)).toEqual([empty, moved]);
  expect(res.body.data.projects[0]).toMatchObject({ last_allocation: null, next_allocation: null });
  expect(res.body.data.projects[1]).toMatchObject({ last_allocation: { date: '2026-03-31' }, next_allocation: { date: '2026-09-01' } });
  expect(res.body.data.total_open).toBe(3);
});
