const fs = require('fs');
const { signatureFor, applySignature } = require('../../lib/email/signature');
const { applySalutation } = require('../../lib/email/salutation');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { accountContacts, cleanRecipients, greetingName, internalCc } = require('../../lib/email/accountContacts');
const { decide } = require('../../lib/permissions');

// "Share profile on email" (Pipeline > a submission): the candidate's profile and resume go to the client's contacts. The resume is
// checked first (it must exist, be a PDF or Word file, be readable and fit the mail provider's attachment limit); a profile whose
// resume fails the check is not sent. The text is built here, never taken from the browser, so what the client reads is what the
// preview showed. Rates, margin and the candidate's pay are never part of it.

const RESUME_EXT = ['.pdf', '.doc', '.docx'];
const MAX_RESUME_BYTES = 3 * 1024 * 1024; // the mail provider's simple attachment limit (candidate CVs are kept to 1 MB anyway)
const MAX_RECIPIENTS = 6;
const MAX_CC = 10;

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const label = (v) => String(v || '').trim();

async function loadSubmission(orgId, submissionId) {
  const sub = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: { profile: true, seat: { include: { requirement: { include: { account: true } } } } },
  });
  if (!sub || (sub.org_id && sub.org_id !== orgId)) return null;
  return sub;
}

/**
 * A recruiter on a plain role only shares the submissions they made (the rule the other submission screens apply); a person on a
 * custom role / permissions follows their permission, which the route already checked for this record.
 */
function mayShare(user, sub) {
  const decided = decide(user, 'submissions.update', sub.submitted_by);
  if (decided === false) return false;
  if (decided === null && user.role === 'recruiter' && sub.submitted_by !== user.id) return false;
  return true;
}

/**
 * Finds the candidate's resume and checks it. The newest document labelled Resume / CV wins, else the newest PDF / Word file on the
 * profile, else the profile's own resume link when it points at an uploaded file. `issues` lists everything wrong, in plain words.
 */
async function checkResume(profile) {
  const docs = await prisma.document.findMany({ where: { entity_type: 'profile', entity_id: profile.id }, orderBy: { uploaded_at: 'desc' } });
  const isResumeLabel = (d) => /resume|cv/i.test(d.label || '');
  const picked = docs.find((d) => isResumeLabel(d)) || docs.find((d) => RESUME_EXT.includes(path.extname(d.file_url || '').toLowerCase())) || null;
  let fileUrl = picked?.file_url || null;
  if (!fileUrl && typeof profile.resume_url === 'string' && profile.resume_url.startsWith('/uploads/')) fileUrl = profile.resume_url;
  if (!fileUrl) return { ok: false, issues: ['No resume is uploaded for this candidate. Add the resume on the profile first.'], file: null };

  const ext = path.extname(fileUrl).toLowerCase();
  const diskPath = path.join(env.uploadDir, path.basename(fileUrl));
  const issues = [];
  let size = 0;
  if (!RESUME_EXT.includes(ext)) issues.push(`The resume must be a PDF or Word file (this one is ${ext || 'of an unknown type'}).`);
  if (!fs.existsSync(diskPath)) {
    issues.push('The resume file is missing on the server. Upload it again on the profile.');
  } else {
    size = fs.statSync(diskPath).size;
    if (size === 0) issues.push('The resume file is empty. Upload it again on the profile.');
    if (size > MAX_RESUME_BYTES) issues.push(`The resume is ${mb(size)}; the most that can be emailed is ${mb(MAX_RESUME_BYTES)}. Upload a smaller file.`);
  }
  const safeName = `${label(profile.name).replace(/[^\w .-]+/g, '').trim() || 'Candidate'} - Resume${ext || ''}`;
  return { ok: issues.length === 0, issues, file: { name: safeName, size, ext, diskPath, uploaded_label: picked?.label || 'Resume' } };
}

const publicResume = (check) => ({ ok: check.ok, issues: check.issues, name: check.file?.name || null, size: check.file?.size || 0 });

function summaryLines(profile) {
  const lines = [];
  lines.push(`Name: ${label(profile.name)}`);
  const role = [label(profile.current_designation), label(profile.current_company)].filter(Boolean).join(' at ');
  if (role) lines.push(`Current role: ${role}`);
  const total = profile.total_experience_years != null ? Number(profile.total_experience_years) : null;
  const relevant = profile.relevant_experience_years != null ? Number(profile.relevant_experience_years) : null;
  if (total != null) lines.push(`Experience: ${total} year${total === 1 ? '' : 's'} in total${relevant != null ? `, ${relevant} relevant` : ''}`);
  if (label(profile.current_location)) lines.push(`Location: ${label(profile.current_location)}`);
  if ((profile.primary_skills || []).length) lines.push(`Key skills: ${profile.primary_skills.slice(0, 8).join(', ')}`);
  if (profile.is_serving_notice) lines.push('Notice period: serving notice');
  else if (profile.notice_period_days != null) lines.push(`Notice period: ${profile.notice_period_days === 0 ? 'Immediate' : `${profile.notice_period_days} days`}`);
  return lines;
}

