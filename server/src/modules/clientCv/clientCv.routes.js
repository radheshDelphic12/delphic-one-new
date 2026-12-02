const express = require('express');
const { authenticate, authorize } = require('../../middleware/auth');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const controller = require('./clientCv.controller');

// Client CV settings (Hiring setup > Client CV): everyone in the workspace may read whether it is on; an admin switches it.
// The CV itself is made from a submission: POST /submissions/:id/client-cv/{generate,analyse,render} (submissions.routes.js).
const router = express.Router();
router.use(authenticate, requireProductWorkspace);

router.get('/settings', controller.getSettings);
router.put('/settings', authorize('admin'), controller.putSettings);

module.exports = router;
