// Client CV (Pipeline > a submission > "Create client CV"): off until an admin switches it on; the AI drafts a CV from the candidate's
// own resume, but the numbers are plain rules and nothing the resume does not back can go on the CV unless the recruiter confirms it.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const PDFDocument = require('pdfkit');
const { app, prisma, request, cleanDatabase, createUser, loginAs, createRequirement, createActiveClientAccount, createProfile, authed } = require('./helpers');
const aiClient = require('../src/modules/aiInterviews/aiClient');
const outbox = require('../src/lib/email/outbox');
const env = require('../src/config/env');
const { hasTerm, atsScore } = require('../src/modules/clientCv/cvAnalysis');
const { extractResumeText } = require('../src/modules/clientCv/resumeText');

let sales; let recruiter; let other; let admin; let salesToken; let recruiterToken; let otherToken; let adminToken;
let profile; let requirementId; let submissionId; let aiCalls;

const RESUME_LINES = [
  'Anita Candidate',
  'Senior Java Developer, 6 years of experience building payment services.',
  'Acme Payments - Senior Developer, 2021 to 2026: built Spring Boot microservices on AWS that process 2 million payments a day.',
  'Reduced API latency by 35 percent by tuning database queries and caching.',
  'Skills: Java, Spring Boot, AWS, PostgreSQL, JUnit.',
  'Education: B.Tech Computer Science, Pune University, 2018.',
];

// what the stub AI returns: a good CV, but it also claims Kubernetes, which the resume never mentions
const CV = {
  headline: 'Senior Java Developer | 6 years',
  summary: 'Senior Java developer with 6 years of experience building payment services on Spring Boot and AWS.',
  skills: [{ group: 'Backend', items: ['Java', 'Spring Boot', 'PostgreSQL'] }, { group: 'Cloud and DevOps', items: ['AWS', 'Kubernetes'] }, { group: 'Testing', items: ['JUnit'] }],
  experience: [{ title: 'Senior Developer', company: 'Acme Payments', period: '2021 - 2026', location: '', bullets: ['Built Spring Boot microservices on AWS that process 2 million payments a day.', 'Reduced API latency by 35 percent by tuning database queries and caching.'] }],
  projects: [],
  education: [{ degree: 'B.Tech Computer Science', institution: 'Pune University', year: '2018' }],
  certifications: [],
  achievements: [],
};
const AI_REPLY = { requirements: [{ term: 'AWS', kind: 'must', aliases: [] }, { term: 'Microservices', kind: 'nice', aliases: ['microservice'] }], cv: CV };

const call = (p, body, token = recruiterToken) => authed(request(app).post(`/api/v1/submissions/${submissionId}/client-cv/${p}`), token).send(body);

async function addResume() {
  const chunks = [];
  const doc = new PDFDocument();
  doc.on('data', (c) => chunks.push(c));
  RESUME_LINES.forEach((l) => doc.fontSize(11).text(l));
  doc.end();
  await new Promise((r) => doc.on('end', r));
  const content = Buffer.concat(chunks);
  fs.mkdirSync(env.uploadDir, { recursive: true });
  const stored = `${Date.now()}-${Math.round(Math.random() * 1e9)}.pdf`;
  fs.writeFileSync(path.join(env.uploadDir, stored), content);
  return prisma.document.create({ data: { entity_type: 'profile', entity_id: profile.id, label: 'Resume', file_url: `/uploads/${stored}`, file_type: 'application/pdf', file_size_bytes: content.length, uploaded_by: recruiter.id } });
}