function composeText({ sub, recipientName, message, sender, orgName }) {
  const profile = sub.profile;
  const job = sub.seat?.requirement?.title;
  const intro = label(message) || `Please find attached the profile of ${label(profile.name)}${job ? ` for your requirement "${job}"` : ''}.`;
  return [
    `Dear ${label(recipientName) || 'Sir / Madam'},`,
    '',
    intro,
    '',
    'Candidate summary',
    ...summaryLines(profile),
    '',
    'The resume is attached. Please let us know your feedback and we will arrange the next steps.',
    '',
    'Regards,',
    label(sender?.name) || 'Recruitment team',
    orgName,
  ].join('\n');
}

const defaultSubject = (sub) => `Profile: ${label(sub.profile.name)}${sub.seat?.requirement?.title ? ` - ${sub.seat.requirement.title}` : ''}`;

async function orgNameOf(orgId) {
  return (await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }))?.name || '';
}

/** Past shares of this submission, newest first, with whether each mail has left. */
async function history(orgId, submissionId) {
  const rows = await prisma.auditLog.findMany({ where: { org_id: orgId, entity_type: 'submission', entity_id: submissionId, action: 'profile_shared_email' }, orderBy: { created_at: 'desc' }, take: 20 });
  const ids = rows.flatMap((r) => r.snapshot?.outbox_ids || []);
  const status = new Map((await prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((o) => [o.id, o.status]));
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actor_id))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const sent = (r.snapshot?.outbox_ids || []).map((id) => status.get(id)).filter(Boolean);
    return { id: r.id, at: r.created_at, by: actors.get(r.actor_id) || null, to: r.snapshot?.to || [], cc: r.snapshot?.cc || [], resume: r.snapshot?.resume || null, delivery: sent.length && sent.every((s) => s === 'sent') ? 'sent' : sent.some((s) => s === 'failed') ? 'failed' : sent.some((s) => s === 'skipped') ? 'skipped' : 'queued' };
  });
}

/** Who on our side is kept in CC by default: the sender, the client's account owner, the requirement's sales owner and whoever made the submission. */
function internalPeople(user, sub) {
  const requirement = sub.seat?.requirement;
  return internalCc(prisma, user, [
    { id: requirement?.account?.owner_id, role: 'Account owner' },
    { id: requirement?.sales_owner_id, role: 'Sales owner' },
    { id: sub.submitted_by, role: 'Recruiter' },
  ]);
}

/** What the share screen needs: the resume check, the client's contacts, the exact text that would go, and what was shared before. */
async function preview(orgId, user, submissionId) {
  const sub = await loadSubmission(orgId, submissionId);
  if (!sub) return { error: 'not_found' };
  if (!mayShare(user, sub)) return { error: 'not_yours' };
  const check = await checkResume(sub.profile);
  const account = sub.seat?.requirement?.account || null;
  const contacts = accountContacts(account);
  const orgName = await orgNameOf(orgId);
  return {
    candidate: sub.profile.name,
    job: sub.seat?.requirement?.title || null,
    client: account?.name || null,
    resume: publicResume(check),
    contacts,
    // kept in CC by default (the sender can untick); the mail goes out as ONE email so everyone shares a thread
    cc_suggestions: await internalPeople(user, sub),
    subject: defaultSubject(sub),
    message_default: label(composeText({ sub, recipientName: '', message: '', sender: user, orgName }).split('\n')[2]),
    body_text: composeText({ sub, recipientName: contacts[0]?.name || '', message: '', sender: user, orgName }),
    signature_default: await signatureFor(orgId, user, orgName),
    sender: { name: user.name || null, email: user.email || null },
    // client CVs already made for this submission (the dialog offers one as the attachment instead of the original resume)
    client_cvs: await clientCvs(sub.id),
    history: await history(orgId, submissionId),
  };
}

async function clientCvs(submissionId) {
  const rows = await prisma.document.findMany({ where: { entity_type: 'submission', entity_id: submissionId, label: { startsWith: 'Client CV' } }, orderBy: { uploaded_at: 'desc' }, take: 20 });
  return rows.map((d) => ({ id: d.id, label: d.label, ext: path.extname(d.file_url).slice(1), size: d.file_size_bytes, at: d.uploaded_at }));
}

