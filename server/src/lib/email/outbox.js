const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const env = require('../../config/env');
const logger = require('../../config/logger');
const prisma = require('../../config/db');
const { methodOf } = require('./ics');
const { createGraphTransport } = require('./graphMail');
const { renderEmailHtml } = require('./template');

const MAX_ATTEMPTS = 5;

// The attachment's type from its extension, so a PDF resume or invoice opens as a PDF in the recipient's mail app.
const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.zip': 'application/zip',
};
const mimeOf = (name) => MIME_BY_EXT[path.extname(String(name || '')).toLowerCase()] || 'application/octet-stream';

let cachedTransport;
function getTransport() {
  // Microsoft Graph (works with SMTP AUTH disabled) wins over SMTP; neither configured -> null (mail is marked `skipped`).
  const { graph, smtp } = env.notifications.email;
  if (!graph && !smtp) return null;
  if (!cachedTransport) cachedTransport = graph ? createGraphTransport(graph) : nodemailer.createTransport(smtp);
  return cachedTransport;
}

// The HTML part of every email: the plain text laid out professionally (lib/email/template.js). A caller can still pass its own `html`.
function defaultHtml({ subject, text, kind }) {
  return renderEmailHtml({ subject, text, kind });
}

/**
 * Queue one email. Never throws (like notify()) — a mail problem must not roll
 * back the business transaction that triggered it. `client` may be a `tx`.
 */
// `to` and `cc` are one { email, name } or a list of them. Several people go in ONE message (comma-joined in the row), so they share
// one mail thread; an address in To is not repeated in Cc.
const people = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter((p) => p?.email);

// Mails that go outside the company (to a client, vendor or candidate). Our team list (Settings > Company) is always in CC on these, whoever
// sends them and whatever the sender ticked: the team stays in the loop. Letters are left out: they carry salary and a private signing
// link, so only the CC the sender types receives a copy.
const EXTERNAL_KINDS = new Set(['invoice_email', 'invoice_reminder', 'profile_shared', 'vendor_requirements', 'timesheet_email', 'fnf_documents', 'vendor_invoice', 'vendor_payment', 'candidate_feedback']);

async function teamCc(client, orgId, kind) {
  if (!orgId || !EXTERNAL_KINDS.has(kind)) return [];
  const org = await client.org.findUnique({ where: { id: orgId }, select: { email_team_cc: true } }).catch(() => null);
  return (org?.email_team_cc || []).map((email) => ({ email }));
}

async function enqueue(client, { orgId = null, kind, to, cc, subject, text, html, ics, attachment, attachments }) {
  try {
    const toList = people(to);
    if (!toList.length) return null;
    const toSet = new Set(toList.map((p) => p.email.toLowerCase()));
    const seen = new Set();
    const ccList = [...people(cc), ...(await teamCc(client, orgId, kind))].filter((p) => {
      const e = p.email.toLowerCase();
      if (toSet.has(e) || seen.has(e)) return false;
      seen.add(e);
      return true;
    });
    return await client.emailOutbox.create({
      data: {
        org_id: orgId,
        kind,
        to_email: toList.map((p) => p.email).join(', '),
        to_name: toList.length === 1 ? toList[0].name || null : null,
        cc_email: ccList.length ? ccList.map((p) => p.email).join(', ') : null,
        subject,
        body_text: text,
        body_html: html || defaultHtml({ subject, text, kind }),
        ics: ics || null,
        attachment_path: attachment?.path || null,
        attachment_name: attachment?.name || null,
        ...(attachments?.length ? { attachments: attachments.map((a) => ({ path: a.path, name: a.name })) } : {}),
      },
    });
  } catch (err) {
    logger.error('email_enqueue_failed', { kind, err });
    return null;
  }
}

/**
 * Drain queued (and previously failed, under the attempt cap) rows.
 * With no SMTP configured the rows are marked `skipped`, so a fresh
 * environment does not pile up mail forever and it is obvious in the table
 * that nothing left the building.
 */
async function processQueue({ limit = 25, transport = getTransport() } = {}) {
  const rows = await prisma.emailOutbox.findMany({
    where: { status: { in: ['queued', 'failed'] }, attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { created_at: 'asc' },
    take: limit,
  });
  const result = { sent: 0, failed: 0, skipped: 0 };

  for (const row of rows) {
    if (!transport) {
      await prisma.emailOutbox.update({
        where: { id: row.id },
        data: { status: 'skipped', last_error: 'smtp_not_configured' },
      });
      result.skipped += 1;
      continue;
    }
    const files = [...(row.attachment_path ? [{ path: row.attachment_path, name: row.attachment_name }] : []), ...(Array.isArray(row.attachments) ? row.attachments : [])];
    try {
      await transport.sendMail({
        from: env.notifications.email.from || 'Delphic One <no-reply@delphic.local>',
        to: row.to_name && !row.to_email.includes(',') ? `"${row.to_name.replace(/"/g, '')}" <${row.to_email}>` : row.to_email,
        cc: row.cc_email || undefined,
        subject: row.subject,
        text: row.body_text,
        html: row.body_html || undefined,
        icalEvent: row.ics ? { method: methodOf(row.ics), content: row.ics } : undefined,
        attachments: files.length ? files.map((f) => ({ filename: f.name || 'attachment', content: fs.readFileSync(f.path), contentType: mimeOf(f.name) })) : undefined,
      });
      // the files only had to live until it was sent
      for (const f of files) fs.promises.unlink(f.path).catch(() => {});
      await prisma.emailOutbox.update({
        where: { id: row.id },
        data: { status: 'sent', sent_at: new Date(), attempts: { increment: 1 }, last_error: null },
      });
      result.sent += 1;
    } catch (err) {
      await prisma.emailOutbox.update({
        where: { id: row.id },
        data: { status: 'failed', attempts: { increment: 1 }, last_error: String(err.message || err).slice(0, 500) },
      });
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { enqueue, processQueue, MAX_ATTEMPTS };
