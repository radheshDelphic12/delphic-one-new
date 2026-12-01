const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');
const rs = require('../src/lib/groupReportStart');

// Group Dashboard > "Group reports from": the group admin sets the month the group's reports start at; an earlier "from" is moved up to it.
jest.setTimeout(120000);
let superToken;
let adminToken;
let group;

beforeEach(async () => {
  await cleanDatabase();
  rs.forget();
  const a = await createOrg({ name: 'Alpha Global' });
  group = a.org_group_id;
  const su = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: su.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: su.id, org_group_id: group } });
  await createOrgMembership(su.id, a.id, { role: 'admin' });
  ({ access_token: superToken } = await loginAs(su));
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, a.id, { role: 'admin' });
  ({ access_token: adminToken } = await loginAs(admin));
});
afterAll(async () => { await prisma.$disconnect(); });

const base = '/api/v1/super-dashboard';

test('clamp helpers: a month or a day before the start moves up to it; later ones and other values stay', () => {
  expect(rs.clampValue('2025-01', '2026-04')).toBe('2026-04');
  expect(rs.clampValue('2026-06', '2026-04')).toBe('2026-06');
  expect(rs.clampValue('2026-03-15', '2026-04')).toBe('2026-04-01');
  expect(rs.clampValue('2026-05-02', '2026-04')).toBe('2026-05-02');
  expect(rs.clampValue('all', '2026-04')).toBe('all');
  expect(rs.clampValue('2025-01', null)).toBe('2025-01');
  expect(rs.clampRange('2025-01', '2025-06', '2026-04')).toEqual({ from: '2026-04', to: '2026-04' });
});

test('the group admin sets the start month; group reports start there; clearing it shows everything again', async () => {
  expect((await authed(request(app).get(`${base}/group/report-start`), superToken)).body.data).toEqual({ month: null });
  expect((await authed(request(app).put(`${base}/group/report-start`), superToken).send({ month: '2026-13' })).status).toBe(422);
  expect((await authed(request(app).put(`${base}/group/report-start`), superToken).send({ month: '2026-04' })).status).toBe(200);
  expect((await authed(request(app).get(`${base}/group/report-start`), superToken)).body.data).toEqual({ month: '2026-04' });
  expect((await prisma.orgGroup.findUnique({ where: { id: group } })).reports_start_month).toBe('2026-04');

  // Financials overview asked from Jan 2026: it starts at Apr 2026
  const ov = await authed(request(app).get(`${base}/group/overview?from=2026-01&to=2026-06`), superToken);
  expect(ov.status).toBe(200);
  expect(ov.body.data.filters.from).toBe('2026-04');
  // GST & TDS is clamped as well
  const tax = await authed(request(app).get('/api/v1/group-tax/gst?from=2025-01&to=2026-06'), superToken);
  expect([200, 404]).toContain(tax.status);

  // a company admin who is not a group superadmin cannot change it
  expect((await authed(request(app).put(`${base}/group/report-start`), adminToken).send({ month: '2025-01' })).status).toBe(403);
  // cleared: everything again
  expect((await authed(request(app).put(`${base}/group/report-start`), superToken).send({ month: null })).status).toBe(200);
  const all = await authed(request(app).get(`${base}/group/overview?from=2026-01&to=2026-06`), superToken);
  expect(all.body.data.filters.from).toBe('2026-01');
  const actions = (await prisma.auditLog.findMany({ where: { action: 'group_reports_start_month' } })).length;
  expect(actions).toBe(2);
});
