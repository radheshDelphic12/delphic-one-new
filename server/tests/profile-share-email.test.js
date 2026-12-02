// Share profile on email (Pipeline > a submission): the resume is validated first; the profile + resume go to the client's contacts.
const fs = require('fs');
const path = require('path');
const { app, prisma, request, cleanDatabase, createUser, loginAs, createRequirement, createActiveClientAccount, createProfile, authed } = require('./helpers');
const outbox = require('../src/lib/email/outbox');
const env = require('../src/config/env');

let sales; let recruiter; let other; let admin; let salesToken; let recruiterToken; let otherToken; let adminToken;
let account; let profile; let submissionId;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

const get = (token = recruiterToken) => authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email`), token);
const post = (body, token = recruiterToken) => authed(request(app).post(`/api/v1/submissions/${submissionId}/share-email`), token).send(body);

// a stored document on the profile, as the Files panel creates it
async function addDocument({ name, label = 'Resume', content = PDF, onDisk = true, type = 'application/pdf' }) {
  fs.mkdirSync(env.uploadDir, { recursive: true });
  const stored = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(name)}`;
  if (onDisk) fs.writeFileSync(path.join(env.uploadDir, stored), content);
  return prisma.document.create({ data: { entity_type: 'profile', entity_id: profile.id, label, file_url: `/uploads/${stored}`, file_type: type, file_size_bytes: content.length, uploaded_by: recruiter.id } });
}

beforeEach(async () => {
  await cleanDatabase();
  sales = await createUser({ role: 'sales', name: 'Sana Sales' });
  recruiter = await createUser({ role: 'recruiter', name: 'Riya Recruiter' });
  other = await createUser({ role: 'recruiter', name: 'Other Recruiter' });
  admin = await createUser({ role: 'admin', name: 'Admin' });
  ({ access_token: salesToken } = await loginAs(sales));
  ({ access_token: recruiterToken } = await loginAs(recruiter));
  ({ access_token: otherToken } = await loginAs(other));
  ({ access_token: adminToken } = await loginAs(admin));
  account = await createActiveClientAccount(sales.id);
  await prisma.account.update({
    where: { id: account.id },
    data: { poc_name: 'Priya Client', poc_email: 'priya@client.test', additional_contacts: [{ name: 'Hari HR', email: 'hari@client.test' }, { name: 'Bad Row', email: 'not-an-email' }, { name: 'Dup', email: 'PRIYA@client.test' }] },
  });
  const requirement = await createRequirement(salesToken, account.id, { title: 'Java Developer' });
  const seats = await authed(request(app).get(`/api/v1/requirements/${requirement.id}/seats`), salesToken);
  profile = await createProfile(recruiterToken, { name: 'Anita Candidate', total_experience_years: 6, relevant_experience_years: 4, primary_skills: ['Java', 'Spring'], current_designation: 'Developer', current_company: 'Acme', current_ctc: 900000, expected_ctc: 1200000, notice_period_days: 30 });
  const sub = await authed(request(app).post('/api/v1/submissions'), recruiterToken).send({ requirement_seat_id: seats.body.data[0].id, profile_id: profile.id, proposed_rate: 150000, proposed_rate_currency: 'INR' });
  submissionId = sub.body.data.id;
}, 120000);
afterAll(async () => { await prisma.$disconnect(); });

