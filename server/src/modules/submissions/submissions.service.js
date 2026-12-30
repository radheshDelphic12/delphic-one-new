const prisma = require('../../config/db');
const { decide } = require('../../lib/permissions');
const env = require('../../config/env');
const { SUBMISSION_STAGE_TRANSITIONS, CLIENT_ROUND_TYPES, INTERNAL_ROUND_TYPES, computeMargin, computeMissingMandatoryRounds, isBackwardTransition, roundTypeLabel } = require('./stageMachines');
const { computeClosureDetail } = require('../../utils/closureProgress');
const templates = require('../interviewTemplates/interviewTemplates.service');
const rateLog = require('../rateChanges/rateChanges.service');
const { notify, interviewRoundParticipants, submissionParticipants, admins, isAssignedInterviewer } = require('../../lib/notifications');
const { interviewRoundInvite } = require('../../lib/email/invites');
const teams = require('../../lib/microsoft/teamsMeetings');
const { closureWhere } = require('../reports/closureWhere');

/**
 * Assemble the free-form context every submission / interview notification wants:
 * candidate name, requirement title, account name. Best-effort — returns {} on miss.
 */
async function loadNotifyContext(tx, submissionId) {
  const row = await tx.submission.findUnique({
    where: { id: submissionId },
    select: {
      profile: { select: { name: true } },
      seat: { select: { requirement: { select: { id: true, title: true, account: { select: { name: true } } } } } },
    },
  });
  if (!row) return {};
  return {
    candidateName: row.profile?.name,
    requirementId: row.seat?.requirement?.id,
    requirementTitle: row.seat?.requirement?.title,
    accountName: row.seat?.requirement?.account?.name,
  };
}

function fmtWhen(date) {
  if (!date) return '';
  try {
    // Server clock is UTC — render in the business timezone or the time is wrong in notifications.
    return new Date(date).toLocaleString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      timeZone: env.timezone,
    });
  } catch (_err) {
    return '';
  }
}

const INTERVIEWER_INCLUDE = {
  interviewers: { include: { user: { select: { id: true, name: true, email: true } } } },
  scheduler: { select: { id: true, name: true, email: true } },
  skill_ratings: { orderBy: { skill_name: 'asc' } },
};

const INCLUDE = {
  seat: { include: { requirement: { include: { account: { select: { id: true, name: true, is_premium: true } } } } } },
  profile: {
    select: {
      id: true, name: true, current_company: true, total_experience_years: true,
      primary_skills: true, expected_ctc: true, notice_period_days: true, source: true,
      vendor_account: { select: { id: true, name: true } },
    },
  },
  submitted_by_user: { select: { id: true, name: true } },
  interview_rounds: { orderBy: { round_number: 'asc' }, include: INTERVIEWER_INCLUDE },
};

function serializeInterviewRound(round) {
  if (!round) return null;
  const { interviewers, scheduler, ...rest } = round;
  return {
    ...rest,
    scheduled_by: scheduler ? { id: scheduler.id, name: scheduler.name, email: scheduler.email } : null,
    interviewers: (interviewers || []).map((row) => ({
      id: row.user.id,
      name: row.user.name,
      email: row.user.email,
    })),
  };
}

function serialize(row) {
  if (!row) return null;
  const { requirement_seat_id, profile_id, submitted_by, seat, profile, submitted_by_user, interview_rounds, ...rest } = row;

  return {
    ...rest,
    profile_id,
    // A closed candidate is "joining date pending" until the actual joining date is entered; derived, so it can never disagree with the date.
    joining_status: row.stage === 'closed' ? (row.actual_joining_date ? 'set' : 'pending') : null,
    seat: seat ? { id: seat.id, seat_label: seat.seat_label, requirement_id: seat.requirement_id } : null,
    requirement: seat
      ? { id: seat.requirement.id, title: seat.requirement.title, account_name: seat.requirement.account.name, account_is_premium: Boolean(seat.requirement.account.is_premium), sales_owner_id: seat.requirement.sales_owner_id }
      : null,
    profile,
    submitted_by: submitted_by_user,
    interview_rounds: interview_rounds ? interview_rounds.map(serializeInterviewRound) : undefined,
    // Legacy (no template) warning only: a bench profile's first / last round are optional, so it never lists them as missing.
    missing_mandatory_rounds: interview_rounds ? (profile?.source === 'direct' ? [] : computeMissingMandatoryRounds(interview_rounds)) : undefined,
    progress: interview_rounds ? computeClosureDetail(row.stage, interview_rounds) : null,
  };
}

