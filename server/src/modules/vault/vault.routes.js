const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./vault.service');

// Password Logger (/api/v1/vault). Open to every signed-in member; the service decides what each person sees and may do.
const ERRORS = {
  not_found: [404, 'Login not found'],
  forbidden: [403, 'Only an admin of the company can do this'],
  no_key: [409, 'Passwords cannot be saved or shown: VAULT_KEY is not set on the server'],
  no_password: [404, 'No password is saved for this login'],
  unreadable: [409, 'This password cannot be read with the current server key. Enter it again.'],
  bad_client: [422, 'Choose a client of this company'],
  bad_person: [422, 'Choose people who work in the group'],
  bad_expiry: [422, 'The last day of access cannot be in the past'],
};
const send = (res, result, respond = ok) => (result.error ? fail(res, ...ERRORS[result.error]) : respond(res, result));

const uuid = z.string().uuid();
const optional = (max) => z.string().trim().max(max).nullable().optional().transform((v) => (v === '' ? null : v));
const fields = {
  kind: z.enum(['company', 'client']),
  account_id: uuid.nullable().optional(),
  client_name: optional(120),
  title: z.string().trim().min(1).max(150),
  url: optional(500),
  username: optional(200),
  // kept exactly as typed: spaces can be part of a password
  password: z.string().max(500).optional(),
  notes: optional(2000),
};
const createSchema = z.object({ org_id: uuid, ...fields });
const updateSchema = z.object(fields).partial();
const grantSchema = z.object({ user_ids: z.array(uuid).min(1).max(200), expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() });
const reasonSchema = z.object({ reason: z.string().trim().max(300).optional() });

const router = express.Router();
router.use(authenticate, requireOrgMembership);
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
for (const name of ['id', 'grantId', 'userId']) router.param(name, (req, res, next, value) => (uuid.safeParse(value).success ? next() : fail(res, ...ERRORS.not_found)));

const parse = (schema, req, res) => {
  const parsed = schema.safeParse(req.body || {});
  if (parsed.success) return parsed.data;
  fail(res, 422, 'Check the details: a title is needed, and dates as YYYY-MM-DD');
  return null;
};
// a stolen sign-in must not be able to read every password in one sweep
const revealLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 30, keyGenerator: (req) => req.user.id, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many passwords opened. Try again in a few minutes.' } });

router.get('/', asyncHandler(async (req, res) => ok(res, await service.list(req.user))));
router.get('/people', asyncHandler(async (req, res) => (uuid.safeParse(req.query.org_id).success ? send(res, await service.people(req.user, req.query.org_id)) : fail(res, ...ERRORS.forbidden))));
router.post('/', asyncHandler(async (req, res) => { const data = parse(createSchema, req, res); if (data) send(res, await service.create(req.user, data), created); }));
router.patch('/:id', asyncHandler(async (req, res) => { const data = parse(updateSchema, req, res); if (data) send(res, await service.update(req.user, req.params.id, data)); }));
router.delete('/:id', asyncHandler(async (req, res) => send(res, await service.archive(req.user, req.params.id))));
router.post('/:id/reveal', revealLimit, asyncHandler(async (req, res) => send(res, await service.reveal(req.user, req.params.id))));
router.get('/:id/history', asyncHandler(async (req, res) => send(res, await service.history(req.user, req.params.id))));
router.post('/:id/grants', asyncHandler(async (req, res) => { const data = parse(grantSchema, req, res); if (data) send(res, await service.grant(req.user, req.params.id, data)); }));
router.post('/grants/:grantId/revoke', asyncHandler(async (req, res) => { const data = parse(reasonSchema, req, res); if (data) send(res, await service.revoke(req.user, req.params.grantId, data.reason)); }));
router.post('/people/:userId/revoke', asyncHandler(async (req, res) => { const data = parse(reasonSchema, req, res); if (data) send(res, await service.revokePerson(req.user, req.params.userId, data.reason)); }));

module.exports = router;