describe('Share profile on email', () => {
  test('without a resume the preview says so and the send is refused (nothing is queued, nothing logged)', async () => {
    const preview = await get();
    expect(preview.status).toBe(200);
    expect(preview.body.data.resume.ok).toBe(false);
    expect(preview.body.data.resume.issues[0]).toMatch(/No resume is uploaded/);
    const res = await post({ to: ['priya@client.test'] });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/No resume is uploaded/);
    expect(await prisma.emailOutbox.count({ where: { kind: 'profile_shared' } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'profile_shared_email' } })).toBe(0);
  });

  test('resume checks: a picture, an empty file, a file missing from the disk and one over the limit are all refused', async () => {
    await addDocument({ name: 'photo.png', type: 'image/png' });
    expect((await get()).body.data.resume.issues.join(' ')).toMatch(/must be a PDF or Word file/);
    await prisma.document.deleteMany({});
    await addDocument({ name: 'empty.pdf', content: Buffer.alloc(0) });
    expect((await get()).body.data.resume.issues.join(' ')).toMatch(/empty/);
    await prisma.document.deleteMany({});
    await addDocument({ name: 'gone.pdf', onDisk: false });
    expect((await get()).body.data.resume.issues.join(' ')).toMatch(/missing on the server/);
    await prisma.document.deleteMany({});
    await addDocument({ name: 'huge.pdf', content: Buffer.alloc(3 * 1024 * 1024 + 1, 1) });
    expect((await get()).body.data.resume.issues.join(' ')).toMatch(/most that can be emailed/);
    expect((await post({ to: ['priya@client.test'] })).status).toBe(422);
    expect(await prisma.emailOutbox.count({ where: { kind: 'profile_shared' } })).toBe(0);
  });

  test('a good resume: the preview lists the client\'s contacts and the exact text; the text never carries pay, rates or margin', async () => {
    await addDocument({ name: 'cv.pdf' });
    const res = await get();
    expect(res.body.data.resume).toMatchObject({ ok: true, issues: [], name: 'Anita Candidate - Resume.pdf' });
    // the main contact, then the extra one; the invalid address and the repeat are left out
    expect(res.body.data.contacts.map((c) => c.email)).toEqual(['priya@client.test', 'hari@client.test']);
    expect(res.body.data.subject).toBe('Profile: Anita Candidate - Java Developer');
    const text = res.body.data.body_text;
    expect(text).toContain('Dear Priya Client,');
    expect(text).toContain('Experience: 6 years in total, 4 relevant');
    expect(text).toContain('Key skills: Java, Spring');
    expect(text).toContain('Notice period: 30 days');
    expect(text).not.toMatch(/CTC|900000|1200000|150000|rate|margin/i);
    expect(await prisma.emailOutbox.count({ where: { kind: 'profile_shared' } })).toBe(0); // a preview sends nothing
  });

  test('our own people are suggested for CC: the sender, the account owner (sales here) and the recruiter, once each', async () => {
    const res = await get();
    expect(res.body.data.cc_suggestions).toEqual([
      { email: recruiter.email, name: 'Riya Recruiter', role: 'You' },
      { email: sales.email, name: 'Sana Sales', role: 'Account owner' },
    ]);
  });

  test('sending queues ONE mail to everyone (one thread) with the CC list on it and the resume attached as a copy; logged, history shows delivery', async () => {
    const doc = await addDocument({ name: 'cv.pdf' });
    const original = path.join(env.uploadDir, path.basename(doc.file_url));
    const res = await post({ to: ['priya@client.test', 'hari@client.test'], cc: ['new.person@elsewhere.test', sales.email, 'PRIYA@client.test'], message: 'Strong fit for your Java opening.', cc_me: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ queued: 1, to: ['priya@client.test', 'hari@client.test'] });
    // someone already in To is not repeated in CC; the sender joins CC (cc_me)
    expect(res.body.data.cc).toEqual(['new.person@elsewhere.test', sales.email, recruiter.email]);
    const rows = await prisma.emailOutbox.findMany({ where: { kind: 'profile_shared' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].to_email).toBe('priya@client.test, hari@client.test');
    expect(rows[0].cc_email).toBe(`new.person@elsewhere.test, ${sales.email}, ${recruiter.email}`);
    expect(rows[0].attachment_name).toBe('Anita Candidate - Resume.pdf');
    expect(rows[0].body_text).toContain('Dear Priya Client and Hari HR,');
    expect(rows[0].body_text).toContain('Strong fit for your Java opening.');
    expect(rows[0].attachment_path).not.toBe(original);
    const sentMail = [];
    await outbox.processQueue({ transport: { sendMail: async (m) => { sentMail.push(m); } } });
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0].to).toBe('priya@client.test, hari@client.test');
    expect(sentMail[0].cc).toBe(`new.person@elsewhere.test, ${sales.email}, ${recruiter.email}`);
    expect(sentMail[0].attachments[0]).toMatchObject({ filename: 'Anita Candidate - Resume.pdf', contentType: 'application/pdf' });
    expect(Buffer.compare(sentMail[0].attachments[0].content, PDF)).toBe(0);
    // the outbox deletes its own copy; the candidate's real resume stays on the profile
    expect(fs.existsSync(original)).toBe(true);
    expect(fs.existsSync(rows[0].attachment_path)).toBe(false);
    const log = await prisma.auditLog.findFirst({ where: { action: 'profile_shared_email', entity_id: submissionId } });
    expect(log.snapshot).toMatchObject({ to: ['priya@client.test', 'hari@client.test'], cc: ['new.person@elsewhere.test', sales.email, recruiter.email] });
    const history = (await get()).body.data.history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ by: 'Riya Recruiter', delivery: 'sent' });
  });

  test('the attachment can be previewed before mailing: the same file the mail would carry, only for those who may share it', async () => {
    const none = await authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email/attachment`), recruiterToken);
    expect(none.status).toBe(422);
    await addDocument({ name: 'cv.pdf' });
    const res = await authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email/attachment`), recruiterToken).buffer(true).parse((r, cb) => { const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/^inline; filename="Anita Candidate - Resume.pdf"/);
    expect(Buffer.compare(res.body, PDF)).toBe(0);
    expect((await authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email/attachment`), otherToken)).status).toBe(403);
    // a document that is not a client CV of this submission is not served
    const stranger = await prisma.document.findFirst({ where: { entity_type: 'profile' } });
    expect((await authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email/attachment?document_id=${stranger.id}`), recruiterToken)).status).toBe(404);
    expect(await prisma.emailOutbox.count({ where: { kind: 'profile_shared' } })).toBe(0); // looking sends nothing
  });

  test('bad or missing recipients are refused; so is someone who does not own the submission', async () => {
    await addDocument({ name: 'cv.pdf' });
    expect((await post({ to: ['nobody'] })).status).toBe(422);
    expect((await post({ to: [] })).status).toBe(422);
    expect((await post({ to: ['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test', 'e@x.test', 'f@x.test', 'g@x.test'] })).status).toBe(422);
    expect((await get(otherToken)).status).toBe(403);
    expect((await post({ to: ['priya@client.test'] }, otherToken)).status).toBe(403);
    expect(await prisma.emailOutbox.count({ where: { kind: 'profile_shared' } })).toBe(0);
    // an admin may share too
    expect((await post({ to: ['priya@client.test'] }, adminToken)).status).toBe(200);
  });
});
