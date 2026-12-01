const express = require('express');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const requireModule = require('../../middleware/requireModule');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./portfolio.service');

// /api/v1/portfolio: a portfolio workspace (a company Acconcy invests in): its P&L by period, month locks and Acconcy's stake.
// Anyone in the workspace reads; its admins (and group superadmins, who are admins of every group company) enter figures and lock months.
const router = express.Router();
router.use(authenticate, requireOrgMembership, requireModule('portfolio'));

const ERRORS = {
  not_found: [404, 'Not found'],
  invalid: [422, null],
  month_locked: [409, null],
  already_locked: [409, 'That month is already locked'],
  not_locked: [409, 'That month is not locked'],
  future_month: [422, 'A month can only be locked once it has started'],
};
function send(res, r, status = 200) {
  if (!r.error) return status === 201 ? created(res, r) : ok(res, r);
  const [code, msg] = ERRORS[r.error] || [400, 'Bad request'];
  if (r.error === 'month_locked') return fail(res, code, `${r.months.join(', ')} ${r.months.length === 1 ? 'is' : 'are'} locked. An admin must unlock ${r.months.length === 1 ? 'it' : 'them'} first`);
  return fail(res, code, msg || r.message || 'Invalid request');
}
const org = (req) => req.user.org_id;
const A = asyncHandler;

router.get('/summary', A(async (req, res) => send(res, await service.summary(org(req), req.query))));
router.get('/entries', A(async (req, res) => { const r = await service.listEntries(org(req), req.query); return r.error ? send(res, r) : ok(res, r); }));
router.post('/entries', authorize('admin'), A(async (req, res) => send(res, await service.createEntry(org(req), req.user.id, req.body), 201)));
router.patch('/entries/:id', authorize('admin'), A(async (req, res) => send(res, await service.updateEntry(org(req), req.user.id, req.params.id, req.body))));
router.delete('/entries/:id', authorize('admin'), A(async (req, res) => send(res, await service.removeEntry(org(req), req.user.id, req.params.id))));
router.post('/locks/:month', authorize('admin'), A(async (req, res) => send(res, await service.lock(org(req), req.user.id, req.params.month))));
router.post('/locks/:month/unlock', authorize('admin'), A(async (req, res) => send(res, await service.unlock(org(req), req.user.id, req.params.month, req.body))));

module.exports = router;
