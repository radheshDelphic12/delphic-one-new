const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { enqueue } = require('../../lib/email/outbox');

// Vendor portal (docs/features/VENDOR-PORTAL.md). A vendor's people sign in on their own page with their own login (never a company user):
//  - they see only the requirements the team shared with their company (no client name, no budget);
//  - they put candidates forward; a person in charge approves (then a normal Profile is created, source "vendor") or rejects with a reason;
//  - they see their resources with the VENDOR rate only (never what we charge a client);
//  - they upload invoice files, which the team sees in Finance as "Uploaded by vendor". An upload never creates an invoice by itself.
// Portal data lives in its own tables (vendor_portal_*) and private folders, apart from anything the company's own users read.

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const secret = () => `${env.jwt.accessSecret}::vendor-portal`;
const root = () => path.resolve(env.uploadDir);
const cvDir = () => path.join(root(), 'vendor-cv');
const invoiceDir = () => path.join(root(), 'vendor-invoices');
const ensure = (d) => fs.mkdirSync(d, { recursive: true });
const num = (v) => (v == null ? null : Number(v));
const ext = (name) => (path.extname(String(name || '')).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8) || '.bin');
const CV_EXT = new Set(['.pdf', '.doc', '.docx']);
const INVOICE_EXT = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.xls', '.xlsx', '.doc', '.docx']);

// ---------------------------------------------------------------------------------------------------------------------------
// Sign in

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });

async function login(input) {
  const user = await prisma.vendorPortalUser.findUnique({ where: { email: input.email } });
  if (!user || !user.active || !(await bcrypt.compare(input.password, user.password_hash))) return { error: 'bad_login' };
  const account = await prisma.account.findFirst({ where: { id: user.vendor_account_id, type: 'vendor' }, select: { id: true, name: true } });
  if (!account) return { error: 'bad_login' };
  await prisma.vendorPortalUser.update({ where: { id: user.id }, data: { last_login_at: new Date() } });
  const token = jwt.sign({ vpu: user.id, kind: 'vendor-portal' }, secret(), { expiresIn: '12h' });
  return { token, user: shape(user, account) };
}

// ---- forgot password: an emailed link, valid for an hour; only the hash of the token is stored; the answer never says whether the email exists
const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email() });
const resetSchema = z.object({ token: z.string().min(20).max(200), password: z.string().min(8, 'Use at least 8 characters').max(100) });
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const RESET_MINUTES = 60;

async function forgotPassword(email) {
  const user = await prisma.vendorPortalUser.findUnique({ where: { email } });
  if (!user || !user.active) return { ok: true };
  // one request a minute per login (the link of the last one stays valid)
  if (user.reset_expires_at && user.reset_expires_at.getTime() - Date.now() > (RESET_MINUTES - 1) * 60000) return { ok: true };
  const token = crypto.randomBytes(32).toString('hex');
  await prisma.vendorPortalUser.update({ where: { id: user.id }, data: { reset_token_hash: hashToken(token), reset_expires_at: new Date(Date.now() + RESET_MINUTES * 60000) } });
  const link = `${env.corsOrigin.replace(/\/$/, '')}/vendor-portal?reset=${token}`;
  await enqueue(prisma, {
    orgId: user.org_id, kind: 'vendor_portal_password_reset', to: { email: user.email, name: user.name },
    subject: 'Reset your vendor portal password',
    text: `Hi ${user.name},

Use this link to choose a new password for the vendor portal. It works for ${RESET_MINUTES} minutes:
${link}

If you did not ask for this, ignore this email; your password stays as it is.`,
  });
  return { ok: true };
}

async function resetPassword({ token, password }) {
  const user = await prisma.vendorPortalUser.findFirst({ where: { reset_token_hash: hashToken(token), reset_expires_at: { gt: new Date() }, active: true } });
  if (!user) return { error: 'bad_reset_link' };
  await prisma.vendorPortalUser.update({ where: { id: user.id }, data: { password_hash: await bcrypt.hash(password, 10), reset_token_hash: null, reset_expires_at: null } });
  return { ok: true };
}

const shape = (u, account) => ({ id: u.id, name: u.name, email: u.email, vendor: account ? { id: account.id, name: account.name } : null });

/** Reads a portal token; returns the live portal user (active, vendor still exists) or null. */
async function userFromToken(token) {
  let payload;
  try { payload = jwt.verify(token, secret()); } catch { return null; }
  if (payload.kind !== 'vendor-portal') return null;
  const user = await prisma.vendorPortalUser.findUnique({ where: { id: payload.vpu } });
  if (!user || !user.active) return null;
  const account = await prisma.account.findFirst({ where: { id: user.vendor_account_id, type: 'vendor' }, select: { id: true, name: true } });
  if (!account) return null;
  return { ...user, vendor_name: account.name };
}

const me = (u) => ({ id: u.id, name: u.name, email: u.email, vendor: { id: u.vendor_account_id, name: u.vendor_name } });

// ---------------------------------------------------------------------------------------------------------------------------
// What the vendor sees

const reqShape = (r, mine) => ({
  id: r.id, title: r.title, designation: r.designation, description: r.description || r.job_description,
  skills: [...(r.primary_tech_stack || []), ...(r.secondary_tech_stack || [])],
  experience_min: num(r.experience_min), experience_max: num(r.experience_max),
  work_mode: r.work_mode, work_location: r.work_location, engagement_type: r.engagement_type,
  contract_duration_months: r.contract_duration_months, seats_total: r.seats_total, notice_period_max_days: r.notice_period_max_days,
  start_date_target: r.start_date_target ? r.start_date_target.toISOString().slice(0, 10) : null,
  submitted: mine, // deliberately no client name, budget or billing detail
});

