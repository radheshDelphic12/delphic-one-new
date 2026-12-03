const express = require('express');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { can } = require('../../lib/permissions');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./rooms.service');

// People > Meeting rooms (/api/v1/meeting-rooms). Everyone in the company sees the rooms and books; adding and changing rooms needs
// HR settings > Update (or an admin). Cancelling: the person who booked, or a room manager (the service checks).
const router = express.Router();
router.use(authenticate, requireOrgMembership);
const mayManage = can('hr_settings.update', 'admin');
const ERRORS = {
  location_not_found: [404, 'Office not found'],
  room_not_found: [404, 'Meeting room not found'],
  booking_not_found: [404, 'Booking not found'],
  name_taken: [409, 'A room with that name already exists in this office'],
  room_has_bookings: [409, 'This room has meetings still to come. Switch it off instead, or cancel those bookings first'],
  room_inactive: [409, 'This room is switched off and cannot be booked'],
  slot_taken: [409, 'The room is already booked for part of that time'],
  over_capacity: [422, 'More people than the room holds'],
  bad_time: [422, 'The meeting must end after it starts'],
  too_long: [422, `A booking can be at most ${service.MAX_HOURS} hours`],
  in_the_past: [422, 'That time has already passed'],
  daily_limit: [422, `You already have ${service.MAX_PER_ROOM_DAY} bookings of this room on that day (the most one person can hold). Book another room, or cancel one of yours`],
  not_your_booking: [403, 'Only the person who booked (or HR) can cancel this booking'],
  booking_over: [409, 'This meeting is already over'],
};
const problem = (res, r) => {
  const [status, message] = ERRORS[r.error] || [400, 'Bad request'];
  if (r.error === 'over_capacity') return fail(res, status, `${message} (${r.capacity})`);
  if (r.error === 'slot_taken' && r.clash) return fail(res, status, `${message}: "${r.clash.title}"`);
  return fail(res, status, message);
};
const uuid = z.string().uuid();

router.get('/', asyncHandler(async (req, res) => ok(res, await service.overview(req.user.org_id, req.user, service.rangeSchema.parse(req.query || {})))));

router.post('/bookings', asyncHandler(async (req, res) => {
  const r = await service.book(req.user.org_id, req.user, service.bookSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.booking);
}));
router.post('/bookings/:id/cancel', asyncHandler(async (req, res) => {
  const r = await service.cancel(req.user.org_id, req.user, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

router.post('/rooms', mayManage, asyncHandler(async (req, res) => {
  const r = await service.addRoom(req.user.org_id, service.roomSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.room);
}));
router.patch('/rooms/:id', mayManage, asyncHandler(async (req, res) => {
  const r = await service.updateRoom(req.user.org_id, uuid.parse(req.params.id), service.roomUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.room);
}));
router.delete('/rooms/:id', mayManage, asyncHandler(async (req, res) => {
  const r = await service.removeRoom(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

module.exports = router;
