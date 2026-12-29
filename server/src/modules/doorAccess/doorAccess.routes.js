const express = require('express');
const { z } = require('zod');
const prisma = require('../../config/db');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { adminPower } = require('../../lib/access/guard');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const idCards = require('../idCards/idCards.service');

// People > Door access (/api/v1/door-access): the doors of each office and who may use each. The Admin's, or People > Edit. The people and
// their access card numbers come from ID cards.
const router = express.Router();
router.use(authenticate, requireOrgMembership, (req, res, next) => (adminPower(req.user, 'people.update') ? next() : fail(res, 403, 'Only an admin can manage door access')));

const uuid = z.string().uuid();
const door = z.object({
  location_id: uuid,
  name: z.string().trim().min(1).max(80),
  direction: z.enum(['entry', 'exit', 'both']).default('both'),
  access_mode: z.enum(['office', 'selected']).default('office'),
  active: z.boolean().default(true),
  notes: z.string().trim().max(300).nullable().optional(),
  person_ids: z.array(uuid).max(2000).default([]),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [cards, doors] = await Promise.all([idCards.list(req.user.org_id), prisma.accessDoor.findMany({ where: { org_id: req.user.org_id }, include: { people: true }, orderBy: { name: 'asc' } })]);
    const people = cards.people.map((p) => ({ id: p.membership_id || p.id, name: p.name, holder_type: p.holder_type, location_id: p.location_id, access_card_no: p.access_card_no }));
    const known = new Set(people.map((p) => p.id));
    return ok(res, {
      offices: cards.offices.map((o) => ({ id: o.id, name: o.name })),
      people,
      doors: doors.map(({ people: listed, org_id: _org, created_at: _at, ...d }) => ({
        ...d,
        // someone who has left stays out of the list
        person_ids: listed.map((x) => x.holder_id).filter((id) => known.has(id)),
      })),
    });
  })
);

/** Create (no id) or replace a door and its list of people. */
async function save(req, res, id) {
  const { person_ids, ...data } = door.parse(req.body);
  const orgId = req.user.org_id;
  if (!(await prisma.location.findFirst({ where: { id: data.location_id, org_id: orgId }, select: { id: true } }))) return fail(res, 422, 'Choose an office of this company');
  if (id && !(await prisma.accessDoor.findFirst({ where: { id, org_id: orgId }, select: { id: true } }))) return fail(res, 404, 'Door not found');
  const known = new Set((await idCards.list(orgId)).people.map((p) => p.membership_id || p.id));
  const ids = data.access_mode === 'selected' ? [...new Set(person_ids)].filter((p) => known.has(p)) : [];
  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = id ? await tx.accessDoor.update({ where: { id }, data }) : await tx.accessDoor.create({ data: { ...data, org_id: orgId } });
      await tx.accessDoorPerson.deleteMany({ where: { door_id: row.id } });
      if (ids.length) await tx.accessDoorPerson.createMany({ data: ids.map((holder_id) => ({ door_id: row.id, holder_id })) });
      return row;
    });
    return (id ? ok : created)(res, { id: saved.id });
  } catch (err) {
    if (err.code === 'P2002') return fail(res, 409, 'This office already has a door with that name');
    throw err;
  }
}

router.post('/doors', asyncHandler(async (req, res) => save(req, res)));
router.put('/doors/:id', asyncHandler(async (req, res) => save(req, res, uuid.parse(req.params.id))));
router.delete(
  '/doors/:id',
  asyncHandler(async (req, res) => {
    const { count } = await prisma.accessDoor.deleteMany({ where: { id: uuid.parse(req.params.id), org_id: req.user.org_id } });
    return count ? ok(res, { deleted: true }) : fail(res, 404, 'Door not found');
  })
);

module.exports = router;