async function portalRequirements(u) {
  const shares = await prisma.vendorRequirementShare.findMany({ where: { org_id: u.org_id, vendor_account_id: u.vendor_account_id }, select: { requirement_id: true } });
  if (!shares.length) return [];
  const rows = await prisma.requirement.findMany({ where: { id: { in: shares.map((s) => s.requirement_id) }, status: { in: ['open', 'in_progress'] } }, orderBy: { created_at: 'desc' } });
  const counts = await prisma.vendorSubmission.groupBy({ by: ['requirement_id'], where: { vendor_account_id: u.vendor_account_id, requirement_id: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
  const byReq = new Map(counts.map((c) => [c.requirement_id, c._count._all]));
  return rows.map((r) => reqShape(r, byReq.get(r.id) || 0));
}

const decimalOpt = z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), z.number().min(0).max(1e10).optional());
const intOpt = z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), z.number().int().min(0).max(1000).optional());
const strOpt = (n) => z.preprocess((v) => (v == null || String(v).trim() === '' ? undefined : String(v).trim()), z.string().max(n).optional());
const submissionSchema = z.object({
  requirement_id: z.string().uuid(),
  candidate_name: z.string().trim().min(1, 'Candidate name is required').max(120),
  email: z.preprocess((v) => (v == null || String(v).trim() === '' ? undefined : String(v).trim().toLowerCase()), z.string().email('Enter a valid email').optional()),
  phone: strOpt(30), current_company: strOpt(120), current_location: strOpt(120),
  total_experience_years: z.preprocess((v) => Number(v), z.number().min(0, 'Enter the total experience').max(60)),
  relevant_experience_years: decimalOpt,
  skills: z.preprocess((v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean), z.array(z.string().max(60)).max(40)),
  current_ctc: decimalOpt, expected_ctc: decimalOpt, notice_period_days: intOpt, vendor_rate: decimalOpt,
  vendor_rate_currency: z.enum(['INR', 'USD', 'AED', 'EUR', 'GBP']).default('INR'),
  linkedin_url: strOpt(300), cv_url: strOpt(500), notes: strOpt(2000),
});

const subShape = (s, extra = {}) => ({
  id: s.id, requirement_id: s.requirement_id, candidate_name: s.candidate_name, email: s.email, phone: s.phone,
  current_company: s.current_company, current_location: s.current_location,
  total_experience_years: num(s.total_experience_years), relevant_experience_years: num(s.relevant_experience_years),
  skills: s.skills, current_ctc: num(s.current_ctc), expected_ctc: num(s.expected_ctc), notice_period_days: s.notice_period_days,
  vendor_rate: num(s.vendor_rate), vendor_rate_currency: s.vendor_rate_currency, linkedin_url: s.linkedin_url,
  cv_url: s.cv_url, has_cv_file: Boolean(s.cv_file_path), cv_file_name: s.cv_file_name, notes: s.notes,
  status: s.status, decision_note: s.decision_note, decided_at: s.decided_at, created_at: s.created_at, profile_id: s.profile_id || null, ...extra,
});

async function createSubmission(u, input, file) {
  const shared = await prisma.vendorRequirementShare.findFirst({ where: { org_id: u.org_id, vendor_account_id: u.vendor_account_id, requirement_id: input.requirement_id } });
  const req = shared ? await prisma.requirement.findFirst({ where: { id: input.requirement_id, status: { in: ['open', 'in_progress'] } }, select: { id: true } }) : null;
  if (!req) return { error: 'requirement_not_available' };
  if (!file && !input.cv_url) return { error: 'cv_required' };
  if (file && (!CV_EXT.has(ext(file.originalname)) || file.size > MAX_FILE_BYTES)) return { error: file.size > MAX_FILE_BYTES ? 'file_too_large' : 'bad_cv_type' };
  const dup = await prisma.vendorSubmission.findFirst({
    where: {
      requirement_id: input.requirement_id, vendor_account_id: u.vendor_account_id, status: { in: ['pending_review', 'approved'] },
      OR: [...(input.email ? [{ email: { equals: input.email, mode: 'insensitive' } }] : []), ...(input.phone ? [{ phone: input.phone }] : [])],
    },
  });
  if (dup) return { error: 'duplicate' };
  let stored = null;
  if (file) {
    ensure(cvDir());
    stored = `${crypto.randomUUID()}${ext(file.originalname)}`;
    fs.writeFileSync(path.join(cvDir(), stored), file.buffer);
  }
  const { requirement_id, ...rest } = input;
  const row = await prisma.vendorSubmission.create({
    data: { ...rest, org_id: u.org_id, requirement_id, vendor_account_id: u.vendor_account_id, portal_user_id: u.id, cv_file_path: stored, cv_file_name: file ? String(file.originalname).slice(0, 200) : null },
  });
  await notifyContact(u, row, input.requirement_id);
  return { submission: subShape(row) };
}

/** Tell the vendor's point of contact (the owner of the vendor account; the admins when it has none) that a candidate is waiting. Never fails the submission. */
async function notifyContact(u, row, requirementId) {
  try {
    const account = await prisma.account.findUnique({ where: { id: u.vendor_account_id }, select: { owner_id: true, name: true } });
    let userIds = account?.owner_id ? [account.owner_id] : [];
    if (!userIds.length) userIds = (await prisma.orgMembership.findMany({ where: { org_id: u.org_id, role: 'admin', deleted_at: null }, select: { person_id: true } })).map((m) => m.person_id);
    userIds = [...new Set(userIds)];
    if (!userIds.length) return;
    const muted = await prisma.notificationPreference.findMany({ where: { user_id: { in: userIds }, type: 'vendor_candidate_submitted', in_app: false }, select: { user_id: true } });
    const off = new Set(muted.map((m) => m.user_id));
    const to = userIds.filter((id) => !off.has(id));
    if (!to.length) return;
    const req = await prisma.requirement.findUnique({ where: { id: requirementId }, select: { title: true } });
    await prisma.notification.createMany({
      data: to.map((user_id) => ({
        user_id, type: 'vendor_candidate_submitted', title: 'Candidate from a vendor', org_id: u.org_id,
        body: `${account?.name || 'A vendor'} put ${row.candidate_name} forward for "${req?.title || 'a requirement'}". Review it under Submissions.`,
        entity_type: 'vendor_submission', entity_id: row.id, metadata: { vendor_account_id: u.vendor_account_id },
      })),
    });
  } catch (err) {
    require('../../config/logger').warn('vendor_candidate_notify_failed', { err: err.message });
  }
}

