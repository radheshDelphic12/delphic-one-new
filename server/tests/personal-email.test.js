// Personal email: kept on the person, private to admins and the person, suggested from candidate profiles, and offered when a
// letter is sent.
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

jest.setTimeout(120000);
const O = '/api/v1/orgs';
const L = '/api/v1/letters';
let hr; let hrToken; let org; let emp; let empToken; let member; let other; let otherToken;

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE letters, letter_templates, letter_counters');
  hr = await createUser({ role: 'admin', name: 'Diksha HR' });
  ({ access_token: hrToken } = await loginAs(hr));
  org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: hr.id } })).org_id } });
  const person = async (name) => {
    const user = await createUser({ role: 'employee', name, withOrg: false });
    const membership = await createOrgMembership(user.id, org.id, { role: 'employee' });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  ({ user: emp, membership: member, token: empToken } = await person('Ashish Rabari'));
  ({ user: other, token: otherToken } = await person('Sam Other'));
});
afterAll(async () => { await prisma.$disconnect(); });

const details = (token) => authed(request(app).get(`${O}/memberships/${member.id}/details`), token);
const save = (token, personalEmail) => authed(request(app).put(`${O}/memberships/${member.id}/details`), token).send({ personal_email: personalEmail });
const suggest = (token) => authed(request(app).get(`${O}/personal-email-suggestions`), token);
const profile = (data) => prisma.profile.create({ data: { total_experience_years: 1, source: 'direct', added_by: hr.id, org_id: org.id, ...data } });

test('HR or the person saves it; a colleague cannot read it', async () => {
  expect((await save(hrToken, 'Ashish@Example.com')).body.data.personal_email).toBe('ashish@example.com');
  expect((await details(empToken)).body.data.personal_email).toBe('ashish@example.com');
  expect((await details(otherToken)).status).toBe(403);
  expect((await save(empToken, 'not-an-email')).status).toBe(422);
  expect((await save(empToken, '')).body.data.personal_email).toBeNull();
  expect(other.id).toBeTruthy();
});

test('profiles give suggestions by phone or name, to admins only, and nothing once it is saved', async () => {
  await prisma.user.update({ where: { id: emp.id }, data: { phone: '+91 98765 43210' } });
  await profile({ name: 'A. Rabari', email: 'by-phone@example.com', phone: '9876543210' });
  await profile({ name: 'ashish  rabari', email: 'by-name@example.com', phone: '1111111111' });
  await profile({ name: 'Someone Else', email: 'no@example.com', phone: '2222222222' });
  const found = (await suggest(hrToken)).body.data.find((r) => r.org_membership_id === member.id);
  expect(found.suggestions).toEqual([{ email: 'by-phone@example.com', match: 'phone' }, { email: 'by-name@example.com', match: 'name' }]);
  expect((await suggest(otherToken)).status).toBe(403);
  await save(hrToken, 'by-phone@example.com');
  expect((await suggest(hrToken)).body.data.some((r) => r.org_membership_id === member.id)).toBe(false);
});

test('an offer letter starts on the personal email, another letter on the company one, and no team list is copied', async () => {
  await save(hrToken, 'ashish@example.com');
  await prisma.org.update({ where: { id: org.id }, data: { email_team_cc: ['team@delphic.test'] } });
  const issue = async (kind) => {
    const tpl = (await authed(request(app).post(`${L}/templates`), hrToken).send({ name: `${kind} letter`, kind, audience: 'employee', serial_prefix: kind.slice(0, 4).toUpperCase(), subject: kind, body: 'Dear {{employee_name}},' })).body.data;
    const letter = (await authed(request(app).post(L), hrToken).send({ template_id: tpl.id, recipient: { type: 'employee', org_membership_id: member.id } })).body.data;
    return (await authed(request(app).get(`${L}/${letter.id}/send`), hrToken)).body.data;
  };
  const offer = await issue('offer');
  expect(offer.to).toEqual(['ashish@example.com']);
  expect(offer.emails).toMatchObject({ company: emp.email, personal: 'ashish@example.com', prefer: 'personal' });
  expect((await issue('appraisal')).to).toEqual([emp.email]);

  const { enqueue } = require('../src/lib/email/outbox');
  const mail = await enqueue(prisma, { orgId: org.id, kind: 'letter_signed', to: { email: 'ashish@example.com' }, subject: 's', text: 't' });
  expect(mail.cc_email).toBeFalsy();
});

test('a candidate can be picked from Profiles when a letter is written', async () => {
  await profile({ name: 'New Joiner', email: 'joiner@example.com' });
  const found = (await authed(request(app).get(`${L}/recipients?type=candidate&q=joiner`), hrToken)).body.data;
  expect(found).toMatchObject([{ type: 'candidate', name: 'New Joiner', email: 'joiner@example.com' }]);
});
