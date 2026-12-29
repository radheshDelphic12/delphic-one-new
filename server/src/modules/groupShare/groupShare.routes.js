const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const env = require('../../config/env');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./groupShare.service');

// Our Group (/api/v1/our-group). Open to every signed-in member; the service decides what each person sees and may change.
const ALLOWED_EXT = ['.pdf', '.ppt', '.pptx', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png'];
// company decks are larger than the other uploads of the app (nginx allows this path 45 MB)
const MAX_MB = 40;

fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `groupdoc-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED_EXT.includes(path.extname(file.originalname).toLowerCase())),
});

const ERRORS = {
  forbidden: [403, 'You cannot change these documents'],
  forbidden_description: [403, 'Only an admin can edit this description'],
  company_not_found: [404, 'Company not found'],
  not_found: [404, 'Document not found'],
  file_required: [422, `Choose a PDF, PowerPoint, Word, Excel or image file (up to ${MAX_MB} MB)`],
};
const send = (res, result, respond = ok) => (result.error ? fail(res, ...ERRORS[result.error]) : respond(res, result));

const uuid = z.string().uuid();
const viewerIds = z.array(uuid).max(2000);
const createSchema = z.object({
  company_id: uuid.optional(),
  title: z.string().trim().min(1).max(150),
  visibility: z.enum(service.VISIBILITY).default('all'),
  // sent as a JSON string with the file
  viewer_ids: z.preprocess((v) => (typeof v === 'string' ? JSON.parse(v || '[]') : v), viewerIds).default([]),
});
const updateSchema = z.object({ title: z.string().trim().min(1).max(150).optional(), visibility: z.enum(service.VISIBILITY).optional(), viewer_ids: viewerIds.optional() });

const router = express.Router();
router.use(authenticate, requireOrgMembership);
router.param('id', (req, res, next, id) => (uuid.safeParse(id).success ? next() : fail(res, 404, 'Document not found')));

router.get('/', asyncHandler(async (req, res) => ok(res, await service.overview(req.user))));
router.get('/people', asyncHandler(async (req, res) => send(res, await service.people(req.user))));
router.put(
  '/companies/:companyId',
  asyncHandler(async (req, res) => {
    if (!uuid.safeParse(req.params.companyId).success) return fail(res, ...ERRORS.company_not_found);
    const parsed = z.object({ description: z.string().trim().max(2000) }).safeParse(req.body);
    if (!parsed.success) return fail(res, 422, 'The description can be up to 2000 characters');
    return send(res, await service.describe(req.user, req.params.companyId, parsed.data.description));
  })
);
router.post(
  '/documents',
  (req, res, next) => upload.single('file')(req, res, (err) => (err ? fail(res, 422, err.code === 'LIMIT_FILE_SIZE' ? `The file is larger than ${MAX_MB} MB` : 'The file could not be uploaded') : next())),
  asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return fail(res, 422, 'Give the document a title');
    }
    return send(res, await service.create(req.user, parsed.data, req.file), created);
  })
);
router.patch('/documents/:id', asyncHandler(async (req, res) => send(res, await service.update(req.user, req.params.id, updateSchema.parse(req.body)))));
router.delete('/documents/:id', asyncHandler(async (req, res) => send(res, await service.remove(req.user, req.params.id))));
router.get(
  '/documents/:id/file',
  asyncHandler(async (req, res) => {
    const result = await service.file(req.user, req.params.id);
    if (result.error) return fail(res, ...ERRORS[result.error]);
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.attachment(result.name);
    return res.sendFile(result.stored, { root: result.root, dotfiles: 'deny' });
  })
);

module.exports = router;
