const { z } = require('zod');
const prisma = require('../../config/db');
const render = require('./letters.render');
const htmlText = require('./letters.html');
const richText = require('../../lib/richText');
const blanks = require('./letters.blanks');
const salaryTemplate = require('../payroll/salaryTemplate.service');

// HR letters (docs/features/HR-LETTERS.md): admin-set templates, a unique serial number per letter, and every letter issued kept with its own text.
// Letters are per company (the caller's active workspace). A letter is never edited after it is issued: it is cancelled with a reason.

const KINDS = ['offer', 'appointment', 'appraisal', 'relieving', 'experience', 'warning', 'other'];
const AUDIENCES = ['any', 'employee', 'new_joiner', 'left_employee', 'vendor', 'other'];
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31');
const text = (max) => z.string().trim().max(max);

// A field the template defines itself: HR types its value when issuing (office location, CTC, notice period ...).
const customField = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{0,39}$/, 'A field name starts with a letter and holds letters, digits and _'),
  label: text(80).min(1, 'Give the field a label'),
  hint: text(200).nullable().optional(),
});

const templateSchema = z.object({
  name: text(120).min(1, 'Give the template a name'),
  kind: z.string().trim().toLowerCase().min(1).max(40).default('other'),
  audience: z.enum(AUDIENCES).default('any'),
  subject: text(200).nullable().optional(),
  // the size that counts is what gets stored: styling pasted from Word is removed first
  body: z.string().trim().min(1, 'The letter text is empty').max(2000000, 'The letter text is too long')
    .transform((v) => (htmlText.isHtml(v) ? richText.cleanHtml(v) : v))
    .pipe(z.string().min(1, 'The letter text is empty').max(120000, 'The letter text is too long')),
  signatory_name: text(120).nullable().optional(),
  signatory_title: text(120).nullable().optional(),
  serial_prefix: text(12).min(1).max(12).regex(/^[A-Za-z0-9-]+$/, 'The prefix can hold letters, digits and a dash').default('LTR'),
  serial_format: text(60).default('{PREFIX}/{FY}/{SEQ:4}'),
  custom_fields: z.array(customField).max(40).optional(),
  active: z.boolean().optional(),
});
const templateUpdateSchema = templateSchema.partial();

const recipientSchema = z.object({
  type: z.enum(['employee', 'vendor', 'candidate', 'other']),
  org_membership_id: z.string().uuid().optional(),
  account_id: z.string().uuid().optional(),
  name: text(200).optional(),
  email: text(200).nullable().optional(),
  address: text(500).nullable().optional(),
});
const letterInputSchema = z.object({
  template_id: z.string().uuid(),
  recipient: recipientSchema,
  fields: z.record(z.string().max(80), z.string().max(2000)).default({}),
  // the office the letter is issued for (its legal name, serial prefix and address go on the letter); blank = the default office
  location_id: z.string().uuid().nullable().optional(),
  issued_on: day.optional(),
  // the date of joining written on the letter when it differs from the record (an appointment letter often has its own); blank = the record's
  joining_date: day.nullable().optional(),
});

const todayStr = () => new Date().toISOString().slice(0, 10);
const toDate = (v) => new Date(`${v}T00:00:00.000Z`);
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

function viewTemplate(t) {
  return {
    id: t.id, name: t.name, kind: t.kind, audience: t.audience, subject: t.subject, body: t.body, signatory_name: t.signatory_name, signatory_title: t.signatory_title,
    serial_prefix: t.serial_prefix, serial_format: t.serial_format, active: t.active, custom_fields: Array.isArray(t.custom_fields) ? t.custom_fields : [], fields: render.fieldsIn(t.subject, t.body), example_serial: exampleSerial(t), updated_at: t.updated_at,
  };
}
function exampleSerial(t) {
  const { build } = render.serialParts(t.serial_format, { prefix: t.serial_prefix, issuedOn: new Date(), office: 'Ahmedabad Office' });
  return build(1);
}
const viewLetter = (l, { withBody = false } = {}) => ({
  id: l.id, serial_number: l.serial_number, kind: l.kind, template_name: l.template_name, recipient_type: l.recipient_type, recipient_name: l.recipient_name, recipient_email: l.recipient_email,
  org_membership_id: l.org_membership_id, account_id: l.account_id, issued_on: ymd(l.issued_on), status: l.status, cancelled_reason: l.cancelled_reason, created_at: l.created_at,
  location_id: l.location_id || null, issuing_office: l.letterhead?.office?.name || null,
  sent_at: l.sent_at || null, sent_to: l.sent_to || null,
  ...(withBody ? { letterhead: l.letterhead || null, subject: l.subject, body: l.body, fields: l.fields, recipient_address: l.recipient_address, signatory_name: l.signatory_name, signatory_title: l.signatory_title } : {}),
});