async function portalSubmissions(u) {
  const rows = await prisma.vendorSubmission.findMany({ where: { vendor_account_id: u.vendor_account_id }, orderBy: { created_at: 'desc' }, take: 300 });
  const reqs = await prisma.requirement.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requirement_id))] } }, select: { id: true, title: true } });
  const title = new Map(reqs.map((r) => [r.id, r.title]));
  return rows.map((r) => subShape(r, { requirement_title: title.get(r.requirement_id) || 'Requirement' }));
}

async function withdrawSubmission(u, id) {
  const row = await prisma.vendorSubmission.findFirst({ where: { id, vendor_account_id: u.vendor_account_id } });
  if (!row) return { error: 'not_found' };
  if (row.status !== 'pending_review') return { error: 'not_pending' };
  await prisma.vendorSubmission.update({ where: { id }, data: { status: 'withdrawn' } });
  return { ok: true };
}

/** A vendor sees its own resources and ONLY the vendor rate (what we pay it), never what a client is billed. */
async function portalResources(u) {
  const rows = await prisma.orgMembership.findMany({
    where: { org_id: u.org_id, vendor_account_id: u.vendor_account_id, worker_type: 'contractor' },
    select: { id: true, employment_status: true, vendor_rate: true, vendor_rate_currency: true, person: { select: { name: true } }, designation: { select: { name: true } } },
    orderBy: { person: { name: 'asc' } },
  });
  return rows.map((m) => ({ id: m.id, name: m.person.name, designation: m.designation?.name || null, status: m.employment_status, vendor_rate: num(m.vendor_rate), currency: m.vendor_rate_currency || 'INR' }));
}

const invoiceSchema = z.object({
  period_month: z.preprocess((v) => Number(v), z.number().int().min(1).max(12)),
  period_year: z.preprocess((v) => Number(v), z.number().int().min(2020).max(2100)),
  invoice_number: strOpt(60), amount: decimalOpt,
  currency: z.enum(['INR', 'USD', 'AED', 'EUR', 'GBP']).default('INR'),
  invoice_date: strOpt(10), notes: strOpt(1000),
});

const invShape = (i, extra = {}) => ({
  id: i.id, vendor_account_id: i.vendor_account_id, period_month: i.period_month, period_year: i.period_year, invoice_number: i.invoice_number,
  invoice_date: i.invoice_date ? i.invoice_date.toISOString().slice(0, 10) : null, amount: num(i.amount), currency: i.currency, notes: i.notes,
  file_name: i.file_name, file_size: i.file_size, status: i.status, review_note: i.review_note, reviewed_at: i.reviewed_at, created_at: i.created_at,
  linked_invoice_id: i.linked_invoice_id || null, edited_at: i.edited_at || null, ...extra,
});

async function createInvoice(u, input, file) {
  if (!file) return { error: 'file_required' };
  if (!INVOICE_EXT.has(ext(file.originalname))) return { error: 'bad_invoice_type' };
  if (file.size > MAX_FILE_BYTES) return { error: 'file_too_large' };
  ensure(invoiceDir());
  const stored = `${crypto.randomUUID()}${ext(file.originalname)}`;
  fs.writeFileSync(path.join(invoiceDir(), stored), file.buffer);
  const row = await prisma.vendorPortalInvoice.create({
    data: {
      org_id: u.org_id, vendor_account_id: u.vendor_account_id, portal_user_id: u.id, period_month: input.period_month, period_year: input.period_year,
      invoice_number: input.invoice_number || null, amount: input.amount ?? null, currency: input.currency, notes: input.notes || null,
      invoice_date: input.invoice_date ? new Date(`${input.invoice_date}T00:00:00Z`) : null,
      file_path: stored, file_name: String(file.originalname).slice(0, 200), file_size: file.size,
    },
  });
  return { invoice: invShape(row) };
}

const portalInvoices = async (u) => (await prisma.vendorPortalInvoice.findMany({ where: { vendor_account_id: u.vendor_account_id }, orderBy: { created_at: 'desc' }, take: 200 })).map((i) => invShape(i));

async function portalInvoiceFile(u, id) {
  const row = await prisma.vendorPortalInvoice.findFirst({ where: { id, vendor_account_id: u.vendor_account_id } });
  return row ? { path: path.join(invoiceDir(), path.basename(row.file_path)), name: row.file_name } : null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The company's side

const userSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(8, 'Use at least 8 characters').max(100),
});
const userPatchSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), active: z.boolean().optional(), password: z.string().min(8).max(100).optional() });

// ---------------------------------------------------------------------------------------------------------------------------
// Bank details: the vendor sends them, the company approves them, then they are the vendor account's bank details (what Finance pays to).

