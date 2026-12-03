const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, fail } = require('../../utils/response');
const prisma = require('../../config/db');
const service = require('./submissions.service');
const { z } = require('zod');
const { getPlan, sendCandidateFeedbackMessage } = require('../interviewTemplates/interviewTemplates.service');
const profileShare = require('./profileShare.service');
const {
  createSchema,
  updateSchema,
  stageSchema,
  stageOverrideSchema,
  changeSeatSchema,
  listQuerySchema,
  interviewRoundCreateSchema,
  interviewRoundSkipSchema,
  interviewRoundUpdateSchema,
} = require('./submissions.validation');

const ERROR_STATUS = {
  not_found: [404, 'Not found'],
  locked: [403, 'Record is locked'],
  rate_reason_required: [422, 'Give a reason for changing the rate (rate_change_reason)'],
  seat_not_found: [404, 'Seat not found'],
  seat_locked: [403, 'Seat is locked'],
  same_seat: [400, 'The candidate is already on this seat'],
  profile_inactive: [400, 'Profile is not active'],
  vendor_rate_required: [400, 'vendor_rate is required for vendor-sourced profiles'],
  sales_bench_only: [403, 'Sales can only put forward candidates on the bench'],
  duplicate_submission: [400, 'An active submission already exists for this profile and seat'],
  invalid_transition: [400, 'Invalid stage transition'],
  forbidden_backward: [403, 'Only an admin can move a submission backward'],
  reason_required: [400, 'A reason is required for this move'],
  backout_reason_required: [400, 'backout_reason is required'],
  rejection_reason_required: [400, 'rejection_reason is required'],
  rounds_not_resolved: [400, 'Every scheduled mandatory interview round must have a result before advancing to offer'],
  bgv_not_cleared: [400, 'bgv_status must be cleared before closing'],
  forbidden: [403, 'You are not allowed to manage this interview round'],
  forbidden_stage_change: [403, 'You are not allowed to make this stage change'],
  invalid_interviewers: [400, 'One or more interviewers are invalid or inactive'],
  invalid_template_round: [400, 'This round is not part of the candidate\'s interview template'],
  round_already_exists: [400, 'This round is already scheduled for the candidate'],
  previous_round_pending: [400, 'Finish the previous mandatory round (with feedback) before the next one'],
  skip_bench_only: [400, 'Only a bench profile can skip the first round'],
  skip_first_round_only: [400, 'Only the first round of the interview plan can be skipped'],
  feedback_required: [400, 'Feedback is required to finish this round'],
  ratings_required: [400, 'Rate every skill out of 10 to finish this round (at least one skill)'],
  candidate_email_missing: [400, 'This candidate has no email on the profile'],
  mandatory_rounds_pending: [400, 'All mandatory interview rounds must be completed with feedback before the offer'],
  not_yours: [403, 'You do not own this record'],
  too_many_cc: [422, 'At most ' + profileShare.MAX_CC + ' people can be kept in CC'],
  cv_not_found: [404, 'That client CV was not found on this submission'],
  cv_too_large: [422, 'That client CV file is empty or larger than the 3 MB the mail can carry'],
  bad_email: [422, 'One of the email addresses is not valid'],
  no_recipients: [422, 'Pick at least one person to send the profile to'],
  too_many_recipients: [422, 'A profile can be sent to at most ' + profileShare.MAX_RECIPIENTS + ' people at once'],
  not_queued: [500, 'The email could not be queued. Try again'],
};

function mapError(res, error) {
  const [status, message] = ERROR_STATUS[error] || [400, 'Bad request'];
  return fail(res, status, message);
}

const list = asyncHandler(async (req, res) => {
  const query = listQuerySchema.parse(req.query);
  // Recruiters only see their own submissions (candidate pipeline scope).
  if (req.user.role === 'recruiter') query.submitted_by = req.user.id;
  const { rows, pagination } = await service.list(query);
  return ok(res, rows, { pagination });
});

const getOne = asyncHandler(async (req, res) => {
  const submission = await service.getById(req.params.id);
  if (!submission) return fail(res, 404, 'Not found');
  if (req.user.role === 'recruiter' && submission.submitted_by?.id !== req.user.id) {
    return fail(res, 403, 'You do not own this record');
  }
  return ok(res, submission);
});

const create = asyncHandler(async (req, res) => {
  const body = createSchema.parse(req.body);
  const result = await service.create(body, req.user);
  if (result.error) return mapError(res, result.error);
  return created(res, result.submission);
});

const update = asyncHandler(async (req, res) => {
  const body = updateSchema.parse(req.body);
  const result = await service.update(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.submission);
});

