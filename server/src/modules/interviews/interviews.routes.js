const express = require('express');
const { authenticate } = require('../../middleware/auth');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const { requireMeetingsDepartment } = require('../../middleware/requireDepartment');
const controller = require('./interviews.controller');

const router = express.Router();
router.use(authenticate, requireProductWorkspace);

// The calendar feed (interviews + client meetings) is for Sales, HR and
// Management; feedback / cancel stay open to the interviewers themselves.
router.get('/', requireMeetingsDepartment, controller.list);
router.post('/:id/feedback', controller.submitFeedback);
router.post('/:id/cancel', controller.cancel);

module.exports = router;