async function list(filters) {
  const {
    account_id, requirement_id, seat_id, profile_id, sales_owner_id, stage, submitted_by,
    joined_from, joined_to, closed_from, joining, premium, vendor_id, search, sort_by, sort_order, page, limit,
  } = filters;

  const seatFilter = {};
  if (requirement_id) seatFilter.requirement_id = requirement_id;
  if (account_id) seatFilter.requirement = { ...(seatFilter.requirement || {}), account_id };
  if (sales_owner_id) seatFilter.requirement = { ...(seatFilter.requirement || {}), sales_owner_id };
  if (premium) seatFilter.requirement = { ...(seatFilter.requirement || {}), account: { is_premium: premium === 'yes' } };

  const stages = stage
    ? String(stage).split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const joinedRange = {};
  if (joined_from) joinedRange.gte = new Date(joined_from);
  if (joined_to) joinedRange.lte = new Date(joined_to);

  const where = {
    ...(Object.keys(seatFilter).length ? { seat: seatFilter } : {}),
    ...(seat_id ? { requirement_seat_id: seat_id } : {}),
    ...(profile_id ? { profile_id } : {}),
    ...(vendor_id ? { profile: { vendor_account_id: vendor_id } } : {}),
    ...(stages.length ? { stage: { in: stages } } : {}),
    ...(submitted_by ? { submitted_by } : {}),
    ...(Object.keys(joinedRange).length ? { actual_joining_date: joinedRange } : {}),
    ...(joining ? { stage: 'closed', actual_joining_date: joining === 'pending' ? null : { not: null } } : {}),
    // the same rule as the dashboard "Closures this month" count (kept in AND so it never meets the search OR)
    ...(closed_from ? { AND: [closureWhere({ gte: new Date(closed_from) }, { gte: new Date(closed_from) })] } : {}),
    ...(search
      ? {
          OR: [
            { profile: { name: { contains: search, mode: 'insensitive' } } },
            { seat: { requirement: { title: { contains: search, mode: 'insensitive' } } } },
            { seat: { requirement: { account: { name: { contains: search, mode: 'insensitive' } } } } },
            { profile: { vendor_account: { name: { contains: search, mode: 'insensitive' } } } },
          ],
        }
      : {}),
  };

  const orderBy = sort_by === 'stage' ? { stage: sort_order } : sort_by === 'margin' ? { margin: sort_order } : { created_at: sort_order };

  const [total, rows] = await Promise.all([
    prisma.submission.count({ where }),
    prisma.submission.findMany({ where, include: INCLUDE, orderBy, take: limit, skip: (page - 1) * limit }),
  ]);

  return { rows: rows.map(serialize), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function getById(id) {
  const row = await prisma.submission.findUnique({ where: { id }, include: INCLUDE });
  return serialize(row);
}

async function create(data, user) {
  const seat = await prisma.requirementSeat.findUnique({ where: { id: data.requirement_seat_id } });
  if (!seat) return { error: 'seat_not_found' };
  if (seat.is_locked) return { error: 'seat_locked' };

  const profile = await prisma.profile.findUnique({ where: { id: data.profile_id } });
  if (!profile || !profile.is_active) return { error: 'profile_inactive' };
  if (profile.source === 'vendor' && data.vendor_rate == null) return { error: 'vendor_rate_required' };

  // Sales may only put forward bench candidates (source = direct/"Bench" AND
  // currently on_bench) — everything else (vendor-sourced, market, off-bench) stays
  // recruiter/admin-only.
  if (user.role === 'sales' && !user.custom_permissions && !(profile.source === 'direct' && profile.on_bench)) {
    return { error: 'sales_bench_only' };
  }

  const duplicate = await prisma.submission.findFirst({
    where: { requirement_seat_id: data.requirement_seat_id, profile_id: data.profile_id, stage: { notIn: ['rejected', 'backout'] } },
  });
  if (duplicate) return { error: 'duplicate_submission' };

  const { margin, margin_percentage } = computeMargin(
    data.proposed_rate, data.proposed_rate_currency, data.vendor_rate, data.vendor_rate_currency
  );

  const row = await prisma.submission.create({
    data: { ...data, submitted_by: user.id, margin, margin_percentage },
    include: INCLUDE,
  });

  return { submission: serialize(row) };
}

async function update(id, input, user) {
  const { rate_change_reason, ...patch } = input;
  const existing = await prisma.submission.findUnique({ where: { id } });
  const rateChanges = rateLog.diff(existing, patch, rateLog.SUBMISSION_FIELDS);
  if (rateLog.needsReason(rateChanges) && !rate_change_reason) return { error: 'rate_reason_required' };
  const proposed_rate = patch.proposed_rate ?? existing.proposed_rate;
  const proposed_rate_currency = patch.proposed_rate_currency ?? existing.proposed_rate_currency;
  const vendor_rate = patch.vendor_rate ?? existing.vendor_rate;
  const vendor_rate_currency = patch.vendor_rate_currency ?? existing.vendor_rate_currency;
  const { margin, margin_percentage } = computeMargin(proposed_rate, proposed_rate_currency, vendor_rate, vendor_rate_currency);

  const row = await prisma.submission.update({
    where: { id },
    data: { ...patch, margin, margin_percentage },
    include: INCLUDE,
  });
  await rateLog.record(prisma, { entityType: 'submission', entityId: id, orgId: existing.org_id, userId: user?.id, currency: patch.vendor_rate_currency || existing.vendor_rate_currency || existing.proposed_rate_currency, reason: rate_change_reason, changes: rateChanges });
  if (existing.stage === 'closed' && 'actual_joining_date' in patch) {
    await prisma.requirementSeat.update({ where: { id: existing.requirement_seat_id }, data: { joined_at: row.actual_joining_date } });
  }
  return { submission: serialize(row) };
}

async function changeStage(id, { to_stage, reason, backout_reason, rejection_reason }, user) {
  const userId = user.id;
  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.findUnique({ where: { id } });
    if (!submission) return { error: 'not_found' };
    if (submission.is_locked) return { error: 'locked' };
    if (!(SUBMISSION_STAGE_TRANSITIONS[submission.stage] || []).includes(to_stage)) return { error: 'invalid_transition' };

    // Stepping a submission back a stage, or reactivating a rejected / backed-out
    // candidate, is admin/superadmin-only and needs a reason (logged to stage_history).
    const backward = isBackwardTransition(submission.stage, to_stage);
    if (backward) {
      if (!(user.role === 'admin' || user.is_superadmin)) return { error: 'forbidden_backward' };
      if (!reason || !reason.trim()) return { error: 'reason_required' };
    }

    // Sales, recruiter and admin all do forward stage moves on any submission.
    // Backward moves / reactivations stay admin-only via the `backward` guard above.

    if (to_stage === 'backout' && !(backout_reason || reason)) return { error: 'backout_reason_required' };
    if (to_stage === 'rejected' && !(rejection_reason || reason)) return { error: 'rejection_reason_required' };

    if (to_stage === 'offer_sent') {
      // Rounds are optional unless the template marks them mandatory (checked below): a ticket may go to offer with no round scheduled at all.
      // A cancelled (e.g. rescheduled) round never gets a result, so it must not hold the offer back; rounds that were never scheduled have no row.
      // A scheduled round that is still pending (optional or ad-hoc) never holds the offer back: only the template's mandatory rounds need a result.
      if (!(await templates.mandatoryRoundsDone(tx, id))) return { error: 'mandatory_rounds_pending' };
    }
    if (to_stage === 'closed') {
      if (submission.bgv_status !== 'cleared') return { error: 'bgv_not_cleared' };
    }

    const patch = { stage: to_stage };
    if (to_stage === 'backout') {
      patch.backout_stage = submission.stage;
      patch.backout_reason = backout_reason || reason;
    }
    if (to_stage === 'rejected') {
      patch.rejection_stage = submission.stage;
      patch.rejection_reason = rejection_reason || reason;
    }
    if (to_stage === 'closed') patch.is_locked = true;

    // Reactivating a terminal submission clears the exit stamps so the ticket reads clean.
    if (submission.stage === 'rejected') { patch.rejection_stage = null; patch.rejection_reason = null; }
    if (submission.stage === 'backout') { patch.backout_stage = null; patch.backout_reason = null; }

    const updated = await tx.submission.update({ where: { id }, data: patch, include: INCLUDE });

    await tx.stageHistory.create({
      data: {
        entity_type: 'submission',
        entity_id: id,
        from_stage: submission.stage,
        to_stage,
        changed_by: userId,
        reason: reason || backout_reason || rejection_reason || null,
      },
    });

    if (to_stage === 'closed') {
      await tx.requirementSeat.update({
        where: { id: submission.requirement_seat_id },
        data: {
          seat_status: 'closed',
          is_locked: true,
          closed_at: new Date(),
          joined_at: updated.actual_joining_date || null,
        },
      });
    }

    const NOTIFY_STAGES = {
      submitted_to_client: 'candidate_submitted_to_client',
      rejected: 'candidate_rejected',
      backout: 'candidate_backout',
      offer_sent: 'candidate_offer',
      closed: 'candidate_closed',
    };
    if (NOTIFY_STAGES[to_stage]) {
      const ctx = await loadNotifyContext(tx, id);
      const recipientIds = ['rejected', 'backout'].includes(to_stage)
        ? [...(await submissionParticipants(tx, id)), ...(await admins(tx))]
        : await submissionParticipants(tx, id);
      await notify(tx, {
        type: NOTIFY_STAGES[to_stage],
        actorId: userId,
        recipientIds,
        context: {
          ...ctx,
          actorName: user.name,
          submissionId: id,
          reason: patch.rejection_reason || patch.backout_reason || reason || null,
        },
      });
    }

    return { submission: serialize(updated) };
  });
}