const changeStage = asyncHandler(async (req, res) => {
  const body = stageSchema.parse(req.body);
  const result = await service.changeStage(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.submission);
});

const changeStageOverride = asyncHandler(async (req, res) => {
  const body = stageOverrideSchema.parse(req.body);
  const result = await service.changeStageOverride(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.submission);
});

const changeSeat = asyncHandler(async (req, res) => {
  const body = changeSeatSchema.parse(req.body || {});
  const result = await service.changeSeat(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.submission);
});

const candidateFeedbackMessage = asyncHandler(async (req, res) => {
  const { note } = z.object({ note: z.string().trim().max(1000).optional() }).parse(req.body || {});
  const result = await sendCandidateFeedbackMessage(req.params.id, { note }, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result);
});

const interviewPlan = asyncHandler(async (req, res) => {
  const result = await getPlan(prisma, req.params.id);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.plan);
});

const rateChanges = asyncHandler(async (req, res) => {
  const submission = await service.getById(req.params.id);
  if (!submission) return fail(res, 404, 'Not found');
  if (req.user.role === 'recruiter' && submission.submitted_by?.id !== req.user.id) return fail(res, 403, 'You do not own this record');
  return ok(res, await require('../rateChanges/rateChanges.service').list('submission', req.params.id));
});

const history = asyncHandler(async (req, res) => {
  const submission = await service.getById(req.params.id);
  if (!submission) return fail(res, 404, 'Not found');
  // Same visibility as getOne — a recruiter only sees their own submissions. The
  // client fetches history separately from the ticket now, so a 403 here shows an
  // inline "could not load stage history" notice instead of blanking the page.
  if (req.user.role === 'recruiter' && submission.submitted_by?.id !== req.user.id) {
    return fail(res, 403, 'You do not own this record');
  }
  const rows = await service.getHistory(req.params.id);
  return ok(res, rows);
});

const addRound = asyncHandler(async (req, res) => {
  const body = interviewRoundCreateSchema.parse(req.body);
  const result = await service.addInterviewRound(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return created(res, result.round);
});

const skipRound = asyncHandler(async (req, res) => {
  const body = interviewRoundSkipSchema.parse(req.body);
  const result = await service.skipFirstRound(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return created(res, result.round);
});

const updateRound = asyncHandler(async (req, res) => {
  const body = interviewRoundUpdateSchema.parse(req.body);
  const result = await service.updateInterviewRound(req.params.id, body, req.user);
  if (result.error) return mapError(res, result.error);
  return ok(res, result.round);
});

// Share profile on email: the resume check, the client's contacts and the exact text (GET), then the send (POST). The resume is
// validated again on send; a profile whose resume fails is not emailed.
const sharePreview = asyncHandler(async (req, res) => {
  const result = await profileShare.preview(req.user.org_id, req.user, req.params.id);
  if (result.error) return mapError(res, result.error);
  return ok(res, result);
});

const shareSendSchema = z.object({
  to: z.array(z.string().trim().max(200)).min(1).max(10),
  cc: z.array(z.string().trim().max(200)).max(15).optional(),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(2000).optional(),
  signature: z.string().max(800).optional(), // added under 'Regards,' only when the sender ticks 'Add my signature'
  salutation: z.string().max(200).optional(), // the greeting: absent = the standard one, '' = none, text = that greeting
  cc_me: z.boolean().optional(),
  attach_document_id: z.string().uuid().optional(),
});

const shareSend = asyncHandler(async (req, res) => {
  const body = shareSendSchema.parse(req.body || {});
  const result = await profileShare.send(req.user.org_id, req.user, req.params.id, body);
  if (result.error === 'resume_invalid') return fail(res, 422, result.issues.join(' '));
  if (result.error) return mapError(res, result.error);
  return ok(res, result);
});

// the file that would be attached, shown inline so the sender can check it before mailing
const shareAttachment = asyncHandler(async (req, res) => {
  const documentId = typeof req.query.document_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.document_id) ? req.query.document_id : undefined;
  const result = await profileShare.attachmentFile(req.user.org_id, req.user, req.params.id, { document_id: documentId });
  if (result.error === 'resume_invalid') return fail(res, 422, result.issues.join(' '));
  if (result.error) return mapError(res, result.error);
  res.set({ 'Content-Type': result.type, 'Content-Disposition': `inline; filename="${result.name.replace(/[^\w .-]+/g, '')}"`, 'Cache-Control': 'private, no-store' });
  return res.sendFile(require('path').resolve(result.path));
});

module.exports = { sharePreview, shareSend, shareAttachment, candidateFeedbackMessage, interviewPlan, list, getOne, create, update, changeStage, changeStageOverride, changeSeat, history, rateChanges, addRound, skipRound, updateRound };
