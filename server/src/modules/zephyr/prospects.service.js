const { z } = require('zod');
const prisma = require('../../config/db');
const { writeAudit } = require('./audit');
const serviceTypes = require('./serviceTypes');
const leads = require('./leads.service');

// Automated lead prospects (docs/features/ZEPHYR-LEAD-AUTOMATION.md). The n8n workflow finds companies and decision makers with AI and
// stores them here, apart from the sales pipeline. A person reviews them; "Move to Leads" creates a normal Zephyr lead.
//   new -> reviewed -> mailed -> replied | bounced      rejected (a person said no)      promoted (became a lead)
// Nothing is mailed before a person has reviewed it: the automation cannot move a prospect to `mailed` unless it is reviewed.
const STATUSES = ['new', 'reviewed', 'mailed', 'replied', 'bounced', 'rejected', 'promoted'];
const AUTOMATION_STATUSES = ['mailed', 'replied', 'bounced'];
const MAX_BATCH = 200;

const clean = (max) => z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max).nullable().optional());
const urlField = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
  z.string().max(500).refine((v) => /^https?:\/\/\S+$/i.test(v), 'Must be a web address starting with http:// or https://').nullable().optional()
);
const emailField = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
  z.string().email().max(200).nullable().optional()
);

const KINDS = ['company', 'individual'];
const prospectFields = {
  kind: z.enum(KINDS).default('company'),
  company: clean(200),
  website: clean(300),
  person_name: clean(200),
  role: clean(200),
  email: emailField,
  phone: clean(40),
  linkedin_url: urlField,
  source_url: urlField,
  city: clean(120),
  industry: clean(120),
  investor_type: clean(120),
  interest: clean(500),
};
// A company is named by its company, an individual by the person: the other one is not needed.
const needsName = (r, ctx) => {
  if (r.kind === 'individual' ? !r.person_name : !r.company) ctx.addIssue({ code: 'custom', path: [r.kind === 'individual' ? 'person_name' : 'company'], message: r.kind === 'individual' ? 'an individual needs the person name' : 'a company needs the company name' });
};
// One row of an automation batch. A row without a source link is refused: that is how wrong AI answers are kept out.
const rowSchema = z.object(prospectFields).superRefine(needsName);
const ingestSchema = z.object({
  run_id: clean(80),
  industry: clean(120),
  city: clean(120),
  prospects: z.array(z.unknown()).min(1).max(MAX_BATCH),
});
const editSchema = z.object({ ...prospectFields, notes: clean(2000) }).partial();
const automationPatchSchema = z
  .object({
    email: emailField,
    phone: clean(40),
    linkedin_url: urlField,
    status: z.enum(AUTOMATION_STATUSES),
    channel: clean(40),
    last_contacted_at: z.string().datetime({ offset: true }).optional(),
    notes: clean(2000),
  })
  .partial();
const listQuerySchema = z.object({
  status: z.enum([...STATUSES, 'open']).optional(),
  run_id: z.string().trim().max(80).optional(),
  q: z.string().trim().max(100).optional(),
  city: z.string().trim().max(120).optional(),
  kind: z.enum(KINDS).optional(),
  needs_contact: z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean()).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
const bulkActionSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), action: z.enum(['review', 'unreview', 'reject']), reason: clean(500) });
const promoteSchema = z.object({ service_type: serviceTypes.serviceKey, owner_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()) });

