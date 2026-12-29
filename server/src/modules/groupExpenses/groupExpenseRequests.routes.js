const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { z } = require('zod');
const env = require('../../config/env');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./groupExpenseRequests.service');

// /api/v1/group-expenses/requests - open to any signed-in person at the router; the service lets in the listed requesters and the group superadmin.
const router = express.Router();
const uuid = z.string().uuid();

const ALLOWED_EXT = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.xlsx', '.xls', '.doc', '.docx'];
fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `office-expense-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => (ALLOWED_EXT.includes(path.extname(file.originalname).toLowerCase()) ? cb(null, true) : cb(new Error('Unsupported file type'))),
}).array('files', 5);
const takeFiles = (req, res, next) => upload(req, res, (err) => (err ? fail(res, 422, err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large' : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Attach at most 5 files' : 'Attach a PDF, image, Excel or Word file') : next()));

const ERRORS = {
  not_allowed: [403, 'You are not allowed to request office expenses. Ask the group admin to add your email'],
  not_found: [404, 'Not found'],
  not_pending: [409, 'This request has already been decided or cancelled'],
  document_required: [422, 'Attach the bill or another document'],
  category_not_found: [422, 'Choose a category from the list'],
  category_hidden: [422, 'This category is hidden. Choose another'],
  company_not_in_group: [422, 'Choose a company of this group'],
  unknown_email: [422, 'No one in this group signs in with that email'],
  wallet_not_allowed: [403, 'That wallet does not belong to this group'],
  wallet_inactive: [409, 'That wallet is switched off'],
  company_not_found: [422, 'The requester has no company to book this charge to'],
  not_payable: [409, 'Only an approved request can be marked paid'],
  already_paid: [409, 'This request is already paid from a wallet'],
  too_many_files: [422, 'A request can carry up to 5 documents'],
  wallet_currency: [422, "The wallet's currency is not the currency of this expense"],
};
const send = (res, r, fn = ok) => (r.error ? fail(res, ...(ERRORS[r.error] || [400, 'Bad request'])) : fn(res, r));

router.get('/access', asyncHandler(async (req, res) => ok(res, await service.access(req.user))));
router.get('/options', asyncHandler(async (req, res) => send(res, await service.options(req.user))));
router.get('/people', asyncHandler(async (req, res) => send(res, await service.people(req.user))));
router.put('/open', asyncHandler(async (req, res) => send(res, await service.setOpen(req.user, z.object({ open: z.boolean() }).parse(req.body || {}).open))));
router.post('/people', asyncHandler(async (req, res) => send(res, await service.addPerson(req.user, service.personSchema.parse(req.body || {})), created)));
router.delete('/people/:id', asyncHandler(async (req, res) => send(res, await service.removePerson(req.user, uuid.parse(req.params.id)))));
router.get('/', asyncHandler(async (req, res) => send(res, await service.list(req.user, req.query.scope === 'all' ? 'all' : 'mine'))));
router.post('/', takeFiles, asyncHandler(async (req, res) => {
  const files = req.files || [];
  const parsed = service.requestSchema.safeParse(req.body || {});
  if (!parsed.success) { service.dropFiles(files); throw parsed.error; }
  return send(res, await service.create(req.user, parsed.data, files), created);
}));
router.patch('/:id', takeFiles, asyncHandler(async (req, res) => {
  const files = req.files || [];
  const parsed = service.requestSchema.safeParse(req.body || {});
  if (!parsed.success) { service.dropFiles(files); throw parsed.error; }
  const remove = String(req.body.remove_files || '').split(',').filter((x) => x !== '').map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  return send(res, await service.update(req.user, uuid.parse(req.params.id), parsed.data, files, remove));
}));
router.post('/:id/cancel', asyncHandler(async (req, res) => send(res, await service.cancel(req.user, uuid.parse(req.params.id)))));
router.delete('/:id', asyncHandler(async (req, res) => send(res, await service.remove(req.user, uuid.parse(req.params.id)))));
router.post('/:id/decide', asyncHandler(async (req, res) => send(res, await service.decide(req.user, uuid.parse(req.params.id), service.decideSchema.parse(req.body || {})))));
router.post('/:id/pay', asyncHandler(async (req, res) => send(res, await service.pay(req.user, uuid.parse(req.params.id), service.paySchema.parse(req.body || {})))));
router.get('/:id/files/:index', asyncHandler(async (req, res) => {
  const r = await service.fileOf(req.user, uuid.parse(req.params.id), z.coerce.number().int().min(0).max(4).parse(req.params.index));
  return r.error ? fail(res, 404, 'Not found') : res.download(path.resolve(r.file.path), r.file.name);
}));

module.exports = router;
