jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');
const service = require('../src/modules/escalations/escalations.service');
const { addMinutes } = require('../src/modules/escalations/clock');

// Escalations: urgent items with a priority, an owner, time limits and one mail thread.

const P = '/api/v1/escalations';
let org; let other; let admin; let ann; let bob; let boss;

const mkUser = async (o, role = 'employee') => {
  const u = await createUser({ role, withOrg: false });
  const m = await createOrgMembership(u.id, o.id, { role });
  const { access_token: token } = await loginAs(u);
  return { u, m, token };
};

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE escalation_attachments, escalation_events, escalations, escalation_settings, email_outbox RESTART IDENTITY CASCADE');
  org = await createOrg({ name: 'Delphic Global', slug: 'delphic' });
  other = await createOrg({ name: 'Other Co', slug: 'other', org_group_id: org.org_group_id, is_master_workspace: false });
  admin = await mkUser(org, 'admin');
  ann = await mkUser(org);
  bob = await mkUser(org);
  boss = await mkUser(org);
  await prisma.orgMembership.update({ where: { id: ann.m.id }, data: { manager_id: boss.m.id } });
});
afterAll(async () => { await prisma.$disconnect(); });

const post = (url, t, body) => authed(request(app).post(`${P}${url}`), t).send(body || {});
const get = (url, t) => authed(request(app).get(`${P}${url}`), t);
const raise = (t, over = {}) => post('/', t, { title: 'Production login failing', description: 'Nobody can sign in', priority: 'P1', category: 'Server / app down', ...over });
const actOn = (id, t, body) => post(`/${id}/actions`, t, body);
const mails = () => prisma.emailOutbox.findMany({ where: { kind: 'escalation' }, orderBy: { created_at: 'asc' } });
const setTeam = () => authed(request(app).put(`${P}/settings`), admin.token).send({ it_team: [bob.m.id] });

test('working hours: a limit that runs past the evening continues on the next working day', () => {
  // Friday 18 Dec 2026 17:30 IST + 120 working minutes = Monday 21 Dec 10:30 IST
  expect(addMinutes(new Date('2026-12-18T12:00:00Z'), 120, true).toISOString()).toBe('2026-12-21T05:00:00.000Z');
  expect(addMinutes(new Date('2026-12-18T12:00:00Z'), 120, false).toISOString()).toBe('2026-12-18T14:00:00.000Z');
});

test('on for Delphic Global, off elsewhere until an admin switches it on', async () => {
  const o = await mkUser(other, 'admin');
  expect((await get('/', admin.token)).status).toBe(200);
  expect((await get('/', o.token)).status).toBe(403);
  expect((await authed(request(app).put(`${P}/settings`), o.token).send({ enabled: true })).status).toBe(200);
  expect((await get('/', o.token)).status).toBe(200);
  expect((await authed(request(app).put(`${P}/settings`), ann.token).send({ enabled: false })).status).toBe(403);
});

test('raising a P1 mails the IT team, admins and the manager in one message, with the raiser in CC', async () => {
  await setTeam();
  const res = await raise(ann.token);
  expect(res.status).toBe(201);
  expect(res.body.data).toMatchObject({ code: 'ESC-0001', priority: 'P1', status: 'open', owner_id: null });
  const [mail, ...rest] = await mails();
  expect(rest).toHaveLength(0);
  expect(mail.subject).toBe('[P1][ESC-0001] Production login failing');
  for (const u of [admin, bob, boss]) expect(mail.to_email).toContain(u.u.email);
  expect(mail.cc_email).toContain(ann.u.email);
  expect(await prisma.notification.count({ where: { type: 'escalation_raised', user_id: bob.u.id } })).toBe(1);
});

test('I am on it, resolve needs a root cause for P1, then close and reopen', async () => {
  await setTeam();
  const id = (await raise(ann.token)).body.data.id;
  const taken = await actOn(id, bob.token, { action: 'acknowledge' });
  expect(taken.body.data).toMatchObject({ status: 'acknowledged', owner_id: bob.u.id });
  // the owner is set: someone else cannot move it on
  expect((await actOn(id, ann.token, { action: 'resolve', note: 'x' })).status).toBe(403);
  expect((await actOn(id, bob.token, { action: 'resolve', note: 'Restarted' })).status).toBe(422);
  const done = await actOn(id, bob.token, { action: 'resolve', note: 'Restarted', root_cause: 'Disk full', prevention: 'Disk alert' });
  expect(done.body.data).toMatchObject({ status: 'resolved', root_cause: 'Disk full' });
  expect((await actOn(id, ann.token, { action: 'close' })).body.data.status).toBe('closed');
  expect((await actOn(id, ann.token, { action: 'reopen', note: 'Again failing' })).body.data).toMatchObject({ status: 'open', escalation_level: 0 });
  const subjects = new Set((await mails()).map((m) => m.subject));
  expect([...subjects]).toEqual(['[P1][ESC-0001] Production login failing']);
});

