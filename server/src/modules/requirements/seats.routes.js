const express = require('express');
const { authenticate, authorize } = require('../../middleware/auth');
const { can } = require('../../lib/permissions');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const lockCheck = require('../../middleware/lockCheck');
const controller = require('./requirements.controller');

const router = express.Router();

router.use(authenticate, requireProductWorkspace);

// Edit a seat: name, any status (also reopening a closed / dropped one), joined date. Sales / Admin; works on a locked seat.
router.patch('/:id', can('requirements.update', 'sales', 'admin'), controller.editSeat);
router.post('/:id/stage', authorize('recruiter', 'sales', 'admin'), lockCheck('requirement_seats'), controller.changeSeatStatus);

module.exports = router;
