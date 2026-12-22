/**
 * People > Letters > "Sign & send": HR sends an issued letter to the signatory in one click; when the signatory signs, the letter is made
 * with their saved signature (and the company stamp), emailed to the person's company email and saved in their documents. When the
 * sender is the signatory, it is signed and sent at once.
 */
const fs = require('fs');
const path = require('path');
const { PDFDocument: PdfLib } = require('pdf-lib');
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

jest.setTimeout(120000);
// a 1x1 PNG as the saved signature and the stamp
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let hr; let hrToken; let director; let directorToken; let org; let employee; let letter;
const L = '/api/v1/letters';
const DC = '/api/v1/document-centre';

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE letters, letter_templates, letter_counters');
  hr = await createUser({ role: 'admin', name: 'Diksha HR' });
  ({ access_token: hrToken } = await loginAs(hr));
  org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: hr.id } })).org_id } });
  director = await createUser({ role: 'admin', name: 'Paras Director', withOrg: false });
  await createOrgMembership(director.id, org.id, { role: 'admin' });
  ({ access_token: directorToken } = await loginAs(director));
  const emp = await createUser({ role: 'employee', name: 'Deepak Jain', withOrg: false });
  employee = await createOrgMembership(emp.id, org.id, { role: 'employee', employee_code: 'E-7', joined_at: new Date('2026-12-01T00:00:00Z') });
  employee.email = emp.email;
  // the director saves a signature; HR (an admin) uploads the company stamp
  expect((await authed(request(app).put(`${DC}/signatures/me`), directorToken).send({ image: PNG })).status).toBe(200);
  expect((await authed(request(app).put(`${DC}/stamp`), hrToken).send({ image: PNG })).status).toBe(200);
  const tpl = (await authed(request(app).post(`${L}/templates`), hrToken).send({ name: 'Appointment letter', kind: 'appointment', audience: 'employee', serial_prefix: 'APPO', subject: 'Appointment', body: 'Dear {{employee_name}},\n\nWelcome to {{company_name}}.', signatory_name: 'Paras Director', signatory_title: 'Director' })).body.data;
  letter = (await authed(request(app).post(L), hrToken).send({ template_id: tpl.id, recipient: { type: 'employee', org_membership_id: employee.id } })).body.data;
  expect(letter.id).toBeTruthy();
});
afterAll(async () => { await prisma.$disconnect(); });

test('the dialog starts from the employee\'s company email, the named signatory and the stamp', async () => {
  const res = await authed(request(app).get(`${L}/${letter.id}/send`), hrToken);
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ to: [employee.email], cc: [hr.email], default_signer_id: director.id, has_stamp: true, request: null });
  expect(res.body.data.signers.map((s) => s.name)).toEqual(['Paras Director']);
});

test('HR sends it; the director signs with one click; it is emailed to the employee with the signed PDF and saved on file', async () => {
  await prisma.documentRequirement.create({ data: { org_id: org.id, kind: 'employee', name: 'Offer / appointment letter' } });
  const sent = await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: director.id, to: [employee.email], cc: [hr.email], subject: 'Your appointment letter', message: 'Welcome aboard.', stamp: true });
  expect(sent.status).toBe(200);
  expect(sent.body.data.status).toBe('waiting');
  // nothing has gone to the employee yet; the director is asked to sign
  expect(await prisma.emailOutbox.count({ where: { kind: 'letter_signed' } })).toBe(0);
  expect(await prisma.emailOutbox.count({ where: { kind: 'document_signing', to_email: director.email } })).toBe(1);
  const listed = (await authed(request(app).get(L), hrToken)).body.data.find((l) => l.id === letter.id);
  expect(listed.waiting_signature).toMatchObject({ signer: 'Paras Director' });
  // a second send while it waits is refused
  expect((await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: director.id, to: [employee.email], subject: 'x' })).status).toBe(409);

  // the director sees it to sign; HR cannot sign it
  const toSign = (await authed(request(app).get(`${DC}/sign-requests`), directorToken).query({ scope: 'to_sign', status: 'pending' })).body.data;
  expect(toSign).toHaveLength(1);
  expect(toSign[0]).toMatchObject({ letter_id: letter.id, send_to: [employee.email] });
  expect((await authed(request(app).post(`${DC}/sign-requests/${toSign[0].id}/sign-and-send`), hrToken)).status).toBe(403);

  const signed = await authed(request(app).post(`${DC}/sign-requests/${toSign[0].id}/sign-and-send`), directorToken);
  expect(signed.status).toBe(200);
  expect(signed.body.data).toMatchObject({ status: 'sent', sent_to: [employee.email] });

  const mail = await prisma.emailOutbox.findFirst({ where: { kind: 'letter_signed' } });
  expect(mail).toMatchObject({ to_email: employee.email, cc_email: hr.email, subject: 'Your appointment letter' });
  expect(mail.body_text).toContain('Dear Deepak Jain,');
  expect(mail.body_text).toContain('Welcome aboard.');
  expect(mail.attachment_name).toMatch(/\.pdf$/);
  const pdf = fs.readFileSync(mail.attachment_path);
  expect(pdf.slice(0, 5).toString()).toBe('%PDF-');
  const doc = await PdfLib.load(pdf);
  expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  // saved on the employee's file, the letter shows it was sent, HR is told, and it is audited
  const onFile = await prisma.document.findFirst({ where: { entity_type: 'org_membership', entity_id: employee.id } });
  expect(onFile.label).toMatch(/Appointment letter .* \(signed\)/);
  expect(onFile.doc_type).toBe('Offer / appointment letter'); // counts as that document being on file in People > Documents
  const after = (await authed(request(app).get(L), hrToken)).body.data.find((l) => l.id === letter.id);
  expect(after).toMatchObject({ sent_to: employee.email, waiting_signature: null });
  expect(after.sent_at).toBeTruthy();
  expect(await prisma.emailOutbox.count({ where: { kind: 'document_signing', to_email: hr.email } })).toBe(1);
  expect(await prisma.auditLog.count({ where: { action: 'letter_signed_and_sent', entity_id: letter.id } })).toBe(1);
  expect(path.basename(mail.attachment_path)).toMatch(/-signed\.pdf$/);
});