// ---- templates ---------------------------------------------------------------------------------------------------------------

async function listTemplates(orgId, { includeInactive = false } = {}) {
  const rows = await prisma.letterTemplate.findMany({ where: { org_id: orgId, deleted_at: null, ...(includeInactive ? {} : { active: true }) }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return rows.map(viewTemplate);
}

/** The field names a template may not define itself: the ones that fill from the record, and duplicates. */
function checkCustomFields(list) {
  if (!list) return null;
  const builtIn = new Set([...render.COMMON_FIELDS, ...render.EMPLOYEE_FIELDS, ...render.RECIPIENT_FIELDS].map(([k]) => k));
  const seen = new Set();
  for (const f of list) {
    if (builtIn.has(f.key) || f.key.startsWith('salary_')) return `"${f.key}" is a built-in field that fills itself: choose another name`;
    if (seen.has(f.key)) return `The field "${f.key}" is listed twice`;
    seen.add(f.key);
  }
  return null;
}

/** A template written in the rich-text editor is stored as sanitised HTML (only simple formatting survives); an empty editor is refused. */
function cleanBody(input) {
  if (typeof input.body !== 'string' || !htmlText.isHtml(input.body)) return input;
  const html = richText.cleanHtml(input.body);
  if (!richText.plainText(html)) return { error: 'bad_serial_format', message: 'The letter text is empty' };
  return { ...input, body: html };
}

async function createTemplate(orgId, user, input) {
  const body = cleanBody(input);
  if (body.error) return body;
  const bad = render.checkSerialFormat(body.serial_format);
  if (bad) return { error: 'bad_serial_format', message: bad };
  const badField = checkCustomFields(body.custom_fields);
  if (badField) return { error: 'bad_serial_format', message: badField };
  const row = await prisma.letterTemplate.create({ data: { ...body, org_id: orgId, created_by: user.id } });
  return { template: viewTemplate(row) };
}

async function updateTemplate(orgId, id, input) {
  const body = cleanBody(input);
  if (body.error) return body;
  const existing = await prisma.letterTemplate.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  if (body.serial_format !== undefined) {
    const bad = render.checkSerialFormat(body.serial_format);
    if (bad) return { error: 'bad_serial_format', message: bad };
  }
  const badField = checkCustomFields(body.custom_fields);
  if (badField) return { error: 'bad_serial_format', message: badField };
  const row = await prisma.letterTemplate.update({ where: { id }, data: body });
  return { template: viewTemplate(row) };
}

const builtInKeys = () => new Set([...render.COMMON_FIELDS, ...render.EMPLOYEE_FIELDS, ...render.RECIPIENT_FIELDS].map(([k]) => k));

/** The company's Salary template split into the letter fields it gives: one per component, plus the total. */
async function salaryFields(orgId) {
  const t = await salaryTemplate.getTemplate(orgId);
  return { template: t, fields: [...t.components.map((c) => [render.salaryKey(c.name), `${c.name} per year (${c.percent}% of CTC, from the Salary template)`]), ['salary_total', 'Total per year (the CTC)']] };
}

/** What the blank converter needs to turn a salary table (Basic / HRA / Special Allowance rows) into salary fields. */
async function salaryOptions(orgId) {
  const { template, fields } = await salaryFields(orgId);
  return { keys: new Set(fields.map(([k]) => k)), salary: { components: template.components, key: render.salaryKey } };
}

/** The blanks (________) of a letter text turned into {{fields}}; nothing is saved (the editor shows the result first). */
async function blanksPreview(orgId, input) {
  const s = await salaryOptions(orgId);
  return blanks.convert(input.body, { builtIn: new Set([...builtInKeys(), ...s.keys]), salary: s.salary, existing: Array.isArray(input.custom_fields) ? input.custom_fields : [] });
}

/**
 * Every template of the company at once: with apply=false only says what would change, with apply=true saves it (audited).
 * Templates without a blank are left alone.
 */
async function convertBlanks(orgId, user, { apply = false, ids } = {}) {
  const rows = await prisma.letterTemplate.findMany({ where: { org_id: orgId, deleted_at: null, ...(ids?.length ? { id: { in: ids } } : {}) }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  const s = await salaryOptions(orgId);
  const result = [];
  for (const t of rows) {
    const r = blanks.convert(t.body, { builtIn: new Set([...builtInKeys(), ...s.keys]), salary: s.salary, existing: Array.isArray(t.custom_fields) ? t.custom_fields : [] });
    if (!r.count) continue;
    if (apply) {
      await prisma.$transaction([
        prisma.letterTemplate.update({ where: { id: t.id }, data: { body: r.body, custom_fields: r.custom_fields } }),
        prisma.auditLog.create({
          data: {
            actor_id: user.id, org_id: orgId, action: 'letter_template_blanks_to_fields', entity_type: 'letter_template', entity_id: t.id,
            reason: `${t.name}: ${r.count} blank(s) turned into fields`, snapshot: { body: t.body, custom_fields: t.custom_fields },
          },
        }),
      ]);
    }
    result.push({ id: t.id, name: t.name, kind: t.kind, count: r.count, fields: r.fields });
  }
  return { applied: Boolean(apply), templates: result, blanks: result.reduce((n, x) => n + x.count, 0) };
}

async function removeTemplate(orgId, id) {
  const existing = await prisma.letterTemplate.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  await prisma.letterTemplate.update({ where: { id }, data: { deleted_at: new Date(), active: false } }); // issued letters keep their own text
  return { deleted: true };
}

/** What the editor offers: the fields that fill themselves and the serial tokens. */
async function fieldCatalog(orgId) {
  const salary = (await salaryFields(orgId)).fields;
  return {
    salary: salary.map(([key, label]) => ({ key, label })),
    common: render.COMMON_FIELDS.map(([key, label]) => ({ key, label })),
    employee: render.EMPLOYEE_FIELDS.map(([key, label]) => ({ key, label })),
    recipient: render.RECIPIENT_FIELDS.map(([key, label]) => ({ key, label })),
    serial_tokens: [['{PREFIX}', 'the prefix (the office own letter prefix if it has one, else the template prefix), e.g. DGPL'], ['{OFFICE}', 'the issuing office, e.g. ahmedabad'], ['{FY}', 'financial year, e.g. 2026-27'], ['{YYYY}', 'year, e.g. 2026'], ['{YY}', 'year, e.g. 26'], ['{MM}', 'month, e.g. 11'], ['{SEQ:4}', 'running number, 4 digits']].map(([token, label]) => ({ token, label })),
    kinds: KINDS,
    audiences: AUDIENCES,
  };
}

// ---- recipients --------------------------------------------------------------------------------------------------------------

async function searchRecipients(orgId, { type = 'employee', q = '' } = {}) {
  const term = String(q).trim();
  if (type === 'candidate') {
    const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
    const groupOrgs = await prisma.org.findMany({ where: { org_group_id: org.org_group_id }, select: { id: true } });
    const rows = await prisma.profile.findMany({
      where: { deleted_at: null, org_id: { in: groupOrgs.map((o) => o.id) }, ...(term ? { name: { contains: term, mode: 'insensitive' } } : {}) },
      select: { id: true, name: true, email: true, phone: true }, orderBy: { name: 'asc' }, take: 30,
    });
    return rows.map((p) => ({ type: 'candidate', profile_id: p.id, name: p.name, email: p.email, phone: p.phone }));
  }
  if (type === 'vendor') {
    const rows = await prisma.account.findMany({ where: { org_id: orgId, type: 'vendor', ...(term ? { name: { contains: term, mode: 'insensitive' } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 30 });
    return rows.map((a) => ({ type: 'vendor', account_id: a.id, name: a.name }));
  }
  const rows = await prisma.orgMembership.findMany({
    where: { org_id: orgId, ...(term ? { OR: [{ person: { name: { contains: term, mode: 'insensitive' } } }, { employee_code: { contains: term, mode: 'insensitive' } }] } : {}) },
    select: { id: true, employee_code: true, employment_status: true, joined_at: true, left_at: true, designation: { select: { name: true } }, person: { select: { name: true } } },
    orderBy: { joined_at: 'desc' }, take: 30,
  });
  return rows.map((m) => ({ type: 'employee', org_membership_id: m.id, name: m.person?.name || '', employee_code: m.employee_code, designation: m.designation?.name || null, joined_at: ymd(m.joined_at), left_at: ymd(m.left_at), status: m.left_at ? 'left' : m.employment_status }));
}

/** The values a recipient's record gives, plus the recipient block. Returns { values, recipient } or { error }. */
async function resolveRecipient(orgId, r) {
  if (r.type === 'employee') {
    if (!r.org_membership_id) return { error: 'recipient_required' };
    const m = await prisma.orgMembership.findFirst({
      where: { id: r.org_membership_id, org_id: orgId },
      select: { id: true, employee_code: true, joined_at: true, left_at: true, designation: { select: { name: true } }, department: { select: { name: true } }, person: { select: { name: true, email: true } }, manager: { select: { person: { select: { name: true } } } } },
    });
    if (!m) return { error: 'recipient_not_found' };
    return {
      recipient: { type: 'employee', org_membership_id: m.id, name: m.person?.name || '', email: m.person?.email || null, address: r.address || null },
      joined_at: ymd(m.joined_at),
      values: {
        employee_name: m.person?.name, employee_code: m.employee_code, designation: m.designation?.name, department: m.department?.name, joining_date: render.longDate(m.joined_at),
        last_working_day: render.longDate(m.left_at), manager_name: m.manager?.person?.name, work_email: m.person?.email,
      },
    };
  }
  if (r.type === 'vendor') {
    if (!r.account_id) return { error: 'recipient_required' };
    const a = await prisma.account.findFirst({ where: { id: r.account_id, org_id: orgId, type: 'vendor' }, select: { id: true, name: true } });
    if (!a) return { error: 'recipient_not_found' };
    return { recipient: { type: 'vendor', account_id: a.id, name: a.name, email: r.email || null, address: r.address || null }, values: {} };
  }
  if (!r.name || !r.name.trim()) return { error: 'recipient_required' };
  return { recipient: { type: r.type, name: r.name.trim(), email: r.email || null, address: r.address || null }, values: {} };
}

/** Everything a letter is built from (shared by preview and issue). */
/** The office a letter is issued for (the one chosen, else the default one) with every office of the company for the foot of the page. */
async function resolveOffice(orgId, locationId) {
  const all = await prisma.location.findMany({ where: { org_id: orgId }, orderBy: [{ is_default: 'desc' }, { name: 'asc' }] });
  const chosen = locationId ? all.find((l) => l.id === locationId) : all.find((l) => l.is_default) || null;
  if (locationId && !chosen) return { error: 'office_not_found' };
  return { office: chosen || null, offices: all };
}

// `existing`: the letter is being corrected, so its own template is used even when it has since been switched off or deleted.
async function compose(orgId, input, { serial, existing = false } = {}) {
  const template = await prisma.letterTemplate.findFirst({ where: { id: input.template_id, org_id: orgId, ...(existing ? {} : { deleted_at: null }) } });
  if (!template) return { error: 'template_not_found' };
  if (!existing && !template.active) return { error: 'template_inactive' };
  const resolved = await resolveRecipient(orgId, input.recipient);
  if (resolved.error) return { error: resolved.error };
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } });
  const where = await resolveOffice(orgId, input.location_id);
  if (where.error) return { error: where.error };
  const { office, offices } = where;
  const legalName = office?.legal_name || org?.name;
  const issuedOn = input.issued_on || todayStr();
  const typed = Object.fromEntries(Object.entries(input.fields || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const values = {
    ...resolved.values,
    company_name: legalName, company_address: office?.address || undefined, office_name: office?.name, office_address: office?.address || undefined, date: render.longDate(issuedOn), serial_number: serial || '[serial number]',
    recipient_name: resolved.recipient.name, recipient_email: resolved.recipient.email, recipient_address: resolved.recipient.address,
    ...Object.fromEntries(Object.entries(typed).filter(([, v]) => String(v).trim() !== '')), // what HR typed wins over the record
    ...(input.joining_date ? { joining_date: render.longDate(input.joining_date) } : {}), // the date picked on the form wins over the record
  };
  // the salary break-up comes from the Salary template and the annual CTC the letter asks for
  // a salary table (Basic / HRA / Special Allowance rows) that was never converted still fills itself: no "Turn blanks into fields" step needed
  const { template: st } = await salaryFields(orgId);
  const tableBody = blanks.fillSalaryRows(template.body || '', st.components, render.salaryKey).body;
  const usesSalary = render.fieldsIn(template.subject, tableBody).some((k) => k.startsWith('salary_'));
  if (usesSalary) {
    const ctc = render.amountOf(render.CTC_KEYS.map((k) => values[k]).find((v) => render.amountOf(v) > 0));
    if (ctc > 0) {
      const parts = salaryTemplate.componentsFor(st, ctc);
      for (const c of st.components) values[render.salaryKey(c.name)] = render.rupees(parts[c.name]);
      values.salary_total = render.rupees(ctc);
    }
  }
  const subject = render.fill(template.subject || '', values);
  const body = render.fill(tableBody, values);
  const missing = [...new Set([...subject.missing, ...body.missing])].filter((k) => k !== 'serial_number');
  const needs = render.fieldsIn(template.subject, tableBody);
  // what goes on the letterhead, kept on the letter so it reads the same years later
  const letterhead = {
    legal_name: legalName || null,
    registration_info: office?.registration_info || null,
    office: office ? { id: office.id, name: office.name, city: office.city, country: office.country, address: office.address } : null,
    offices: offices.map((o) => ({ id: o.id, name: o.name, city: o.city, country: o.country, address: o.address })),
  };
  // HR is asked for every field the company and the person's record cannot fill, including a record field that is empty
  // (no designation on file, say). The joining date has its own date box; typing a value does not remove the box.
  const filled = {
    ...resolved.values, company_name: legalName, company_address: office?.address, office_name: office?.name, office_address: office?.address, date: issuedOn,
    recipient_name: resolved.recipient.name, recipient_email: resolved.recipient.email, recipient_address: resolved.recipient.address,
  };
  const manual = needs.filter((k) => !['serial_number', 'joining_date'].includes(k) && !k.startsWith('salary_') && !String(filled[k] ?? '').trim());
  return { office, letterhead, template, recipient: resolved.recipient, issuedOn, values, subject: subject.text, body: body.text, missing, needs, manual, record_joining_date: resolved.joined_at || null };
}

async function preview(orgId, input, opts = {}) {
  const c = await compose(orgId, input, opts);
  if (c.error) return { error: c.error };
  const { build } = render.serialParts(c.template.serial_format, { prefix: c.office?.letter_prefix || c.template.serial_prefix, issuedOn: toDate(c.issuedOn), office: c.office?.name });
  // what HR is asked to type, with the labels and hints the template gave its own fields
  const defined = new Map((Array.isArray(c.template.custom_fields) ? c.template.custom_fields : []).map((f) => [f.key, f]));
  // an empty record field (Designation, say) is asked for under its own name
  const standard = new Map([...render.COMMON_FIELDS, ...render.EMPLOYEE_FIELDS, ...render.RECIPIENT_FIELDS]);
  const field_info = c.manual.map((key) => ({ key, label: defined.get(key)?.label || standard.get(key) || key.replace(/_/g, ' '), hint: defined.get(key)?.hint || null, custom: defined.has(key) }));
  return { preview: { subject: c.subject, body: c.body, missing: c.missing, fields_needed: c.needs, uses_joining_date: c.needs.includes('joining_date'), record_joining_date: c.record_joining_date, fields_to_type: c.manual, field_info, example_serial: build(1), office: c.office ? { id: c.office.id, name: c.office.name, legal_name: c.office.legal_name || null } : null, recipient: c.recipient, issued_on: c.issuedOn } };
}

// ---- issuing -----------------------------------------------------------------------------------------------------------------

/** Next number of a series, atomically: two HR people issuing at once never get the same one. */
async function nextNumber(tx, orgId, series) {
  const rows = await tx.$queryRaw`
    INSERT INTO letter_counters (org_id, series, last_number) VALUES (${orgId}::uuid, ${series}, 1)
    ON CONFLICT (org_id, series) DO UPDATE SET last_number = letter_counters.last_number + 1
    RETURNING last_number`;
  return Number(rows[0].last_number);
}

async function issue(orgId, user, input) {
  const first = await compose(orgId, input);
  if (first.error) return { error: first.error };
  if (first.missing.length) return { error: 'missing_fields', missing: first.missing };
  const { series, build } = render.serialParts(first.template.serial_format, { prefix: first.office?.letter_prefix || first.template.serial_prefix, issuedOn: toDate(first.issuedOn), office: first.office?.name });
  const letter = await prisma.$transaction(async (tx) => {
    const seq = await nextNumber(tx, orgId, series);
    const serial = build(seq);
    const done = await compose(orgId, input, { serial });
    return tx.letter.create({
      data: {
        org_id: orgId, template_id: first.template.id, template_name: first.template.name, kind: first.template.kind, serial_number: serial, serial_series: series, serial_seq: seq,
        recipient_type: done.recipient.type, org_membership_id: done.recipient.org_membership_id || null, account_id: done.recipient.account_id || null,
        recipient_name: done.recipient.name, recipient_email: done.recipient.email || null, recipient_address: done.recipient.address || null,
        location_id: done.office?.id || null, letterhead: done.letterhead,
        fields: Object.fromEntries(Object.entries(done.values).filter(([, v]) => v !== undefined && v !== null)),
        subject: done.subject || null, body: done.body, signatory_name: first.template.signatory_name, signatory_title: first.template.signatory_title,
        issued_on: toDate(done.issuedOn), created_by: user.id,
      },
    });
  });
  return { letter: viewLetter(letter, { withBody: true }) };
}

async function list(orgId, q = {}) {
  const rows = await prisma.letter.findMany({
    where: {
      org_id: orgId,
      ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status } : {}), ...(q.org_membership_id ? { org_membership_id: q.org_membership_id } : {}), ...(q.account_id ? { account_id: q.account_id } : {}),
      ...(q.from || q.to ? { issued_on: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {}),
      ...(q.q ? { OR: [{ serial_number: { contains: q.q, mode: 'insensitive' } }, { recipient_name: { contains: q.q, mode: 'insensitive' } }, { template_name: { contains: q.q, mode: 'insensitive' } }] } : {}),
    },
    orderBy: [{ issued_on: 'desc' }, { created_at: 'desc' }], take: 500,
  });
  // "Sign & send": letters still waiting for the signatory, and who that is
  const ids = rows.map((l) => l.id);
  const requests = ids.length ? await prisma.signatureRequest.findMany({ where: { org_id: orgId, letter_id: { in: ids }, status: { in: ['pending', 'signed'] } }, select: { letter_id: true, status: true, signer_user_id: true, created_at: true, signed_at: true, recipient_token_hash: true, recipient_signed_at: true, recipient_signed_name: true } }) : [];
  const waiting = requests.filter((q) => q.status === 'pending');
  // the person's own signature: done once is done; else a link still waiting for them
  const recipientState = new Map();
  for (const q of requests) {
    if (q.recipient_signed_at) recipientState.set(q.letter_id, { state: 'signed', at: q.recipient_signed_at, name: q.recipient_signed_name });
    else if (q.recipient_token_hash && recipientState.get(q.letter_id)?.state !== 'signed') recipientState.set(q.letter_id, { state: 'waiting', at: q.signed_at });
  }
  const signerIds = [...new Set(waiting.map((w) => w.signer_user_id))];
  const names = signerIds.length ? new Map((await prisma.user.findMany({ where: { id: { in: signerIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name])) : new Map();
  const byLetter = new Map(waiting.map((w) => [w.letter_id, { signer: names.get(w.signer_user_id) || null, since: w.created_at }]));
  return rows.map((l) => ({ ...viewLetter(l), waiting_signature: byLetter.get(l.id) || null, recipient_signature: recipientState.get(l.id) || null }));
}

async function get(orgId, id) {
  const l = await prisma.letter.findFirst({ where: { id, org_id: orgId } });
  return l ? { letter: viewLetter(l, { withBody: true }), raw: l } : null;
}

// ---- correcting an issued letter ----------------------------------------------------------------------------------------------
// A mistake is corrected on the letter itself: same serial number, person, template and office. Once somebody has signed it or it has been
// emailed, their copy exists outside the system, so it can no longer be changed (cancel it and issue a new one).

/** The letter and whether it may still be changed: { letter } or { error }. */
async function editableLetter(orgId, id) {
  const l = await prisma.letter.findFirst({ where: { id, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  if (l.status === 'cancelled') return { error: 'letter_cancelled' };
  const signed = await prisma.signatureRequest.count({ where: { org_id: orgId, letter_id: id, OR: [{ status: 'signed' }, { recipient_signed_at: { not: null } }] } });
  if (signed || l.sent_at) return { error: 'already_signed' };
  return { letter: l };
}

const recipientOf = (l) => (l.recipient_type === 'employee'
  ? { type: 'employee', org_membership_id: l.org_membership_id, address: l.recipient_address || undefined }
  : l.recipient_type === 'vendor'
    ? { type: 'vendor', account_id: l.account_id, email: l.recipient_email || undefined, address: l.recipient_address || undefined }
    : { type: l.recipient_type, name: l.recipient_name, email: l.recipient_email || undefined, address: l.recipient_address || undefined });

/** What the edit form starts from: what was typed and picked when the letter was made. */
async function editForm(orgId, id) {
  const found = await editableLetter(orgId, id);
  if (found.error) return found;
  const l = found.letter;
  const stored = l.fields || {};
  const base = { template_id: l.template_id, recipient: recipientOf(l), location_id: l.location_id, issued_on: ymd(l.issued_on), fields: {} };
  const c = await compose(orgId, base, { serial: l.serial_number, existing: true });
  if (c.error) return { error: c.error };
  // only what a person typed goes back into the boxes; company, date, record details and salary rows are worked out again
  const fields = Object.fromEntries(c.manual.filter((k) => stored[k] !== undefined).map((k) => [k, String(stored[k])]));
  if (stored.office_name && stored.office_name !== c.office?.name) fields.office_name = String(stored.office_name);
  let joiningDate = null;
  if (stored.joining_date && stored.joining_date !== render.longDate(c.record_joining_date)) {
    const t = Date.parse(`${stored.joining_date} UTC`);
    if (!Number.isNaN(t)) joiningDate = ymd(t);
  }
  const input = { ...base, fields, ...(joiningDate ? { joining_date: joiningDate } : {}) };
  const again = await compose(orgId, input, { serial: l.serial_number, existing: true });
  return {
    form: {
      id: l.id, serial_number: l.serial_number, template_name: l.template_name, recipient_name: l.recipient_name, input,
      // the wording differs from what the form produces (changed by hand before, or the template has changed since): keep it unless HR says otherwise
      body: l.body, subject: l.subject, own_wording: again.body !== l.body || (l.subject || '') !== (again.subject || ''),
    },
  };
}

/** The input of a correction: what HR sent, with the person, template and office held to the letter's own. */
const lockedInput = (l, input) => ({ ...input, template_id: l.template_id, recipient: recipientOf(l), location_id: l.location_id });

async function previewEdit(orgId, id, input) {
  const found = await editableLetter(orgId, id);
  if (found.error) return found;
  return preview(orgId, lockedInput(found.letter, input), { serial: found.letter.serial_number, existing: true });
}

async function update(orgId, user, id, input, { body: ownBody, subject: ownSubject } = {}) {
  const found = await editableLetter(orgId, id);
  if (found.error) return found;
  const l = found.letter;
  const c = await compose(orgId, lockedInput(l, input), { serial: l.serial_number, existing: true });
  if (c.error) return { error: c.error };
  let body = c.body;
  let subject = c.subject;
  let missing = c.missing;
  if (ownSubject !== undefined) subject = String(ownSubject || '').trim();
  if (ownBody !== undefined || ownSubject !== undefined) missing = render.fieldsIn(subject, body);
  if (ownBody !== undefined) {
    const cleaned = cleanBody({ body: ownBody });
    if (cleaned.error || !cleaned.body.trim()) return { error: 'empty_letter' };
    body = cleaned.body;
    missing = render.fieldsIn(subject, body); // wording typed by hand must not keep a {{blank}}
  }
  if (missing.length) return { error: 'missing_fields', missing };
  const [, row] = await prisma.$transaction([
    // a signature still waiting was asked for the old text: it is withdrawn, and the letter is sent again after the correction
    prisma.signatureRequest.updateMany({ where: { org_id: orgId, letter_id: id, status: 'pending' }, data: { status: 'cancelled', decline_reason: 'The letter was corrected; send it again' } }),
    prisma.letter.update({
      where: { id },
      data: {
        recipient_name: c.recipient.name, recipient_email: c.recipient.email || null, recipient_address: c.recipient.address || null,
        letterhead: c.letterhead, fields: Object.fromEntries(Object.entries(c.values).filter(([, v]) => v !== undefined && v !== null)),
        subject: subject || null, body, issued_on: toDate(c.issuedOn),
      },
    }),
    prisma.auditLog.create({
      data: {
        actor_id: user.id, org_id: orgId, action: 'letter_edit', entity_type: 'letter', entity_id: id,
        reason: `${l.serial_number} (${l.template_name}, ${l.recipient_name}) edited`,
        snapshot: JSON.parse(JSON.stringify(l)), // the letter as it was before the change
      },
    }),
  ]);
  return { letter: viewLetter(row, { withBody: true }) };
}

async function cancel(orgId, user, id, reason) {
  const l = await prisma.letter.findFirst({ where: { id, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  if (l.status === 'cancelled') return { error: 'already_cancelled' };
  const row = await prisma.letter.update({ where: { id }, data: { status: 'cancelled', cancelled_reason: reason, cancelled_by: user.id, cancelled_at: new Date() } });
  return { letter: viewLetter(row, { withBody: true }) };
}

/**
 * Delete a letter that was generated by mistake: it leaves the list for good. Its serial number is not reused (the counter
 * only moves forward), a signature still pending for it is withdrawn, and the whole letter is kept in the audit log.
 */
async function remove(orgId, user, id, reason) {
  const l = await prisma.letter.findFirst({ where: { id, org_id: orgId } });
  if (!l) return { error: 'not_found' };
  await prisma.$transaction([
    prisma.signatureRequest.updateMany({ where: { org_id: orgId, letter_id: id, status: 'pending' }, data: { status: 'cancelled', decline_reason: 'The letter was deleted' } }),
    prisma.letter.delete({ where: { id } }),
    prisma.auditLog.create({
      data: {
        actor_id: user.id, org_id: orgId, action: 'letter_delete', entity_type: 'letter', entity_id: id,
        reason: `${l.serial_number} (${l.template_name}, ${l.recipient_name}) deleted: ${reason}`,
        snapshot: JSON.parse(JSON.stringify(l)), // the letter as it was (text, serial, recipient)
      },
    }),
  ]);
  return { ok: true, serial_number: l.serial_number };
}

module.exports = {
  KINDS, AUDIENCES, templateSchema, templateUpdateSchema, letterInputSchema, recipientSchema,
  listTemplates, createTemplate, updateTemplate, removeTemplate, blanksPreview, convertBlanks, fieldCatalog, searchRecipients, preview, issue, list, get, cancel, remove, viewLetter,
  editForm, previewEdit, update,
};