// Superadmin-only: force a submission to any stage, ignoring the transition map, the
// lock, and every gate (rounds resolved / BGV cleared). Still audited in stage_history
// with an [override] reason prefix. Deliberately minimal — it does not touch seat
// status, so a superadmin correcting a mistaken `closed` should also fix the seat.
async function changeStageOverride(id, { to_stage, reason, is_locked }, user) {
  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.findUnique({ where: { id } });
    if (!submission) return { error: 'not_found' };

    const patch = { stage: to_stage };
    if (is_locked !== undefined) patch.is_locked = is_locked;

    const updated = await tx.submission.update({ where: { id }, data: patch, include: INCLUDE });

    const history = await tx.stageHistory.create({
      data: {
        entity_type: 'submission',
        entity_id: id,
        from_stage: submission.stage,
        to_stage,
        changed_by: user.id,
        reason: `[override] ${reason}`,
      },
    });

    return { submission: serialize(updated), history };
  });
}

// Edit job / seat: move a submission to another requirement and / or seat (a wrong job or seat picked when the candidate was put forward).
// A reason is required and the move is written to the stage history. A closed (locked) submission may only be moved by an admin or
// superadmin: its old seat opens again and the new seat closes with the same joining date. The new seat must be open (not locked,
// closed or dropped), in the same company, and the candidate must not already be active on it.
async function changeSeat(id, { requirement_seat_id, reason }, user) {
  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.findUnique({ where: { id }, include: { seat: { include: { requirement: { select: { id: true, title: true, org_id: true } } } } } });
    if (!submission) return { error: 'not_found' };
    const admin = user.role === 'admin' || Boolean(user.is_superadmin);
    if (submission.is_locked && !admin) return { error: 'locked' };
    if (submission.requirement_seat_id === requirement_seat_id) return { error: 'same_seat' };
    const target = await tx.requirementSeat.findUnique({ where: { id: requirement_seat_id }, include: { requirement: { select: { id: true, title: true, org_id: true } } } });
    if (!target) return { error: 'seat_not_found' };
    const orgOf = submission.org_id || submission.seat?.requirement?.org_id || null;
    if (orgOf && target.requirement.org_id && target.requirement.org_id !== orgOf) return { error: 'seat_not_found' };
    if (target.is_locked || ['closed', 'dropped'].includes(target.seat_status)) return { error: 'seat_locked' };
    const dup = await tx.submission.findFirst({ where: { id: { not: id }, requirement_seat_id, profile_id: submission.profile_id, stage: { notIn: ['rejected', 'backout'] } }, select: { id: true } });
    if (dup) return { error: 'duplicate_submission' };

    await tx.submission.update({ where: { id }, data: { requirement_seat_id } });
    if (submission.stage === 'closed') {
      // the seat this candidate closed opens again (unless another closed candidate holds it), and the new seat closes
      const otherClosed = await tx.submission.count({ where: { requirement_seat_id: submission.requirement_seat_id, stage: 'closed', id: { not: id } } });
      if (!otherClosed) {
        await tx.requirementSeat.update({ where: { id: submission.requirement_seat_id }, data: { seat_status: 'open', is_locked: false, closed_at: null, joined_at: null } });
      }
      await tx.requirementSeat.update({
        where: { id: requirement_seat_id },
        data: { seat_status: 'closed', is_locked: true, closed_at: submission.seat?.closed_at || new Date(), joined_at: submission.actual_joining_date || null },
      });
    }
    const label = (seat) => `${seat?.requirement?.title || 'Requirement'} / ${seat?.seat_label || 'seat'}`;
    await tx.stageHistory.create({
      data: {
        entity_type: 'submission', entity_id: id, from_stage: submission.stage, to_stage: submission.stage, changed_by: user.id,
        reason: `[job / seat changed] ${label(submission.seat)} -> ${label(target)}: ${reason}`,
      },
    });
    const updated = await tx.submission.findUnique({ where: { id }, include: INCLUDE });
    return { submission: serialize(updated) };
  });
}

