// Reimbursement clearance: when an approved expense claim is due to be cleared (paid). Shown in My claims, Reimbursements and on the
// employee dashboard from the claim's `clearance_date`; a claim that is paid shows the day it was cleared instead.

const DAY_MS = 24 * 60 * 60 * 1000;
const ymd = (v) => String(v).slice(0, 10);
const dayNumber = (v) => Math.round(new Date(`${ymd(v)}T00:00:00Z`).getTime() / DAY_MS);
const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const formatClearanceDay = (v) => (v ? new Date(v).toLocaleDateString(undefined, { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }) : '');

/**
 * What to show for a claim: { text, note, tone } where tone is 'muted' | 'ok' | 'soon' | 'overdue' | 'done'.
 * - reimbursed: "Cleared 12 Jan 2027"
 * - approved: the clearance date, with "due in 5 days", "due today" or "overdue by 3 days"
 * - pending: set when it is approved; rejected: nothing
 */
export function clearanceInfo(claim, today = todayYmd()) {
  if (claim.status === 'reimbursed') return { text: claim.reimbursed_at ? `Cleared ${formatClearanceDay(claim.reimbursed_at)}` : 'Cleared', note: claim.clearance_date ? `Was due ${formatClearanceDay(claim.clearance_date)}` : '', tone: 'done' };
  if (claim.status === 'rejected') return { text: '—', note: '', tone: 'muted' };
  if (!claim.clearance_date) return { text: claim.status === 'pending' ? 'Set on approval' : '—', note: '', tone: 'muted' };
  const left = dayNumber(claim.clearance_date) - dayNumber(today);
  const policy = claim.clearance_days ? `${claim.clearance_days} days from approval` : 'Date set by Finance';
  if (left < 0) return { text: formatClearanceDay(claim.clearance_date), note: `Overdue by ${-left} ${-left === 1 ? 'day' : 'days'}`, tone: 'overdue', policy };
  if (left === 0) return { text: formatClearanceDay(claim.clearance_date), note: 'Due today', tone: 'soon', policy };
  return { text: formatClearanceDay(claim.clearance_date), note: `Due in ${left} ${left === 1 ? 'day' : 'days'}`, tone: left <= 7 ? 'soon' : 'ok', policy };
}

export const CLEARANCE_TONE = {
  muted: 'text-tertiary-400',
  ok: 'text-tertiary-900',
  soon: 'text-warning-700',
  overdue: 'text-danger-700',
  done: 'text-success-700',
};

export const CLEARANCE_CHOICES = [30, 45, 60];