beforeEach(async () => {
  await cleanDatabase();
  aiCalls = [];
  aiClient.setProvider(async (args) => { aiCalls.push(args); return { text: JSON.stringify(AI_REPLY), usage: { input: 10, output: 10 } }; });
  sales = await createUser({ role: 'sales', name: 'Sana Sales' });
  recruiter = await createUser({ role: 'recruiter', name: 'Riya Recruiter' });
  other = await createUser({ role: 'recruiter', name: 'Other Recruiter' });
  admin = await createUser({ role: 'admin', name: 'Admin' });
  ({ access_token: salesToken } = await loginAs(sales));
  ({ access_token: recruiterToken } = await loginAs(recruiter));
  ({ access_token: otherToken } = await loginAs(other));
  ({ access_token: adminToken } = await loginAs(admin));
  const account = await createActiveClientAccount(sales.id);
  const requirement = await createRequirement(salesToken, account.id, { title: 'Java Developer', primary_tech_stack: ['Java', 'Spring Boot'], secondary_tech_stack: ['Kubernetes'] });
  requirementId = requirement.id;
  const seats = await authed(request(app).get(`/api/v1/requirements/${requirement.id}/seats`), salesToken);
  profile = await createProfile(recruiterToken, { name: 'Anita Candidate', total_experience_years: 6, primary_skills: ['Java', 'Spring Boot'] });
  const sub = await authed(request(app).post('/api/v1/submissions'), recruiterToken).send({ requirement_seat_id: seats.body.data[0].id, profile_id: profile.id, proposed_rate: 150000, proposed_rate_currency: 'INR' });
  submissionId = sub.body.data.id;
}, 120000);
afterAll(async () => { aiClient.setProvider(null); await prisma.$disconnect(); });

const enable = () => authed(request(app).put('/api/v1/client-cv/settings'), adminToken).send({ is_enabled: true, default_target_percent: 80 });

describe('Client CV settings and access', () => {
  test('off by default; everyone reads the switch, only an admin changes it; nothing runs while it is off', async () => {
    const before = await authed(request(app).get('/api/v1/client-cv/settings'), recruiterToken);
    expect(before.body.data).toMatchObject({ is_enabled: false, default_target_percent: 80 });
    expect((await authed(request(app).put('/api/v1/client-cv/settings'), recruiterToken).send({ is_enabled: true })).status).toBe(403);
    await addResume();
    const off = await call('generate', { target_percent: 80 });
    expect(off.status).toBe(403);
    expect(off.body.message).toMatch(/switched off/);
    expect(aiCalls).toHaveLength(0);
    expect((await enable()).body.data.is_enabled).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'client_cv_settings' } })).toBe(1);
  });

  test('a recruiter who does not own the submission, and a candidate without a usable resume, are refused before the AI is asked', async () => {
    await enable();
    expect((await call('generate', { target_percent: 80 })).body.message).toMatch(/No resume is uploaded/);
    await addResume();
    expect((await call('generate', { target_percent: 80 }, otherToken)).status).toBe(403);
    expect(aiCalls).toHaveLength(0);
  });
});

