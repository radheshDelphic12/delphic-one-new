const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../../config/env');
const prisma = require('../../config/db');
const orgContext = require('../../lib/orgContext');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, created, fail } = require('../../utils/response');
const prospects = require('./prospects.service');

// Machine endpoints for the n8n lead-generation workflow (docs/features/ZEPHYR-LEAD-AUTOMATION.md). No login: the shared key
// ZEPHYR_AUTOMATION_KEY must come in the x-automation-key header. Without that setting every path answers 404 as if it did not exist.
const router = express.Router();
if (env.nodeEnv !== 'test') router.use('/zephyr-automation', rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }));

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();

router.use(
  '/zephyr-automation',
  asyncHandler(async (req, res, next) => {
    const key = env.zephyrAutomation.key;
    if (!key) return fail(res, 404, 'Not found');
    const given = req.get('x-automation-key') || '';
    if (!crypto.timingSafeEqual(digest(given), digest(key))) return fail(res, 401, 'Invalid key');
    const org = await prisma.org.findFirst({ where: { slug: env.zephyrAutomation.orgSlug, deleted_at: null }, select: { id: true, enabled_modules: true } });
    if (!org || !org.enabled_modules.includes('zephyr')) return fail(res, 404, 'Not found');
    req.automationOrgId = org.id;
    return orgContext.runAs('Zephyr lead automation', () => next(), { org_id: org.id });
  })
);

const ERRORS = {
  not_found: [404, 'Prospect not found'],
  locked: [409, 'A rejected prospect or one already moved to Leads cannot be changed'],
  not_reviewed: [409, 'Only a prospect a person has reviewed can be recorded as mailed'],
  not_mailed: [409, 'A reply or bounce can only be recorded after the prospect was mailed'],
  duplicate: [409, 'Another prospect already has that company and person'],
  name_required: [422, 'A company needs the company name and an individual needs the person name'],
};

// Add a batch of AI-found prospects. Rows without a source link, and duplicates, are reported, never stored.
router.post(
  '/zephyr-automation/prospects/bulk',
  asyncHandler(async (req, res) => created(res, await prospects.ingest(req.automationOrgId, prospects.ingestSchema.parse(req.body || {}))))
);

// Read prospects: ?status=new&needs_contact=true to enrich, ?status=reviewed to send mail.
router.get(
  '/zephyr-automation/prospects',
  asyncHandler(async (req, res) => ok(res, await prospects.list(req.automationOrgId, prospects.listQuerySchema.parse(req.query))))
);

// Report back: contact details found, and mailed / replied / bounced with the date.
router.patch(
  '/zephyr-automation/prospects/:id',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return fail(res, 404, 'Prospect not found');
    const result = await prospects.automationUpdate(req.automationOrgId, id.data, prospects.automationPatchSchema.parse(req.body || {}));
    if (result.error) {
      const mapped = ERRORS[result.error];
      return mapped ? fail(res, mapped[0], mapped[1]) : fail(res, 500, 'Unexpected error');
    }
    return ok(res, result.prospect);
  })
);

module.exports = router;
