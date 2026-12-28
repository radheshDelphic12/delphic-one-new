const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../../config/env');
const { authenticate, authorize } = require('../../middleware/auth');
const requireMasterWorkspace = require('../../middleware/requireMasterWorkspace');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, fail } = require('../../utils/response');
const service = require('./aiInterviews.service');

const ERRORS = {
  not_found: [404, 'Not found'],
  disabled: [409, 'The AI interview is switched off in Hiring setup'],
  already_completed: [409, 'This candidate already has an AI interview result. An admin can delete it to allow a new one'],
  in_progress: [409, 'The candidate is in the middle of the interview. Wait for it to finish, or ask an admin to delete it'],
  not_finished: [409, 'The candidate has not finished the interview yet'],
  forbidden: [403, 'Only an admin can do this'],
  recording_forbidden: [403, 'You cannot view this recording. It is for admins, the person who sent the interview link, and people an admin has added in Hiring setup as recording viewers'],
  no_org: [400, 'Choose a company workspace first'],
  requirement_off: [409, 'The AI interview is turned off for this requirement'],
  weights_zero: [400, 'At least one rubric weight must be above 0'],
  bad_sites: [400, 'Enter reference sites as domain names, for example w3schools.com, javatpoint.com'],
  already_submitted: [410, 'This interview is already complete'],
  expired: [410, 'This link has expired. Ask the recruiter for a new one'],
  superseded: [410, 'This link was replaced by a newer one. Ask the recruiter for the latest link'],
  consent_required: [400, 'Please agree to the AI interview notice to start'],
  not_started: [409, 'The interview has not been started'],
  not_waiting: [409, 'There is no question waiting for an answer'],
  empty_answer: [400, 'Please type or say your answer first'],
  busy: [409, 'Your last answer is still being processed. Please wait a moment'],
  recording_required: [400, 'This interview is recorded: please allow your camera and microphone and tick the recording box to start'],
  recording_missing: [409, 'Your camera recording has not started. Allow the camera, wait a few seconds and send the answer again'],
  bad_event: [400, 'Unknown event'],
  bad_recording: [400, 'That recording part could not be accepted'],
  recording_gap: [409, 'A recording part is missing; send them in order'],
  stale_question: [409, 'This question was already answered, for example in another window. The page now shows the current question'],
  recording_too_big: [413, 'The recording is too large'],
  recording_expired: [410, 'The recording was deleted after its retention period'],
  no_recording: [404, 'There is no recording for this interview'],
  share_gone: [410, 'This recording link is no longer available. Ask the person who sent it for a new one'],
  sourcer_not_found: [422, 'Choose a sourcer from the company\'s team'],
  recording_unavailable: [502, 'The recording is stored on SharePoint and could not be reached right now. Try again in a minute'],
  ai_unavailable: [503, 'The interviewer is not available right now. Please try again in a few minutes'],
};
const mapError = (res, error) => fail(res, ...(ERRORS[error] || [400, 'Bad request']));

const settingsSchema = z.object({
  is_enabled: z.boolean().optional(),
  question_count: z.number().int().min(3).max(15).optional(),
  max_followups: z.number().int().min(0).max(10).optional(),
  pass_percentage: z.number().int().min(1).max(100).optional(),
  borderline_margin: z.number().int().min(0).max(50).optional(),
  weight_knowledge: z.number().int().min(0).max(100).optional(),
  weight_communication: z.number().int().min(0).max(100).optional(),
  weight_depth: z.number().int().min(0).max(100).optional(),
  aptitude_enabled: z.boolean().optional(),
  aptitude_question_count: z.number().int().min(2).max(15).optional(),
  weight_aptitude: z.number().int().min(0).max(100).optional(),
  recording_enabled: z.boolean().optional(),
  auto_reject: z.boolean().optional(),
  recording_retention_days: z.number().int().min(1).max(7).optional(),
  extra_instructions: z.string().trim().max(1500).nullable().optional(),
  link_valid_days: z.number().int().min(1).max(60).optional(),
  answer_time_seconds: z.number().int().min(0).max(1800).optional(),
  max_tab_switches: z.number().int().min(0).max(20).refine((n) => n === 0 || n >= 3, { message: 'Use 0 (only log) or at least 3: two warnings come before the interview ends' }).optional(),
  weight_problem_solving: z.number().int().min(0).max(100).optional(),
  weight_experience_fit: z.number().int().min(0).max(100).optional(),
  use_reference_sites: z.boolean().optional(),
  reference_sites: z.string().trim().max(300).optional(),
  recording_viewer_ids: z.array(z.string().uuid()).max(50).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  marking: z.enum(['lenient', 'balanced', 'strict']).optional(),
  require_fullscreen: z.boolean().optional(),
  proctoring_enabled: z.boolean().optional(),
  max_proctor_warnings: z.number().int().min(0).max(10).optional(),
  require_screen_share: z.boolean().optional(),
});

