const { app, prisma, request, cleanDatabase, createOrg, createUser, createOrgMembership, loginAs, } = require('./helpers');

const BASE = '/api/v1/employee-emails';

describe('employee onboarding & exit emails', () => {
  let org;
  let hr;
  let staff;
  let leaver;

  beforeAll(async () => {
    await cleanDatabase();
    org = await createOrg({ name: 'Delphic Test' });
    hr = await createUser({ role: 'admin', withOrg: false });
    await createOrgMembership(hr.id, org.id, { role: 'admin' });
    staff = await createUser({ role: 'bda', withOrg: false });
    await createOrgMembership(staff.id, org.id, { role: 'bda' });
    const gone = await createUser({ role: 'bda', withOrg: false });
    leaver = await createOrgMembership(gone.id, org.id, { role: 'bda' });
    await prisma.orgMembership.update({ where: { id: leaver.id }, data: { employment_status: 'notice_period', notice_start_date: new Date('2027-01-01'), notice_end_date: new Date('2027-01-31') } });
  });

  afterAll(async () => { await prisma.$disconnect(); });

  const tokens = new Map();
  const as = async (user) => {
    if (!tokens.has(user.id)) tokens.set(user.id, (await loginAs(user)).access_token);
    return { Authorization: `Bearer ${tokens.get(user.id)}` };
  };

  test('only HR can see or send', async () => {
    await request(app).get(`${BASE}/people`).set(await as(staff)).expect(403);
    await request(app).post(`${BASE}/draft`).set(await as(staff)).send({ org_membership_id: leaver.id, kind: 'fnf' }).expect(403);
  });

  test('draft fills the details and nothing is sent until send', async () => {
    const list = await request(app).get(`${BASE}/people`).set(await as(hr)).expect(200);
    const row = list.body.data.find((p) => p.org_membership_id === leaver.id);
    expect(row.stage).toBe('exit');
    expect(row.last_working_day).toBe('2027-01-31');
    expect(row.fnf_date).toBe('2027-03-17'); // LWD + 45 days

    const draft = await request(app).post(`${BASE}/draft`).set(await as(hr)).send({ org_membership_id: leaver.id, kind: 'offboarding' }).expect(200);
    expect(draft.body.data.body).toContain('31 Jan 2027');
    expect(draft.body.data.body).toContain('17 Mar 2027');
    expect(draft.body.data.missing).toEqual([]);
    expect(await prisma.emailOutbox.count()).toBe(0);

    const preview = await request(app).post(`${BASE}/preview`).set(await as(hr)).send({ subject: draft.body.data.subject, body: draft.body.data.body }).expect(200);
    expect(preview.body.data.html).toContain('31 Jan 2027');

    await request(app).post(`${BASE}/send`).set(await as(hr)).send({ org_membership_id: leaver.id, kind: 'offboarding', to_email: 'personal@example.com', subject: draft.body.data.subject, body: draft.body.data.body, fnf_date: draft.body.data.fnf_date }).expect(200);
    const mail = await prisma.emailOutbox.findMany();
    expect(mail).toHaveLength(1);
    expect(mail[0].to_email).toBe('personal@example.com');
    const after = await request(app).get(`${BASE}/people`).set(await as(hr)).expect(200);
    expect(after.body.data.find((p) => p.org_membership_id === leaver.id).sent.offboarding.status).toBe('queued');
  });

  test('templates are editable, unknown and unfilled placeholders are refused', async () => {
    await request(app).put(`${BASE}/templates/fnf`).set(await as(hr)).send({ subject: 'FnF for {{employee_name}}', body: 'Your settlement is on {{fnf_date}}, {{nickname}}.' }).expect(422);
    await request(app).put(`${BASE}/templates/fnf`).set(await as(hr)).send({ subject: 'FnF for {{employee_name}}', body: 'Your settlement is on {{fnf_date}}.' }).expect(200);
    await request(app).put(`${BASE}/settings`).set(await as(hr)).send({ fnf_days_after_lwd: 30 }).expect(200);
    const draft = await request(app).post(`${BASE}/draft`).set(await as(hr)).send({ org_membership_id: leaver.id, kind: 'fnf', fnf_date: '2027-02-20' }).expect(200);
    expect(draft.body.data.body).toBe('Your settlement is on 20 Feb 2027.');
    await request(app).post(`${BASE}/send`).set(await as(hr)).send({ org_membership_id: leaver.id, kind: 'fnf', to_email: 'a@example.com', subject: 'Hello {{manager_name}}', body: 'Some text for the mail.' }).expect(422);
    await request(app).delete(`${BASE}/templates/fnf`).set(await as(hr)).expect(200);
    const set = await request(app).get(`${BASE}/templates`).set(await as(hr)).expect(200);
    expect(set.body.data.items.every((t) => t.is_default)).toBe(true);
  });

  test('exit emails need someone who is leaving', async () => {
    const member = await prisma.orgMembership.findFirst({ where: { person_id: staff.id, org_id: org.id } });
    await request(app).post(`${BASE}/draft`).set(await as(hr)).send({ org_membership_id: member.id, kind: 'offboarding' }).expect(422);
    await request(app).post(`${BASE}/draft`).set(await as(hr)).send({ org_membership_id: member.id, kind: 'onboarding' }).expect(200);
  });
});
