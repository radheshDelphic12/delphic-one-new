// The offices of a client or vendor account: a company can have several, each with its own latitude / longitude for the Group map.
// Anyone who sees the account sees them; whoever may edit the account adds, changes and removes them.
const { z } = require('zod');
const prisma = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, fail } = require('../../utils/response');
const { canMutateAccount } = require('./accounts.service');

const coordinate = (limit) => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.union([z.null(), z.coerce.number().min(-limit).max(limit)]));
const text = (max) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max).nullable().optional());
const schema = z.object({
  label: z.string().trim().min(1, 'Name the office').max(80),
  address: text(300),
  city: text(80),
  latitude: coordinate(90),
  longitude: coordinate(180),
}).refine((v) => (v.latitude === null) === (v.longitude === null), 'Give both latitude and longitude, or leave both empty');

const row = (o) => ({ id: o.id, label: o.label, address: o.address, city: o.city, latitude: o.latitude === null ? null : Number(o.latitude), longitude: o.longitude === null ? null : Number(o.longitude) });

// the account is read first, so an account outside the person's workspace gives nothing away
const account = (id) => (z.string().uuid().safeParse(id).success ? prisma.account.findUnique({ where: { id } }) : null);

async function editable(req, res) {
  const a = await account(req.params.id);
  if (!a || a.is_project) { fail(res, 404, 'Not found'); return null; }
  if (!canMutateAccount(a, req.user)) { fail(res, 403, 'You cannot change the offices of this account'); return null; }
  return a;
}
const officeOf = (a, id) => (z.string().uuid().safeParse(id).success ? prisma.accountOffice.findFirst({ where: { id, account_id: a.id } }) : null);

const list = asyncHandler(async (req, res) => {
  const a = await account(req.params.id);
  if (!a) return fail(res, 404, 'Not found');
  const rows = await prisma.accountOffice.findMany({ where: { account_id: a.id }, orderBy: [{ created_at: 'asc' }] });
  return ok(res, rows.map(row));
});
const add = asyncHandler(async (req, res) => {
  const body = schema.parse(req.body || {});
  const a = await editable(req, res);
  if (!a) return undefined;
  return created(res, row(await prisma.accountOffice.create({ data: { ...body, account_id: a.id, created_by: req.user.id } })));
});
const change = asyncHandler(async (req, res) => {
  const body = schema.parse(req.body || {});
  const a = await editable(req, res);
  if (!a) return undefined;
  const office = await officeOf(a, req.params.officeId);
  if (!office) return fail(res, 404, 'Office not found');
  return ok(res, row(await prisma.accountOffice.update({ where: { id: office.id }, data: body })));
});
const remove = asyncHandler(async (req, res) => {
  const a = await editable(req, res);
  if (!a) return undefined;
  const office = await officeOf(a, req.params.officeId);
  if (!office) return fail(res, 404, 'Office not found');
  await prisma.accountOffice.delete({ where: { id: office.id } });
  return ok(res, { removed: true });
});

module.exports = { list, add, change, remove };