/** What goes as the attachment: the candidate's resume, or a client CV made for this submission. The send and the preview both use it. */
async function pickAttachment(sub, check, documentId) {
  if (!documentId) return { att: check.file };
  const doc = await prisma.document.findFirst({ where: { id: documentId, entity_type: 'submission', entity_id: sub.id, label: { startsWith: 'Client CV' } } });
  if (!doc) return { error: 'cv_not_found' };
  const ext = path.extname(doc.file_url).toLowerCase();
  const diskPath = path.join(env.uploadDir, path.basename(doc.file_url));
  if (!fs.existsSync(diskPath)) return { error: 'cv_not_found' };
  const size = fs.statSync(diskPath).size;
  if (size === 0 || size > MAX_RESUME_BYTES) return { error: 'cv_too_large', size };
  return { att: { name: `${label(sub.profile.name).replace(/[^\w .-]+/g, '').trim() || 'Candidate'} - Profile${ext}`, size, ext, diskPath } };
}

const MIME = { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

/** The exact file that would be attached, so the sender can look at it before mailing. Same checks as the send. */
async function attachmentFile(orgId, user, submissionId, { document_id } = {}) {
  const sub = await loadSubmission(orgId, submissionId);
  if (!sub) return { error: 'not_found' };
  if (!mayShare(user, sub)) return { error: 'not_yours' };
  const check = await checkResume(sub.profile);
  // a resume with other problems (too big, wrong type) can still be looked at; only a missing file cannot
  if (!document_id && (!check.file || !fs.existsSync(check.file.diskPath))) return { error: 'resume_invalid', issues: check.issues };
  const picked = await pickAttachment(sub, check, document_id);
  if (picked.error) return picked;
  return { path: picked.att.diskPath, name: picked.att.name, type: MIME[picked.att.ext] || 'application/octet-stream' };
}

/** Validates the resume again, then queues ONE email to everyone with the resume attached (a copy: the outbox deletes its file once sent). */
async function send(orgId, user, submissionId, { to, cc, subject, message, signature, salutation, cc_me, attach_document_id }) {
  const sub = await loadSubmission(orgId, submissionId);
  if (!sub) return { error: 'not_found' };
  if (!mayShare(user, sub)) return { error: 'not_yours' };
  const check = await checkResume(sub.profile);
  if (!check.ok) return { error: 'resume_invalid', issues: check.issues };
  // the resume check above still applies when a client CV goes instead
  const picked = await pickAttachment(sub, check, attach_document_id);
  if (picked.error) return picked;
  const { att } = picked;

  const contacts = accountContacts(sub.seat?.requirement?.account || null);
  const internal = await internalPeople(user, sub);
  const nameOf = new Map([...contacts, ...internal].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients', max: MAX_RECIPIENTS };
  // CC: whoever was picked, plus the sender when asked (older callers); an address already in To is not repeated
  const ccClean = cleanRecipients([...(cc || []), ...(cc_me && user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const toSet = new Set(recipients.map((r) => r.email));
  const ccPeople = ccClean.people.filter((p) => !toSet.has(p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc', max: MAX_CC };

  // ONE email to everyone (To) with the CC list on it: all of them are in the same mail thread, and a reply-all reaches all
  const orgName = await orgNameOf(orgId);
  const mailSubject = label(subject) || defaultSubject(sub);
  fs.mkdirSync(env.uploadDir, { recursive: true });
  const copy = path.join(env.uploadDir, `share-${sub.id}-${Date.now()}${att.ext}`);
  fs.copyFileSync(att.diskPath, copy);
  const row = await enqueue(prisma, {
    orgId,
    kind: 'profile_shared',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(composeText({ sub, recipientName: greetingName(recipients), message, sender: user, orgName }), salutation), signature),
    attachment: { path: copy, name: att.name },
  });
  if (!row) { fs.promises.unlink(copy).catch(() => {}); return { error: 'not_queued' }; }
  const outboxIds = [row.id];

  // best effort: the mail is already queued, so a failure to write the log must not turn the send into an error (it would be sent twice)
  try {
    await prisma.auditLog.create({
      data: {
        org_id: orgId,
        actor_id: user.id,
        action: 'profile_shared_email',
        entity_type: 'submission',
        entity_id: sub.id,
        reason: `Profile of ${sub.profile.name} emailed to ${recipients.map((r) => r.email).join(', ')}${ccPeople.length ? ` (cc ${ccPeople.map((r) => r.email).join(', ')})` : ''}`,
        snapshot: { to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email), subject: mailSubject, resume: { name: att.name, size: att.size, client_cv: Boolean(attach_document_id) }, outbox_ids: outboxIds, profile_id: sub.profile_id },
      },
    });
  } catch (err) {
    logger.error('profile_share_audit_failed', { err });
  }
  return { queued: 1, to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email), resume: publicResume(check) };
}

module.exports = { preview, send, attachmentFile, checkResume, history, loadSubmission, mayShare, MAX_RECIPIENTS, MAX_CC };
