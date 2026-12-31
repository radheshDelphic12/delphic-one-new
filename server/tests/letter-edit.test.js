/**
 * People > Letters > Edit: a mistake is corrected on the letter itself (same serial number), so HR does not delete and make it again.
 * A letter somebody has signed or received can no longer be changed.
 */
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

const L = '/api/v1/letters';
let token;
let org;
let letter;
let template;
let employee;

const get = (path) => authed(request(app).get(`${L}${path}`), token);
const post = (path, body) => authed(request(app).post(`${L}${path}`), token).send(body);
const patch = (path, body) => authed(request(app).patch(`${L}${path}`), token).send(body);

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE letters, letter_templates, letter_counters');
  const admin = await createUser({ role: 'admin' });
  ({ access_token: token } = await loginAs(admin));
  org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id } });
  const person = await createUser({ role: 'employee', name: 'Shukla Hardi', withOrg: false });
  employee = await createOrgMembership(person.id, org.id, { role: 'employee', joined_at: new Date('2026-12-01T00:00:00Z') });
  template = (await post('/templates', { name: 'Offer letter', kind: 'offer', serial_prefix: 'OFR', subject: 'Offer', body: 'Dear {{employee_name}},\n\nYour stipend is Rs. {{stipend}} from {{joining_date}}.' })).body.data;
  letter = (await post('', { template_id: template.id, recipient: { type: 'employee', org_membership_id: employee.id }, fields: { stipend: '1500' }, joining_date: '2027-01-05' })).body.data;
});
afterAll(async () => { await prisma.$disconnect(); });

test('the form comes back filled, and saving corrects the same letter', async () => {
  const form = (await get(`/${letter.id}/edit`)).body.data;
  expect(form.input).toMatchObject({ template_id: template.id, fields: { stipend: '1500' }, joining_date: '2027-01-05' });
  expect(form.own_wording).toBe(false);

  const res = await patch(`/${letter.id}`, { ...form.input, fields: { stipend: '15000' } });
  expect(res.status).toBe(200);
  expect(res.body.data.serial_number).toBe(letter.serial_number);
  expect(res.body.data.body).toContain('Rs. 15000 from 5 January 2027');
  expect(await prisma.letter.count({ where: { org_id: org.id } })).toBe(1);
  const log = await prisma.auditLog.findFirst({ where: { action: 'letter_edit', entity_id: letter.id } });
  expect(log.snapshot.body).toContain('Rs. 1500 ');
});

test('the wording can be corrected by hand and is remembered, and a switched off template can still be corrected', async () => {
  await authed(request(app).patch(`${L}/templates/${template.id}`), token).send({ active: false });
  const form = (await get(`/${letter.id}/edit`)).body.data;
  const res = await patch(`/${letter.id}`, { ...form.input, body: 'Dear Hardi,\n\nCorrected wording.' });
  expect(res.status).toBe(200);
  expect(res.body.data.body).toBe('Dear Hardi,\n\nCorrected wording.');
  expect((await get(`/${letter.id}/edit`)).body.data.own_wording).toBe(true);
  expect((await patch(`/${letter.id}`, { ...form.input, body: 'Dear {{employee_name}}' })).status).toBe(422);
  expect((await patch(`/${letter.id}`, { ...form.input, body: '   ' })).status).toBe(422);
});

test('the heading can be changed by hand together with the text', async () => {
  const form = (await get(`/${letter.id}/edit`)).body.data;
  expect(form.subject).toBe('Offer');
  const res = await patch(`/${letter.id}`, { ...form.input, body: 'Dear Hardi,\n\nSecond correction.', subject: 'Revised offer of employment' });
  expect(res.status).toBe(200);
  expect(res.body.data.subject).toBe('Revised offer of employment');
  expect((await patch(`/${letter.id}`, { ...form.input, body: 'Dear Hardi', subject: 'Offer for {{employee_name}}' })).status).toBe(422);
  expect((await get(`/${letter.id}/edit`)).body.data.subject).toBe('Revised offer of employment');
});

test('the person, template and serial are the letter\'s own whatever is sent', async () => {
  const other = await createUser({ role: 'employee', name: 'Somebody Else', withOrg: false });
  const m = await createOrgMembership(other.id, org.id, { role: 'employee' });
  const form = (await get(`/${letter.id}/edit`)).body.data;
  const res = await patch(`/${letter.id}`, { ...form.input, recipient: { type: 'employee', org_membership_id: m.id } });
  expect(res.body.data).toMatchObject({ recipient_name: 'Shukla Hardi', serial_number: letter.serial_number });
});

test('a sent or cancelled letter cannot be edited', async () => {
  const form = (await get(`/${letter.id}/edit`)).body.data;
  await prisma.letter.update({ where: { id: letter.id }, data: { sent_at: new Date() } });
  expect((await get(`/${letter.id}/edit`)).status).toBe(409);
  expect((await patch(`/${letter.id}`, form.input)).status).toBe(409);
  await prisma.letter.update({ where: { id: letter.id }, data: { sent_at: null } });
  await post(`/${letter.id}/cancel`, { reason: 'Not needed' });
  expect((await patch(`/${letter.id}`, form.input)).status).toBe(409);
});
