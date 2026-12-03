const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { z } = require('zod');
const prisma = require('../../config/db');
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

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const signingDir = () => path.join(path.resolve(env.uploadDir), 'signing');
const uploadRoot = () => path.resolve(env.uploadDir);
const fileName = (l) => `${l.serial_number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
const KIND_WORD = (k) => String(k || 'letter').replace(/_/g, ' ');

const sendSchema = z.object({
  signer_user_id: z.string().uuid(),
  to: z.array(z.string().trim().toLowerCase().max(200)).min(1, 'Add who it goes to').max(5),
  cc: z.array(z.string().trim().toLowerCase().max(200)).max(10).optional(),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().max(2000).optional(),
  salutation: z.string().max(200).optional(), // the greeting: absent = "Dear <name>,", '' = none, text = that greeting
  stamp: z.boolean().optional(),
});

async function orgOf(orgId) {
  return prisma.org.findUnique({ where: { id: orgId }, select: { name: true, logo_url: true, is_master_workspace: true } });
}

/** Who the letter is for, by email: an employee's company (login) email first, then the email saved on the letter. */
async function recipientEmail(orgId, letter) {
  if (letter.org_membership_id) {
    const m = await prisma.orgMembership.findFirst({ where: { id: letter.org_membership_id, org_id: orgId }, select: { person: { select: { email: true } } } });
    if (m?.person?.email) return m.person.email;
  }
  return letter.recipient_email || null;
}

async function signers(orgId) {
  const sigs = await prisma.userSignature.findMany({ where: { org_id: orgId }, select: { user_id: true, image_path: true } });
  const ok = sigs.filter((s) => fs.existsSync(s.image_path)).map((s) => s.user_id);
  const users = ok.length ? await prisma.user.findMany({ where: { id: { in: ok }, active: { not: false } }, select: { id: true, name: true } }) : [];
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

async function hasStamp(orgId) {
  const row = await prisma.companyStamp.findUnique({ where: { org_id: orgId } });
  return Boolean(row && fs.existsSync(row.image_path));
}

const viewRequest = (r, names = new Map()) => (r ? {
  id: r.id, status: r.status, signer: { id: r.signer_user_id, name: names.get(r.signer_user_id) || null }, requested_at: r.created_at,
  signed_at: r.signed_at, sent_at: r.sent_at, to: r.auto_send?.to || [], decline_reason: r.decline_reason || null,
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
  const [list, stamp, to, org, me] = await Promise.all([signers(orgId), hasStamp(orgId), recipientEmail(orgId, l), orgOf(orgId), prisma.user.findUnique({ where: { id: user.id }, select: { email: true } })]);
  // the signatory named on the letter, when they have a saved signature; else the first who has one
  const named = list.find((s) => l.signatory_name && s.name.toLowerCase() === l.signatory_name.toLowerCase());
  const company = org?.name || '';
  return {
    letter: { id: l.id, serial_number: l.serial_number, template_name: l.template_name, kind: l.kind, recipient_name: l.recipient_name, status: l.status, signatory_name: l.signatory_name, sent_at: l.sent_at, sent_to: l.sent_to },
    signers: list, default_signer_id: named?.id || list[0]?.id || null, has_stamp: stamp,
    to: to ? [to] : [], cc: me?.email ? [me.email] : [],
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
  const signer = await prisma.orgMembership.findFirst({ where: { person_id: input.signer_user_id, org_id: orgId }, select: { id: true } });
  if (!signer) return { error: 'signer_not_found' };
  const sig = await prisma.userSignature.findUnique({ where: { org_id_user_id: { org_id: orgId, user_id: input.signer_user_id } } });
  if (!sig || !fs.existsSync(sig.image_path)) return { error: 'signer_has_no_signature' };
  if (input.stamp && !(await hasStamp(orgId))) return { error: 'no_stamp' };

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
      doc_type: l.template_name, note: `Letter ${l.serial_number}. Once signed it is emailed to ${input.to.join(', ')}.`,
      original_path: original, original_name: fileName(l), original_size: pdf.length,
      signer_user_id: input.signer_user_id, requested_by: user.id,
      letter_id: l.id, auto_send: { to: input.to, cc: input.cc || [], subject: input.subject, message: input.message || '', ...(input.salutation !== undefined ? { salutation: input.salutation } : {}), stamp: Boolean(input.stamp) },
    },
  });
  await audit(orgId, user.id, 'letter_sent_for_signature', l.id, `${l.serial_number} sent to be signed`, { request_id: req.id, signer_user_id: input.signer_user_id, to: input.to });

  if (input.signer_user_id === user.id) return signAndSend(orgId, user, req.id);
  const [me, signerUser] = await Promise.all([prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }), prisma.user.findUnique({ where: { id: input.signer_user_id }, select: { email: true, name: true } })]);
  if (signerUser?.email) {
    await enqueue(prisma, {
      orgId, kind: 'document_signing', to: { email: signerUser.email, name: signerUser.name },
      subject: `Please sign: ${l.template_name} - ${l.recipient_name}`,
      text: `Hi ${signerUser.name || ''},\n\n${me?.name || 'HR'} asked you to sign the ${l.template_name} for ${l.recipient_name} (ref. ${l.serial_number}).\nWhen you press "Sign & send", it is signed with your saved signature and emailed to ${input.to.join(', ')}.\n\nOpen it: ${env.corsOrigin.replace(/\/$/, '')}/people?section=documents&doc=sign`,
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
  const greeting = `Dear ${l.recipient_name},`;
  const text = applySalutation([greeting, '', send.message || `Please find attached your ${l.template_name}.`, '', 'Regards,', signerUser?.name || '', org?.name || ''].join('\n'), send.salutation);
  const mail = to.length ? await enqueue(prisma, { orgId, kind: 'letter_signed', to: to.map((email) => ({ email })), cc: (send.cc || []).map((email) => ({ email })), subject: send.subject || l.template_name, text, attachment: { path: signedPath, name: fileName(l) } }) : null;
  const now = new Date();
  await prisma.signatureRequest.update({ where: { id: r.id }, data: { status: 'signed', signed_path: signedPath, signed_size: pdf.length, signed_at: signedOn, attached_document_id: attachedId, sent_at: mail ? now : null } });
  if (mail) await prisma.letter.update({ where: { id: l.id }, data: { sent_at: now, sent_to: to.join(', ') } });
  await audit(orgId, user.id, 'letter_signed_and_sent', l.id, `${l.serial_number} signed by ${signerUser?.name || 'the signatory'}${mail ? ` and emailed to ${to.join(', ')}` : ''}`, { request_id: r.id, to, cc: send.cc || [], stamp: Boolean(stampRow), document_id: attachedId });

  // tell HR (who sent it) that it went out
  if (r.requested_by !== user.id) {
    const hr = await prisma.user.findUnique({ where: { id: r.requested_by }, select: { email: true, name: true } });
    if (hr?.email) await enqueue(prisma, { orgId, kind: 'document_signing', to: { email: hr.email, name: hr.name }, subject: `Signed and sent: ${l.template_name} - ${l.recipient_name}`, text: `Hi ${hr.name || ''},\n\n${signerUser?.name || 'The signatory'} signed the ${l.template_name} for ${l.recipient_name} (ref. ${l.serial_number})${mail ? ` and it was emailed to ${to.join(', ')}` : ''}. A signed copy is saved in their documents.` });
  }
  return { status: mail ? 'sent' : 'signed', request: await latestRequest(orgId, l.id), sent_to: mail ? to : [] };
}

async function audit(orgId, actorId, action, letterId, reason, snapshot) {
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: actorId, action, entity_type: 'letter', entity_id: letterId, reason, snapshot } }).catch((err) => logger.error('letter_send_audit_failed', { err }));
}

module.exports = { sendSchema, preview, send, signAndSend };
