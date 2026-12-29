const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const env = require('../../config/env');
const prisma = require('../../config/db');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, fail } = require('../../utils/response');

// Profile pictures (/api/v1/profile-photo): everyone sets or removes their own; anyone signed in to the same company can see it.
const EXT_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const MAX_BYTES = 2 * 1024 * 1024;
const BAD_FILE = 'The picture must be a JPG, PNG or WebP of up to 2 MB';
fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `avatar-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_BYTES },
  fileFilter: (req, file, cb) => cb(null, Boolean(EXT_MIME[path.extname(file.originalname).toLowerCase()])),
});

const removeFile = (name) => { if (name) fs.promises.unlink(path.join(path.resolve(env.uploadDir), path.basename(name))).catch(() => {}); };

// The first bytes must be an image of the kind the extension says, so a renamed file cannot be stored as a picture.
function looksLikeImage(file) {
  const fd = fs.openSync(file.path, 'r');
  const head = Buffer.alloc(12);
  fs.readSync(fd, head, 0, 12, 0);
  fs.closeSync(fd);
  const mime = EXT_MIME[path.extname(file.originalname).toLowerCase()];
  if (mime === 'image/png') return head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === 'image/jpeg') return head[0] === 0xff && head[1] === 0xd8;
  return head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP';
}

const router = express.Router();
router.use(authenticate, requireOrgMembership);

// Who has a picture, as { user_id: version }, so the page can ask only for those (and refresh one that changed).
router.get('/', asyncHandler(async (req, res) => {
  const rows = await prisma.user.findMany({
    where: { photo_stored: { not: null }, org_memberships: { some: { org_id: req.user.org_id } } },
    select: { id: true, photo_updated_at: true },
  });
  return ok(res, Object.fromEntries(rows.map((r) => [r.id, r.photo_updated_at ? r.photo_updated_at.getTime() : 1])));
}));

router.get('/:userId', asyncHandler(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.userId);
  if (!id.success) return fail(res, 404, 'No picture');
  const row = await prisma.user.findFirst({
    where: { id: id.data, org_memberships: { some: { org_id: req.user.org_id } } },
    select: { photo_stored: true, photo_mime: true },
  });
  const root = path.resolve(env.uploadDir);
  if (!row?.photo_stored || !fs.existsSync(path.join(root, path.basename(row.photo_stored)))) return fail(res, 404, 'No picture');
  res.set('Cache-Control', 'private, max-age=300');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(Object.values(EXT_MIME).includes(row.photo_mime) ? row.photo_mime : 'image/jpeg');
  return res.sendFile(path.basename(row.photo_stored), { root, dotfiles: 'deny' });
}));

router.put(
  '/',
  (req, res, next) => upload.single('photo')(req, res, (err) => (err ? fail(res, 422, BAD_FILE) : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) return fail(res, 422, BAD_FILE);
    if (!looksLikeImage(req.file)) { removeFile(req.file.filename); return fail(res, 422, BAD_FILE); }
    const before = await prisma.user.findUnique({ where: { id: req.user.id }, select: { photo_stored: true } });
    const row = await prisma.user.update({
      where: { id: req.user.id },
      data: { photo_stored: req.file.filename, photo_mime: EXT_MIME[path.extname(req.file.originalname).toLowerCase()], photo_updated_at: new Date() },
      select: { photo_updated_at: true },
    });
    removeFile(before?.photo_stored);
    return ok(res, { version: row.photo_updated_at.getTime() });
  })
);

router.delete('/', asyncHandler(async (req, res) => {
  const before = await prisma.user.findUnique({ where: { id: req.user.id }, select: { photo_stored: true } });
  await prisma.user.update({ where: { id: req.user.id }, data: { photo_stored: null, photo_mime: null, photo_updated_at: null } });
  removeFile(before?.photo_stored);
  return ok(res, { removed: true });
}));

module.exports = router;