test('nobody answers: it moves up step by step, then the resolve time is flagged once', async () => {
  await setTeam();
  const id = (await raise(ann.token)).body.data.id;
  const e = await prisma.escalation.findUnique({ where: { id } });
  const at = (min) => new Date(e.created_at.getTime() + min * 60000);
  expect(await service.tick(at(10))).toMatchObject({ escalated: 0 });
  expect(await service.tick(at(16))).toMatchObject({ escalated: 1 });
  expect(await service.tick(at(17))).toMatchObject({ escalated: 0 });
  expect(await service.tick(at(31))).toMatchObject({ escalated: 1 });
  expect(await service.tick(at(46))).toMatchObject({ escalated: 1 });
  expect(await service.tick(at(90))).toMatchObject({ escalated: 0, overdue: 0 });
  expect(await service.tick(at(241))).toMatchObject({ overdue: 1 });
  expect(await service.tick(at(242))).toMatchObject({ overdue: 0 });
  expect((await get(`/${id}`, ann.token)).body.data.events.filter((v) => v.action === 'escalated')).toHaveLength(3);
});

test('a P1 with an owner but no update for an hour asks the owner', async () => {
  await setTeam();
  const id = (await raise(ann.token)).body.data.id;
  await actOn(id, bob.token, { action: 'acknowledge' });
  expect(await service.tick(new Date(Date.now() + 61 * 60000))).toMatchObject({ reminded: 1 });
  const last = (await mails()).pop();
  expect(last.to_email).toBe(bob.u.email);
});

test('extra people and everyone can be added; a person of another company cannot', async () => {
  const o = await mkUser(other);
  const id = (await raise(ann.token, { priority: 'P4', extra_user_ids: [bob.u.id, o.u.id] })).body.data.id;
  const first = (await mails())[0];
  expect(first.to_email).toContain(bob.u.email);
  expect(first.to_email).not.toContain(o.u.email);
  const added = await actOn(id, ann.token, { action: 'add_people', user_ids: [boss.u.id] });
  expect(added.body.data.people.map((p) => p.user_id)).toContain(boss.u.id);
  await raise(ann.token, { priority: 'P3', notify_everyone: true });
  const all = (await mails()).pop();
  for (const u of [admin, bob, boss]) expect(all.to_email).toContain(u.u.email);
});

test('a project link must exist; a bad category is refused; a file can be attached and downloaded', async () => {
  expect((await raise(ann.token, { link_type: 'project', link_id: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
  expect((await raise(ann.token, { category: 'Nonsense' })).status).toBe(422);
  const id = (await raise(ann.token)).body.data.id;
  const up = await authed(request(app).post(`${P}/${id}/attachments`), ann.token).attach('file', Buffer.from('log line'), 'error.log');
  expect(up.status).toBe(201);
  const file = up.body.data.attachments[0];
  expect(file.name).toBe('error.log');
  expect((await get(`/attachments/${file.id}`, bob.token)).status).toBe(200);
});

test('delete: the raiser while nobody has taken it, an admin at any time; a deleted one is gone everywhere', async () => {
  await setTeam();
  const remove = (id, t) => authed(request(app).delete(`${P}/${id}`), t);
  const mine = (await raise(ann.token)).body.data.id;
  expect((await remove(mine, bob.token)).status).toBe(403);
  expect((await remove(mine, ann.token)).status).toBe(200);
  expect((await get('/', ann.token)).body.data).toHaveLength(0);
  expect((await get(`/${mine}`, ann.token)).status).toBe(404);
  expect((await mails()).pop().body_text).toContain('No action is needed');
  const taken = (await raise(ann.token)).body.data.id;
  await actOn(taken, bob.token, { action: 'acknowledge' });
  expect((await remove(taken, ann.token)).status).toBe(403);
  expect((await remove(taken, admin.token)).status).toBe(200);
  expect(await service.tick(new Date(Date.now() + 600 * 60000))).toMatchObject({ escalated: 0, overdue: 0, reminded: 0 });
});