const bankField = (max, pattern, message, normalise = (v) => v) => z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : normalise(v.replace(/[ \t]+/g, ' ').trim())) : v),
  (pattern ? z.string().regex(pattern, message) : z.string()).max(max).nullable().optional()
);
const bankSchema = z.object({
  holder: bankField(120),
  bank_name: bankField(120),
  branch: bankField(120),
  account_number: bankField(34, /^[A-Za-z0-9]{5,34}$/, 'Account number: 5 to 34 letters or digits', (v) => v.replace(/[\s-]/g, '')),
  ifsc: bankField(11, /^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC: 4 letters, a zero, then 6 letters or digits (for example HDFC0001234)', (v) => v.toUpperCase()),
  swift: bankField(11, /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'SWIFT / BIC: 8 or 11 characters (for example HDFCINBB)', (v) => v.toUpperCase()),
  upi_id: bankField(80, /^[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{2,}$/, 'UPI ID looks like name@bank'),
});
const BANK_COLUMNS = { holder: 'vendor_bank_holder', bank_name: 'vendor_bank_name', account_number: 'vendor_bank_account_number', ifsc: 'vendor_bank_ifsc', branch: 'vendor_bank_branch', swift: 'vendor_bank_swift', upi_id: 'vendor_upi_id' };
const maskNumber = (v) => (v ? `${'•'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : null);
const bankView = (r, full) => ({
  holder: r.holder ?? null, bank_name: r.bank_name ?? null, branch: r.branch ?? null, ifsc: r.ifsc ?? null, swift: r.swift ?? null, upi_id: r.upi_id ?? null,
  account_number: full ? r.account_number ?? null : maskNumber(r.account_number), has_account_number: Boolean(r.account_number),
});
const currentBank = (a) => ({ holder: a.vendor_bank_holder, bank_name: a.vendor_bank_name, account_number: a.vendor_bank_account_number, ifsc: a.vendor_bank_ifsc, branch: a.vendor_bank_branch, swift: a.vendor_bank_swift, upi_id: a.vendor_upi_id });
const BANK_SELECT = Object.fromEntries(['id', 'name', 'owner_id', ...Object.values(BANK_COLUMNS)].map((k) => [k, true]));

/** What the vendor sees on its Bank details tab: the details on file (number masked), a request waiting for approval, and the last one turned down. */
async function portalBank(u) {
  const account = await prisma.account.findFirst({ where: { id: u.vendor_account_id, org_id: u.org_id, type: 'vendor' }, select: BANK_SELECT });
  if (!account) return { error: 'not_found' };
  const [pending, rejected] = await Promise.all([
    prisma.vendorBankChangeRequest.findFirst({ where: { vendor_account_id: u.vendor_account_id, status: 'pending' } }),
    prisma.vendorBankChangeRequest.findFirst({ where: { vendor_account_id: u.vendor_account_id, status: 'rejected' }, orderBy: { reviewed_at: 'desc' } }),
  ]);
  const latestApproved = await prisma.vendorBankChangeRequest.findFirst({ where: { vendor_account_id: u.vendor_account_id, status: 'approved' }, orderBy: { reviewed_at: 'desc' }, select: { reviewed_at: true } });
  return {
    current: bankView(currentBank(account), false),
    approved_at: latestApproved?.reviewed_at || null,
    pending: pending ? { ...bankView(pending, false), sent_at: pending.created_at } : null,
    // shown only while it is newer than what is on file and nothing new is waiting
    rejected: !pending && rejected && (!latestApproved || rejected.reviewed_at > latestApproved.reviewed_at) ? { note: rejected.decision_note, at: rejected.reviewed_at } : null,
  };
}

/** The vendor sends (or replaces its waiting) bank details. A blank account number keeps the one on file. */
async function submitBank(u, raw) {
  const input = bankSchema.parse(raw || {});
  const account = await prisma.account.findFirst({ where: { id: u.vendor_account_id, org_id: u.org_id, type: 'vendor' }, select: BANK_SELECT });
  if (!account) return { error: 'not_found' };
  const number = input.account_number || account.vendor_bank_account_number || null;
  if (!input.holder || !input.bank_name || !number) return { error: 'bank_incomplete' };
  if (!input.ifsc && !input.swift) return { error: 'bank_incomplete' };
  const data = { holder: input.holder, bank_name: input.bank_name, branch: input.branch ?? null, ifsc: input.ifsc ?? null, swift: input.swift ?? null, upi_id: input.upi_id ?? null, account_number: input.account_number ?? null };
  const same = Object.entries(BANK_COLUMNS).every(([k, col]) => (k === 'account_number' ? number : data[k] ?? null) === (account[col] ?? null));
  if (same) return { error: 'bank_unchanged' };
  const existing = await prisma.vendorBankChangeRequest.findFirst({ where: { vendor_account_id: u.vendor_account_id, status: 'pending' } });
  const row = existing
    ? await prisma.vendorBankChangeRequest.update({ where: { id: existing.id }, data: { ...data, requested_by: u.id } })
    : await prisma.vendorBankChangeRequest.create({ data: { ...data, org_id: u.org_id, vendor_account_id: u.vendor_account_id, requested_by: u.id } });
  await notifyBankRequest(u, account, row);
  return { request: row };
}

async function withdrawBank(u) {
  const r = await prisma.vendorBankChangeRequest.updateMany({ where: { vendor_account_id: u.vendor_account_id, org_id: u.org_id, status: 'pending' }, data: { status: 'withdrawn' } });
  return r.count ? { ok: true } : { error: 'not_found' };
}

/** Tell the vendor's point of contact (the admins when it has none) that new bank details wait for approval. Never fails the request. */
async function notifyBankRequest(u, account, row) {
  try {
    let userIds = account.owner_id ? [account.owner_id] : [];
    if (!userIds.length) userIds = (await prisma.orgMembership.findMany({ where: { org_id: u.org_id, role: 'admin', deleted_at: null }, select: { person_id: true } })).map((m) => m.person_id);
    userIds = [...new Set(userIds)];
    if (!userIds.length) return;
    await prisma.notification.createMany({
      data: userIds.map((user_id) => ({
        user_id, type: 'vendor_bank_details_submitted', title: 'Vendor bank details to approve', org_id: u.org_id,
        body: `${account.name} sent new bank details. Check and approve them on the vendor's page (Vendor portal card) before payments use them.`,
        entity_type: 'vendor_bank_change_request', entity_id: row.id, metadata: { vendor_account_id: u.vendor_account_id },
      })),
    });
  } catch (err) {
    require('../../config/logger').warn('vendor_bank_notify_failed', { err: err.message });
  }
}

