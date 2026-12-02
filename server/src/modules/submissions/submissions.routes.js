const express = require('express');
const { can, canOn } = require('../../lib/permissions');
const prisma = require('../../config/db');
const { authenticate, authorizeSuperadmin, loadSuperadminFlag } = require('../../middleware/auth');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const lockCheck = require('../../middleware/lockCheck');
const controller = require('./submissions.controller');
const clientCv = require('../clientCv/clientCv.controller');

const router = express.Router();

router.use(authenticate, requireProductWorkspace);

router.get('/', controller.list);
router.get('/:id', controller.getOne);
router.get('/:id/history', controller.history);
router.get('/:id/rate-changes', controller.rateChanges);
router.get('/:id/interview-plan', controller.interviewPlan);

router.post('/', can('submissions.create', 'recruiter', 'sales', 'admin'), controller.create);
router.patch('/:id', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'admin'), lockCheck('submissions', { allowFields: ['actual_joining_date'] }), controller.update);
router.post('/:id/stage', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), loadSuperadminFlag, lockCheck('submissions'), controller.changeStage);
router.post('/:id/stage/override', authorizeSuperadmin, controller.changeStageOverride);
// Edit job / seat (a closed, locked submission: admin / superadmin only, checked in the service)
router.post('/:id/seat', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'admin'), loadSuperadminFlag, controller.changeSeat);
// Share the profile and resume with the client by email (the person who owns the submission, the requirement's sales owner, an admin).
router.get('/:id/share-email', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), controller.sharePreview);
router.post('/:id/share-email', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), controller.shareSend);
router.get('/:id/share-email/attachment', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), controller.shareAttachment);
// Client CV (an extra feature, off until an admin switches it on): the AI drafts it, the numbers are plain rules, the files are a PDF and a Word.
router.post('/:id/client-cv/generate', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), clientCv.generate);
router.post('/:id/client-cv/start', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), clientCv.start);
router.get('/:id/client-cv/latest', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), clientCv.latest);
router.post('/:id/client-cv/analyse', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), clientCv.analyse);
router.post('/:id/client-cv/render', canOn('submissions.update', async (req) => (await prisma.submission.findUnique({ where: { id: req.params.id }, select: { submitted_by: true } }))?.submitted_by, 'recruiter', 'sales', 'admin'), clientCv.render);
router.post('/:id/candidate-feedback-message', can('meetings.schedule', 'recruiter', 'sales', 'admin'), controller.candidateFeedbackMessage);
router.post('/:id/interview-rounds', can('meetings.schedule', 'recruiter', 'sales', 'admin'), controller.addRound);
router.post('/:id/interview-rounds/skip', can('meetings.schedule', 'recruiter', 'sales', 'admin'), controller.skipRound);

module.exports = router;
