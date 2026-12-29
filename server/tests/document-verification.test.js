/** Employee profile: "documents verified" is set by someone who may edit people, and shown with who did it. */
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

afterAll(async () => { await prisma.$disconnect(); });

test('an admin marks documents verified and back; the employee sees it but cannot change it', async () => {
  await cleanDatabase();
  const org = await createOrg({ name: 'Verify Co', slug: 'verify-co' });
  const admin = await createUser({ role: 'admin', name: 'Hr Admin', withOrg: false });
  const emp = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const m = await createOrgMembership(emp.id, org.id, { role: 'employee' });
  const A = (await loginAs(admin)).access_token;
  const E = (await loginAs(emp)).access_token;
  const base = `/api/v1/orgs/memberships/${m.id}`;
  const set = (t, verified) => authed(request(app).put(`${base}/document-verification`), t).send({ verified });
  const details = async (t) => (await authed(request(app).get(`${base}/details`), t)).body.data;

  expect((await details(E)).documents_verified_at).toBeNull();
  expect((await set(E, true)).status).toBe(403);
  expect((await set(A, 'yes')).status).toBe(422);
  expect((await set(A, true)).body.data).toMatchObject({ documents_verified_by_name: 'Hr Admin' });
  expect((await details(E)).documents_verified_at).toBeTruthy();
  expect((await set(A, false)).body.data).toMatchObject({ documents_verified_at: null, documents_verified_by_name: null });
});
