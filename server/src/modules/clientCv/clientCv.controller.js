const { z } = require('zod');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, fail } = require('../../utils/response');
const service = require('./clientCv.service');

const ERRORS = {
  feature_off: [403, 'Client CV is switched off for this company. An admin can switch it on in Hiring setup > Client CV'],
  not_found: [404, 'Not found'],
  not_yours: [403, 'You do not own this record'],
  ai_unavailable: [503, 'The AI service is not available right now. Try again in a few minutes'],
  cv_empty: [422, 'The CV has no experience to show. Generate it again or add at least one role'],
};

function failFor(res, result) {
  if (result.error === 'resume_invalid') return fail(res, 422, result.issues.join(' '));
  if (result.error === 'resume_format' || result.error === 'resume_unreadable') return fail(res, 422, result.message);
  if (result.error === 'unverified_terms') return fail(res, 422, `These skills are not in the candidate's resume or profile: ${result.terms.join(', ')}. Confirm them with the candidate first, or remove them from the CV`);
  const [status, message] = ERRORS[result.error] || [400, 'Bad request'];
  return fail(res, status, message);
}

const target = z.number().int().min(1).max(100);
const requirement = z.object({ term: z.string().max(80), kind: z.enum(['must', 'nice']).default('must'), aliases: z.array(z.string().max(80)).max(8).optional() });
const editBody = z.object({
  cv: z.record(z.any()),
  requirements: z.array(requirement).max(60),
  confirmed: z.array(z.string().max(80)).max(60).optional(),
  target_percent: target.optional(),
});

const generate = asyncHandler(async (req, res) => {
  const body = z.object({ target_percent: target.optional() }).parse(req.body || {});
  const result = await service.generate(req.user.org_id, req.user, req.params.id, body);
  return result.error ? failFor(res, result) : ok(res, result);
});

// write the CV by hand (no AI): starts from the profile and the job
const start = asyncHandler(async (req, res) => {
  const body = z.object({ target_percent: target.optional() }).parse(req.body || {});
  const result = await service.start(req.user.org_id, req.user, req.params.id, body);
  return result.error ? failFor(res, result) : ok(res, result);
});

// the last client CV saved for this submission, to edit again
const latest = asyncHandler(async (req, res) => {
  const result = await service.latest(req.user.org_id, req.user, req.params.id);
  return result.error ? failFor(res, result) : ok(res, result);
});

const analyse = asyncHandler(async (req, res) => {
  const result = await service.reanalyse(req.user.org_id, req.user, req.params.id, editBody.parse(req.body || {}));
  return result.error ? failFor(res, result) : ok(res, result);
});

const render = asyncHandler(async (req, res) => {
  const result = await service.render(req.user.org_id, req.user, req.params.id, editBody.parse(req.body || {}));
  return result.error ? failFor(res, result) : ok(res, result);
});

const getSettings = asyncHandler(async (req, res) => ok(res, await service.getSettings(req.user.org_id)));

const putSettings = asyncHandler(async (req, res) => {
  const body = z.object({ is_enabled: z.boolean().optional(), default_target_percent: target.optional() }).parse(req.body || {});
  return ok(res, await service.updateSettings(req.user.org_id, req.user, body));
});

module.exports = { generate, start, latest, analyse, render, getSettings, putSettings };
