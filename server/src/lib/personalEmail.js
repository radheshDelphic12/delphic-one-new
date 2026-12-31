const { z } = require('zod');
const { todayIst } = require('./istDate');

// A person has a company (login) email and, optionally, a personal one. Letters and HR mails can go to either or both.

/** The work mailbox does not reach them yet, or no longer does: not joined, or already exited. */
function prefersPersonal(member) {
  if (!member) return false;
  if (['terminated', 'pending_onboarding'].includes(member.employment_status)) return true;
  return Boolean(member.joined_at) && new Date(member.joined_at).toISOString().slice(0, 10) > new Date(todayIst()).toISOString().slice(0, 10);
}

/** "a@x.com" or "a@x.com, b@y.com" (or a list) as a clean list of at most five addresses. */
const emailList = z.preprocess(
  (v) => (Array.isArray(v) ? v : String(v || '').split(/[,;\s]+/)).map((s) => String(s).trim().toLowerCase()).filter(Boolean),
  z.array(z.string().email('Enter a valid email address').max(200)).min(1, 'Add who it goes to').max(5),
);

module.exports = { prefersPersonal, emailList };
