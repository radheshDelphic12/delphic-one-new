const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const env = require('../../config/env');
const { adminPower } = require('../../lib/access/guard');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./idCards.service');

// People > ID cards (/api/v1/id-cards): the Admin's, or People > Edit.
const PHOTO_EXT = ['.jpg', '.jpeg', '.png'];
fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `idphoto-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, PHOTO_EXT.includes(path.extname(file.originalname).toLowerCase())),
});

const ERRORS = {
  not_found: [404, 'Card not found'],
  bad_office: [422, 'Choose an office of this company'],
  name_required: [422, 'Enter the name'],
  card_no_taken: [409, 'This access card number is already on another card'],
  forbidden: [403, 'Only an admin can manage ID cards'],
};
const send = (res, result, respond = ok) => (result.error ? fail(res, ...ERRORS[result.error]) : respond(res, result));
const canManage = (user) => adminPower(user, 'people.update');
const manage = (req, res, next) => (canManage(req.user) ? next() : fail(res, ...ERRORS.forbidden));

const uuid = z.string().uuid();
const text = (max) => z.string().trim().max(max).nullable().optional().transform((v) => (v === '' ? null : v));
const cardSchema = z.object({
  id: uuid.optional(),
  membership_id: uuid.optional(),
  name: z.string().trim().max(120).optional(),
  designation: text(120),
  holder_type: z.enum(service.HOLDER_TYPES).optional(),
  location_id: uuid.nullable().optional(),
  card_code: text(40),
  access_card_no: text(60),
  blood_group: text(8),
  emergency_phone: text(30),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
const officeSchema = z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(), instructions: text(400), tagline: text(60), website: text(80), email: text(80), phone: text(30) });

const router = express.Router();
router.use(authenticate, requireOrgMembership);
router.param('id', (req, res, next, id) => (uuid.safeParse(id).success ? next() : fail(res, 404, 'Card not found')));

const sendPhoto = (res, result) => {
  if (result.error) return fail(res, ...ERRORS[result.error]);
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(result.mime);
  return res.sendFile(result.stored, { root: result.root, dotfiles: 'deny' });
};

// one's own card: every member, read only
router.get('/mine', asyncHandler(async (req, res) => send(res, await service.mine(req.user.org_id, req.user.org_membership_id || null))));
router.get(
  '/mine/photo',
  asyncHandler(async (req, res) => {
    const own = await service.mine(req.user.org_id, req.user.org_membership_id || null);
    if (own.error) return fail(res, ...ERRORS.not_found);
    return sendPhoto(res, await service.photo(req.user.org_id, own.person.id || own.person.membership_id));
  })
);
router.get(
  '/:id/photo',
  manage,
  asyncHandler(async (req, res) => sendPhoto(res, await service.photo(req.user.org_id, req.params.id)))
);
router.get('/', manage, asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id))));
router.put('/', manage, asyncHandler(async (req, res) => send(res, await service.save(req.user.org_id, cardSchema.parse(req.body)))));
router.put('/offices/:locationId', manage, asyncHandler(async (req, res) => send(res, await service.saveOffice(req.user.org_id, uuid.parse(req.params.locationId), officeSchema.parse(req.body)))));
router.delete('/:id', manage, asyncHandler(async (req, res) => send(res, await service.remove(req.user.org_id, req.params.id))));
router.post(
  '/:id/photo',
  manage,
  (req, res, next) => upload.single('photo')(req, res, (err) => (err ? fail(res, 422, 'The photo must be a JPG or PNG of up to 3 MB') : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) return fail(res, 422, 'The photo must be a JPG or PNG of up to 3 MB');
    return send(res, await service.setPhoto(req.user.org_id, req.params.id, req.file), created);
  })
);

module.exports = router;
