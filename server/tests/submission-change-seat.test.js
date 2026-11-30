/** Submission page > Job / seat > Edit: move a candidate to another requirement / seat (reason required, written to the history). */
const { app, prisma, request, cleanDatabase, createUser, loginAs, createActiveClientAccount, createRequirement, createProfile, authed } = require('./helpers');

let salesToken; let recruiterToken; let adminToken; let reqA; let reqB; let seatA; let seatB; let profile;

beforeEach(async () => {
  await cleanDatabase();
  const sales = await createUser({ role: 'sales' });
  const recruiter = await createUser({ role: 'recruiter' });
  const admin = await createUser({ role: 'admin' });
  ({ access_token: salesToken } = await loginAs(sales));
  ({ access_token: recruiterToken } = await loginAs(recruiter));
  ({ access_token: adminToken } = await loginAs(admin));
  const account = await createActiveClientAccount(sales.id);
  reqA = await createRequirement(salesToken, account.id, { title: 'Wrong Job' });
  reqB = await createRequirement(salesToken, account.id, { title: 'Right Job' });
  const seatsOf = async (r) => (await authed(request(app).get(`/api/v1/requirements/${r.id}/seats`), salesToken)).body.data;
  seatA = (await seatsOf(reqA))[0];
  seatB = (await seatsOf(reqB))[0];
  profile = await createProfile(recruiterToken);
});
afterAll(async () => { await prisma.$disconnect(); });

const put = async () => {
  const res = await authed(request(app).post('/api/v1/submissions'), recruiterToken).send({ requirement_seat_id: seatA.id, profile_id: profile.id, proposed_rate: 100, proposed_rate_currency: 'INR' });
  expect(res.status).toBe(201);
  return res.body.data;
};
const move = (token, id, body) => authed(request(app).post(`/api/v1/submissions/${id}/seat`), token).send(body);

test('moves an open submission to another job and seat, with a reason written to the history', async () => {
  const sub = await put();
  expect((await move(recruiterToken, sub.id, { requirement_seat_id: seatB.id })).status).toBe(422); // reason required
  expect((await move(recruiterToken, sub.id, { requirement_seat_id: seatA.id, reason: 'same one' })).status).toBe(400);
  const res = await move(recruiterToken, sub.id, { requirement_seat_id: seatB.id, reason: 'Put forward on the wrong job' });
  expect(res.status).toBe(200);
  expect(res.body.data.requirement).toMatchObject({ id: reqB.id, title: 'Right Job' });
  expect(res.body.data.seat.id).toBe(seatB.id);
  const hist = (await authed(request(app).get(`/api/v1/submissions/${sub.id}/history`), recruiterToken)).body.data;
  const h = (Array.isArray(hist) ? hist : hist.rows || []).find((x) => String(x.reason || '').startsWith('[job / seat changed]'));
  expect(h.reason).toContain('Wrong Job');
  expect(h.reason).toContain('Right Job');
  expect(h.reason).toContain('Put forward on the wrong job');
});

test('a closed submission: only an admin may move it; the old seat opens and the new seat closes', async () => {
  const sub = await put();
  await prisma.submission.update({ where: { id: sub.id }, data: { stage: 'closed', is_locked: true, actual_joining_date: new Date('2026-11-02') } });
  await prisma.requirementSeat.update({ where: { id: seatA.id }, data: { seat_status: 'closed', is_locked: true, closed_at: new Date('2026-10-30') } });
  expect((await move(recruiterToken, sub.id, { requirement_seat_id: seatB.id, reason: 'wrong seat' })).status).toBe(403);
  const res = await move(adminToken, sub.id, { requirement_seat_id: seatB.id, reason: 'wrong seat' });
  expect(res.status).toBe(200);
  const [a, b] = await Promise.all([prisma.requirementSeat.findUnique({ where: { id: seatA.id } }), prisma.requirementSeat.findUnique({ where: { id: seatB.id } })]);
  expect(a).toMatchObject({ seat_status: 'open', is_locked: false, closed_at: null });
  expect(b).toMatchObject({ seat_status: 'closed', is_locked: true });
  expect(b.closed_at.toISOString().slice(0, 10)).toBe('2026-10-30');
  expect(b.joined_at.toISOString().slice(0, 10)).toBe('2026-11-02');
});

test('a locked or closed target seat is refused', async () => {
  const sub = await put();
  await prisma.requirementSeat.update({ where: { id: seatB.id }, data: { seat_status: 'closed', is_locked: true } });
  expect((await move(adminToken, sub.id, { requirement_seat_id: seatB.id, reason: 'try anyway' })).status).toBe(403);
});