/** The waiting request of a vendor for its portal card in the company app; the full account number only for those who may approve it. */
async function pendingBankFor(orgId, vendorId, full) {
  const r = await prisma.vendorBankChangeRequest.findFirst({ where: { org_id: orgId, vendor_account_id: vendorId, status: 'pending' } });
  if (!r) return null;
  const [account, by] = await Promise.all([
    prisma.account.findFirst({ where: { id: vendorId, org_id: orgId }, select: BANK_SELECT }),
    r.requested_by ? prisma.vendorPortalUser.findUnique({ where: { id: r.requested_by }, select: { name: true, email: true } }) : null,
  ]);
  const cur = currentBank(account || {});
  const next = { ...r, account_number: r.account_number || cur.account_number };
  return { id: r.id, sent_at: r.created_at, sent_by: by ? `${by.name} (${by.email})` : null, details: bankView(next, full), current: bankView(cur, false), number_changed: Boolean(r.account_number) };
}

const decisionNote = z.object({ note: z.string().trim().max(500).optional() });

/** Approve: the details become the vendor account's bank details (what Finance pays to). The change is in the audit log, without the account number. */
async function approveBank(orgId, actorId, id) {
  const r = await prisma.vendorBankChangeRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (r.status !== 'pending') return { error: 'not_pending' };
  const data = {};
  for (const [k, col] of Object.entries(BANK_COLUMNS)) if (k !== 'account_number') data[col] = r[k] ?? null;
  if (r.account_number) data.vendor_bank_account_number = r.account_number;
  await prisma.$transaction([
    prisma.account.update({ where: { id: r.vendor_account_id }, data }),
    prisma.vendorBankChangeRequest.update({ where: { id }, data: { status: 'approved', reviewed_by: actorId, reviewed_at: new Date() } }),
    prisma.auditLog.create({ data: { org_id: orgId, actor_id: actorId, action: 'vendor_bank_details_approved', entity_type: 'account', entity_id: r.vendor_account_id, reason: 'Approved the bank details sent from the vendor portal', snapshot: { number_changed: Boolean(r.account_number) } } }),
  ]);
  return { ok: true };
}

async function rejectBank(orgId, actorId, id, note) {
  const r = await prisma.vendorBankChangeRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (r.status !== 'pending') return { error: 'not_pending' };
  if (!note) return { error: 'reason_required' };
  await prisma.vendorBankChangeRequest.update({ where: { id }, data: { status: 'rejected', decision_note: note, reviewed_by: actorId, reviewed_at: new Date() } });
  return { ok: true };
}

async function vendorAccount(orgId, id) {
  return prisma.account.findFirst({ where: { id, org_id: orgId, type: 'vendor' }, select: { id: true, name: true, owner_id: true } });
}

/** One vendor's portal card: its logins, and its resources with BOTH rates (the vendor's, and what we bill the client). */
async function vendorOverview(orgId, vendorId, { fullBank = false } = {}) {
  const account = await vendorAccount(orgId, vendorId);
  if (!account) return { error: 'not_found' };
  const users = await prisma.vendorPortalUser.findMany({ where: { org_id: orgId, vendor_account_id: vendorId }, orderBy: { created_at: 'asc' } });
  const members = await prisma.orgMembership.findMany({
    where: { org_id: orgId, vendor_account_id: vendorId, worker_type: 'contractor' },
    select: { id: true, employment_status: true, vendor_rate: true, vendor_rate_currency: true, person: { select: { name: true } } },
    orderBy: { person: { name: 'asc' } },
  });
  const billing = members.length ? await prisma.resourceBillingRate.findMany({ where: { org_id: orgId, org_membership_id: { in: members.map((m) => m.id) } }, orderBy: { effective_from: 'desc' } }) : [];
  const accounts = billing.length ? await prisma.account.findMany({ where: { id: { in: [...new Set(billing.map((b) => b.account_id))] } }, select: { id: true, name: true } }) : [];
  const accName = new Map(accounts.map((a) => [a.id, a.name]));
  const resources = members.map((m) => {
    const latest = new Map();
    for (const b of billing.filter((x) => x.org_membership_id === m.id)) if (!latest.has(b.account_id)) latest.set(b.account_id, b);
    return {
      id: m.id, name: m.person.name, status: m.employment_status, vendor_rate: num(m.vendor_rate), vendor_currency: m.vendor_rate_currency || 'INR',
      billing: [...latest.values()].map((b) => ({ client: accName.get(b.account_id) || 'Client', rate_type: b.rate_type, rate: num(b.rate), currency: b.currency })),
    };
  });
  return {
    vendor: { id: account.id, name: account.name },
    users: users.map((x) => ({ id: x.id, name: x.name, email: x.email, active: x.active, last_login_at: x.last_login_at })),
    bank_request: await pendingBankFor(orgId, vendorId, fullBank),
    resources,
  };
}

async function addUser(orgId, actorId, vendorId, input) {
  if (!(await vendorAccount(orgId, vendorId))) return { error: 'not_found' };
  const taken = await prisma.vendorPortalUser.findUnique({ where: { email: input.email } });
  if (taken) return { error: 'email_taken' };
  const row = await prisma.vendorPortalUser.create({ data: { org_id: orgId, vendor_account_id: vendorId, name: input.name, email: input.email, password_hash: await bcrypt.hash(input.password, 10), created_by: actorId } });
  return { user: { id: row.id, name: row.name, email: row.email, active: row.active } };
}

