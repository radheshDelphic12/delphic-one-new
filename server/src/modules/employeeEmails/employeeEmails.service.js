// Employee Onboarding & Exit Emails. HR picks a person and a kind, gets the company's template filled with that person's details,
// can edit and preview it, and sends it. Nothing here is ever sent automatically.
const prisma = require('../../config/db');
const { enqueue } = require('../../lib/email/outbox');
const { renderEmailHtml } = require('../../lib/email/template');
const { todayIst } = require('../../lib/istDate');
const { prefersPersonal } = require('../../lib/personalEmail');

const KINDS = ['onboarding', 'offboarding', 'fnf'];
const EXIT_STATUSES = ['notice_period', 'terminated'];
const NEW_JOINER_DAYS = 90;

const DEFAULTS = {
  onboarding: {
    subject: 'Welcome to {{company_name}}',
    body: 'Dear {{employee_name}},\n\nWelcome to {{company_name}}. We are glad to have you with us.\n\nDate of joining: {{joining_date}}\nDesignation: {{designation}}\n\nPlease sign in to Delphic One and complete your details under Settings > My details.\n\nRegards,\n{{hr_name}}\n{{company_name}}',
  },
  offboarding: {
    subject: 'Your offboarding - last working day {{last_working_day}}',
    body: 'Dear {{employee_name}},\n\nYour resignation has been accepted and your offboarding has started.\n\nLast working day: {{last_working_day}}\nFull and final settlement by: {{fnf_date}}\n\nBefore your last working day, please hand over your work, return company assets and clear any pending expense claims.\n\nRegards,\n{{hr_name}}\n{{company_name}}',
  },
  fnf: {
    subject: 'Your full and final settlement date: {{fnf_date}}',
    body: 'Dear {{employee_name}},\n\nThis is to confirm the date for your full and final settlement with {{company_name}}.\n\nLast working day: {{last_working_day}}\nFull and final settlement date: {{fnf_date}}\n\nThe settlement statement and your salary slips will be shared with you separately.\n\nRegards,\n{{hr_name}}\n{{company_name}}',
  },
};

const PLACEHOLDERS = ['employee_name', 'employee_code', 'designation', 'department', 'company_name', 'joining_date', 'last_working_day', 'fnf_date', 'manager_name', 'hr_name'];
const PLACEHOLDER_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pretty = (d) => (d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : null);
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000);
const lwdOf = (m) => m.left_at || m.notice_end_date || null;

async function templates(orgId) {
  const [rows, org] = await Promise.all([
    prisma.employeeEmailTemplate.findMany({ where: { org_id: orgId } }),
    prisma.org.findUnique({ where: { id: orgId }, select: { fnf_days_after_lwd: true } }),
  ]);
  const byKind = new Map(rows.map((r) => [r.kind, r]));
  return {
    placeholders: PLACEHOLDERS,
    fnf_days_after_lwd: org.fnf_days_after_lwd,
    items: KINDS.map((kind) => {
      const own = byKind.get(kind);
      return { kind, subject: own?.subject ?? DEFAULTS[kind].subject, body: own?.body ?? DEFAULTS[kind].body, is_default: !own };
    }),
  };
}

async function saveTemplate(orgId, userId, kind, { subject, body }) {
  const unknown = [...`${subject}\n${body}`.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).filter((p) => !PLACEHOLDERS.includes(p));
  if (unknown.length) return { error: 'unknown_placeholder', detail: [...new Set(unknown)] };
  await prisma.employeeEmailTemplate.upsert({
    where: { org_id_kind: { org_id: orgId, kind } },
    create: { org_id: orgId, kind, subject, body, updated_by: userId },
    update: { subject, body, updated_by: userId },
  });
  return { saved: true };
}

async function resetTemplate(orgId, kind) {
  await prisma.employeeEmailTemplate.deleteMany({ where: { org_id: orgId, kind } });
  return { saved: true };
}

async function saveSettings(orgId, { fnf_days_after_lwd }) {
  return prisma.org.update({ where: { id: orgId }, data: { fnf_days_after_lwd }, select: { fnf_days_after_lwd: true } });
}

const MEMBER_SELECT = {
  id: true, employee_code: true, employment_status: true, joined_at: true, left_at: true, notice_end_date: true, manager_id: true,
  person: { select: { name: true, email: true } }, department: { select: { name: true } }, designation: { select: { name: true } },
};

/** The last email of each kind per person, with what happened to it in the mail queue. */
async function sentBy(orgId, membershipIds) {
  if (!membershipIds.length) return new Map();
  const logs = await prisma.employeeEmailLog.findMany({ where: { org_id: orgId, org_membership_id: { in: membershipIds } }, orderBy: { created_at: 'asc' } });
  const outbox = await prisma.emailOutbox.findMany({ where: { id: { in: logs.map((l) => l.outbox_id).filter(Boolean) } }, select: { id: true, status: true } });
  const statusOf = new Map(outbox.map((o) => [o.id, o.status]));
  const out = new Map();
  for (const l of logs) {
    const entry = out.get(l.org_membership_id) || {};
    entry[l.kind] = { sent_at: l.created_at, to: l.to_email, status: statusOf.get(l.outbox_id) || 'queued', fnf_date: ymd(l.fnf_date) };
    out.set(l.org_membership_id, entry);
  }
  return out;
}

/**
 * People these emails apply to: new joiners (not started yet, or joined in the last 90 days) and everyone leaving or gone.
 * The FnF date shown is the one last told to the person, else the last working day plus the company's number of days.
 */
