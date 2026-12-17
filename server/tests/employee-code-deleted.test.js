/** A new employee must not reuse the code of a deleted one (the unique index still holds it). */
const { prisma, cleanDatabase, createUser, createOrg, createOrgMembership } = require('./helpers');
const { nextEmployeeCode } = require('../src/lib/employeeCode');

afterAll(async () => { await prisma.$disconnect(); });

test('the next code skips past a soft-deleted employee', async () => {
  await cleanDatabase();
  const org = await createOrg({ name: 'Code Org', slug: 'code-org' });
  const first = await createUser({ role: 'employee', withOrg: false });
  const second = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(first.id, org.id, { role: 'employee', employee_code: 'E0001' });
  const gone = await createOrgMembership(second.id, org.id, { role: 'employee', employee_code: 'E0002' });
  expect(await nextEmployeeCode(prisma, org.id)).toBe('E0003');
  await prisma.orgMembership.update({ where: { id: gone.id }, data: { deleted_at: new Date() } });
  expect(await nextEmployeeCode(prisma, org.id)).toBe('E0003');
});