async function updateUser(orgId, userId, patch) {
  const row = await prisma.vendorPortalUser.findFirst({ where: { id: userId, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  const data = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.active !== undefined) data.active = patch.active;
  if (patch.password) data.password_hash = await bcrypt.hash(patch.password, 10);
  const u = await prisma.vendorPortalUser.update({ where: { id: userId }, data });
  return { user: { id: u.id, name: u.name, email: u.email, active: u.active } };
}

/** Which vendors a requirement is shared with, and the vendors that could be added. */
async function requirementShares(orgId, requirementId) {
  const req = await prisma.requirement.findFirst({ where: { id: requirementId, account: { org_id: orgId } }, select: { id: true } });
  if (!req) return { error: 'not_found' };
  const [vendors, shares] = await Promise.all([
    prisma.account.findMany({ where: { org_id: orgId, type: 'vendor' }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 }),
    prisma.vendorRequirementShare.findMany({ where: { org_id: orgId, requirement_id: requirementId }, select: { vendor_account_id: true } }),
  ]);
  const on = new Set(shares.map((s) => s.vendor_account_id));
  return { vendors: vendors.map((v) => ({ id: v.id, name: v.name, shared: on.has(v.id) })) };
}

async function setRequirementShares(orgId, actorId, requirementId, vendorIds) {
  const req = await prisma.requirement.findFirst({ where: { id: requirementId, account: { org_id: orgId } }, select: { id: true } });
  if (!req) return { error: 'not_found' };
  const valid = (await prisma.account.findMany({ where: { org_id: orgId, type: 'vendor', id: { in: vendorIds } }, select: { id: true } })).map((a) => a.id);
  await prisma.$transaction([
    prisma.vendorRequirementShare.deleteMany({ where: { org_id: orgId, requirement_id: requirementId, vendor_account_id: { notIn: valid } } }),
    prisma.vendorRequirementShare.createMany({ data: valid.map((v) => ({ org_id: orgId, requirement_id: requirementId, vendor_account_id: v, shared_by: actorId })), skipDuplicates: true }),
  ]);
  return requirementShares(orgId, requirementId);
}

/** The inbox. `ownerUserId` limits it to vendors that person is in charge of (the point of contact) when they have no wider permission. */
async function adminSubmissions(orgId, { status, ownerUserId }) {
  const where = { org_id: orgId, ...(status ? { status } : {}) };
  if (ownerUserId) {
    const mine = await prisma.account.findMany({ where: { org_id: orgId, type: 'vendor', owner_id: ownerUserId }, select: { id: true } });
    where.vendor_account_id = { in: mine.map((a) => a.id) };
  }
  const rows = await prisma.vendorSubmission.findMany({ where, orderBy: { created_at: 'desc' }, take: 300 });
  const [vendors, reqs] = await Promise.all([
    prisma.account.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vendor_account_id))] } }, select: { id: true, name: true } }),
    prisma.requirement.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requirement_id))] } }, select: { id: true, title: true } }),
  ]);
  const vn = new Map(vendors.map((v) => [v.id, v.name])); const rt = new Map(reqs.map((r) => [r.id, r.title]));
  return rows.map((r) => subShape(r, { vendor_name: vn.get(r.vendor_account_id) || 'Vendor', requirement_title: rt.get(r.requirement_id) || 'Requirement' }));
}

async function pendingCount(orgId, ownerUserId) {
  const where = { org_id: orgId, status: 'pending_review' };
  if (ownerUserId) {
    const mine = await prisma.account.findMany({ where: { org_id: orgId, type: 'vendor', owner_id: ownerUserId }, select: { id: true } });
    where.vendor_account_id = { in: mine.map((a) => a.id) };
  }
  return prisma.vendorSubmission.count({ where });
}

/** Who is in charge of the vendor behind a submission (for the "point of contact may approve" rule). */
async function submissionOwner(orgId, id) {
  const s = await prisma.vendorSubmission.findFirst({ where: { id, org_id: orgId }, select: { vendor_account_id: true } });
  if (!s) return undefined;
  return (await prisma.account.findUnique({ where: { id: s.vendor_account_id }, select: { owner_id: true } }))?.owner_id || null;
}

const decisionSchema = z.object({ note: z.string().trim().max(500).optional() });

/** Approve: only now a normal Profile is created (source vendor). A candidate already on file is reused, never duplicated. */
async function approve(orgId, actorId, id) {
  const s = await prisma.vendorSubmission.findFirst({ where: { id, org_id: orgId } });
  if (!s) return { error: 'not_found' };
  if (s.status !== 'pending_review') return { error: 'not_pending' };
  const email = s.email ? s.email.toLowerCase() : null;
  const existing = email ? await prisma.profile.findFirst({ where: { org_id: orgId, deleted_at: null, email: { equals: email, mode: 'insensitive' } }, select: { id: true } }) : null;
  const result = await prisma.$transaction(async (tx) => {
    let profileId = existing?.id || null;
    if (!profileId) {
      const p = await tx.profile.create({
        data: {
          org_id: orgId, name: s.candidate_name, email, phone: s.phone, current_location: s.current_location, current_company: s.current_company,
          total_experience_years: s.total_experience_years, relevant_experience_years: s.relevant_experience_years,
          primary_skills: s.skills, secondary_skills: [], certifications: [], domain_experience: [], preferred_locations: [],
          current_ctc: s.current_ctc, expected_ctc: s.expected_ctc, notice_period_days: s.notice_period_days,
          resume_url: s.cv_url, linkedin_url: s.linkedin_url, source: 'vendor', vendor_account_id: s.vendor_account_id, vendor_profile_id: s.id,
          added_by: actorId, recruiter_notes: `Put forward by the vendor through the vendor portal.${s.notes ? ` ${s.notes}` : ''}`,
        },
      });
      profileId = p.id;
      if (s.cv_file_path) {
        const src = path.join(cvDir(), path.basename(s.cv_file_path));
        if (fs.existsSync(src)) {
          ensure(root());
          const name = `${crypto.randomUUID()}${ext(s.cv_file_path)}`;
          fs.copyFileSync(src, path.join(root(), name));
          await tx.document.create({ data: { entity_type: 'profile', entity_id: profileId, label: s.cv_file_name || 'CV', file_url: `/uploads/${name}`, file_type: ext(name).slice(1), file_size_bytes: fs.statSync(path.join(root(), name)).size, uploaded_by: actorId, org_id: orgId, doc_type: 'CV' } });
        }
      }
    }
    await tx.vendorSubmission.update({ where: { id }, data: { status: 'approved', decided_by: actorId, decided_at: new Date(), profile_id: profileId } });
    return profileId;
  });
  return { profile_id: result, already_on_file: Boolean(existing) };
}