async function getHistory(id) {
  const rows = await prisma.stageHistory.findMany({
    where: { entity_type: 'submission', entity_id: id },
    orderBy: { changed_at: 'asc' },
    include: { changed_by_user: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    from_stage: r.from_stage,
    to_stage: r.to_stage,
    changed_by: r.changed_by_user,
    reason: r.reason,
    changed_at: r.changed_at,
  }));
}

function canManageInterviewRound(submission, requirementSalesOwnerId, roundType, user) {
  const decided = decide(user, 'meetings.schedule');
  if (decided !== null) return decided;
  if (user.role === 'admin') return true;
  if (user.role === 'recruiter') return submission.submitted_by === user.id;
  if (user.role === 'sales') {
    return CLIENT_ROUND_TYPES.includes(roundType) && requirementSalesOwnerId === user.id;
  }
  return false;
}

function canRescheduleInterviewRound(round, submission, requirementSalesOwnerId, user) {
  if (canManageInterviewRound(submission, requirementSalesOwnerId, round.round_type, user)) return true;
  return Boolean(round.scheduled_by && round.scheduled_by === user.id);
}

async function loadRequirementSalesOwnerId(tx, submission) {
  const seat = await tx.requirementSeat.findUnique({
    where: { id: submission.requirement_seat_id },
    include: { requirement: { select: { sales_owner_id: true } } },
  });
  return seat?.requirement?.sales_owner_id ?? null;
}

