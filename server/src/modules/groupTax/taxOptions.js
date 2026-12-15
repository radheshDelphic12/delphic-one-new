const { z } = require('zod');
const prisma = require('../../config/db');

// Group Dashboard > GST & TDS options.
//  1. Tracking: GST / TDS payments to the government and vendors can be skipped (and resumed), from a month on, for a group that reconciles from the
//     middle of a financial year. A skipped month leaves the payable balances, the challan mapping lists and every balance built on them.
//  2. TDS counted as profit: a TDS deduction (salary or vendor) the group keeps until it is deposited can be counted as the group's own profit, case by case.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const optMonth = z.preprocess((v) => (v === '' ? null : v), z.string().regex(MONTH, 'Pick the month').nullable());
const settingsSchema = z.object({
  gst_tracking: z.boolean().optional(), gst_from: optMonth.optional(),
  tds_tracking: z.boolean().optional(), tds_from: optMonth.optional(),
});
const markSchema = z.object({ source_type: z.enum(['salary_tds', 'vendor_invoice', 'vendor_purchase']), source_id: z.string().uuid(), on: z.boolean() });

// One record the group does not want tracked in challans, for one tax: sales or vendor GST, or salary or vendor TDS. A vendor bill carries both taxes, so they are skipped apart.
const SKIP_TYPES = { gst: ['client_invoice', 'group_invoice', 'vendor_invoice', 'vendor_purchase'], tds: ['salary_tds', 'vendor_invoice', 'vendor_purchase'] };
const skipSchema = z.object({ tax: z.enum(['gst', 'tds']).default('gst'), source_type: z.enum(['client_invoice', 'group_invoice', 'vendor_invoice', 'vendor_purchase', 'salary_tds']), source_id: z.string().uuid(), on: z.boolean() })
  .refine((b) => SKIP_TYPES[b.tax].includes(b.source_type), { message: 'This record has no such tax to skip', path: ['source_type'] });

const view = (r) => ({
  gst: { tracking: r ? r.gst_tracking : true, from: r?.gst_from || null },
  tds: { tracking: r ? r.tds_tracking : true, from: r?.tds_from || null },
});

async function getTracking(groupIds) {
  return view(await prisma.groupTaxSettings.findUnique({ where: { org_group_id: groupIds[0] } }));
}

async function saveTracking(groupIds, userId, input) {
  const data = {};
  for (const k of ['gst_tracking', 'gst_from', 'tds_tracking', 'tds_from']) if (input[k] !== undefined) data[k] = input[k];
  const row = await prisma.groupTaxSettings.upsert({ where: { org_group_id: groupIds[0] }, update: { ...data, updated_by: userId }, create: { ...data, org_group_id: groupIds[0], updated_by: userId } });
  return view(row);
}

/** Is a month (year, month number) inside what the group tracks for this tax ({ tracking, from })? */
function tracked(t, year, month) {
  if (!t.tracking) return false;
  return !t.from || year * 100 + month >= Number(t.from.replace('-', ''));
}

async function marksOf(groupIds) {
  const rows = await prisma.tdsProfitMark.findMany({ where: { org_group_id: { in: groupIds } }, select: { source_type: true, source_id: true } });
  return new Set(rows.map((r) => `${r.source_type}:${r.source_id}`));
}

async function setMark(groupIds, userId, { source_type: type, source_id: id, on }) {
  const key = { org_group_id_source_type_source_id: { org_group_id: groupIds[0], source_type: type, source_id: id } };
  if (on) await prisma.tdsProfitMark.upsert({ where: key, update: {}, create: { org_group_id: groupIds[0], source_type: type, source_id: id, created_by: userId } });
  else await prisma.tdsProfitMark.deleteMany({ where: { org_group_id: { in: groupIds }, source_type: type, source_id: id } });
  return { source_type: type, source_id: id, on };
}

/** `${source_type}:${id}` of the records skipped from challan tracking for one tax ('gst' or 'tds'). */
async function skipsOf(groupIds, tax) {
  const rows = await prisma.taxSkip.findMany({ where: { org_group_id: { in: groupIds }, tax }, select: { source_type: true, source_id: true } });
  return new Set(rows.map((r) => `${r.source_type}:${r.source_id}`));
}

async function setSkip(groupIds, userId, { tax = 'gst', source_type: type, source_id: id, on }) {
  const key = { org_group_id_tax_source_type_source_id: { org_group_id: groupIds[0], tax, source_type: type, source_id: id } };
  if (on) await prisma.taxSkip.upsert({ where: key, update: {}, create: { org_group_id: groupIds[0], tax, source_type: type, source_id: id, created_by: userId } });
  else await prisma.taxSkip.deleteMany({ where: { org_group_id: { in: groupIds }, tax, source_type: type, source_id: id } });
}

module.exports = { skipSchema, skipsOf, setSkip, settingsSchema, markSchema, getTracking, saveTracking, tracked, marksOf, setMark };