async function people(orgId, { membershipId } = {}) {
  const since = addDays(todayIst(), -NEW_JOINER_DAYS);
  const [org, members] = await Promise.all([
    prisma.org.findUnique({ where: { id: orgId }, select: { fnf_days_after_lwd: true } }),
    prisma.orgMembership.findMany({
      where: {
        org_id: orgId,
        ...(membershipId ? { id: membershipId } : { OR: [{ employment_status: { in: ['pending_onboarding', ...EXIT_STATUSES] } }, { joined_at: { gte: since } }] }),
      },
      select: MEMBER_SELECT,
    }),
  ]);
  const sent = await sentBy(orgId, members.map((m) => m.id));
  return members
    .map((m) => {
      const exit = EXIT_STATUSES.includes(m.employment_status);
      const lwd = exit ? lwdOf(m) : null;
      const mails = sent.get(m.id) || {};
      return {
        org_membership_id: m.id,
        name: m.person?.name || null,
        email: m.person?.email || null,
        employee_code: m.employee_code,
        designation: m.designation?.name || null,
        employment_status: m.employment_status,
        stage: exit ? 'exit' : 'onboarding',
        joined_at: ymd(m.joined_at),
        last_working_day: ymd(lwd),
        fnf_date: mails.fnf?.fnf_date || mails.offboarding?.fnf_date || (lwd ? ymd(addDays(lwd, org.fnf_days_after_lwd)) : null),
        sent: mails,
      };
    })
    .sort((a, b) => String(b.last_working_day || b.joined_at || '').localeCompare(String(a.last_working_day || a.joined_at || '')));
}

async function loadMember(orgId, membershipId, kind) {
  const member = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: MEMBER_SELECT });
  if (!member) return { error: 'not_found' };
  const exit = EXIT_STATUSES.includes(member.employment_status);
  if (kind === 'onboarding' ? member.employment_status === 'terminated' : !exit) return { error: kind === 'onboarding' ? 'exited' : 'not_leaving' };
  return { member };
}

/** The template filled with one person's details. A detail we do not have stays as {{placeholder}} and is listed in `missing`. */
async function addressesOf(orgId, membershipId) {
  const m = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: { id: true, employment_status: true, joined_at: true, person: { select: { email: true, personal_email: true } } } });
  const company = m.person?.email || null;
  return { membership_id: m.id, company, personal: m.person?.personal_email || null, prefer: m.person?.personal_email && prefersPersonal(m) ? 'personal' : 'company' };
}

async function draft(orgId, user, { org_membership_id, kind, fnf_date }) {
  const loaded = await loadMember(orgId, org_membership_id, kind);
  if (loaded.error) return loaded;
  const { member } = loaded;
  const [org, set, manager, person] = await Promise.all([
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }),
    templates(orgId),
    member.manager_id ? prisma.orgMembership.findFirst({ where: { id: member.manager_id, org_id: orgId }, select: { person: { select: { name: true } } } }) : null,
    people(orgId, { membershipId: member.id }),
  ]);
  const due = kind === 'onboarding' ? null : fnf_date || person[0].fnf_date;
  const lwd = lwdOf(member);
  const values = {
    employee_name: member.person?.name,
    employee_code: member.employee_code,
    designation: member.designation?.name,
    department: member.department?.name,
    company_name: org.name,
    joining_date: pretty(member.joined_at),
    last_working_day: kind === 'onboarding' ? null : pretty(lwd),
    fnf_date: due ? pretty(new Date(`${due}T00:00:00.000Z`)) : null,
    manager_name: manager?.person?.name,
    hr_name: user.name,
  };
  const missing = new Set();
  const fill = (text) => text.replace(PLACEHOLDER_RE, (raw, key) => {
    if (values[key]) return values[key];
    missing.add(key);
    return raw;
  });
  const template = set.items.find((t) => t.kind === kind);
  const emails = await addressesOf(orgId, member.id);
  return { draft: { kind, emails, to_email: emails[emails.prefer] || emails.company || '', subject: fill(template.subject), body: fill(template.body), fnf_date: due, missing: [...missing] } };
}

const preview = ({ subject, body }) => ({ html: renderEmailHtml({ subject, text: body }) });

async function send(orgId, user, { org_membership_id, kind, to_email, cc_email, subject, body, fnf_date }) {
  const loaded = await loadMember(orgId, org_membership_id, kind);
  if (loaded.error) return loaded;
  if (`${subject}\n${body}`.match(PLACEHOLDER_RE)) return { error: 'unfilled' };
  const name = loaded.member.person?.name;
  const sentTo = to_email.join(', ');
  const row = await enqueue(prisma, { orgId, kind: `employee_${kind}`, to: to_email.map((email) => ({ email, name })), cc: cc_email ? { email: cc_email } : undefined, subject, text: body });
  if (!row) return { error: 'not_queued' };
  await prisma.employeeEmailLog.create({
    data: {
      org_id: orgId, org_membership_id, kind, to_email: sentTo, cc_email: cc_email || null, subject, body,
      fnf_date: kind !== 'onboarding' && fnf_date ? new Date(`${fnf_date}T00:00:00.000Z`) : null, outbox_id: row.id, sent_by: user.id,
    },
  });
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: `employee_${kind}_email_sent`, entity_type: 'org_membership', entity_id: org_membership_id, reason: `${kind} email to ${sentTo}`, snapshot: { to: sentTo, cc: cc_email || null, subject } } });
  return { queued: true, to: sentTo };
}

module.exports = { KINDS, templates, saveTemplate, resetTemplate, saveSettings, people, draft, preview, send };