async function validateActiveInterviewers(tx, interviewerIds) {
  if (!interviewerIds || interviewerIds.length === 0) return { ok: true };
  const users = await tx.user.findMany({
    where: { id: { in: interviewerIds }, active: true },
    select: { id: true },
  });
  if (users.length !== interviewerIds.length) return { error: 'invalid_interviewers' };
  return { ok: true };
}

async function syncInterviewers(tx, roundId, interviewerIds) {
  if (interviewerIds === undefined) return;
  await tx.interviewRoundInterviewer.deleteMany({ where: { interview_round_id: roundId } });
  if (interviewerIds.length === 0) return;
  await tx.interviewRoundInterviewer.createMany({
    data: interviewerIds.map((user_id) => ({ interview_round_id: roundId, user_id })),
  });
}

async function loadInterviewRound(tx, id) {
  const round = await tx.interviewRound.findUnique({
    where: { id },
    include: INTERVIEWER_INCLUDE,
  });
  const out = serializeInterviewRound(round);
  if (out && out.template_round_id) {
    // The manager decides what a below-pass score means; the round only carries the flag.
    const requirement = await templates.loadRequirementForSubmission(tx, out.submission_id);
    out.pass_percentage = templates.passMarkFor(requirement);
    out.below_pass = out.score_percent != null && Number(out.score_percent) < out.pass_percentage;
  }
  return out;
}

// Feedback is mandatory to finish a template round; rounds that require ratings need every skill rated (at least one skill).
function checkRoundCompletion(templateRound, { feedback, skillRatings }) {
  if (!feedback || !String(feedback).trim()) return 'feedback_required';
  if (templateRound.rating_required && !(skillRatings && skillRatings.length)) return 'ratings_required';
  return null;
}

// Legacy 1-10 rating (kept for old screens) = the average of the skill ratings; score_percent = overall %.
function ratingFields(skillRatings) {
  if (!skillRatings || !skillRatings.length) return { score_percent: null, rating: null };
  const avg = skillRatings.reduce((s, r) => s + r.rating, 0) / skillRatings.length;
  return { score_percent: templates.scorePercent(skillRatings), rating: Math.min(10, Math.max(1, Math.round(avg))) };
}

// The first round of an interview plan is optional for every profile and may be skipped: recorded as a completed round with result
// "skipped" (no interview, no score) so the next round opens and the offer gate counts it as done.
async function skipFirstRound(submissionId, { template_round_id, reason }, user) {
  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.findUnique({ where: { id: submissionId }, include: { profile: { select: { source: true } } } });
    if (!submission) return { error: 'not_found' };

    const requirement = await templates.loadRequirementForSubmission(tx, submissionId);
    const first = requirement?.interview_template?.rounds?.[0];
    if (!first || first.id !== template_round_id) return { error: 'skip_first_round_only' };

    const roundType = first.conducted_by === 'client' ? 'template_client' : 'template_internal';
    const salesOwnerId = await loadRequirementSalesOwnerId(tx, submission);
    if (!canManageInterviewRound(submission, salesOwnerId, roundType, user)) return { error: 'forbidden' };

    const existing = await tx.interviewRound.findFirst({ where: { submission_id: submissionId, template_round_id, status: { not: 'cancelled' } } });
    if (existing) return { error: 'round_already_exists' };

    const last = await tx.interviewRound.findFirst({ where: { submission_id: submissionId }, orderBy: { round_number: 'desc' } });
    const created = await tx.interviewRound.create({
      data: {
        submission_id: submissionId,
        round_number: last ? last.round_number + 1 : 1,
        round_type: roundType,
        round_name: first.name,
        template_round_id,
        status: 'completed',
        result: 'skipped',
        feedback: (reason && reason.trim()) || 'Skipped: optional round',
        completed_at: new Date(),
        scheduled_by: user.id,
      },
    });
    return { round: await loadInterviewRound(tx, created.id) };
  });
}

