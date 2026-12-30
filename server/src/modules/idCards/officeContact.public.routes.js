const express = require('express');
const rateLimit = require('express-rate-limit');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');

// The page an ID card's QR code opens: the office's company name, address, phone, email and website. No login, and nothing about any person.
const router = express.Router();
if (env.nodeEnv !== 'test') router.use('/office-contact', rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const trading = (n) => String(n || '').replace(/[\s,]+(private|pvt\.?)\s+(limited|ltd\.?)\s*$/i, '').replace(/[\s,]+(limited|ltd\.?|llp|llc|inc\.?)\s*$/i, '').trim();

router.get('/office-contact/:id', asyncHandler(async (req, res) => {
  if (!UUID.test(req.params.id)) return fail(res, 404, 'This page was not found');
  const office = await prisma.location.findFirst({ where: { id: req.params.id }, select: { id: true, org_id: true, name: true, city: true, country: true, address: true, legal_name: true } });
  if (!office) return fail(res, 404, 'This page was not found');
  const [org, setting] = await Promise.all([
    prisma.org.findUnique({ where: { id: office.org_id }, select: { name: true } }),
    prisma.idCardOfficeSetting.findFirst({ where: { org_id: office.org_id, location_id: office.id } }),
  ]);
  return ok(res, {
    company: trading(office.legal_name || org?.name),
    office: office.name,
    address: [office.address, office.city, office.country].filter(Boolean).join(', ') || null,
    phone: setting?.phone || null,
    email: setting?.email || null,
    website: setting?.website || null,
    tagline: setting?.tagline || null,
  });
}));

module.exports = router;