describe('Client CV generation', () => {
  test('the match is worked out by rules on what the resume backs: an invented skill is a gap, flagged unverified, and not counted', async () => {
    await enable();
    await addResume();
    const res = await call('generate', { target_percent: 90 });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(aiCalls).toHaveLength(1);
    // the resume text (not a guess) went to the AI, with the job's fields
    expect(aiCalls[0].messages[0].content).toContain('Spring Boot microservices on AWS');
    expect(aiCalls[0].messages[0].content).toContain('"primary_skills":["Java","Spring Boot"]');
    const a = d.analysis;
    const byTerm = Object.fromEntries(a.requirements.map((r) => [r.term, r]));
    // Java, Spring Boot (job fields) and AWS (from the description): in the resume and on the CV. Kubernetes: on the CV only.
    expect(byTerm.Java).toMatchObject({ kind: 'must', in_resume: true, in_cv: true, counted: true });
    expect(byTerm['Spring Boot']).toMatchObject({ in_resume: true, counted: true });
    expect(byTerm.AWS).toMatchObject({ in_resume: true, counted: true });
    expect(byTerm.Kubernetes).toMatchObject({ kind: 'nice', in_resume: false, in_cv: true, counted: false });
    expect(byTerm.Microservices).toMatchObject({ in_resume: true, in_cv: true });
    // weights: must 2, nice 1 -> (2+2+2+1 of 2+2+2+1+1) = 7 of 8 = 88 %
    expect(a.match_percent).toBe(88);
    expect(a.target_percent).toBe(90);
    expect(a.reached).toBe(false);
    expect(a.gaps).toEqual([{ term: 'Kubernetes', kind: 'nice' }]);
    expect(a.unverified).toEqual(['Kubernetes']);
    expect(a.ats.score).toBeGreaterThan(50);
    expect(a.ats.breakdown.map((b) => b.label)).toEqual(['Keywords from the job', 'Standard sections', 'Strong bullets', 'Clean format', 'Length']);
    expect(d.cv.name).toBe('Anita Candidate'); // the name always comes from the profile
    expect(await prisma.document.count({ where: { entity_type: 'submission' } })).toBe(0); // nothing is saved until the CV is created
  });

  test('the AI being unavailable is a clear 503, nothing is made', async () => {
    await enable();
    await addResume();
    aiClient.setProvider(async () => { throw new aiClient.AiUnavailableError('no credits'); });
    const res = await call('generate', { target_percent: 80 });
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/not available right now/);
  });

  test('analyse recomputes the numbers for an edited CV and confirmed terms, with no AI and no file', async () => {
    await enable();
    await addResume();
    const gen = (await call('generate', { target_percent: 80 })).body.data;
    const edited = { ...gen.cv, skills: gen.cv.skills.map((g) => ({ ...g, items: g.items.filter((i) => i !== 'Kubernetes') })) };
    const reqs = gen.analysis.requirements.map((r) => ({ term: r.term, kind: r.kind }));
    const removed = (await call('analyse', { cv: edited, requirements: reqs, target_percent: 80 })).body.data.analysis;
    expect(removed.unverified).toEqual([]);
    // Kubernetes was never counted (the resume does not back it), so taking it off the CV leaves the match at 7 of 8 and clears the warning
    expect(removed.match_percent).toBe(88);
    expect(removed.gaps).toEqual([{ term: 'Kubernetes', kind: 'nice' }]);
    expect(aiCalls).toHaveLength(1); // no second AI call
    expect(await prisma.document.count({ where: { entity_type: 'submission' } })).toBe(0);
  });
});