async function addInterviewRoundTx(submissionId, data, user, opts = {}) {
  const userId = user.id;
  return prisma.$transaction(async (tx) => {
    const submission = await tx.submission.findUnique({ where: { id: submissionId } });
    if (!submission) return { error: 'not_found' };

    const salesOwnerId = await loadRequirementSalesOwnerId(tx, submission);

    // Template flow: the type comes from the template round, and the earlier mandatory rounds must be done first.
    let templateRound = null;
    if (data.template_round_id) {
      const check = await templates.checkCanStart(tx, submissionId, data.template_round_id);
      if (check.error) return { error: check.error };
      templateRound = check.templateRound;
      data = {
        ...data,
        round_type: templateRound.conducted_by === 'client' ? 'template_client' : 'template_internal',
        round_name: data.round_name || templateRound.name,
      };
    }
    if (!canManageInterviewRound(submission, salesOwnerId, data.round_type, user)) return { error: 'forbidden' };

    const last = await tx.interviewRound.findFirst({ where: { submission_id: submissionId }, orderBy: { round_number: 'desc' } });
    const round_number = last ? last.round_number + 1 : 1;

    const { interviewer_ids, skill_ratings, ...roundFields } = data;
    const payload = { ...roundFields, submission_id: submissionId, round_number, scheduled_by: userId };
    if (skill_ratings && skill_ratings.length) Object.assign(payload, ratingFields(skill_ratings));
    if (templateRound && ['pass', 'fail'].includes(payload.result)) {
      const problem = checkRoundCompletion(templateRound, { feedback: payload.feedback, skillRatings: skill_ratings });
      if (problem) return { error: problem };
    }
    if (payload.scheduled_at) payload.scheduled_at = new Date(payload.scheduled_at);
    if (payload.completed_at) payload.completed_at = new Date(payload.completed_at);
    if (['pass', 'fail', 'no_show'].includes(payload.result) && !payload.completed_at) {
      payload.completed_at = new Date();
    }
    if (payload.interviewer_email === '') payload.interviewer_email = null;

    if (INTERNAL_ROUND_TYPES.includes(data.round_type) && interviewer_ids !== undefined) {
      const check = await validateActiveInterviewers(tx, interviewer_ids);
      if (check.error) return { error: check.error };
    }

    const created = await tx.interviewRound.create({ data: payload });
    if (skill_ratings && skill_ratings.length) await templates.saveSkillRatings(tx, created.id, skill_ratings);

    if (INTERNAL_ROUND_TYPES.includes(data.round_type) && interviewer_ids !== undefined) {
      await syncInterviewers(tx, created.id, interviewer_ids);
    }

    const round = await loadInterviewRound(tx, created.id);

    if (submission.stage === 'submitted_to_client') {
      await tx.submission.update({ where: { id: submissionId }, data: { stage: 'interview_scheduled' } });
      await tx.stageHistory.create({
        data: {
          entity_type: 'submission',
          entity_id: submissionId,
          from_stage: 'submitted_to_client',
          to_stage: 'interview_scheduled',
          changed_by: userId,
          reason: null,
        },
      });
    }

    // NOTE: interview_scheduled -> interview_result is deliberately a MANUAL move
    // (POST /submissions/:id/stage). Recording round results never auto-advances the
    // submission stage.

    const ctx = await loadNotifyContext(tx, submissionId);
    await notify(tx, {
      type: 'interview_scheduled',
      actorId: userId,
      recipientIds: await interviewRoundParticipants(tx, created.id),
      context: {
        ...ctx,
        actorName: user.name,
        submissionId,
        interviewRoundId: created.id,
        roundTypeLabel: roundTypeLabel(created.round_type),
        scheduledAtLabel: fmtWhen(created.scheduled_at),
        ics: opts.skipIcs ? undefined : interviewRoundInvite({
          round: created,
          title: `${roundTypeLabel(created.round_type)}: ${ctx.candidateName || 'Candidate'} (${ctx.requirementTitle || 'Requirement'})`,
          description: `Interview for ${ctx.candidateName || 'a candidate'} on ${ctx.requirementTitle || 'a requirement'}.`,
          organizer: { name: user.name, email: user.email },
        }),
      },
    });

    return { round };
  });
}