// ---- team side (login) ----
const router = express.Router();
router.use(authenticate, requireMasterWorkspace);

router.get('/', asyncHandler(async (req, res) => ok(res, await service.list({ submissionId: z.string().uuid().parse(req.query.submission_id) }, req.user))));
router.post('/', authorize('admin', 'recruiter', 'sales'), asyncHandler(async (req, res) => {
  const body = z.object({ submission_id: z.string().uuid(), restart: z.boolean().optional(), retake: z.boolean().optional(), sourcer_id: z.string().uuid().nullable().optional() }).parse(req.body);
  const r = await service.invite({ submissionId: body.submission_id, restart: body.restart, retake: body.retake, sourcerId: body.sourcer_id || null }, req.user);
  return r.error ? mapError(res, r.error) : created(res, { ...r.interview, link: r.link, superseded: r.superseded });
}));

// Name (or change) the sourcer of an interview that was already sent.
router.patch('/:id/sourcer', authorize('admin', 'recruiter', 'sales'), asyncHandler(async (req, res) => {
  const body = z.object({ sourcer_id: z.string().uuid().nullable() }).parse(req.body);
  const r = await service.setSourcer(z.string().uuid().parse(req.params.id), body.sourcer_id, req.user);
  return r.error ? mapError(res, r.error) : ok(res, r.interview);
}));

// Send the same link again (email + link to copy); an expired link gets a new validity period.
router.post('/:id/resend', authorize('admin', 'recruiter', 'sales'), asyncHandler(async (req, res) => {
  const r = await service.resend(z.string().uuid().parse(req.params.id), req.user);
  return r.error ? mapError(res, r.error) : ok(res, { ...r.interview, link: r.link, emailed: r.emailed });
}));

router.get('/settings', asyncHandler(async (req, res) => ok(res, await service.getSettings(req.user.org_id))));
router.put('/settings', authorize('admin'), asyncHandler(async (req, res) => {
  const r = await service.updateSettings(req.user.org_id, settingsSchema.parse(req.body), req.user);
  return r.error ? mapError(res, r.error) : ok(res, r.settings);
}));

