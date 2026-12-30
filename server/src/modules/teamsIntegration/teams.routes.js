const express = require('express');
const { authenticate } = require('../../middleware/auth');
const teams = require('../../lib/microsoft/teamsMeetings');
const { ok } = require('../../utils/response');

// Whether meeting forms may offer "Create a Teams meeting in my Outlook calendar" (the switch and the Microsoft details are set).
const router = express.Router();
router.get('/status', authenticate, (req, res) => ok(res, { available: teams.enabled() }));

module.exports = router;