async function updateInterviewRoundTx(id, patch, user, opts = {}) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.interviewRound.findUnique({ where: { id } });
    if (!existing) return { error: 'not_found' };

    const submission = await tx.submission.findUnique({ where: { id: existing.submission_id } });
    if (!submission) return { error: 'not_found' };
    const salesOwnerId = await loadRequirementSalesOwnerId(tx, submission);
    const isManager = canManageInterviewRound(submission, salesOwnerId, existing.round_type, user);
    const isScheduler = canRescheduleInterviewRound(existing, submission, salesOwnerId, user);
    // The person who took the round (an assigned interviewer) can write and amend the result, the feedback and the skill ratings of
    // THAT round, before and after it is completed - they do not need scheduling rights for that.
    const isInterviewer = await isAssignedInterviewer(tx, id, user.id);
    // HR (the recruiter role) can write the feedback of any round too, so the Interview feedback page works for them whoever sent the candidate
    const isHr = user.role === 'recruiter';
    if (!isManager && !isScheduler && !isInterviewer && !isHr) return { error: 'forbidden' };
    const mayGiveFeedback = isManager || isInterviewer || isHr;

    const { interviewer_ids, skill_ratings, ...patchFields } = patch;
    const finalPatch = { ...patchFields };

    // Template rounds: finishing one (pass / fail) needs feedback, and ratings where the template asks for them.
    let skillsToSave;
    if (mayGiveFeedback && existing.template_round_id) {
      const templateRound = await tx.interviewTemplateRound.findUnique({ where: { id: existing.template_round_id } });
      const finalResult = patch.result !== undefined ? patch.result : existing.result;
      const touched = patch.result !== undefined || patch.feedback !== undefined || skill_ratings !== undefined;
      if (templateRound && ['pass', 'fail'].includes(finalResult) && touched) {
        const currentSkills = skill_ratings !== undefined
          ? skill_ratings
          : await tx.interviewRoundSkillRating.findMany({ where: { interview_round_id: id } });
        const problem = checkRoundCompletion(templateRound, {
          feedback: patch.feedback !== undefined ? patch.feedback : existing.feedback,
          skillRatings: currentSkills,
        });
        if (problem) return { error: problem };
      }
      if (skill_ratings !== undefined) {
        skillsToSave = skill_ratings;
        Object.assign(finalPatch, ratingFields(skill_ratings));
      }
    }
    if (!isManager) {
      // the scheduler may move the interview; an interviewer may only write the outcome of their round
      const allowed = isScheduler ? ['scheduled_at', 'duration_minutes', 'meeting_link', 'round_name'] : [];
      if (isInterviewer || isHr) allowed.push('result', 'feedback', 'rating', 'completed_at');
      for (const key of Object.keys(finalPatch)) {
        if (!allowed.includes(key)) delete finalPatch[key];
      }
    }
    delete finalPatch.scheduled_by;
    // Remember who wrote or changed the feedback text, so the page can show whose feedback it is.
    if (mayGiveFeedback && finalPatch.feedback !== undefined && (finalPatch.feedback || '') !== (existing.feedback || '')) {
      finalPatch.feedback_by = user.id;
      finalPatch.feedback_by_name = user.name || null;
      finalPatch.feedback_at = new Date();
    }
    if (finalPatch.scheduled_at) finalPatch.scheduled_at = new Date(finalPatch.scheduled_at);
    if (finalPatch.completed_at) finalPatch.completed_at = new Date(finalPatch.completed_at);
    if (finalPatch.interviewer_email === '') finalPatch.interviewer_email = null;
    if (mayGiveFeedback && ['pass', 'fail', 'no_show'].includes(patch.result) && !patch.completed_at) {
      finalPatch.completed_at = new Date();
    }
    // A cancelled round comes back to life when it is given a new date/time or the editor asks to reopen it;
    // otherwise an edit would leave it struck through on the calendar.
    const reopen = finalPatch.reopen === true;
    delete finalPatch.reopen;
    const timeMoved = finalPatch.scheduled_at
      && (!existing.scheduled_at || finalPatch.scheduled_at.getTime() !== new Date(existing.scheduled_at).getTime());
    if (existing.status === 'cancelled' && (reopen || timeMoved)) {
      finalPatch.status = 'scheduled';
      finalPatch.cancelled_at = null;
      finalPatch.cancellation_reason = null;
    }

    if (isManager && INTERNAL_ROUND_TYPES.includes(existing.round_type) && interviewer_ids !== undefined) {
      const check = await validateActiveInterviewers(tx, interviewer_ids);
      if (check.error) return { error: check.error };
    }

    await tx.interviewRound.update({ where: { id }, data: finalPatch });
    if (skillsToSave !== undefined) await templates.saveSkillRatings(tx, id, skillsToSave);

    if (isManager && INTERNAL_ROUND_TYPES.includes(existing.round_type) && interviewer_ids !== undefined) {
      await syncInterviewers(tx, id, interviewer_ids);
    }

    const round = await loadInterviewRound(tx, id);

    // NOTE: interview_scheduled -> interview_result stays MANUAL. Editing a round's
    // result (pass/fail/no_show) never auto-advances the submission stage.

    const rescheduled = finalPatch.scheduled_at
      && (!existing.scheduled_at || new Date(finalPatch.scheduled_at).getTime() !== new Date(existing.scheduled_at).getTime());
    const feedbackTouched = patch.result !== undefined || patch.feedback !== undefined || patch.rating !== undefined || skill_ratings !== undefined;

    if (rescheduled || feedbackTouched) {
      const ctx = await loadNotifyContext(tx, existing.submission_id);
      const base = {
        ...ctx,
        actorName: user.name,
        submissionId: existing.submission_id,
        interviewRoundId: id,
        roundTypeLabel: roundTypeLabel(existing.round_type),
      };
      if (rescheduled) {
        await notify(tx, {
          type: 'interview_rescheduled',
          actorId: user.id,
          recipientIds: await interviewRoundParticipants(tx, id),
          context: {
            ...base,
            scheduledAtLabel: fmtWhen(finalPatch.scheduled_at),
            ics: opts.skipIcs ? undefined : interviewRoundInvite({
              round,
              title: `${roundTypeLabel(existing.round_type)}: ${ctx.candidateName || 'Candidate'} (${ctx.requirementTitle || 'Requirement'})`,
              description: `Interview rescheduled for ${ctx.candidateName || 'a candidate'}.`,
              organizer: { name: user.name, email: user.email },
              sequence: Math.floor(Date.now() / 1000),
            }),
          },
        });
      }
      if (feedbackTouched) {
        await notify(tx, {
          type: 'interview_feedback_submitted',
          actorId: user.id,
          recipientIds: await submissionParticipants(tx, existing.submission_id),
          context: { ...base, result: patch.result || round.result },
        });
      }
    }

    return { round };
  });
}

