const fs = require('fs');
const { signatureFor, applySignature } = require('../../lib/email/signature');
const { applySalutation } = require('../../lib/email/salutation');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { accountContacts, cleanRecipients, greetingName, internalCc } = require('../../lib/email/accountContacts');
const { buildProjectWorkbook } = require('./projectTimesheet.export');

// Time & Attendance > Project Timesheets > "Email to client": one person's project timesheet for a month (the same Excel as the
// download) goes to the client's contacts in ONE email, everyone on To / CC in the same thread. Every send is audited on the project
// (an account) and listed on the screen with whether it has left the outbox.

const MAX_RECIPIENTS = 6;
const MAX_CC = 10;
const MAX_EMAIL_BYTES = 3 * 1024 * 1024;
const ACTION = 'timesheet_emailed';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS_WORDS = { approved: 'approved hours', pending: 'hours awaiting approval', both: 'approved hours and hours awaiting approval' };

const label = (v) => String(v || '').trim();

async function orgNameOf(orgId) {
  return (await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }))?.name || '';
}

function composeText({ employee, project, month, year, recipientName, message, sender, orgName }) {
  const period = `${MONTHS[month - 1]} ${year}`;
  const intro = label(message) || `Please find attached the timesheet of ${employee} on ${project} for ${period}.`;
  return [
    `Dear ${label(recipientName) || 'Sir / Madam'},`,
    '',
    intro,
    '',
    'The sheet lists each working day with the hours and the work done; holidays, weekly offs and leave are marked.',
    'Please review it and let us know if anything needs a correction.',
    '',
    'Regards,',
    label(sender?.name) || 'Delivery team',
    orgName,
  ].join('\n');
}

const defaultSubject = ({ employee, project, month, year }) => `Timesheet: ${employee} - ${project} - ${MONTHS[month - 1]} ${year}`;

/** Past timesheet emails of this person + project + month, newest first, with whether each has left. */
async function history(orgId, { projectId, membershipId, month, year }) {
  const rows = await prisma.auditLog.findMany({ where: { org_id: orgId, entity_type: 'account', entity_id: projectId, action: ACTION }, orderBy: { created_at: 'desc' }, take: 50 });
  const mine = rows.filter((r) => r.snapshot?.org_membership_id === membershipId && r.snapshot?.month === month && r.snapshot?.year === year).slice(0, 20);
  const ids = mine.flatMap((r) => r.snapshot?.outbox_ids || []);
  const status = new Map((await prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((o) => [o.id, o.status]));
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(mine.map((r) => r.actor_id))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return mine.map((r) => {
    const states = (r.snapshot?.outbox_ids || []).map((id) => status.get(id)).filter(Boolean);
    return {
      id: r.id, at: r.created_at, by: actors.get(r.actor_id) || null, to: r.snapshot?.to || [], cc: r.snapshot?.cc || [],
      delivery: states.length && states.every((s) => s === 'sent') ? 'sent' : states.some((s) => s === 'failed') ? 'failed' : states.some((s) => s === 'skipped') ? 'skipped' : 'queued',
    };
  });
}

/** The project (a client account), the person and their Excel for the month; { error } when any is missing or nothing was logged. */
async function load(orgId, { projectId, membershipId, month, year, statuses }) {
  const account = await prisma.account.findFirst({ where: { id: projectId, org_id: orgId } });
  if (!account) return { error: 'project_not_found' };
  const built = await buildProjectWorkbook({ orgId, membershipId, projectId, months: [{ month, year }], statuses });
  if (built.error) return { error: built.error };
  if (!built.logged_days) return { error: 'nothing_logged' };
  return { account, built };
}

async function preview(orgId, user, q) {
  const got = await load(orgId, q);
  if (got.error) return got;
  const { account, built } = got;
  const contacts = accountContacts(account);
  const orgName = await orgNameOf(orgId);
  const base = { employee: built.employee, project: built.project.name, month: q.month, year: q.year };
  return {
    employee: built.employee,
    project: built.project.name,
    client: account.client_name || account.name,
    period: `${MONTHS[q.month - 1]} ${q.year}`,
    statuses: q.statuses,
    statuses_label: STATUS_WORDS[q.statuses] || STATUS_WORDS.both,
    logged_days: built.logged_days,
    missing_dates: built.missing[0]?.dates || [],
    file_name: built.fileName,
    contacts,
    cc_suggestions: await internalCc(prisma, user, [{ id: account.owner_id, role: 'Account owner' }]),
    subject: defaultSubject(base),
    message_default: composeText({ ...base, recipientName: '', message: '', sender: user, orgName }).split('\n')[2],
    body_text: composeText({ ...base, recipientName: contacts[0]?.name || '', message: '', sender: user, orgName }),
    signature_default: await signatureFor(orgId, user, orgName),
    history: await history(orgId, q),
  };
}

async function send(orgId, user, q, { to, cc, subject, message, signature, salutation }) {
  const got = await load(orgId, q);
  if (got.error) return got;
  const { account, built } = got;
  const internal = await internalCc(prisma, user, [{ id: account.owner_id, role: 'Account owner' }]);
  const nameOf = new Map([...accountContacts(account), ...internal].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients', max: MAX_RECIPIENTS };
  const ccClean = cleanRecipients([...(cc || []), ...(user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const toSet = new Set(recipients.map((r) => r.email));
  const ccPeople = ccClean.people.filter((p) => !toSet.has(p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc', max: MAX_CC };

  const buffer = Buffer.from(await built.workbook.xlsx.writeBuffer());
  if (buffer.length > MAX_EMAIL_BYTES) return { error: 'file_too_large' };
  const orgName = await orgNameOf(orgId);
  const base = { employee: built.employee, project: built.project.name, month: q.month, year: q.year };
  const mailSubject = label(subject) || defaultSubject(base);
  fs.mkdirSync(env.uploadDir, { recursive: true });
  // one mail, one file: the outbox deletes it once the mail has gone
  const file = path.join(env.uploadDir, `timesheet-${q.projectId}-${Date.now()}.xlsx`);
  fs.writeFileSync(file, buffer);
  const row = await enqueue(prisma, {
    orgId,
    kind: 'timesheet_email',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(composeText({ ...base, recipientName: greetingName(recipients), message, sender: user, orgName }), salutation), signature),
    attachment: { path: file, name: built.fileName },
  });
  if (!row) { fs.promises.unlink(file).catch(() => {}); return { error: 'not_queued' }; }

  // best effort: the mail is already queued, so a failure to write the log must not turn the send into an error (it would go twice)
  try {
    await prisma.auditLog.create({
      data: {
        org_id: orgId,
        actor_id: user.id,
        action: ACTION,
        entity_type: 'account',
        entity_id: account.id,
        reason: `Timesheet of ${built.employee} for ${MONTHS[q.month - 1]} ${q.year} emailed to ${recipients.map((r) => r.email).join(', ')}${ccPeople.length ? ` (cc ${ccPeople.map((r) => r.email).join(', ')})` : ''}`,
        snapshot: { org_membership_id: q.membershipId, month: q.month, year: q.year, statuses: q.statuses, to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email), subject: mailSubject, file: { name: built.fileName, bytes: buffer.length }, outbox_ids: [row.id] },
      },
    });
  } catch (err) {
    logger.error('timesheet_email_audit_failed', { err });
  }
  return { queued: 1, to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email) };
}

module.exports = { preview, send, history, MAX_RECIPIENTS, MAX_CC };
