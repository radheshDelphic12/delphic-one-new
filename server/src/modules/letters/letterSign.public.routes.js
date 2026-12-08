const express = require('express');
const rateLimit = require('express-rate-limit');
const env = require('../../config/env');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const letterSend = require('./letterSend.service');

// The person a letter is for reads and signs it through the private link from the email. No login: the token is the key.
const router = express.Router();

const ERRORS = {
  link_invalid: [404, 'This link does not work. Ask the company to send you a new one'],
  link_expired: [410, 'This link has run out. Ask the company to send you a new one'],
  link_cancelled: [410, 'This letter was cancelled by the company'],
  already_signed: [409, 'This letter is already signed'],
  bad_signature_image: [422, 'Use a PNG or JPEG picture of your signature'],
  signature_too_large: [422, 'The signature picture is too large (600 KB at most)'],
};
const problem = (res, r) => { const [status, message] = ERRORS[r.error] || [400, 'Bad request']; return fail(res, status, message); };

if (env.nodeEnv !== 'test') router.use('/letter-sign', rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));

router.get('/letter-sign/:token', asyncHandler(async (req, res) => {
  const r = await letterSend.publicView(req.params.token);
  res.set('Cache-Control', 'private, no-store');
  return r.error ? problem(res, r) : ok(res, r.view);
}));
router.get('/letter-sign/:token/pdf', asyncHandler(async (req, res) => {
  const r = await letterSend.publicFile(req.params.token);
  if (r.error) return problem(res, r);
  res.set({ 'Cache-Control': 'private, no-store' });
  return res.download(r.path, r.name);
}));
router.post('/letter-sign/:token', asyncHandler(async (req, res) => {
  const r = await letterSend.recipientSign(req.params.token, letterSend.recipientSignSchema.parse(req.body || {}), { ip: req.ip });
  return r.error ? problem(res, r) : ok(res, r);
}));

module.exports = router;