// Counts for Hiring setup (sent, completed, pass / borderline / below pass, overridden, auto-rejected, averages).
router.get('/analytics', asyncHandler(async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const q = z.object({ from: day.optional(), to: day.optional() }).parse(req.query);
  return ok(res, await service.analytics(q, req.user));
}));
// Report + dashboard: who attempted the AI interview, for which requirement, with what result and a link to the submission.
router.get('/report', asyncHandler(async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const empty = (s) => z.preprocess((v) => (v === '' ? undefined : v), s.optional());
  const q = z.object({
    from: empty(day), to: empty(day), requirement_id: empty(z.string().uuid()), client_id: empty(z.string().uuid()), sourcer_id: empty(z.union([z.string().uuid(), z.literal('none')])),
    status: empty(z.enum(service.REPORT_STATUSES)), outcome: empty(z.enum(service.REPORT_OUTCOMES)), submission_stage: empty(z.enum(service.REPORT_SUBMISSION_STAGES)), attempted: empty(z.enum(['yes'])), include_replaced: empty(z.enum(['yes', 'no'])), q: empty(z.string().trim().max(100)),
  }).parse(req.query);
  return ok(res, await service.report(q, req.user));
}));
// Per requirement: false = no AI interview for this requirement, null = follow the company setting.
router.put('/requirements/:id/switch', authorize('admin', 'recruiter', 'sales'), asyncHandler(async (req, res) => {
  const body = z.object({ enabled: z.boolean().nullable() }).parse(req.body);
  const r = await service.setRequirementSwitch(z.string().uuid().parse(req.params.id), body.enabled === false ? false : null, req.user);
  return r.error ? mapError(res, r.error) : ok(res, r);
}));
router.get('/:id/review', asyncHandler(async (req, res) => {
  const r = await service.review(z.string().uuid().parse(req.params.id), req.user);
  return r.error ? mapError(res, r.error) : ok(res, r.review);
}));
// The result as a PDF, with screenshots from the recording for whoever may see it.
router.get('/:id/report.pdf', asyncHandler(async (req, res) => {
  const r = await service.reportPdf(z.string().uuid().parse(req.params.id), req.user);
  if (r.error) return mapError(res, r.error);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${r.name}"`);
  return res.send(r.buffer);
}));
// The stored recording (audio + video), for admins and whoever sent that interview link; it is deleted automatically after the retention days.
router.get('/:id/recording', asyncHandler(async (req, res) => {
  const part = z.coerce.number().int().min(0).max(20).default(0).parse(req.query.part);
  const r = await service.recordingFor(z.string().uuid().parse(req.params.id), part, req.user);
  if (r.error) return mapError(res, r.error);
  res.setHeader('Cache-Control', 'private, no-store');
  if (r.redirect) return res.redirect(302, r.redirect); // stored on SharePoint: a short-lived link from Microsoft
  res.setHeader('Content-Type', r.mime);
  if (req.query.download === 'true') res.setHeader('Content-Disposition', `attachment; filename="${r.name}"`);
  return res.sendFile(r.file); // sendFile answers Range requests, so the video can be scrubbed
}));
// A short-lived link the <video> element plays directly (streams, scrubs); the recording is not downloaded whole first.
router.get('/:id/recording-link', asyncHandler(async (req, res) => {
  const part = z.coerce.number().int().min(0).max(20).default(0).parse(req.query.part);
  const r = await service.recordingLink(z.string().uuid().parse(req.params.id), part, req.user, { download: req.query.download === 'true' });
  if (r.error) return mapError(res, r.error);
  res.setHeader('Cache-Control', 'private, no-store');
  return ok(res, { url: r.url, name: r.name });
}));
// A public link to watch the recording without logging in, and withdrawing it again.
router.post('/:id/share', asyncHandler(async (req, res) => {
  const r = await service.shareRecording(z.string().uuid().parse(req.params.id), req.user);
  return r.error ? mapError(res, r.error) : ok(res, r);
}));
router.delete('/:id/share', asyncHandler(async (req, res) => {
  const r = await service.unshareRecording(z.string().uuid().parse(req.params.id), req.user);
  return r.error ? mapError(res, r.error) : ok(res, r);
}));
router.post('/:id/override', authorize('admin', 'recruiter', 'sales'), asyncHandler(async (req, res) => {
  const body = z.object({ outcome: z.enum(service.OUTCOMES), reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const r = await service.override(z.string().uuid().parse(req.params.id), body, req.user);
  return r.error ? mapError(res, r.error) : ok(res, r.interview);
}));
router.delete('/:id', authorize('admin'), asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body || {});
  const r = await service.remove(z.string().uuid().parse(req.params.id), body, req.user);
  return r.error ? mapError(res, r.error) : ok(res, r);
}));

// ---- candidate side (no login, the token in the link is the credential) ----
const publicRouter = express.Router();
// Recording sends a chunk every 5 seconds (about 720 an hour), so it has its own, much higher budget; sharing the 240/hour limit of
// the interview calls would cut a recording off a few minutes in.
const WATCHING = ['recording-stream', 'recording-share']; // watching a recording: many partial requests, the id / token is the 2nd segment
const isRecording = (req) => req.path.endsWith('/recording') || WATCHING.includes(req.path.split('/')[1]);
// The budget is kept PER INTERVIEW LINK, not per IP address: candidates who take the interview from the same office or network share one
// address, and an address-wide limit cut their answers and their camera uploads off (the answer box then stayed inactive). The link is a
// 48-character secret, so a second, much higher limit per address still stops anyone trying to guess links.
const linkKey = (req) => `link:${(WATCHING.includes(req.path.split('/')[1]) ? req.path.split('/')[2] : req.path.split('/')[1]) || req.ip}`;
if (env.nodeEnv !== 'test') {
  publicRouter.use('/ai-interviews', rateLimit({ windowMs: 60 * 60 * 1000, max: 5000, skip: isRecording, standardHeaders: true, legacyHeaders: false })); // per address, generous
  publicRouter.use('/ai-interviews', rateLimit({ windowMs: 60 * 60 * 1000, max: 600, skip: isRecording, keyGenerator: linkKey, standardHeaders: true, legacyHeaders: false }));
  publicRouter.use('/ai-interviews', rateLimit({ windowMs: 60 * 60 * 1000, max: 3000, skip: (req) => !isRecording(req), keyGenerator: linkKey, standardHeaders: true, legacyHeaders: false }));
}

