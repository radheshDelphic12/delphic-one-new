// Team Feedback: a colleague gives feedback about another colleague; only the viewers an admin names (and the admins who manage it) read it.
const { prisma, request, app, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE team_feedback, team_feedback_viewer');
});
afterAll(async () => {
  await prisma.$disconnect();
});

const F = '/api/v1/team-feedback';
const get = (path, token) => authed(request(app).get(`${F}${path}`), token);
const post = (path, token, body) => authed(request(app).post(`${F}${path}`), token).send(body);
const put = (path, token, body) => authed(request(app).put(`${F}${path}`), token).send(body);
const del = (path, token) => authed(request(app).delete(`${F}${path}`), token);

async function seed() {
  const org = await createOrg();
  const adminUser = await createUser({ role: 'admin', name: 'Paras Admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const person = async (name) => {
    const user = await createUser({ role: 'recruiter', name });
    const membership = await createOrgMembership(user.id, org.id, { role: 'recruiter' });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  return { org, admin: (await loginAs(adminUser)).access_token, anna: await person('Anna Member'), bob: await person('Bob Reviewer'), cara: await person('Cara Colleague') };
}
const give = (from, about, over = {}) => post('/', from.token, { about_membership_id: about.membership.id, kind: 'concern', rating: 2, message: 'Misses the daily stand-up and replies late on the shared tasks.', ...over });

describe('team feedback', () => {
  test('anyone gives feedback about a colleague; only the named viewers and the admin read it; the person it is about never does', async () => {
    const ctx = await seed();
    expect((await give(ctx.anna, ctx.cara)).status).toBe(201);
    expect((await give(ctx.bob, ctx.cara, { kind: 'appreciation', rating: 5, message: 'Always helps the team ship on time.' })).status).toBe(201);

    // nobody is named yet: members cannot read, the admin can
    expect((await get('/', ctx.anna.token)).status).toBe(403);
    expect((await get('/', ctx.cara.token)).status).toBe(403);
    expect((await get('/', ctx.admin)).status).toBe(200);

    // only the admin names the viewers
    expect((await put('/viewers', ctx.anna.token, { membership_ids: [ctx.bob.membership.id] })).status).toBe(403);
    expect((await put('/viewers', ctx.admin, { membership_ids: ['3d0d7a3e-9d3b-4b53-8f6c-0a9c7c3b1a11'] })).status).toBe(422);
    expect((await put('/viewers', ctx.admin, { membership_ids: [ctx.bob.membership.id] })).status).toBe(200);
    const named = await get('/viewers', ctx.admin);
    expect(named.body.data.members.map((m) => m.name)).toEqual(['Bob Reviewer']);
    expect((await get('/viewers', ctx.bob.token)).status).toBe(403);

    // the named viewer reads everything, with a per-person summary
    const all = await get('/', ctx.bob.token);
    expect(all.status).toBe(200);
    expect(all.body.data.items).toHaveLength(2);
    expect(all.body.data.items.map((i) => i.from).sort()).toEqual(['Anna Member', 'Bob Reviewer']);
    expect(all.body.data.summary[0]).toMatchObject({ name: 'Cara Colleague', total: 2, concern: 1, appreciation: 1, avg_rating: 3.5 });

    // not on the list: still no access, and the person it is about never sees it
    expect((await get('/', ctx.anna.token)).status).toBe(403);
    expect((await get('/', ctx.cara.token)).status).toBe(403);

    // filters
    expect((await get(`/?about=${ctx.cara.membership.id}&kind=concern`, ctx.bob.token)).body.data.items).toHaveLength(1);
    expect((await get(`/?from=${ctx.anna.membership.id}`, ctx.bob.token)).body.data.items).toHaveLength(1);
    expect((await get(`/?about=${ctx.anna.membership.id}`, ctx.bob.token)).body.data.items).toHaveLength(0);
  });

  test('a giver sees only their own feedback; no feedback about yourself; the form is checked; only a manager deletes', async () => {
    const ctx = await seed();
    expect((await give(ctx.anna, ctx.anna)).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { kind: 'gossip' })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { rating: 9 })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { message: 'short' })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { about_membership_id: '3d0d7a3e-9d3b-4b53-8f6c-0a9c7c3b1a11' })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { rating: undefined })).status).toBe(201);
    // "Other" needs the giver's own label
    expect((await give(ctx.anna, ctx.cara, { kind: 'other' })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { kind: 'other', kind_other: ' ' })).status).toBe(422);
    expect((await give(ctx.anna, ctx.cara, { kind: 'other', kind_other: 'Time keeping' })).status).toBe(201);
    expect((await give(ctx.anna, ctx.cara, { kind: 'concern', kind_other: 'ignored' })).status).toBe(201); // a label only counts with Other

    const mine = await get('/mine', ctx.anna.token);
    expect(mine.body.data).toHaveLength(3);
    expect(mine.body.data.find((r) => r.kind === 'other')).toMatchObject({ about: 'Cara Colleague', kind_other: 'Time keeping' });
    expect(mine.body.data.filter((r) => r.kind === 'concern').every((r) => r.kind_other === null)).toBe(true);
    expect((await get('/mine', ctx.bob.token)).body.data).toEqual([]);

    const meta = await get('/meta', ctx.anna.token);
    expect(meta.body.data).toMatchObject({ can_read: false, can_manage: false });
    expect(meta.body.data.people.map((p) => p.name)).not.toContain('Anna Member'); // not offered yourself
    expect((await get('/meta', ctx.admin)).body.data).toMatchObject({ can_read: true, can_manage: true });

    await put('/viewers', ctx.admin, { membership_ids: [ctx.bob.membership.id] });
    const all = await get('/', ctx.bob.token);
    expect(all.body.data.summary[0]).toMatchObject({ total: 3, other: 1, concern: 2 });
    expect(all.body.data.items.find((i) => i.kind === 'other').kind_other).toBe('Time keeping');
    const id = mine.body.data[0].id;
    expect((await del(`/${id}`, ctx.bob.token)).status).toBe(403); // reading is not managing
    expect((await del(`/${id}`, ctx.admin)).status).toBe(200);
    expect((await del(`/${id}`, ctx.admin)).status).toBe(404);
    expect((await get('/', ctx.bob.token)).body.data.items).toHaveLength(2);
  });
});
