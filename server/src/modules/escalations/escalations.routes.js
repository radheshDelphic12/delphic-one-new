const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const env = require('../../config/env');
const { authenticate, requireOrgMembership, loadSuperadminFlag } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./escalations.service');

// Escalations, per company: on by default for Delphic Global, switched on elsewhere in its settings. Every member can raise one and
// follow them; who may move it on is decided per record in the service; settings are the admin's.
fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `esc-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024 },
  fileFilter: (req, file, cb) => (service.ALLOWED_ATTACHMENT_EXT.includes(path.extname(file.originalname).toLowerCase()) ? cb(null, true) : cb(new Error('Unsupported file type'))),
});

const router = express.Router();
router.use(authenticate, requireOrgMembership, loadSuperadminFlag);

const ERRORS = {
  off: [403, 'Escalations are not switched on for this company'],
  not_allowed: [403, 'You cannot do that on this escalation now'],
  person_not_found: [404, 'That person is not an active member of this company'],
  link_not_found: [422, 'Choose what this escalation is about from the list'],
  bad_category: [422, 'Choose a category from the list'],
  bad_priority: [422, 'Choose a different priority'],
  note_required: [422, 'Write a short note first'],
  root_cause_required: [422, 'For P1 and P2 write the root cause and what stops it from happening again'],
};
const bad = (res, e) => { const [s, m] = ERRORS[e] || [400, 'Request failed']; return fail(res, s, m); };

function actorOf(req) {
  const access = req.user.access;
  const permissionMode = Boolean(access && access.mode === 'permissions');
  const adminLevel = permissionMode ? access.level !== 'employee' : req.user.role === 'admin';
  return { userId: req.user.id, name: req.user.name, isAdmin: Boolean(adminLevel || req.user.is_superadmin) };
}
const orgId = (req) => req.user.org_id;
const admin = (req, res, next) => (actorOf(req).isAdmin ? next() : fail(res, 403, 'Admin only'));
const enabled = asyncHandler(async (req, res, next) => ((await service.settingsOf(orgId(req))).enabled ? next() : bad(res, 'off')));
const send = async (res, req, result, status = 200) => {
  if (result === null) return fail(res, 404, 'Not found');
  if (result.error) return bad(res, result.error);
  return ok(res, await service.detail(orgId(req), result.id, actorOf(req)), {}, status);
};

router.get('/meta', asyncHandler(async (req, res) => {
  const settings = await service.settingsOf(orgId(req));
  const people = settings.enabled || actorOf(req).isAdmin ? await service.members(orgId(req)) : [];
  return ok(res, {
    enabled: settings.enabled,
    can_manage: actorOf(req).isAdmin,
    priorities: service.PRIORITIES.map((key) => ({ key, name: service.PRIORITY_NAMES[key], ...settings.priorities[key] })),
    categories: settings.categories,
    people: people.map((p) => ({ user_id: p.user_id, membership_id: p.membership_id, name: p.name, role: p.role })),
    user_id: req.user.id,
  });
}));
router.get('/settings', admin, asyncHandler(async (req, res) => ok(res, await service.settingsOf(orgId(req)))));
router.put('/settings', admin, asyncHandler(async (req, res) => ok(res, await service.saveSettings(orgId(req), service.settingsSchema.parse(req.body || {})))));

router.use(enabled);
router.get('/links', asyncHandler(async (req, res) => ok(res, await service.linkOptions(orgId(req)))));
router.get('/', asyncHandler(async (req, res) => ok(res, await service.list(orgId(req), actorOf(req)))));
router.post('/', asyncHandler(async (req, res) => send(res, req, await service.create(orgId(req), actorOf(req), service.createSchema.parse(req.body || {})), 201)));
router.get('/attachments/:attachmentId', asyncHandler(async (req, res) => {
  const found = await service.attachmentFile(orgId(req), req.params.attachmentId);
  if (!found) return fail(res, 404, 'Not found');
  return res.download(found.file, found.name);
}));
router.get('/:id', asyncHandler(async (req, res) => {
  const found = await service.detail(orgId(req), req.params.id, actorOf(req));
  return found ? ok(res, found) : fail(res, 404, 'Not found');
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  const result = await service.remove(orgId(req), req.params.id, actorOf(req));
  if (result === null) return fail(res, 404, 'Not found');
  return result.error ? bad(res, result.error) : ok(res, result);
}));
router.post('/:id/actions', asyncHandler(async (req, res) => send(res, req, await service.act(orgId(req), req.params.id, actorOf(req), service.actionSchema.parse(req.body || {})))));
router.post('/:id/attachments', upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, 422, 'Choose a file');
  return send(res, req, await service.addAttachment(orgId(req), req.params.id, actorOf(req), req.file), 201);
}));

module.exports = router;