// The stream behind a signed link from /:id/recording-link (the signature is the credential and runs out after 20 minutes).
publicRouter.get('/ai-interviews/recording-stream/:id', asyncHandler(async (req, res) => {
  const q = z.object({ part: z.coerce.number().int().min(0).max(20).default(0), exp: z.coerce.number(), sig: z.string().max(200) }).safeParse(req.query);
  if (!q.success) return mapError(res, 'recording_forbidden');
  const r = await service.recordingForStream(z.string().uuid().parse(req.params.id), q.data.part, q.data.exp, q.data.sig);
  if (r.error) return mapError(res, r.error);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', r.mime);
  if (req.query.download === 'true') res.setHeader('Content-Disposition', `attachment; filename="${r.name}"`);
  return res.sendFile(r.file); // answers Range requests, so playback starts at once and can be scrubbed
}));
// A shared recording: the token in the link is the credential, and it is checked on every request so withdrawing it stops playback.
publicRouter.get('/ai-interviews/recording-share/:token', asyncHandler(async (req, res) => {
  const r = await service.sharedRecording(req.params.token);
  res.setHeader('Cache-Control', 'private, no-store');
  return r.error ? mapError(res, r.error) : ok(res, r.view);
}));
publicRouter.get('/ai-interviews/recording-share/:token/stream', asyncHandler(async (req, res) => {
  const part = z.coerce.number().int().min(0).max(20).default(0).parse(req.query.part);
  const r = await service.sharedRecordingFile(req.params.token, part);
  if (r.error) return mapError(res, r.error);
  res.setHeader('Cache-Control', 'private, no-store');
  if (r.redirect) return res.redirect(302, r.redirect);
  res.setHeader('Content-Type', r.mime);
  if (req.query.download === 'true') res.setHeader('Content-Disposition', `attachment; filename="${r.name}"`);
  return res.sendFile(r.file);
}));
publicRouter.get('/ai-interviews/:token', asyncHandler(async (req, res) => {
  const r = await service.openForCandidate(req.params.token);
  return r.error ? mapError(res, r.error) : ok(res, r.view);
}));
publicRouter.post('/ai-interviews/:token/start', asyncHandler(async (req, res) => {
  const body = z.object({ consent: z.boolean(), recording_consent: z.boolean().optional() }).parse(req.body);
  const r = await service.startForCandidate(req.params.token, body);
  return r.error ? mapError(res, r.error) : ok(res, r.view);
}));
// One chunk of the recording, in order (?part=0&seq=0,1,2...; a returning candidate starts the next part). Raw bytes; the Content-Type is the recording's type.
publicRouter.post('/ai-interviews/:token/recording', express.raw({ type: () => true, limit: '13mb' }), asyncHandler(async (req, res) => {
  const seq = z.coerce.number().int().min(0).parse(req.query.seq);
  const part = z.coerce.number().int().min(0).max(20).default(0).parse(req.query.part);
  const r = await service.saveRecordingChunk(req.params.token, { part, seq, buffer: Buffer.isBuffer(req.body) ? req.body : null, mime: req.headers['content-type'] });
  return r.error ? mapError(res, r.error) : ok(res, { saved: true });
}));
publicRouter.post('/ai-interviews/:token/answer', asyncHandler(async (req, res) => {
  // `turn` = how many answers the page had seen when it showed the question: an answer from a window that is behind is refused
  const body = z.object({ text: z.string().max(20000), timed_out: z.boolean().optional(), turn: z.number().int().min(0).optional() }).parse(req.body);
  const r = await service.answerForCandidate(req.params.token, body.text, { timedOut: Boolean(body.timed_out), turn: body.turn });
  return r.error ? mapError(res, r.error) : ok(res, { ...r.view, done: Boolean(r.done) });
}));

// Tab switches, copy / paste attempts and camera-off events from the candidate's page (logged; too many tab switches end the interview).
publicRouter.post('/ai-interviews/:token/event', asyncHandler(async (req, res) => {
  const body = z.object({ type: z.string().max(30), seconds_away: z.number().min(0).max(86400).optional() }).parse(req.body);
  const r = await service.recordEvent(req.params.token, { type: body.type, seconds_away: body.seconds_away });
  return r.error ? mapError(res, r.error) : ok(res, r);
}));

module.exports = { router, publicRouter };
