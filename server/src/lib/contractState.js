// Project contract tracking, shared by Finance → Projects and Project P&L:
// a manual completed / handover completed wins; a project whose end date has passed is completed (even if it was on hold);
// otherwise a manual hold wins, else the agreement dates decide (not started → running → about to end within 30 days).
// Handover completed is set by hand by an admin, after the project is completed.
const holdPeriods = require('./holdPeriods');

const ABOUT_TO_END_DAYS = 30;
// the statuses of a project that is over
const CLOSED_STATUSES = ['completed', 'handover_completed'];
const isClosed = (status) => CLOSED_STATUSES.includes(status);

function todayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function contractState(account, today = todayUtc()) {
  if (isClosed(account.contract_status)) return { state: account.contract_status, days_left: null };
  const start = account.agreement_start_date;
  const end = account.agreement_end_date;
  if (end && end < today) return { state: 'completed', days_left: null };
  if (account.contract_status) return { state: account.contract_status, days_left: null };
  // Today falls inside a recorded hold period (monthly-rate projects): on hold until it resumes.
  if (holdPeriods.isHeld(holdPeriods.parse(account.contract_hold_periods), today)) return { state: 'on_hold', days_left: null };
  if (!start || start > today) return { state: 'not_started', days_left: null };
  const daysLeft = end ? Math.round((end - today) / 86400000) : null;
  if (daysLeft !== null && daysLeft <= ABOUT_TO_END_DAYS) return { state: 'about_to_end', days_left: daysLeft };
  return { state: 'running', days_left: daysLeft };
}

module.exports = { contractState, isClosed, CLOSED_STATUSES, ABOUT_TO_END_DAYS };
