const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { z } = require('zod');
const prisma = require('../../config/db');
const { prefersPersonal } = require('../../lib/personalEmail');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { applySalutation } = require('../../lib/email/salutation');
const { letterPdf, logoFor } = require('./letters.pdf');

// People > Letters > "Sign & send" (docs/features/LETTER-SIGN-AND-SEND.md). HR issues a letter, then ONE click:
//  - the letter goes to the signatory (for example the director) as a signature request in Documents > Sign documents;
//  - when the signatory presses "Sign & send", the letter PDF is made again with their saved signature (and the company stamp)
//    under "Yours sincerely,", emailed to the person it is for (their company email by default), and saved in their documents.
// When the person sending it is the signatory, it is signed and sent at once. Nothing is downloaded or uploaded by hand.
// When the letter names its signatory and that person has a login, only they can sign it.
// With "recipient signs too" the order is: HR sends -> the signatory signs -> the person gets a private link and signs ->
// the copy signed by both is emailed to them, saved on file and shown as "Signed by both parties".

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const signingDir = () => path.join(path.resolve(env.uploadDir), 'signing');
const uploadRoot = () => path.resolve(env.uploadDir);
const fileName = (l) => `${l.serial_number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// the document of the employee list (People > Documents > What must be on file) a signed letter counts as: an offer / appointment letter is
// "Offer / appointment letter", a relieving or experience letter its own entry when the company lists one; none otherwise
async function slotFor(orgId, l) {
  if (!l.org_membership_id) return null;
  const reqs = await prisma.documentRequirement.findMany({ where: { org_id: orgId, kind: 'employee', active: true }, select: { name: true } });
  const words = { offer: ['appointment', 'offer'], appointment: ['appointment', 'offer'], relieving: ['relieving'], experience: ['experience'] }[String(l.kind || '').toLowerCase()] || [];
  for (const w of [...words, norm(l.template_name)]) {
    const hit = w && reqs.find((q) => norm(q.name).includes(w) || w.includes(norm(q.name)));
    if (hit) return hit.name;
  }
  return null;
}
const KIND_WORD = (k) => String(k || 'letter').replace(/_/g, ' ');
const LINK_DAYS = 30;
// these are normally accepted by the person, so the dialog starts with "they sign it too" ticked
const ACCEPTED_KINDS = ['offer', 'appointment', 'appraisal'];
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const signLink = (token) => `${env.corsOrigin.replace(/\/$/, '')}/letter-sign/${token}`;
const personName = (s) => String(s || '').trim().toLowerCase().replace(/^(mr|mrs|ms|dr)\.?\s+/, '').replace(/\s+/g, ' ');

const sendSchema = z.object({
  signer_user_id: z.string().uuid(),
  to: z.array(z.string().trim().toLowerCase().max(200)).min(1, 'Add who it goes to').max(5),
  cc: z.array(z.string().trim().toLowerCase().max(200)).max(10).optional(),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().max(2000).optional(),
  salutation: z.string().max(200).optional(), // the greeting: absent = "Dear <name>,", '' = none, text = that greeting
  stamp: z.boolean().optional(),
  recipient_sign: z.boolean().optional(), // the person the letter is for signs it after the company
});
const recipientSignSchema = z.object({
  name: z.string().trim().min(2, 'Type your full name').max(120),
  signature: z.string().min(1, 'Add your signature').max(900000),
  agree: z.literal(true, { errorMap: () => ({ message: 'Tick that you have read and accept the letter' }) }),
});

// The mailer deletes a file once it is sent, so every email gets its own copy - never the signed document itself.
function mailAttachment(file, name) {
  fs.mkdirSync(signingDir(), { recursive: true });
  const copy = path.join(signingDir(), `mail-${crypto.randomUUID()}-signed.pdf`);
  fs.copyFileSync(file, copy);
  return { path: copy, name };
}

/** Where the signed letter is now: the request's copy, else the one saved on the employee's file. Null when neither is there. */
async function signedCopyOf(r) {
  if (r.signed_path && fs.existsSync(r.signed_path)) return r.signed_path;
  if (!r.attached_document_id) return null;
  const doc = await prisma.document.findFirst({ where: { id: r.attached_document_id, org_id: r.org_id }, select: { file_url: true } });
  if (!doc?.file_url) return null;
  const file = path.join(uploadRoot(), path.basename(doc.file_url));
  return fs.existsSync(file) ? file : null;
}

async function orgOf(orgId) {
  return prisma.org.findUnique({ where: { id: orgId }, select: { name: true, logo_url: true, is_master_workspace: true } });
}

/**
 * Where a letter can go. For an employee: their company (login) email and their personal one, and which is ticked first: personal for
 * an offer, someone not joined yet or someone who has left; else company. For anyone else: the email saved on the letter.
 */
async function recipientEmails(orgId, letter) {
  const m = letter.org_membership_id
    ? await prisma.orgMembership.findFirst({ where: { id: letter.org_membership_id, org_id: orgId }, select: { id: true, employment_status: true, joined_at: true, person: { select: { email: true, personal_email: true } } } })
    : null;
  if (!m) return { emails: null, to: letter.recipient_email ? [letter.recipient_email] : [] };
  const company = m.person?.email?.toLowerCase() || null;
  const personal = m.person?.personal_email && m.person.personal_email.toLowerCase() !== company ? m.person.personal_email.toLowerCase() : null;
  const prefer = letter.kind === 'offer' || prefersPersonal(m) ? 'personal' : 'company';
  const first = (prefer === 'personal' ? personal || company : company || personal) || letter.recipient_email;
  return { emails: { membership_id: m.id, company, personal, prefer }, to: first ? [first] : [] };
}

async function signers(orgId) {
  const sigs = await prisma.userSignature.findMany({ where: { org_id: orgId }, select: { user_id: true, image_path: true } });
  const ok = sigs.filter((s) => fs.existsSync(s.image_path)).map((s) => s.user_id);
  const users = ok.length ? await prisma.user.findMany({ where: { id: { in: ok }, active: { not: false } }, select: { id: true, name: true, email: true } }) : [];
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

async function hasStamp(orgId) {
  const row = await prisma.companyStamp.findUnique({ where: { org_id: orgId } });
  return Boolean(row && fs.existsSync(row.image_path));
}

/** The people of this company who are the signatory named on the letter (empty = the letter names nobody who has a login). */
async function namedSignatoryIds(orgId, letter) {
  const wanted = personName(letter.signatory_name);
  if (!wanted) return [];
  const members = await prisma.orgMembership.findMany({ where: { org_id: orgId }, select: { person: { select: { id: true, name: true, active: true } } } });
  return members.filter((m) => m.person && m.person.active !== false && personName(m.person.name) === wanted).map((m) => m.person.id);
}

const signedByBoth = (orgId, letterId) => prisma.signatureRequest.findFirst({ where: { org_id: orgId, letter_id: letterId, recipient_signed_at: { not: null } }, orderBy: { recipient_signed_at: 'desc' } });

const viewRequest = (r, names = new Map()) => (r ? {
  id: r.id, status: r.status, signer: { id: r.signer_user_id, name: names.get(r.signer_user_id) || null }, requested_at: r.created_at,
  signed_at: r.signed_at, sent_at: r.sent_at, to: r.auto_send?.to || [], decline_reason: r.decline_reason || null,
  recipient_sign: Boolean(r.auto_send?.recipient_sign), recipient_signed_at: r.recipient_signed_at || null,
  waiting_recipient: Boolean(r.recipient_token_hash && !r.recipient_signed_at && r.status === 'signed'),
} : null);

async function latestRequest(orgId, letterId) {
  const r = await prisma.signatureRequest.findFirst({ where: { org_id: orgId, letter_id: letterId }, orderBy: { created_at: 'desc' } });
  if (!r) return null;
  const u = await prisma.user.findUnique({ where: { id: r.signer_user_id }, select: { name: true } });
  return viewRequest(r, new Map([[r.signer_user_id, u?.name || null]]));
}

/** What the "Sign & send" dialog starts from. */
async function preview(orgId, user, letterId) {
  const l = await prisma.letter.findFirst({ where: { id: letterId, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  const [list, stamp, { emails, to }, org, me] = await Promise.all([signers(orgId), hasStamp(orgId), recipientEmails(orgId, l), orgOf(orgId), prisma.user.findUnique({ where: { id: user.id }, select: { email: true } })]);
  // the signatory named on the letter is the only choice when they have a login; else anyone with a saved signature
  const namedIds = await namedSignatoryIds(orgId, l);
  const choices = namedIds.length ? list.filter((s) => namedIds.includes(s.id)) : list;
  const company = org?.name || '';
  return {
    letter: { id: l.id, serial_number: l.serial_number, template_name: l.template_name, kind: l.kind, recipient_name: l.recipient_name, status: l.status, signatory_name: l.signatory_name, sent_at: l.sent_at, sent_to: l.sent_to },
    signers: choices, default_signer_id: choices[0]?.id || null, has_stamp: stamp,
    named_signatory: namedIds.length ? l.signatory_name : null,
    recipient_sign_default: ACCEPTED_KINDS.includes(l.kind),
    signed_by_both: Boolean(await signedByBoth(orgId, l.id)),
    to, emails, cc: me?.email ? [me.email] : [],
    subject: `${l.template_name} - ${l.recipient_name}${company ? ` | ${company}` : ''}`,
    message: `Please find attached your ${KIND_WORD(l.template_name).toLowerCase()} (ref. ${l.serial_number}), signed by the company.`,
    file_name: fileName(l),
    request: await latestRequest(orgId, l.id),
  };
}

function checkEmails(list) {
  const bad = list.find((e) => !EMAIL.test(e));
  return bad ? { error: 'bad_email', email: bad } : null;
}

/** HR presses "Sign & send": the letter goes to the signatory to sign, or is signed and sent at once when HR is the signatory. */
async function send(orgId, user, letterId, input) {
  const l = await prisma.letter.findFirst({ where: { id: letterId, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  if (l.status !== 'issued') return { error: 'letter_cancelled' };
  const bad = checkEmails([...input.to, ...(input.cc || [])]);
  if (bad) return bad;
  const pending = await prisma.signatureRequest.findFirst({ where: { org_id: orgId, letter_id: l.id, status: 'pending' } });
  if (pending) return { error: 'already_waiting' };
  if (await signedByBoth(orgId, l.id)) return { error: 'signed_by_both' };
  const signer = await prisma.orgMembership.findFirst({ where: { person_id: input.signer_user_id, org_id: orgId }, select: { id: true } });
  if (!signer) return { error: 'signer_not_found' };
  const sig = await prisma.userSignature.findUnique({ where: { org_id_user_id: { org_id: orgId, user_id: input.signer_user_id } } });
  if (!sig || !fs.existsSync(sig.image_path)) return { error: 'signer_has_no_signature' };
  const namedIds = await namedSignatoryIds(orgId, l);
  if (namedIds.length && !namedIds.includes(input.signer_user_id)) return { error: 'not_named_signatory', name: l.signatory_name };
  if (input.stamp && !(await hasStamp(orgId))) return { error: 'no_stamp' };
  // a link sent for an earlier copy stops working: only the copy now being signed counts
  await prisma.signatureRequest.updateMany({ where: { org_id: orgId, letter_id: l.id, recipient_signed_at: null }, data: { recipient_token_hash: null } });

  // the unsigned letter is the request's original (the signatory can look at it before signing)
  const org = await orgOf(orgId);
  const pdf = await letterPdf(l, { companyName: org?.name || '', logo: logoFor(org) });
  fs.mkdirSync(signingDir(), { recursive: true });
  const original = path.join(signingDir(), `${crypto.randomUUID()}-letter.pdf`);
  fs.writeFileSync(original, pdf);
  const req = await prisma.signatureRequest.create({
    data: {
      org_id: orgId, title: `${l.template_name} - ${l.recipient_name}`, tag_kind: l.org_membership_id ? 'employee' : 'other',
      entity_type: l.org_membership_id ? 'org_membership' : null, entity_id: l.org_membership_id || null, entity_name: l.recipient_name,
      doc_type: await slotFor(orgId, l), note: `Letter ${l.serial_number}. Once signed it is emailed to ${input.to.join(', ')}.`,
      original_path: original, original_name: fileName(l), original_size: pdf.length,
      signer_user_id: input.signer_user_id, requested_by: user.id,
      letter_id: l.id, auto_send: { to: input.to, cc: input.cc || [], subject: input.subject, message: input.message || '', ...(input.salutation !== undefined ? { salutation: input.salutation } : {}), stamp: Boolean(input.stamp), recipient_sign: Boolean(input.recipient_sign) },
    },
  });
  await audit(orgId, user.id, 'letter_sent_for_signature', l.id, `${l.serial_number} sent to be signed`, { request_id: req.id, signer_user_id: input.signer_user_id, to: input.to });

  if (input.signer_user_id === user.id) return signAndSend(orgId, user, req.id);
  const [me, signerUser] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }), prisma.user.findUnique({ where: { id: input.signer_user_id }, select: { email: true, name: true } })]);
  if (signerUser?.email) {
    await enqueue(prisma, {
      orgId, kind: 'document_signing', to: { email: signerUser.email, name: signerUser.name },
      subject: `Please sign: ${l.template_name} - ${l.recipient_name}`,
      text: `Hi ${signerUser.name || ''},\n\n${me?.name || 'HR'} asked you to sign the ${l.template_name} for ${l.recipient_name} (ref. ${l.serial_number}).\nWhen you press "Sign & send", it is signed with your saved signature and emailed to ${input.to.join(', ')}${input.recipient_sign ? ' for them to sign' : ''}.\n\nOpen it: ${env.corsOrigin.replace(/\/$/, '')}/people?section=documents&doc=sign`,
    });
  }
  return { status: 'waiting', request: await latestRequest(orgId, l.id) };
}

/** The signatory signs a letter request: signed PDF (signature + stamp), saved on the employee, emailed to the recipients. */
async function signAndSend(orgId, user, requestId) {
  const r = await prisma.signatureRequest.findFirst({ where: { id: requestId, org_id: orgId } });
  if (!r || !r.letter_id) return { error: 'not_found' };
  if (r.signer_user_id !== user.id) return { error: 'not_the_signer' };
  if (r.status !== 'pending') return { error: 'not_pending' };
  const l = await prisma.letter.findFirst({ where: { id: r.letter_id, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  if (l.status !== 'issued') return { error: 'letter_cancelled' };
  const sig = await prisma.userSignature.findUnique({ where: { org_id_user_id: { org_id: orgId, user_id: user.id } } });
  if (!sig || !fs.existsSync(sig.image_path)) return { error: 'signer_has_no_signature' };
  const send = r.auto_send || {};
  const stampRow = send.stamp ? await prisma.companyStamp.findUnique({ where: { org_id: orgId } }) : null;
  const signerUser = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
  const org = await orgOf(orgId);
  const signedOn = new Date();
  const pdf = await letterPdf(l, {
    companyName: org?.name || '', logo: logoFor(org),
    signing: { signature: fs.readFileSync(sig.image_path), stamp: stampRow && fs.existsSync(stampRow.image_path) ? fs.readFileSync(stampRow.image_path) : null, signedBy: signerUser?.name || '', signedOn },
  });
  fs.mkdirSync(signingDir(), { recursive: true });
  const signedPath = path.join(signingDir(), `${crypto.randomUUID()}-signed.pdf`);
  fs.writeFileSync(signedPath, pdf);

  // saved on the employee's file (Documents), so it shows as on file
  let attachedId = null;
  if (r.entity_type && r.entity_id) {
    const stored = `${Date.now()}-${Math.round(Math.random() * 1e9)}.pdf`;
    fs.mkdirSync(uploadRoot(), { recursive: true });
    fs.copyFileSync(signedPath, path.join(uploadRoot(), stored));
    const doc = await prisma.document.create({ data: { entity_type: r.entity_type, entity_id: r.entity_id, label: `${l.template_name} ${l.serial_number} (signed)`, file_url: `/uploads/${stored}`, file_type: 'application/pdf', file_size_bytes: pdf.length, uploaded_by: user.id, org_id: orgId, doc_type: r.doc_type || null } });
    attachedId = doc.id;
  }

  const to = Array.isArray(send.to) ? send.to : [];
  const lines = [`Dear ${l.recipient_name},`, '', send.message || `Please find attached your ${l.template_name}.`];
  const signOff = ['', 'Regards,', signerUser?.name || '', org?.name || ''];
  const body = (extra = []) => applySalutation([...lines, ...extra, ...signOff].join('\n'), send.salutation);
  const attached = () => mailAttachment(signedPath, fileName(l));
  const cc = (send.cc || []).map((email) => ({ email }));
  const subject = send.subject || l.template_name;

  // when the person signs too, their private link goes only to them (never to the CC), and the signature used here is kept
  // so the final copy is the same even if the signatory changes their saved signature later
  let recipientData = {};
  let token = null;
  if (send.recipient_sign) {
    token = crypto.randomBytes(32).toString('base64url');
    const keep = (from, tag) => {
      const kept = path.join(signingDir(), `${crypto.randomUUID()}-${tag}`);
      fs.copyFileSync(from, kept);
      return kept;
    };
    recipientData = {
      recipient_token_hash: hashToken(token),
      recipient_expires_at: new Date(signedOn.getTime() + LINK_DAYS * 86400000),
      auto_send: { ...send, company_signing: { signature: keep(sig.image_path, 'company-signature'), stamp: stampRow && fs.existsSync(stampRow.image_path) ? keep(stampRow.image_path, 'company-stamp') : null, signedBy: signerUser?.name || '', signedOn: signedOn.toISOString() } },
    };
  }
  let mail = null;
  if (to.length && token) {
    mail = await enqueue(prisma, { orgId, kind: 'letter_signed', to: to.map((email) => ({ email })), subject, text: body(['', 'Please read it and add your signature here:', signLink(token), `The link works for ${LINK_DAYS} days. It is for you only: please do not forward it.`]), attachment: attached() });
    if (cc.length) await enqueue(prisma, { orgId, kind: 'letter_signed', to: cc, subject: `Copy: ${subject}`, text: `For your information: the ${l.template_name} for ${l.recipient_name} (ref. ${l.serial_number}) was signed by ${signerUser?.name || 'the company'} and sent to ${to.join(', ')} for their signature.`, attachment: attached() });
  } else if (to.length) {
    mail = await enqueue(prisma, { orgId, kind: 'letter_signed', to: to.map((email) => ({ email })), cc, subject, text: body(), attachment: attached() });
  }
  const now = new Date();
  await prisma.signatureRequest.update({ where: { id: r.id }, data: { status: 'signed', signed_path: signedPath, signed_size: pdf.length, signed_at: signedOn, attached_document_id: attachedId, sent_at: mail ? now : null, ...recipientData } });
  if (mail) await prisma.letter.update({ where: { id: l.id }, data: { sent_at: now, sent_to: to.join(', ') } });
  await audit(orgId, user.id, 'letter_signed_and_sent', l.id, `${l.serial_number} signed by ${signerUser?.name || 'the signatory'}${mail ? ` and emailed to ${to.join(', ')}` : ''}`, { request_id: r.id, to, cc: send.cc || [], stamp: Boolean(stampRow), document_id: attachedId });

  // tell HR (who sent it) that it went out
  if (r.requested_by !== user.id) {
    const hr = await prisma.user.findUnique({ where: { id: r.requested_by }, select: { email: true, name: true } });
    if (hr?.email) await enqueue(prisma, { orgId, kind: 'document_signing', to: { email: hr.email, name: hr.name }, subject: `${token ? 'Signed, waiting for their signature' : 'Signed and sent'}: ${l.template_name} - ${l.recipient_name}`, text: `Hi ${hr.name || ''},\n\n${signerUser?.name || 'The signatory'} signed the ${l.template_name} for ${l.recipient_name} (ref. ${l.serial_number})${mail ? ` and it was emailed to ${to.join(', ')}` : ''}. ${attachedId ? 'A signed copy is saved in their documents.' : 'You can download the signed copy from Documents > Sign documents.'}${token ? ' You are told again when they sign.' : ''}` });
  }
  return { status: mail ? 'sent' : 'signed', request: await latestRequest(orgId, l.id), sent_to: mail ? to : [], recipient_sign: Boolean(token) };
}

/**
 * HR: send a signed letter again without a new signature - to the same address or a corrected one. While the person still has to sign, they get a
 * new private link (the old one stops working); otherwise the signed copy is emailed as it is.
 */
async function resend(orgId, user, letterId, { to: newTo, cc: newCc } = {}) {
  const l = await prisma.letter.findFirst({ where: { id: letterId, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  if (l.status !== 'issued') return { error: 'letter_cancelled' };
  const r = await prisma.signatureRequest.findFirst({ where: { org_id: orgId, letter_id: l.id, status: 'signed' }, orderBy: { created_at: 'desc' } });
  const file = r ? await signedCopyOf(r) : null;
  if (!file) return { error: 'nothing_to_resend' };
  const to = newTo?.length ? newTo : r.auto_send?.to || [];
  const cc = newCc || [];
  const bad = checkEmails([...to, ...cc]);
  if (bad) return bad;
  if (!to.length) return { error: 'nothing_to_resend' };
  const waiting = Boolean(r.auto_send?.recipient_sign && !r.recipient_signed_at);
  const token = waiting ? crypto.randomBytes(32).toString('base64url') : null;
  const org = await orgOf(orgId);
  const lines = token
    ? [`Your ${l.template_name} (ref. ${l.serial_number}) is waiting for your signature:`, signLink(token), `The link works for ${LINK_DAYS} days. Earlier links no longer work.`]
    : [`Please find attached your ${l.template_name} (ref. ${l.serial_number}), signed by the company.`];
  const text = applySalutation([`Dear ${l.recipient_name},`, '', ...lines, '', 'Regards,', org?.name || ''].join('\n'), r.auto_send?.salutation);
  const mail = await enqueue(prisma, {
    orgId, kind: 'letter_signed', to: to.map((email) => ({ email })), ...(token ? {} : { cc: cc.map((email) => ({ email })) }),
    subject: token ? `Please sign: ${l.template_name} - ${l.recipient_name}` : r.auto_send?.subject || `${l.template_name} - ${l.recipient_name}`,
    text, attachment: mailAttachment(file, fileName(l)),
  });
  if (!mail) return { error: 'mail_not_queued' };
  const now = new Date();
  await prisma.signatureRequest.update({ where: { id: r.id }, data: { auto_send: { ...(r.auto_send || {}), to }, sent_at: now, ...(token ? { recipient_token_hash: hashToken(token), recipient_expires_at: new Date(now.getTime() + LINK_DAYS * 86400000) } : {}) } });
  await prisma.letter.update({ where: { id: l.id }, data: { sent_at: now, sent_to: to.join(', ') } });
  await audit(orgId, user.id, token ? 'letter_sign_link_resent' : 'letter_signed_copy_resent', l.id, `${l.serial_number}: ${token ? 'signing link' : 'signed copy'} sent again to ${to.join(', ')}`, { request_id: r.id, to, cc: token ? [] : cc });
  return { status: 'sent', sent_to: to, recipient_sign: waiting, request: await latestRequest(orgId, l.id) };
}

// ---- the person the letter is for (no login: the private link is the key) ----------------------------------------------------

async function byToken(token) {
  const r = await prisma.signatureRequest.findFirst({ where: { recipient_token_hash: hashToken(token), status: 'signed' } });
  if (!r || !r.letter_id) return { error: 'link_invalid' };
  const l = await prisma.letter.findFirst({ where: { id: r.letter_id, org_id: r.org_id } });
  if (!l) return { error: 'link_invalid' };
  if (l.status !== 'issued') return { error: 'link_cancelled' };
  if (!r.recipient_signed_at && r.recipient_expires_at && r.recipient_expires_at < new Date()) return { error: 'link_expired' };
  return { r, l };
}

async function publicView(token) {
  const found = await byToken(token);
  if (found.error) return found;
  const { r, l } = found;
  const org = await orgOf(r.org_id);
  return {
    view: {
      company: l.letterhead?.legal_name || org?.name || '', title: l.template_name, serial_number: l.serial_number, recipient_name: l.recipient_name,
      company_signed_by: r.auto_send?.company_signing?.signedBy || l.signatory_name || null, company_signed_at: r.signed_at,
      signed_at: r.recipient_signed_at || null,
    },
  };
}

async function publicFile(token) {
  const found = await byToken(token);
  if (found.error) return found;
  const { r, l } = found;
  const file = await signedCopyOf(r);
  if (!file) return { error: 'link_invalid' };
  return { path: file, name: fileName(l) };
}

async function recipientSign(token, input, { ip } = {}) {
  const found = await byToken(token);
  if (found.error) return found;
  const { r, l } = found;
  if (r.recipient_signed_at) return { error: 'already_signed' };
  const img = require('../documentCentre/documentCentre.service').decodeImage(input.signature);
  if (img.error) return { error: img.error };
  const company = r.auto_send?.company_signing;
  if (!company || !fs.existsSync(company.signature)) return { error: 'link_invalid' };

  const org = await orgOf(r.org_id);
  const signedOn = new Date();
  const pdf = await letterPdf(l, {
    companyName: org?.name || '', logo: logoFor(org),
    signing: { signature: fs.readFileSync(company.signature), stamp: company.stamp && fs.existsSync(company.stamp) ? fs.readFileSync(company.stamp) : null, signedBy: company.signedBy, signedOn: new Date(company.signedOn) },
    accepted: { signature: img.buf, name: input.name, signedOn },
  });
  fs.mkdirSync(signingDir(), { recursive: true });
  const finalPath = path.join(signingDir(), `${crypto.randomUUID()}-signed-by-both.pdf`);
  fs.writeFileSync(finalPath, pdf);
  // only the first of two quick submits counts
  const claimed = await prisma.signatureRequest.updateMany({ where: { id: r.id, recipient_signed_at: null, recipient_token_hash: hashToken(token) }, data: { recipient_signed_at: signedOn, recipient_signed_name: input.name, signed_path: finalPath, signed_size: pdf.length } });
  if (!claimed.count) {
    fs.unlinkSync(finalPath);
    return { error: 'already_signed' };
  }

  // the copy on the employee's file becomes the one signed by both
  if (r.attached_document_id) {
    const stored = `${Date.now()}-${Math.round(Math.random() * 1e9)}.pdf`;
    fs.mkdirSync(uploadRoot(), { recursive: true });
    fs.copyFileSync(finalPath, path.join(uploadRoot(), stored));
    await prisma.document.updateMany({ where: { id: r.attached_document_id, org_id: r.org_id }, data: { label: `${l.template_name} ${l.serial_number} (signed by both parties)`, file_url: `/uploads/${stored}`, file_size_bytes: pdf.length } });
  }

  const attached = () => mailAttachment(finalPath, fileName(l));
  const to = r.auto_send?.to || [];
  if (to.length) await enqueue(prisma, { orgId: r.org_id, kind: 'letter_signed', to: to.map((email) => ({ email })), subject: `Signed copy: ${l.template_name} - ${l.recipient_name}`, text: `Dear ${l.recipient_name},\n\nThank you. Your ${l.template_name} (ref. ${l.serial_number}) is now signed by both parties; your copy is attached.\n\nRegards,\n${org?.name || ''}`, attachment: attached() });
  const staff = await prisma.user.findMany({ where: { id: { in: [...new Set([r.requested_by, r.signer_user_id])] } }, select: { email: true, name: true } });
  for (const u of staff) {
    if (u.email) await enqueue(prisma, { orgId: r.org_id, kind: 'document_signing', to: { email: u.email, name: u.name }, subject: `Signed by both parties: ${l.template_name} - ${l.recipient_name}`, text: `Hi ${u.name || ''},\n\n${input.name} signed the ${l.template_name} (ref. ${l.serial_number}). The copy signed by both parties is attached.`, attachment: attached() });
  }
  await audit(r.org_id, r.requested_by, 'letter_signed_by_recipient', l.id, `${l.serial_number} signed by ${input.name} through the private link`, { request_id: r.id, signed_name: input.name, ip: ip || null });
  return { signed: true, signed_at: signedOn };
}

async function audit(orgId, actorId, action, letterId, reason, snapshot) {
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: actorId, action, entity_type: 'letter', entity_id: letterId, reason, snapshot } }).catch((err) => logger.error('letter_send_audit_failed', { err }));
}

module.exports = { sendSchema, recipientSignSchema, preview, send, signAndSend, resend, signedCopyOf, publicView, publicFile, recipientSign, signedByBoth };