describe('Creating the files', () => {
  test('a skill the resume does not back blocks the files until the recruiter confirms it; the confirmation counts and is audited', async () => {
    await enable();
    await addResume();
    const gen = (await call('generate', { target_percent: 80 })).body.data;
    const reqs = gen.analysis.requirements.map((r) => ({ term: r.term, kind: r.kind }));
    const blocked = await call('render', { cv: gen.cv, requirements: reqs, target_percent: 80 });
    expect(blocked.status).toBe(422);
    expect(blocked.body.message).toMatch(/Kubernetes/);
    expect(await prisma.document.count({ where: { entity_type: 'submission' } })).toBe(0);

    const made = await call('render', { cv: gen.cv, requirements: reqs, confirmed: ['Kubernetes'], target_percent: 80 });
    expect(made.status).toBe(200);
    const docs = made.body.data.documents;
    expect(docs.map((d) => d.ext)).toEqual(['pdf', 'docx']);
    expect(made.body.data.analysis).toMatchObject({ match_percent: 100, reached: true, unverified: [] });
    expect(docs[0].label).toBe('Client CV - 100% match (PDF)');
    const pdf = fs.readFileSync(path.join(env.uploadDir, path.basename(docs[0].url)));
    expect(pdf.slice(0, 4).toString()).toBe('%PDF');
    // a one-page CV is one page (the footer once added blank pages: pdfkit opens a page for text written in the bottom margin)
    expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length).toBe(1);
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(env.uploadDir, path.basename(docs[1].url))));
    const xml = await zip.file('word/document.xml').async('string');
    expect(xml).toContain('Anita Candidate');
    expect(xml).toContain('Acme Payments');
    expect(xml).not.toMatch(/@|\+91/); // no contact details on the CV
    const log = await prisma.auditLog.findFirst({ where: { action: 'client_cv_created', entity_id: submissionId } });
    expect(log.snapshot).toMatchObject({ match_percent: 100, target_percent: 80, confirmed_with_candidate: ['Kubernetes'] });
    expect(await prisma.document.count({ where: { entity_type: 'submission', label: { startsWith: 'Client CV' } } })).toBe(2);
  });

  test('CV editing: write it by hand with no AI, save it, then open the saved CV again and save an edited copy', async () => {
    await enable();
    await addResume();
    const fresh = await authed(request(app).get(`/api/v1/submissions/${submissionId}/client-cv/latest`), recruiterToken);
    expect(fresh.status).toBe(200);
    expect(fresh.body.data.saved).toBeNull();

    const start = await call('start', { target_percent: 80 });
    expect(start.status).toBe(200);
    expect(aiCalls).toHaveLength(0); // no AI
    expect(start.body.data).toMatchObject({ manual: true, cv: { name: 'Anita Candidate', skills: [{ group: 'Core skills', items: ['Java', 'Spring Boot'] }] } });
    expect(start.body.data.requirements.map((r) => r.term)).toEqual(['Java', 'Spring Boot', 'Kubernetes']);

    const cv = { ...start.body.data.cv, summary: 'Java developer for payments.', experience: [{ title: 'Senior Developer', company: 'Acme Payments', period: '2021 - 2026', bullets: ['Built Spring Boot microservices on AWS.'] }] };
    const reqs = start.body.data.requirements.map((r) => ({ term: r.term, kind: r.kind }));
    expect((await call('render', { cv, requirements: reqs, target_percent: 80 })).status).toBe(200);

    const again = (await authed(request(app).get(`/api/v1/submissions/${submissionId}/client-cv/latest`), recruiterToken)).body.data.saved;
    expect(again.cv.experience[0]).toMatchObject({ title: 'Senior Developer', company: 'Acme Payments' });
    expect(again.cv.summary).toBe('Java developer for payments.');
    expect(again.requirements.map((r) => r.term)).toEqual(['Java', 'Spring Boot', 'Kubernetes']);
    expect(again.target_percent).toBe(80);

    const edited = { ...again.cv, summary: 'Senior Java developer for payment services.' };
    expect((await call('render', { cv: edited, requirements: again.requirements, target_percent: 80 })).status).toBe(200);
    expect((await authed(request(app).get(`/api/v1/submissions/${submissionId}/client-cv/latest`), recruiterToken)).body.data.saved.cv.summary).toBe('Senior Java developer for payment services.');
    expect(await prisma.document.count({ where: { entity_type: 'submission', label: { startsWith: 'Client CV' } } })).toBe(4); // the old files stay
    // someone who does not own the submission cannot open it
    expect((await authed(request(app).get(`/api/v1/submissions/${submissionId}/client-cv/latest`), otherToken)).status).toBe(403);
  });

  test('a CV with no experience is refused', async () => {
    await enable();
    await addResume();
    const res = await call('render', { cv: { ...CV, experience: [] }, requirements: [{ term: 'Java', kind: 'must' }], target_percent: 80 });
    expect(res.status).toBe(422);
  });

  test('the Share profile dialog offers the client CVs, and one can be attached instead of the resume', async () => {
    await enable();
    await addResume();
    const gen = (await call('generate', { target_percent: 80 })).body.data;
    const made = await call('render', { cv: gen.cv, requirements: gen.analysis.requirements.map((r) => ({ term: r.term, kind: r.kind })), confirmed: ['Kubernetes'], target_percent: 80 });
    await prisma.account.updateMany({ where: {}, data: { poc_name: 'Priya Client', poc_email: 'priya@client.test' } });
    const preview = await authed(request(app).get(`/api/v1/submissions/${submissionId}/share-email`), recruiterToken);
    expect(preview.body.data.client_cvs.map((c) => c.label)).toEqual(expect.arrayContaining(['Client CV - 100% match (PDF)', 'Client CV - 100% match (DOCX)']));
    const pdfDoc = made.body.data.documents.find((d) => d.ext === 'pdf');
    const sent = await authed(request(app).post(`/api/v1/submissions/${submissionId}/share-email`), recruiterToken).send({ to: ['priya@client.test'], attach_document_id: pdfDoc.id });
    expect(sent.status).toBe(200);
    const row = await prisma.emailOutbox.findFirst({ where: { kind: 'profile_shared' } });
    expect(row.attachment_name).toBe('Anita Candidate - Profile.pdf');
    const mails = [];
    await outbox.processQueue({ transport: { sendMail: async (m) => { mails.push(m); } } });
    expect(mails[0].attachments[0].content.slice(0, 4).toString()).toBe('%PDF');
    // another submission's document id is refused
    const bogus = await authed(request(app).post(`/api/v1/submissions/${submissionId}/share-email`), recruiterToken).send({ to: ['priya@client.test'], attach_document_id: '00000000-0000-4000-8000-000000000000' });
    expect(bogus.status).toBe(404);
  });
});