async function reject(orgId, actorId, id, note) {
  const s = await prisma.vendorSubmission.findFirst({ where: { id, org_id: orgId } });
  if (!s) return { error: 'not_found' };
  if (s.status !== 'pending_review') return { error: 'not_pending' };
  if (!note) return { error: 'reason_required' };
  await prisma.vendorSubmission.update({ where: { id }, data: { status: 'rejected', decided_by: actorId, decided_at: new Date(), decision_note: note } });
  return { ok: true };
}

async function submissionCv(orgId, id) {
  const s = await prisma.vendorSubmission.findFirst({ where: { id, org_id: orgId } });
  return s?.cv_file_path ? { path: path.join(cvDir(), path.basename(s.cv_file_path)), name: s.cv_file_name || 'cv' } : null;
}

/** Uploaded-by-vendor files for Finance. */
async function adminInvoices(orgId, { status }) {
  const rows = await prisma.vendorPortalInvoice.findMany({ where: { org_id: orgId, ...(status ? { status } : {}) }, orderBy: { created_at: 'desc' }, take: 300 });
  const vendors = await prisma.account.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.vendor_account_id))] } }, select: { id: true, name: true } });
  const vn = new Map(vendors.map((v) => [v.id, v.name]));
  // the invoice of Finance a file is linked to, by its number (shown beside the file)
  const linkIds = [...new Set(rows.map((r) => r.linked_invoice_id).filter(Boolean))];
  const linked = linkIds.length ? await prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, id: { in: linkIds } }, select: { id: true, invoice_number: true } }) : [];
  const ln = new Map(linked.map((l) => [l.id, l.invoice_number]));
  return rows.map((r) => invShape(r, { vendor_name: vn.get(r.vendor_account_id) || 'Vendor', source: 'Uploaded by vendor', linked_invoice_number: r.linked_invoice_id ? ln.get(r.linked_invoice_id) || null : null }));
}

/** The invoices of Finance a file of this vendor can be linked to (newest first), grouped by invoice number so one invoice is one choice. */
async function linkableInvoices(orgId, vendorId) {
  const rows = await prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, vendor_account_id: vendorId }, orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }, { created_at: 'desc' }], take: 300, select: { id: true, invoice_number: true, period_month: true, period_year: true, amount: true, currency: true } });
  const seen = new Map();
  for (const r of rows) {
    const key = r.invoice_number ? norm(r.invoice_number) : r.id;
    if (!seen.has(key)) seen.set(key, { id: r.id, invoice_number: r.invoice_number, period_month: r.period_month, period_year: r.period_year, amounts: {} });
    const s = seen.get(key); s.amounts[r.currency] = Math.round(((s.amounts[r.currency] || 0) + Number(r.amount)) * 100) / 100;
  }
  return [...seen.values()];
}

