// My details > Documents: an employee picks the kind of document (Aadhaar, PAN, Experience certificate ...) from the company's list, which an
// admin edits. It is the People > Documents list of employee documents, so a file filed under a kind counts as on file there.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => { await cleanDatabase(); });
afterAll(async () => { await prisma.$disconnect(); });

const api = (p) => `/api/v1${p}`;

async function seed() {
  const org = await createOrg();
  const adminUser = await createUser({ role: 'admin', name: 'Paras Admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const user = await createUser({ role: 'employee', name: 'Ria Rao' });
  const membership = await createOrgMembership(user.id, org.id, { role: 'employee' });
  return { org, admin: (await loginAs(adminUser)).access_token, adminUser, ria: (await loginAs(user)).access_token, membership };
}

describe('employee document types', () => {
  test('every employee sees the company list; only the admin changes it; a new kind shows up at once', async () => {
    const c = await seed();
    const types = async (token) => (await authed(request(app).get(api('/documents/types')), token)).body.data.map((t) => t.name);
    expect(await types(c.ria)).toEqual(['Offer / appointment letter', 'ID proof', 'Address proof']);

    // an employee cannot change the list
    expect((await authed(request(app).post(api('/document-centre/requirements')), c.ria).send({ kind: 'employee', name: 'PAN' })).status).toBe(403);
    for (const name of ['Aadhaar', 'PAN', 'Experience certificate']) {
      expect((await authed(request(app).post(api('/document-centre/requirements')), c.admin).send({ kind: 'employee', name })).status).toBe(201);
    }
    expect(await types(c.ria)).toEqual(['Offer / appointment letter', 'ID proof', 'Address proof', 'Aadhaar', 'PAN', 'Experience certificate']);

    // rename and remove
    const list = (await authed(request(app).get(api('/document-centre/requirements')), c.admin)).body.data;
    const pan = list.find((r) => r.kind === 'employee' && r.name === 'PAN');
    expect((await authed(request(app).patch(api(`/document-centre/requirements/${pan.id}`)), c.admin).send({ name: 'PAN card' })).status).toBe(200);
    const aadhaar = list.find((r) => r.kind === 'employee' && r.name === 'Aadhaar');
    expect((await authed(request(app).delete(api(`/document-centre/requirements/${aadhaar.id}`)), c.admin)).status).toBe(200);
    expect(await types(c.ria)).toEqual(['Offer / appointment letter', 'ID proof', 'Address proof', 'PAN card', 'Experience certificate']);
    // the other kinds (clients, vendors) never leak into the employee list
    expect(await types(c.ria)).not.toContain('Agreement');
  });

  test('a file filed under a kind is saved with it and counts as on file in People > Documents', async () => {
    const c = await seed();
    await authed(request(app).post(api('/document-centre/requirements')), c.admin).send({ kind: 'employee', name: 'Aadhaar' });
    const up = await authed(request(app).post(api('/documents')), c.ria)
      .field('entity_type', 'org_membership').field('entity_id', c.membership.id).field('label', 'Aadhaar').field('doc_type', 'Aadhaar')
      .attach('file', Buffer.from('%PDF-1.4 test'), 'aadhaar.pdf');
    expect(up.status).toBe(201);
    expect(up.body.data).toMatchObject({ label: 'Aadhaar', doc_type: 'Aadhaar' });

    const overview = (await authed(request(app).get(api('/document-centre/overview')).query({ kind: 'employee' }), c.admin)).body.data;
    const row = overview.rows.find((r) => r.name === 'Ria Rao');
    expect(row.items.find((i) => i.name === 'Aadhaar').state).toBe('uploaded');
    expect(row.items.find((i) => i.name === 'ID proof').state).toBe('missing');
  });
});
