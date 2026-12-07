jest.setTimeout(120000);

const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

const base = '/api/v1/super-dashboard/group/notebook';
let group;
let aToken;
let bToken;
let adminToken;

async function superAdmin(org) {
  const su = await createUser({ role: 'admin', withOrg: false });
  await prisma.user.update({ where: { id: su.id }, data: { is_group_superadmin: true } });
  await prisma.orgGroupMembership.create({ data: { user_id: su.id, org_group_id: group.id } });
  await createOrgMembership(su.id, org.id, { role: 'admin' });
  return (await loginAs(su)).access_token;
}

beforeEach(async () => {
  await cleanDatabase();
  const a = await createOrg({ name: 'Alpha Global' });
  group = { id: a.org_group_id };
  aToken = await superAdmin(a);
  bToken = await superAdmin(a);
  const admin = await createUser({ role: 'admin', withOrg: false });
  await createOrgMembership(admin.id, a.id, { role: 'admin' });
  adminToken = (await loginAs(admin)).access_token;
});
afterAll(async () => { await prisma.$disconnect(); });

const get = (path = '', t = aToken) => authed(request(app).get(`${base}${path}`), t);
const post = (body, t = aToken) => authed(request(app).post(base), t).send(body);
const patch = (id, body, t = aToken) => authed(request(app).patch(`${base}/${id}`), t).send(body);
const put = (path, body, t = aToken) => authed(request(app).put(`${base}${path}`), t).send(body);
const del = (id, t = aToken) => authed(request(app).delete(`${base}/${id}`), t);

describe('group notebook', () => {
  test('only a group super admin has a notebook', async () => {
    expect((await get('', adminToken)).status).toBe(403);
    expect((await post({ title: 'x' }, adminToken)).status).toBe(403);
    expect((await get()).status).toBe(200);
  });

  test('pages are added, edited, found and removed; an empty title becomes "Untitled page"', async () => {
    const first = await post({ title: '  Board notes ', body: '<p>Raise the <b>cash</b> limit</p>' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ title: 'Board notes', position: 0 });
    const second = await post({});
    expect(second.body.data).toMatchObject({ title: 'Untitled page', body: '', position: 1 });

    const list = (await get()).body.data;
    expect(list.pages.map((p) => p.title)).toEqual(['Board notes', 'Untitled page']);
    expect(list.pages[0].snippet).toBe('Raise the cash limit');
    expect(list.pages[0]).not.toHaveProperty('body'); // the list is light; one page carries its text

    expect((await get(`/${first.body.data.id}`)).body.data.body).toBe('<p>Raise the <b>cash</b> limit</p>');
    const saved = await patch(first.body.data.id, { title: 'Board notes - Dec', body: '<h2>Agenda</h2><ul><li>Debt</li></ul>' });
    expect(saved.status).toBe(200);
    expect(saved.body.data.title).toBe('Board notes - Dec');
    expect((await patch(second.body.data.id, { title: '' })).body.data.title).toBe('Untitled page');
    expect((await patch(first.body.data.id, {})).status).toBe(422);

    // search looks in titles and in the text of every page
    expect((await get('?q=debt')).body.data.pages.map((p) => p.id)).toEqual([first.body.data.id]);
    expect((await get('?q=untitled')).body.data.pages.map((p) => p.id)).toEqual([second.body.data.id]);
    expect((await get('?q=nothing-here')).body.data.pages).toEqual([]);
    expect((await get('?q=debt')).body.data.total).toBe(2);

    expect((await del(second.body.data.id)).status).toBe(200);
    expect((await get(`/${second.body.data.id}`)).status).toBe(404);
    expect((await get()).body.data.pages).toHaveLength(1);
  });

  test('anything unsafe is stripped from the text before it is stored', async () => {
    const page = await post({ title: 'x', body: '<p onclick="alert(1)">Hi</p><script>alert(2)</script><a href="javascript:alert(3)">bad</a><a href="https://delphic.in">ok</a>' });
    const body = (await get(`/${page.body.data.id}`)).body.data.body;
    expect(body).not.toMatch(/script|onclick|javascript:/i);
    expect(body).toContain('https://delphic.in');
  });

  test('a heavily styled paste (over the 100 kB default) saves; only the cleaned text counts against the page size', async () => {
    const styled = '<p style="font-family: Calibri; margin: 0cm; line-height: 107%; color: #000">Sales pipeline</p>'.repeat(2000); // ~200 kB sent
    const page = await post({ title: 'JD', body: styled });
    expect(page.status).toBe(201);
    expect(page.body.data.body).not.toMatch(/style=/);
    expect((await patch(page.body.data.id, { body: styled })).status).toBe(200);

    const tooLong = await patch(page.body.data.id, { body: `<p>${'a'.repeat(200001)}</p>` });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.message).toMatch(/too long/i);
  });

  test('the notebook is private:another super admin of the group sees and changes nothing of it', async () => {
    const mine = await post({ title: 'Mine', body: '<p>secret</p>' });
    expect((await get('', bToken)).body.data.pages).toEqual([]);
    expect((await get(`/${mine.body.data.id}`, bToken)).status).toBe(404);
    expect((await patch(mine.body.data.id, { title: 'Taken' }, bToken)).status).toBe(404);
    expect((await del(mine.body.data.id, bToken)).status).toBe(404);
    expect((await get(`/${mine.body.data.id}`)).body.data.title).toBe('Mine');
  });

  test('pages can be put in a new order', async () => {
    const ids = [];
    for (const t of ['One', 'Two', 'Three']) ids.push((await post({ title: t })).body.data.id);
    const res = await put('/order', { ids: [ids[2], ids[0]] }); // Two is not named: it follows
    expect(res.status).toBe(200);
    expect(res.body.data.pages.map((p) => p.title)).toEqual(['Three', 'One', 'Two']);
    expect((await get()).body.data.pages.map((p) => p.title)).toEqual(['Three', 'One', 'Two']);
    expect((await put('/order', { ids: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(404);
    expect((await put('/order', { ids: [] })).status).toBe(422);
    expect((await put('/order', { ids: [ids[0]] }, bToken)).status).toBe(404); // not b's pages
  });

  test('saving a page that was changed meanwhile (second tab) is refused, not overwritten', async () => {
    const page = (await post({ title: 'Plan', body: '<p>v1</p>' })).body.data;
    const tab1 = await patch(page.id, { body: '<p>v2</p>', base_updated_at: page.updated_at });
    expect(tab1.status).toBe(200);
    const tab2 = await patch(page.id, { body: '<p>other tab</p>', base_updated_at: page.updated_at });
    expect(tab2.status).toBe(409);
    expect(tab2.body.errors.page.body).toBe('<p>v2</p>');
    // reloading gives the new time and the save goes through
    expect((await patch(page.id, { body: '<p>v3</p>', base_updated_at: tab1.body.data.updated_at })).status).toBe(200);
    // without a base time (a quick edit of the title) the save is not blocked
    expect((await patch(page.id, { title: 'Plan 2' })).status).toBe(200);
  });
});