// ---- Teams meeting in the scheduler's Outlook calendar (lib/microsoft/teamsMeetings.js) ----
// The notification mail's own .ics invite is left out when Outlook sends the invite, so nobody is invited twice. A Graph failure never
// blocks saving the round: the result carries `teams: { ok: false, message }` and the link can be pasted by hand.
const TEAMS_FAILED = 'The Teams link could not be created. The round is saved: paste a link by hand if you need one.';

async function teamsDetails(roundId) {
  const r = await prisma.interviewRound.findUnique({
    where: { id: roundId },
    include: {
      interviewers: { include: { user: { select: { name: true, email: true } } } },
      scheduler: { select: { email: true, name: true } },
      submission: { select: { profile: { select: { name: true, email: true } }, seat: { select: { requirement: { select: { title: true } } } } } },
    },
  });
  if (!r) return null;
  const candidate = r.submission?.profile;
  const people = [
    ...r.interviewers.map((i) => ({ email: i.user?.email, name: i.user?.name })),
    ...(r.interviewer_email ? [{ email: r.interviewer_email, name: r.interviewer_name }] : []),
    ...(candidate?.email ? [{ email: candidate.email, name: candidate.name }] : []),
  ].filter((p) => p.email && p.email.toLowerCase() !== (r.scheduler?.email || '').toLowerCase());
  return {
    round: r,
    subject: `${roundTypeLabel(r.round_type)}: ${candidate?.name || 'Candidate'} (${r.submission?.seat?.requirement?.title || 'Requirement'})`,
    attendees: people,
    organizerEmail: r.scheduler?.email || null,
  };
}

async function addTeamsToRound(round, user) {
  if (!round.scheduled_at) return { ...round, teams: { ok: false, message: 'Set the date and time first, then add the Teams meeting.' } };
  const d = await teamsDetails(round.id);
  const made = d && await teams.createEvent({ organizerEmail: d.organizerEmail || user.email, subject: d.subject, start: round.scheduled_at, durationMinutes: round.duration_minutes, attendees: d.attendees, description: d.round.round_name || undefined });
  if (!made || made.error) return { ...round, teams: { ok: false, message: TEAMS_FAILED } };
  await prisma.interviewRound.update({ where: { id: round.id }, data: { meeting_link: made.joinUrl, online_meeting_provider: 'teams', external_event_id: made.eventId } });
  return { ...(await loadInterviewRound(prisma, round.id)), teams: { ok: true } };
}

async function addInterviewRound(submissionId, data, user) {
  const { create_teams_meeting: wantTeams, ...rest } = data;
  const useTeams = Boolean(wantTeams) && teams.enabled();
  const result = await addInterviewRoundTx(submissionId, rest, user, { skipIcs: useTeams });
  if (result.error || !useTeams) return result;
  return { ...result, round: await addTeamsToRound(result.round, user) };
}

async function updateInterviewRound(id, patch, user) {
  const { create_teams_meeting: wantTeams, ...rest } = patch;
  const before = await prisma.interviewRound.findUnique({ where: { id }, select: { online_meeting_provider: true, external_event_id: true } });
  const hasEvent = before?.online_meeting_provider === 'teams' && Boolean(before.external_event_id);
  const useTeams = Boolean(wantTeams) && teams.enabled() && !hasEvent;
  const result = await updateInterviewRoundTx(id, rest, user, { skipIcs: hasEvent || useTeams });
  if (result.error) return result;
  if (useTeams) return { ...result, round: await addTeamsToRound(result.round, user) };
  if (!hasEvent) return result;
  // the round has a Teams event: keep time, title and people in step
  const moved = ['scheduled_at', 'duration_minutes', 'interviewer_ids', 'interviewer_email'].some((k) => rest[k] !== undefined);
  if (!moved || !result.round.scheduled_at) return result;
  const d = await teamsDetails(id);
  if (!d) return result;
  const synced = await teams.updateEvent({ organizerEmail: d.organizerEmail, eventId: before.external_event_id, subject: d.subject, start: result.round.scheduled_at, durationMinutes: result.round.duration_minutes, attendees: d.attendees });
  return { ...result, round: { ...result.round, teams: synced.error ? { ok: false, message: 'The Outlook event could not be updated. Change it in Outlook too.' } : { ok: true } } };
}

module.exports = {
  skipFirstRound,
  list,
  getById,
  create,
  update,
  changeStage,
  changeStageOverride,
  changeSeat,
  getHistory,
  addInterviewRound,
  updateInterviewRound,
  canManageInterviewRound,
  canRescheduleInterviewRound,
};
