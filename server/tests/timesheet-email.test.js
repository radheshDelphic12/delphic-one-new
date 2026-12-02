// Project Timesheets > Email to client: one person's project timesheet (the same Excel as the download) goes to the client's contacts
// in ONE email (To + CC in one thread); only those who manage timesheets may send it; every send is logged and listed.
const fs = require('fs');
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, createActiveClientAccount, authed } = require('./helpers');
const outbox = require('../src/lib/email/outbox');

beforeEach(async () => { await cleanDatabase(); }, 120000);
afterAll(async () => { await prisma.$disconnect(); });

async function seed() {
  const org = await createOrg();
  const dept = await prisma.department.create({ data: { org_id: org.id, name: 'IT' } });
  const mk = async (name, role, department) => {
    const user = await createUser({ role });
    await prisma.user.update({ where: { id: user.id }, data: { name, ...(department ? { department_id: department.id } : {}) } });
    const membership = await createOrgMembership(user.id, org.id, { role, joined_at: new Date('2026-06-01T00:00:00.000Z') });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  const dev = await mk('Dev One', 'recruiter', dept);
  const admin = await mk('Admin Boss', 'admin', null);
  const proj = await createActiveClientAccount(admin.user.id);
  await prisma.account.update({ where: { id: proj.id }, data: { org_id: org.id, project_name: 'Proj A', client_name: 'Client A', poc_name: 'Cora Client', poc_email: 'cora@client.test', additional_contacts: [{ name: 'Finn Finance', email: 'finn@client.test' }] } });
  await prisma.timesheetEntry.create({ data: { org_id: org.id, org_membership_id: dev.membership.id, account_id: proj.id, date: new Date('2026-07-01T00:00:00.000Z'), hours: 8, notes: 'Built login', status: 'approved' } });
  return { dev, admin, proj };
}

const url = (s, extra = '') => `/api/v1/timesheets/project-timesheet/email?month=7&year=2026&statuses=approved&project_id=${s.proj.id}&org_membership_id=${s.dev.membership.id}${extra}`;

test('preview: the client contacts, our side in CC, the text and the file; a month with nothing logged is refused', async () => {
  const s = await seed();
  const res = await authed(request(app).get(url(s)), s.admin.token);
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ employee: 'Dev One', project: 'Proj A', period: 'July 2026', logged_days: 1, file_name: 'Timesheet_Proj_A_Jul_2026_Dev_One.xlsx', subject: 'Timesheet: Dev One - Proj A - July 2026' });
  expect(res.body.data.contacts.map((c) => c.email)).toEqual(['cora@client.test', 'finn@client.test']);
  expect(res.body.data.cc_suggestions[0]).toMatchObject({ email: s.admin.user.email, role: 'You' });
  expect(res.body.data.body_text).toContain('Dear Cora Client,');
  const empty = await authed(request(app).get(url(s).replace('month=7', 'month=8')), s.admin.token);
  expect(empty.status).toBe(404);
});

test('send: ONE mail to everyone with the CC list and the Excel attached; logged; history shows it', async () => {
  const s = await seed();
  const res = await authed(request(app).post(url(s)), s.admin.token).send({ to: ['cora@client.test', 'finn@client.test'], cc: [s.admin.user.email, 'CORA@client.test'] });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ queued: 1, to: ['cora@client.test', 'finn@client.test'], cc: [s.admin.user.email] });
  const rows = await prisma.emailOutbox.findMany({ where: { kind: 'timesheet_email' } });
  expect(rows).toHaveLength(1);
  expect(rows[0].to_email).toBe('cora@client.test, finn@client.test');
  expect(rows[0].attachment_name).toBe('Timesheet_Proj_A_Jul_2026_Dev_One.xlsx');
  expect(rows[0].body_text).toContain('Dear Cora Client and Finn Finance,');
  expect(fs.existsSync(rows[0].attachment_path)).toBe(true);
  const sent = [];
  await outbox.processQueue({ transport: { sendMail: async (m) => { sent.push(m); } } });
  expect(sent).toHaveLength(1);
  expect(sent[0].attachments[0].filename).toBe('Timesheet_Proj_A_Jul_2026_Dev_One.xlsx');
  expect(fs.existsSync(rows[0].attachment_path)).toBe(false);
  const log = await prisma.auditLog.findFirst({ where: { action: 'timesheet_emailed', entity_id: s.proj.id } });
  expect(log.snapshot).toMatchObject({ month: 7, year: 2026, org_membership_id: s.dev.membership.id, to: ['cora@client.test', 'finn@client.test'] });
  const history = (await authed(request(app).get(url(s)), s.admin.token)).body.data.history;
  expect(history).toEqual([expect.objectContaining({ by: 'Admin Boss', delivery: 'sent' })]);
});

test('refused: the employee themself, "all projects", a bad address; nothing is queued', async () => {
  const s = await seed();
  expect((await authed(request(app).get(url(s)), s.dev.token)).status).toBe(403);
  expect((await authed(request(app).post(url(s)), s.dev.token).send({ to: ['cora@client.test'] })).status).toBe(403);
  expect((await authed(request(app).get(url(s).replace(s.proj.id, 'all')), s.admin.token)).status).toBe(422);
  expect((await authed(request(app).post(url(s)), s.admin.token).send({ to: ['nope'] })).status).toBe(422);
  expect(await prisma.emailOutbox.count({ where: { kind: 'timesheet_email' } })).toBe(0);
});