// The team's side of one uploaded invoice: decide it (accept / reject / back to "uploaded") and correct what the vendor typed. Every field is optional;
// `null` clears a field that may be empty. Nothing about the file itself changes, and the vendor sees the corrected details and the status.
const clearable = (n) => z.preprocess((v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim()), z.string().max(n).nullable().optional());
const reviewSchema = z.object({
  status: z.enum(['uploaded', 'accepted', 'rejected']).optional(),
  note: z.string().trim().max(500).optional(),
  invoice_number: clearable(60),
  invoice_date: z.preprocess((v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim()), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31').nullable().optional()),
  amount: z.preprocess((v) => (v === undefined ? undefined : v === null || v === '' ? null : Number(v)), z.number().min(0).max(1e10).nullable().optional()),
  currency: z.enum(['INR', 'USD', 'AED', 'EUR', 'GBP']).optional(),
  period_month: z.preprocess((v) => (v === undefined ? undefined : Number(v)), z.number().int().min(1).max(12).optional()),
  period_year: z.preprocess((v) => (v === undefined ? undefined : Number(v)), z.number().int().min(2020).max(2100).optional()),
  notes: clearable(1000),
  // the invoice of Finance this file is the vendor's copy of (null = not linked)
  linked_invoice_id: z.string().uuid().nullable().optional(),
});
const DETAIL_FIELDS = ['invoice_number', 'invoice_date', 'amount', 'currency', 'period_month', 'period_year', 'notes', 'linked_invoice_id'];

async function reviewInvoice(orgId, actorId, id, input) {
  const row = await prisma.vendorPortalInvoice.findFirst({ where: { id, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  const data = {};
  if (input.status && input.status !== row.status) {
    if (input.status === 'rejected' && !input.note && !row.review_note) return { error: 'reason_required' };
    Object.assign(data, { status: input.status, reviewed_by: actorId, reviewed_at: new Date(), review_note: input.status === 'accepted' || input.status === 'uploaded' ? (input.note || null) : (input.note || row.review_note) });
  } else if (input.note !== undefined) {
    data.review_note = input.note || null;
  }
  const changed = DETAIL_FIELDS.filter((k) => input[k] !== undefined);
  for (const k of changed) data[k] = k === 'invoice_date' ? (input[k] ? new Date(`${input[k]}T00:00:00Z`) : null) : input[k];
  if (input.linked_invoice_id) {
    const target = await prisma.projectVendorInvoice.findFirst({ where: { id: input.linked_invoice_id, org_id: orgId, vendor_account_id: row.vendor_account_id }, select: { id: true } });
    if (!target) return { error: 'bad_link' };
  }
  if (!Object.keys(data).length) return { invoice: invShape(row) };
  if (changed.length) Object.assign(data, { edited_by: actorId, edited_at: new Date() });
  const u = await prisma.vendorPortalInvoice.update({ where: { id }, data });
  if (changed.length) {
    const before = Object.fromEntries(changed.map((k) => [k, k === 'invoice_date' ? (row.invoice_date ? row.invoice_date.toISOString().slice(0, 10) : null) : row[k] instanceof Object ? Number(row[k]) : row[k]]));
    const after = Object.fromEntries(changed.map((k) => [k, input[k]]));
    await prisma.auditLog.create({ data: { org_id: orgId, actor_id: actorId, action: 'vendor_upload_edit', entity_type: 'vendor_portal_invoice', entity_id: id, reason: `Uploaded vendor invoice ${row.invoice_number || row.file_name} corrected`, snapshot: { before, after } } });
  }
  return { invoice: invShape(u) };
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '');

/**
 * The files vendors uploaded for the given vendor invoices of Finance (the rows of Live Analytics > Vendors), per invoice row id. A file belongs to an invoice
 * when the team linked it to it, or - not linked - when the vendor's invoice number is the same, or - last - when it is the vendor's only upload and
 * only invoice of that month. `by` says which of the three matched, so the screen can show how sure the match is.
 */
async function uploadsForInvoices(orgId, rows) {
  const out = new Map();
  if (!rows.length) return out;
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.vendor_account_id}|${r.invoice_number ? norm(r.invoice_number) : r.id}`;
    if (!groups.has(key)) groups.set(key, { vendor: r.vendor_account_id, number: norm(r.invoice_number), ids: [], period: `${r.period_year}-${r.period_month}` });
    groups.get(key).ids.push(r.id);
  }
  const periods = [...new Set(rows.map((r) => `${r.vendor_account_id}|${r.period_year}|${r.period_month}`))].map((p) => { const [v, y, m] = p.split('|'); return { vendor_account_id: v, period_year: Number(y), period_month: Number(m) }; });
  const uploads = await prisma.vendorPortalInvoice.findMany({
    where: { org_id: orgId, OR: [{ linked_invoice_id: { in: rows.map((r) => r.id) } }, ...(periods.length <= 60 ? periods : [{ vendor_account_id: { in: [...new Set(rows.map((r) => r.vendor_account_id))] } }])] },
    orderBy: { created_at: 'desc' },
  });
  const shape = (u, by) => ({ id: u.id, file_name: u.file_name, invoice_number: u.invoice_number, amount: num(u.amount), currency: u.currency, status: u.status, by, uploaded_at: u.created_at });
  const groupOfRow = new Map();
  for (const g of groups.values()) for (const id of g.ids) groupOfRow.set(id, g);
  const perGroup = new Map([...groups.values()].map((g) => [g, new Map()]));
  const taken = new Set();
  for (const u of uploads) { // 1. linked by the team
    const g = u.linked_invoice_id ? groupOfRow.get(u.linked_invoice_id) : null;
    if (g && g.vendor === u.vendor_account_id) { perGroup.get(g).set(u.id, shape(u, 'link')); taken.add(u.id); }
  }
  for (const u of uploads) { // 2. the same invoice number
    if (taken.has(u.id) || u.linked_invoice_id || !norm(u.invoice_number)) continue;
    const g = [...groups.values()].find((x) => x.vendor === u.vendor_account_id && x.number && x.number === norm(u.invoice_number));
    if (g) { perGroup.get(g).set(u.id, shape(u, 'number')); taken.add(u.id); }
  }
  for (const u of uploads) { // 3. the vendor's only invoice of that month and its only upload of it
    if (taken.has(u.id) || u.linked_invoice_id) continue;
    const month = `${u.period_year}-${u.period_month}`;
    const sameMonth = [...groups.values()].filter((x) => x.vendor === u.vendor_account_id && x.period === month);
    const uploadsThatMonth = uploads.filter((x) => x.vendor_account_id === u.vendor_account_id && `${x.period_year}-${x.period_month}` === month && !taken.has(x.id) && !x.linked_invoice_id);
    if (sameMonth.length === 1 && uploadsThatMonth.length === 1) { perGroup.get(sameMonth[0]).set(u.id, shape(u, 'month')); taken.add(u.id); }
  }
  for (const [g, found] of perGroup) { const list = [...found.values()]; for (const id of g.ids) out.set(id, list); }
  return out;
}

async function adminInvoiceFile(orgId, id) {
  const row = await prisma.vendorPortalInvoice.findFirst({ where: { id, org_id: orgId } });
  return row ? { path: path.join(invoiceDir(), path.basename(row.file_path)), name: row.file_name } : null;
}

module.exports = {
  forgotSchema, forgotPassword, resetSchema, resetPassword, loginSchema, login, userFromToken, me, portalRequirements, submissionSchema, createSubmission, portalSubmissions, withdrawSubmission,
  portalResources, invoiceSchema, createInvoice, portalInvoices, portalInvoiceFile,
  portalBank, submitBank, withdrawBank, approveBank, rejectBank, decisionNote,
  userSchema, userPatchSchema, vendorOverview, addUser, updateUser, requirementShares, setRequirementShares,
  adminSubmissions, pendingCount, submissionOwner, decisionSchema, approve, reject, submissionCv,
  adminInvoices, reviewSchema, reviewInvoice, adminInvoiceFile, linkableInvoices, uploadsForInvoices,
};