test('when the sender is the signatory it is signed and sent at once; a cancelled letter and a bad email are refused', async () => {
  const bad = await authed(request(app).post(`${L}/${letter.id}/send`), directorToken).send({ signer_user_id: director.id, to: ['not-an-email'], subject: 'x' });
  expect(bad.status).toBe(422);
  const now = await authed(request(app).post(`${L}/${letter.id}/send`), directorToken).send({ signer_user_id: director.id, to: [employee.email], subject: 'Appointment letter' });
  expect(now.status).toBe(200);
  expect(now.body.data.status).toBe('sent');
  expect(await prisma.emailOutbox.count({ where: { kind: 'letter_signed' } })).toBe(1);
  expect(await prisma.emailOutbox.count({ where: { kind: 'document_signing', to_email: director.email } })).toBe(0); // no "please sign" to oneself

  await authed(request(app).post(`${L}/${letter.id}/cancel`), hrToken).send({ reason: 'Wrong CTC' });
  expect((await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: director.id, to: [employee.email], subject: 'x' })).status).toBe(409);
});

test('someone without a saved signature cannot be chosen as the signatory', async () => {
  const res = await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: hr.id, to: [employee.email], subject: 'x' });
  expect(res.status).toBe(422);
  expect(res.body.message).toMatch(/signature/);
});

test('the named signatory is the only choice: HR with their own saved signature cannot send it under it', async () => {
  expect((await authed(request(app).put(`${DC}/signatures/me`), hrToken).send({ image: PNG })).status).toBe(200);
  const opened = (await authed(request(app).get(`${L}/${letter.id}/send`), hrToken)).body.data;
  expect(opened.signers.map((s) => s.name)).toEqual(['Paras Director']);
  expect(opened).toMatchObject({ named_signatory: 'Paras Director', default_signer_id: director.id, recipient_sign_default: true });
  const res = await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: hr.id, to: [employee.email], subject: 'x' });
  expect(res.status).toBe(422);
  expect(res.body.message).toMatch(/only Paras Director can sign/);
  expect(await prisma.emailOutbox.count({ where: { kind: 'letter_signed' } })).toBe(0);
});