const slug = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function domainOf(website) {
  if (!website) return null;
  const host = String(website).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return host && host.includes('.') ? host : null;
}
// One company + one person = one prospect. An individual investor is one person: the same LinkedIn profile, else the same name in the same city.
const linkedinId = (u) => String(u || '').toLowerCase().replace(/^[a-z]+:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
const dedupeKey = (row) => (row.kind === 'individual'
  ? `person|${linkedinId(row.linkedin_url) ? slug(linkedinId(row.linkedin_url)) : `${slug(row.person_name)}-${slug(row.city) || '-'}`}`
  : `${domainOf(row.website) || slug(row.company)}|${slug(row.person_name) || '-'}`);

// What the list shows as the name: the company, or for an individual investor the person.
const displayName = (p) => (p.kind === 'individual' ? p.person_name : p.company) || p.company || p.person_name || '';
function view(p) {
  return { ...p, display_name: displayName(p), needs_contact: !p.email };
}

/** Add a batch from the automation. Returns counts and, per refused row, the reason; one bad row never fails the batch. */
async function ingest(orgId, input) {
  const stats = { created: 0, updated: 0, duplicates: 0, rejected: [] };
  const seen = new Set();
  for (const [index, raw] of input.prospects.entries()) {
    const parsed = rowSchema.safeParse({ city: input.city, industry: input.industry, ...(raw && typeof raw === 'object' ? raw : {}) });
    if (!parsed.success) {
      stats.rejected.push({ index, reason: parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`).join('; ') });
      continue;
    }
    const row = parsed.data;
    if (!row.source_url) {
      stats.rejected.push({ index, reason: 'source_url: a source link is required' });
      continue;
    }
    const key = dedupeKey(row);
    if (seen.has(key)) {
      stats.duplicates += 1;
      continue;
    }
    seen.add(key);
    const existing = await prisma.zxLeadProspect.findFirst({
      where: { org_id: orgId, OR: [{ dedupe_key: key }, ...(row.email ? [{ email: row.email }] : [])] },
    });
    if (existing) {
      // Fill only what is still empty; a person's edits and the review status are never overwritten.
      const fill = {};
      for (const f of ['company', 'website', 'person_name', 'role', 'email', 'phone', 'linkedin_url', 'city', 'industry', 'investor_type', 'interest']) {
        if (!existing[f] && row[f]) fill[f] = row[f];
      }
      if (existing.deleted_at || !Object.keys(fill).length) {
        stats.duplicates += 1;
      } else {
        await prisma.zxLeadProspect.update({ where: { id: existing.id }, data: fill });
        stats.updated += 1;
      }
      continue;
    }
    try {
      await prisma.zxLeadProspect.create({ data: { org_id: orgId, run_id: input.run_id || null, dedupe_key: key, ...row } });
      stats.created += 1;
    } catch (err) {
      if (err.code === 'P2002') stats.duplicates += 1;
      else throw err;
    }
  }
  return stats;
}

function whereFor(orgId, query) {
  return {
    org_id: orgId,
    deleted_at: null,
    ...(query.status === 'open' ? { status: { in: ['new', 'reviewed'] } } : query.status ? { status: query.status } : {}),
    ...(query.run_id ? { run_id: query.run_id } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.city ? { city: { contains: query.city, mode: 'insensitive' } } : {}),
    ...(query.needs_contact ? { email: null } : {}),
    ...(query.q ? { OR: ['company', 'person_name', 'role', 'email', 'city', 'industry', 'investor_type'].map((f) => ({ [f]: { contains: query.q, mode: 'insensitive' } })) } : {}),
  };
}

async function list(orgId, query) {
  const rows = await prisma.zxLeadProspect.findMany({ where: whereFor(orgId, query), orderBy: [{ created_at: 'desc' }, { company: 'asc' }], take: query.limit });
  return rows.map(view);
}

async function summary(orgId) {
  const groups = await prisma.zxLeadProspect.groupBy({ by: ['status'], where: { org_id: orgId, deleted_at: null }, _count: { _all: true } });
  const by_status = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const g of groups) by_status[g.status] = g._count._all;
  const needs_contact = await prisma.zxLeadProspect.count({ where: { org_id: orgId, deleted_at: null, email: null, status: { in: ['new', 'reviewed'] } } });
  const kinds = await prisma.zxLeadProspect.groupBy({ by: ['kind'], where: { org_id: orgId, deleted_at: null, status: { in: ['new', 'reviewed'] } }, _count: { _all: true } });
  const by_kind = { company: 0, individual: 0, ...Object.fromEntries(kinds.map((k) => [k.kind, k._count._all])) };
  return { total: Object.values(by_status).reduce((a, b) => a + b, 0), by_status, needs_contact, by_kind };
}

async function findOne(orgId, id) {
  return prisma.zxLeadProspect.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
}

// A person corrects a prospect before it moves on. A promoted prospect is now a lead and is edited there.
async function update(orgId, actorId, id, input) {
  const before = await findOne(orgId, id);
  if (!before) return { error: 'not_found' };
  if (before.status === 'promoted') return { error: 'promoted' };
  const data = { ...input };
  const next = { kind: data.kind ?? before.kind, company: data.company !== undefined ? data.company : before.company, person_name: data.person_name !== undefined ? data.person_name : before.person_name };
  if (next.kind === 'individual' ? !next.person_name : !next.company) return { error: 'name_required' };
  if (['kind', 'company', 'website', 'person_name', 'linkedin_url', 'city'].some((f) => data[f] !== undefined)) {
    data.dedupe_key = dedupeKey({ ...next, website: data.website !== undefined ? data.website : before.website, linkedin_url: data.linkedin_url !== undefined ? data.linkedin_url : before.linkedin_url, city: data.city !== undefined ? data.city : before.city });
  }
  try {
    const row = await prisma.zxLeadProspect.update({ where: { id }, data });
    return { prospect: view(row) };
  } catch (err) {
    if (err.code === 'P2002') return { error: 'duplicate' };
    throw err;
  }
}

// The automation reports back: contact details it found, and the outreach result. Mail is only recorded for a prospect a person reviewed.
async function automationUpdate(orgId, id, input) {
  const before = await findOne(orgId, id);
  if (!before) return { error: 'not_found' };
  if (['rejected', 'promoted'].includes(before.status)) return { error: 'locked' };
  const data = {};
  for (const f of ['email', 'phone', 'linkedin_url', 'channel', 'notes']) if (input[f] !== undefined) data[f] = input[f];
  if (input.last_contacted_at) data.last_contacted_at = new Date(input.last_contacted_at);
  if (input.status) {
    if (input.status === 'mailed' && !['reviewed', 'mailed'].includes(before.status)) return { error: 'not_reviewed' };
    if (['replied', 'bounced'].includes(input.status) && !['mailed', 'replied', 'bounced'].includes(before.status)) return { error: 'not_mailed' };
    data.status = input.status;
    if (input.status === 'mailed' && !data.last_contacted_at) data.last_contacted_at = new Date();
  }
  try {
    const row = await prisma.zxLeadProspect.update({ where: { id }, data });
    return { prospect: view(row) };
  } catch (err) {
    if (err.code === 'P2002') return { error: 'duplicate' };
    throw err;
  }
}

// Review / un-review / reject, for one or many. Returns how many changed; rows already in a later stage are left alone.
async function bulkAction(orgId, actorId, input) {
  const from = input.action === 'review' ? ['new'] : input.action === 'unreview' ? ['reviewed'] : ['new', 'reviewed', 'bounced'];
  const to = input.action === 'review' ? 'reviewed' : input.action === 'unreview' ? 'new' : 'rejected';
  const res = await prisma.zxLeadProspect.updateMany({
    where: { id: { in: input.ids }, org_id: orgId, deleted_at: null, status: { in: from } },
    data: { status: to, reviewed_by: actorId, reviewed_at: new Date(), ...(input.action === 'reject' && input.reason ? { notes: input.reason } : {}) },
  });
  await writeAudit(null, { orgId, actorId, entity: 'prospect', action: input.action, after: { count: res.count, ids: input.ids.slice(0, 50) }, reason: input.reason });
  return { changed: res.count, requested: input.ids.length };
}

// "Move to Leads": the prospect becomes a normal Zephyr lead (source "Automation") and is marked promoted. Claimed first so a double click makes one lead.
async function promote(orgId, actorId, id, input) {
  const prospect = await findOne(orgId, id);
  if (!prospect) return { error: 'not_found' };
  const claim = await prisma.zxLeadProspect.updateMany({
    where: { id, org_id: orgId, deleted_at: null, status: { in: ['new', 'reviewed', 'mailed', 'replied', 'bounced'] } },
    data: { status: 'promoted', reviewed_by: actorId, reviewed_at: new Date() },
  });
  if (!claim.count) return { error: prospect.status === 'promoted' ? 'already_promoted' : 'rejected' };
  const details = [
    prospect.role && { label: 'Role', value: prospect.role },
    prospect.source_url && { label: 'Source link', value: prospect.source_url },
    prospect.linkedin_url && { label: 'LinkedIn', value: prospect.linkedin_url },
    prospect.website && { label: 'Website', value: prospect.website },
    prospect.industry && { label: 'Industry', value: prospect.industry },
    prospect.investor_type && { label: 'Investor type', value: prospect.investor_type },
    prospect.interest && { label: 'Real estate interest', value: prospect.interest },
    { label: 'Type', value: prospect.kind === 'individual' ? 'Individual investor' : 'Company' },
  ].filter(Boolean);
  const payload = leads.createLeadSchema.safeParse({
    name: displayName(prospect),
    service_type: input.service_type,
    company: prospect.company || undefined,
    contact_name: prospect.person_name,
    phone: prospect.phone,
    email: prospect.email,
    city: prospect.city,
    source: 'Automation',
    owner_id: input.owner_id || undefined,
    notes: prospect.notes,
    details: details.length ? details : undefined,
  });
  const result = payload.success ? await leads.create(orgId, actorId, payload.data) : { error: 'invalid', message: payload.error.issues.map((i) => i.message).join('; ') };
  if (result.error) {
    await prisma.zxLeadProspect.update({ where: { id }, data: { status: prospect.status } }); // nothing was created: put it back
    return result;
  }
  await prisma.zxLeadProspect.update({ where: { id }, data: { lead_id: result.lead.id } });
  await writeAudit(null, { orgId, actorId, entity: 'prospect', entityId: id, action: 'promote', after: { lead_id: result.lead.id, code: result.lead.code } });
  return { lead: result.lead, prospect_id: id };
}

async function remove(orgId, actorId, id) {
  const before = await findOne(orgId, id);
  if (!before) return { error: 'not_found' };
  await prisma.zxLeadProspect.update({ where: { id }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'prospect', entityId: id, action: 'delete', before: { kind: before.kind, company: before.company, person_name: before.person_name, status: before.status } });
  return { ok: true };
}

module.exports = {
  STATUSES, KINDS, MAX_BATCH,
  ingestSchema, editSchema, automationPatchSchema, listQuerySchema, bulkActionSchema, promoteSchema,
  ingest, list, summary, update, automationUpdate, bulkAction, promote, remove,
};
