const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

jest.setTimeout(120000);

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE asset_tickets, assets');
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: 'delphic' });
  const admin = await createUser({ role: 'admin', name: 'Asha Admin' });
  await createOrgMembership(admin.id, org.id, { role: 'admin' });
  const emp = await createUser({ role: 'employee', name: 'Vipul Sharma' });
  const member = await createOrgMembership(emp.id, org.id, { role: 'employee' });
  const other = await createUser({ role: 'employee', name: 'Other Person' });
  const otherMember = await createOrgMembership(other.id, org.id, { role: 'employee' });
  const laptop = await prisma.asset.create({ data: { org_id: org.id, asset_type: 'Mac Book', serial_number: 'C02X', org_membership_id: member.id } });
  const othersLaptop = await prisma.asset.create({ data: { org_id: org.id, asset_type: 'Dell', org_membership_id: otherMember.id } });
  return {
    org, admin, emp, member, laptop, othersLaptop,
    adminToken: (await loginAs(admin)).access_token,
    empToken: (await loginAs(emp)).access_token,
    otherToken: (await loginAs(other)).access_token,
  };
}

describe('Asset tickets', () => {
  test('an employee raises a problem and a new-asset ticket; the admin works them and the employee is told', async () => {
    const s = await seed();

    const mine = await authed(request(app).get('/api/v1/asset-tickets/mine'), s.empToken);
    expect(mine.status).toBe(200);
    expect(mine.body.data.assets.map((a) => a.id)).toEqual([s.laptop.id]);
    expect(mine.body.data.can_manage).toBe(false);

    // a problem needs one of the person's own assets
    const noAsset = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'problem', title: 'Screen flickers' });
    expect(noAsset.status).toBe(422);
    const notMine = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'problem', asset_id: s.othersLaptop.id, title: 'Screen flickers' });
    expect(notMine.status).toBe(422);
    const noType = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'new_asset', title: 'Need a monitor' });
    expect(noType.status).toBe(422);

    const p = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'problem', asset_id: s.laptop.id, title: 'Screen flickers', priority: 'high' });
    expect(p.status).toBe(201);
    expect(p.body.data).toMatchObject({ code: 'AT-1', kind: 'problem', status: 'open', asset_type: 'Mac Book', asset: 'Mac Book · C02X', priority: 'high', for: { name: 'Vipul Sharma' } });
    const n = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'new_asset', asset_type: 'Monitor', title: 'Need a second monitor' });
    expect(n.status).toBe(201);
    expect(n.body.data.code).toBe('AT-2');

    // the admin is told about new tickets
    const told = await prisma.notification.findMany({ where: { user_id: s.admin.id, type: 'asset_ticket_raised' } });
    expect(told).toHaveLength(2);

    // employees cannot see the whole list or work a ticket
    expect((await authed(request(app).get('/api/v1/asset-tickets'), s.empToken)).status).toBe(403);
    expect((await authed(request(app).patch(`/api/v1/asset-tickets/${p.body.data.id}`), s.empToken).send({ status: 'resolved' })).status).toBe(403);

    const list = await authed(request(app).get('/api/v1/asset-tickets'), s.adminToken);
    expect(list.status).toBe(200);
    expect(list.body.data.tickets).toHaveLength(2);
    expect(list.body.data.counts).toEqual({ open: 2 });

    // rejecting needs a reason
    expect((await authed(request(app).patch(`/api/v1/asset-tickets/${n.body.data.id}`), s.adminToken).send({ status: 'rejected' })).status).toBe(422);
    const rej = await authed(request(app).patch(`/api/v1/asset-tickets/${n.body.data.id}`), s.adminToken).send({ status: 'rejected', resolution_note: 'No budget this quarter' });
    expect(rej.status).toBe(200);
    expect(rej.body.data).toMatchObject({ status: 'rejected', resolution_note: 'No budget this quarter', handled_by: 'Asha Admin' });
    expect(rej.body.data.resolved_at).toBeTruthy();

    const prog = await authed(request(app).patch(`/api/v1/asset-tickets/${p.body.data.id}`), s.adminToken).send({ status: 'in_progress' });
    expect(prog.body.data.status).toBe('in_progress');
    const updates = await prisma.notification.findMany({ where: { user_id: s.emp.id, type: 'asset_ticket_updated' } });
    expect(updates).toHaveLength(2);

    // active = open + in progress
    const active = await authed(request(app).get('/api/v1/asset-tickets'), s.adminToken);
    expect(active.body.data.tickets.map((t) => t.code)).toEqual(['AT-1']);
  });

  test('only the raiser withdraws, and only while open', async () => {
    const s = await seed();
    const t = await authed(request(app).post('/api/v1/asset-tickets'), s.empToken).send({ kind: 'new_asset', asset_type: 'Headset', title: 'Need a headset' });
    expect((await authed(request(app).post(`/api/v1/asset-tickets/${t.body.data.id}/cancel`), s.otherToken)).status).toBe(403);
    const c = await authed(request(app).post(`/api/v1/asset-tickets/${t.body.data.id}/cancel`), s.empToken);
    expect(c.status).toBe(200);
    expect(c.body.data.status).toBe('cancelled');
    expect((await authed(request(app).post(`/api/v1/asset-tickets/${t.body.data.id}/cancel`), s.empToken)).status).toBe(409);
    expect((await authed(request(app).patch(`/api/v1/asset-tickets/${t.body.data.id}`), s.adminToken).send({ status: 'resolved' })).status).toBe(409);
  });
});