test('in order: HR sends, the director signs, the person signs through the private link, and it shows as signed by both', async () => {
  const P = '/api/v1/public/letter-sign';
  const row = async () => (await authed(request(app).get(L), hrToken)).body.data.find((l) => l.id === letter.id);
  const linkIn = (text) => /letter-sign\/([A-Za-z0-9_-]+)/.exec(text)?.[1];
  await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: director.id, to: [employee.email], cc: [hr.email], subject: 'Appointment', recipient_sign: true });
  expect(await prisma.emailOutbox.count({ where: { kind: 'letter_signed' } })).toBe(0); // nothing to the person before the director signs
  const toSign = (await authed(request(app).get(`${DC}/sign-requests`), directorToken).query({ scope: 'to_sign', status: 'pending' })).body.data;
  expect((await authed(request(app).post(`${DC}/sign-requests/${toSign[0].id}/sign-and-send`), directorToken)).status).toBe(200);

  const toPerson = await prisma.emailOutbox.findFirst({ where: { kind: 'letter_signed', to_email: employee.email } });
  const token = linkIn(toPerson.body_text);
  expect(token).toBeTruthy();
  expect(toPerson.cc_email).toBeFalsy();
  const copy = await prisma.emailOutbox.findFirst({ where: { kind: 'letter_signed', to_email: hr.email } });
  expect(linkIn(copy.body_text)).toBeUndefined(); // the CC never gets the person's link
  expect((await row()).recipient_signature).toMatchObject({ state: 'waiting' });

  // a new link replaces the old one
  expect((await authed(request(app).post(`${L}/${letter.id}/resend-sign-link`), hrToken)).status).toBe(200);
  expect((await request(app).get(`${P}/${token}`)).status).toBe(404);
  const mails = await prisma.emailOutbox.findMany({ where: { kind: 'letter_signed', to_email: employee.email }, orderBy: { created_at: 'desc' } });
  const fresh = linkIn(mails[0].body_text);

  const view = await request(app).get(`${P}/${fresh}`); // no login
  expect(view.status).toBe(200);
  expect(view.body.data).toMatchObject({ recipient_name: 'Deepak Jain', company_signed_by: 'Paras Director', signed_at: null });
  expect((await request(app).get(`${P}/${fresh}/pdf`)).status).toBe(200);
  expect((await request(app).post(`${P}/${fresh}`).send({ name: 'Deepak Jain', signature: PNG, agree: false })).status).toBe(422);
  expect((await request(app).post(`${P}/${fresh}`).send({ name: 'Deepak Jain', signature: PNG, agree: true })).status).toBe(200);
  expect((await request(app).post(`${P}/${fresh}`).send({ name: 'Deepak Jain', signature: PNG, agree: true })).status).toBe(409);

  expect((await row()).recipient_signature).toMatchObject({ state: 'signed', name: 'Deepak Jain' });
  const onFile = await prisma.document.findMany({ where: { entity_type: 'org_membership', entity_id: employee.id } });
  expect(onFile).toHaveLength(1);
  expect(onFile[0].label).toMatch(/signed by both parties/);
  const told = await prisma.emailOutbox.findMany({ where: { subject: { startsWith: 'Signed by both parties' } } });
  expect(told.map((m) => m.to_email).sort()).toEqual([director.email, hr.email].sort());
  expect((await authed(request(app).get(`${L}/${letter.id}/pdf`), hrToken)).status).toBe(200);
  expect((await authed(request(app).post(`${L}/${letter.id}/send`), hrToken).send({ signer_user_id: director.id, to: [employee.email], subject: 'x' })).status).toBe(409);
});

test('the link of a cancelled letter stops working, and a made-up link gives nothing', async () => {
  const P = '/api/v1/public/letter-sign';
  await authed(request(app).post(`${L}/${letter.id}/send`), directorToken).send({ signer_user_id: director.id, to: [employee.email], subject: 'Appointment', recipient_sign: true });
  const mail = await prisma.emailOutbox.findFirst({ where: { kind: 'letter_signed' } });
  const token = /letter-sign\/([A-Za-z0-9_-]+)/.exec(mail.body_text)[1];
  await authed(request(app).post(`${L}/${letter.id}/cancel`), hrToken).send({ reason: 'Wrong CTC' });
  expect((await request(app).post(`${P}/${token}`).send({ name: 'Deepak Jain', signature: PNG, agree: true })).status).toBe(410);
  expect((await request(app).get(`${P}/not-a-real-token`)).status).toBe(404);
});

test('the mailer deletes only its own copy; the signed letter can be sent again to a corrected address without a new signature', async () => {
  const { processQueue } = require('../src/lib/email/outbox');
  const sentMail = [];
  const transport = { sendMail: async (m) => { sentMail.push(m); } };
  const send = await authed(request(app).post(`${L}/${letter.id}/send`), directorToken).send({ signer_user_id: director.id, to: ['wrong@example.com'], subject: 'Appointment letter', recipient_sign: false });
  expect(send.body.data.status).toBe('sent');
  const row = await prisma.signatureRequest.findFirst({ where: { letter_id: letter.id } });
  await prisma.emailOutbox.deleteMany({ where: { kind: { not: 'letter_signed' } } });
  expect(await processQueue({ transport })).toMatchObject({ sent: 1, failed: 0 });
  expect(fs.existsSync(row.signed_path)).toBe(true); // still there after the mail went out

  const again = await authed(request(app).post(`${L}/${letter.id}/resend-sign-link`), hrToken).send({ to: [employee.email], cc: [hr.email] });
  expect(again.status).toBe(200);
  expect(again.body.data).toMatchObject({ sent_to: [employee.email], recipient_sign: false });
  expect(await processQueue({ transport })).toMatchObject({ sent: 1, failed: 0 });
  expect(sentMail[1]).toMatchObject({ to: employee.email, cc: hr.email });
  expect(sentMail[1].attachments[0].content.slice(0, 5).toString()).toBe('%PDF-');
  expect((await prisma.letter.findUnique({ where: { id: letter.id } })).sent_to).toBe(employee.email);
  expect(await prisma.signatureRequest.count({ where: { letter_id: letter.id } })).toBe(1); // no second signing

  // a copy an earlier mail removed from the server is read from the employee's file
  fs.unlinkSync(row.signed_path);
  expect((await authed(request(app).get(`${DC}/sign-requests/${row.id}/signed`), hrToken)).status).toBe(200);
  expect((await authed(request(app).post(`${L}/${letter.id}/resend-sign-link`), hrToken).send({ to: [employee.email] })).status).toBe(200);
  expect((await authed(request(app).post(`${L}/${letter.id}/resend-sign-link`), hrToken).send({ to: ['not-an-email'] })).status).toBe(422);
});
