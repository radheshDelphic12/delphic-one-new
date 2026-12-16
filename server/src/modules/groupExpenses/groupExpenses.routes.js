const express = require('express');
const { z } = require('zod');
const { authenticate, authorizeGroupSuperadmin } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./groupExpenses.service');
const money = require('./groupMoney.service');

// Group Dashboard > Group Expenses (group superadmin): /api/v1/group-expenses
const router = express.Router();
// Office expense requests come first: listed people (not only the group superadmin) may use them, the service checks who.
router.use('/requests', authenticate, require('./groupExpenseRequests.routes'));
router.use(authenticate, authorizeGroupSuperadmin);
const uuid = z.string().uuid();
const problem = (res, r) => {
  const map = {
    not_found: [404, 'Not found'],
    name_taken: [409, 'A category with this name already exists'],
    category_in_use: [409, 'Expenses use this category, so it cannot be deleted. Hide it instead'],
    category_not_found: [422, 'Choose a category of this group'],
    category_hidden: [422, 'This category is hidden. Show it again or choose another'],
    company_not_in_group: [422, 'Choose a company of this group'],
    wallet_not_allowed: [403, 'That wallet does not belong to this group'],
    wallet_inactive: [409, 'That wallet is switched off'],
    wallet_currency: [422, "The wallet's currency is not the currency of this expense"],
    unknown_part: [404, 'Unknown line of the balance'],
    receivables_off: [409, 'Switch Receivables on first (Group Dashboard > Book Keeping > Receivables)'],
  };
  const [s, m] = map[r.error] || [400, 'Bad request'];
  return fail(res, s, m);
};

router.get('/categories', asyncHandler(async (req, res) => ok(res, await service.listCategories(req.user.org_group_ids, req.user.id))));
router.post('/categories', asyncHandler(async (req, res) => {
  const r = await service.createCategory(req.user.org_group_ids, req.user.id, service.categorySchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.category);
}));
router.patch('/categories/:id', asyncHandler(async (req, res) => {
  const r = await service.updateCategory(req.user.org_group_ids, uuid.parse(req.params.id), service.categoryUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.category);
}));
router.delete('/categories/:id', asyncHandler(async (req, res) => {
  const r = await service.removeCategory(req.user.org_group_ids, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

router.get('/settings', asyncHandler(async (req, res) => ok(res, await money.getSettings(req.user.org_group_ids))));
router.put('/settings', asyncHandler(async (req, res) => ok(res, await money.saveSettings(req.user.org_group_ids, req.user.id, money.settingsSchema.parse(req.body || {})))));

router.get('/balance-match', asyncHandler(async (req, res) => ok(res, await require('./groupBalance.service').balanceMatch(req.user.org_group_ids))));
router.get('/balance-match/records', asyncHandler(async (req, res) => {
  const r = await require('./groupBalance.service').balanceRecords(req.user.org_group_ids, z.string().max(60).parse(req.query.part));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.get('/reconciliation', asyncHandler(async (req, res) => ok(res, await money.reconciliation(req.user.org_group_ids))));
router.get('/locations', asyncHandler(async (req, res) => ok(res, { kinds: money.KINDS, locations: await money.listLocations(req.user.org_group_ids) })));
router.post('/locations', asyncHandler(async (req, res) => created(res, (await money.createLocation(req.user.org_group_ids, req.user.id, money.locationSchema.parse(req.body || {}))).location)));
router.patch('/locations/:id', asyncHandler(async (req, res) => {
  const x = await money.updateLocation(req.user.org_group_ids, req.user.id, uuid.parse(req.params.id), money.locationUpdateSchema.parse(req.body || {}));
  return x.error ? problem(res, x) : ok(res, x.location);
}));
router.delete('/locations/:id', asyncHandler(async (req, res) => {
  const x = await money.removeLocation(req.user.org_group_ids, req.user.id, uuid.parse(req.params.id));
  return x.error ? problem(res, x) : ok(res, x);
}));

router.get('/wallets', asyncHandler(async (req, res) => ok(res, await service.expenseWallet.wallets(req.user.org_group_ids, req.query.currency ? z.string().max(5).parse(req.query.currency) : undefined))));
router.get('/', asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_group_ids, req.user.id, service.listSchema.parse(req.query)))));
router.post('/', asyncHandler(async (req, res) => {
  const r = await service.create(req.user.org_group_ids, req.user.id, service.expenseSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.expense);
}));
router.patch('/:id', asyncHandler(async (req, res) => {
  const r = await service.update(req.user.org_group_ids, req.user.id, uuid.parse(req.params.id), service.expenseUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.expense);
}));
router.delete('/:id', asyncHandler(async (req, res) => {
  const r = await service.remove(req.user.org_group_ids, req.user.id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

module.exports = router;