describe('The rules behind the numbers', () => {
  test('a term is found as a whole word only: Java is not in JavaScript, C is not in Cloud, C++ and Node.js are found', () => {
    expect(hasTerm('Built services in JavaScript', 'Java')).toBe(false);
    expect(hasTerm('Skills: Java, Spring', 'Java')).toBe(true);
    expect(hasTerm('Cloud and CI', 'C')).toBe(false);
    expect(hasTerm('Wrote C++ and Go', 'C++')).toBe(true);
    expect(hasTerm('Backend in Node.js.', 'Node.js')).toBe(true);
    expect(hasTerm('Used java.util collections', 'Java')).toBe(false);
  });

  test('the ATS score is the same for the same CV and rewards numbers, action verbs and full sections', () => {
    const a = atsScore({ cv: CV, matchPercent: 80 });
    const b = atsScore({ cv: CV, matchPercent: 80 });
    expect(a).toEqual(b);
    const bare = atsScore({ cv: { ...CV, summary: '', education: [], experience: [{ title: 'Dev', company: 'X', bullets: ['responsible for things'] }] }, matchPercent: 80 });
    expect(bare.score).toBeLessThan(a.score);
    expect(a.breakdown.find((x) => x.label === 'Standard sections').points).toBe(20);
  });

  test('a Word resume is read; a resume with no text is refused with a plain reason', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<w:document><w:body>${RESUME_LINES.map((l) => `<w:p><w:r><w:t>${l.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
    fs.mkdirSync(env.uploadDir, { recursive: true });
    const file = path.join(env.uploadDir, `cvtest-${Date.now()}.docx`);
    fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
    const ok = await extractResumeText({ diskPath: file, ext: '.docx' });
    expect(ok.text).toContain('Spring Boot microservices on AWS');
    const empty = path.join(env.uploadDir, `cvtest-empty-${Date.now()}.pdf`);
    const chunks = [];
    const doc = new PDFDocument();
    doc.on('data', (c) => chunks.push(c));
    doc.end();
    await new Promise((r) => doc.on('end', r));
    fs.writeFileSync(empty, Buffer.concat(chunks));
    expect((await extractResumeText({ diskPath: empty, ext: '.pdf' })).error).toBe('resume_unreadable');
    expect((await extractResumeText({ diskPath: file, ext: '.doc' })).error).toBe('resume_format');
    fs.unlinkSync(file);
    fs.unlinkSync(empty);
  });
});
