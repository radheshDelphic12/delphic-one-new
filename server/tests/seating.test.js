/** People > Seating: desks per office, who sits where, who is in today, and the room left for hiring. */
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

test('add desks, seat people (one desk each), free a desk, delete a free desk; the summary counts the room for hiring', async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE office_seats CASCADE');
  const admin = await createUser({ role: 'admin' });
  const token = (await loginAs(admin)).access_token;
  const org = await prisma.org.findUnique({ where: { id: (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id } });
  const office = await prisma.location.create({ data: { org_id: org.id, name: 'Pune HQ' } });
  const person = async (name, extra = {}) => { const u = await createUser({ role: 'employee', name, withOrg: false }); const m = await createOrgMembership(u.id, org.id, { role: 'employee' }); return prisma.orgMembership.update({ where: { id: m.id }, data: { location_id: office.id, ...extra } }); };
  const asha = await person('Asha');
  const ben = await person('Ben');
  await person('Cara');
  await person('Dev Joining', { employment_status: 'pending_onboarding' });
  await prisma.team.create({ data: { org_id: org.id, name: 'Eng', open_positions: 2 } });
  await prisma.attendanceRecord.create({ data: { org_id: org.id, org_membership_id: asha.id, date: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`), status: 'present' } });

  const api = (m, url) => authed(request(app)[m](`/api/v1/seating${url}`), token);
  expect((await api('post', '/seats').send({ location_id: office.id, prefix: 'A-', count: 4, zone: 'Floor 1' })).body.data).toMatchObject({ added: 4 });
  expect((await api('post', '/seats').send({ location_id: office.id, labels: ['A-1', 'B-1'] })).body.data).toMatchObject({ added: 1, skipped: 1 });
  let o = (await api('get', `?location_id=${office.id}`)).body.data;
  expect(o.seats.map((s) => s.label).sort()).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'B-1']);
  const seat = (label) => o.seats.find((s) => s.label === label);
  await api('put', `/seats/${seat('A-1').id}/person`).send({ org_membership_id: asha.id });
  await api('put', `/seats/${seat('A-2').id}/person`).send({ org_membership_id: ben.id });
  // Ben moves to A-3: A-2 is free again
  await api('put', `/seats/${seat('A-3').id}/person`).send({ org_membership_id: ben.id });
  o = (await api('get', `?location_id=${office.id}`)).body.data;
  expect(seat('A-1').id).toBeTruthy();
  expect(o.seats.find((s) => s.label === 'A-1').people).toEqual([expect.objectContaining({ name: 'Asha', in_office_today: true })]);
  expect(o.seats.find((s) => s.label === 'A-2').people).toEqual([]);
  expect(o.seats.find((s) => s.label === 'A-3').people.map((p) => p.name)).toEqual(['Ben']);
  expect(o.unseated.map((p) => p.name)).toEqual(['Cara']);
  expect(o.summary).toMatchObject({ seats: 5, places: 5, occupied: 2, free: 3, people: 3, unseated: 1, in_office_today: 1, joining_soon: 1, open_positions: 2, room_for_hiring: 1 });
  // a desk someone sits at cannot be deleted or switched off; a free one can
  expect((await api('delete', `/seats/${seat('A-1').id}`)).status).toBe(409);
  expect((await api('patch', `/seats/${seat('A-1').id}`).send({ active: false })).status).toBe(409);
  expect((await api('delete', `/seats/${seat('A-4').id}`)).status).toBe(200);
  expect((await api('put', `/seats/${seat('A-1').id}/person`).send({ org_membership_id: null })).status).toBe(200);
  // cabins: added as cabins, or a desk turned into one; the summary counts them and the free ones
  expect((await api('post', '/seats').send({ location_id: office.id, labels: ['Cabin 1'], kind: 'cabin', zone: 'Cabins' })).body.data).toMatchObject({ added: 1 });
  expect((await api('patch', `/seats/${seat('A-2').id}`).send({ kind: 'cabin', zone: 'Cabins', label: 'Cabin 2' })).status).toBe(200);
  expect((await api('patch', `/seats/${seat('A-3').id}`).send({ label: 'Cabin 2' })).status).toBe(409);
  o = (await api('get', `?location_id=${office.id}`)).body.data;
  expect(o.seats.filter((s) => s.kind === 'cabin').map((s) => s.label).sort()).toEqual(['Cabin 1', 'Cabin 2']);
  expect(o.summary).toMatchObject({ cabins: 2, cabins_free: 2 });
  // a cabin seats several people up to its capacity: Asha and Ben share Cabin 1, Cara is refused while it is full
  const cabin1 = o.seats.find((s) => s.label === 'Cabin 1');
  expect(cabin1.capacity).toBe(1);
  expect((await api('patch', `/seats/${cabin1.id}`).send({ capacity: 2 })).status).toBe(200);
  const cara = (await prisma.orgMembership.findMany({ where: { org_id: org.id, location_id: office.id } })).find((m) => m.id !== asha.id && m.id !== ben.id && m.employment_status !== 'pending_onboarding');
  expect((await api('put', `/seats/${cabin1.id}/person`).send({ org_membership_id: asha.id })).status).toBe(200);
  expect((await api('put', `/seats/${cabin1.id}/person`).send({ org_membership_id: ben.id })).status).toBe(200); // Ben leaves A-3
  expect((await api('put', `/seats/${cabin1.id}/person`).send({ org_membership_id: cara.id })).status).toBe(409);
  o = (await api('get', `?location_id=${office.id}`)).body.data;
  const c1 = o.seats.find((s) => s.label === 'Cabin 1');
  expect(c1.people.map((p) => p.name).sort()).toEqual(['Asha', 'Ben']);
  expect(c1.free).toBe(0);
  expect(o.seats.find((s) => s.label === 'A-3').people).toEqual([]);
  expect(o.summary).toMatchObject({ seats: 5, places: 6, occupied: 2, free: 4, cabins: 2, cabins_free: 1 });
  // capacity cannot go below the people inside, a shared cabin cannot become a desk, and it cannot be deleted while people sit there
  expect((await api('patch', `/seats/${cabin1.id}`).send({ capacity: 1 })).status).toBe(409);
  expect((await api('patch', `/seats/${cabin1.id}`).send({ kind: 'desk' })).status).toBe(409);
  expect((await api('delete', `/seats/${cabin1.id}`)).status).toBe(409);
  // one person moves out, the other stays; then Cara gets the free place
  expect((await api('delete', `/seats/${cabin1.id}/people/${ben.id}`)).status).toBe(200);
  expect((await api('delete', `/seats/${cabin1.id}/people/${ben.id}`)).status).toBe(404);
  expect((await api('put', `/seats/${cabin1.id}/person`).send({ org_membership_id: cara.id })).status).toBe(200);
  o = (await api('get', `?location_id=${office.id}`)).body.data;
  expect(o.seats.find((s) => s.label === 'Cabin 1').people.map((p) => p.name).sort()).toEqual(['Asha', 'Cara']);
  expect(o.unseated.map((p) => p.name)).toEqual(['Ben']);
  // an employee without HR settings cannot change desks
  const emp = await createUser({ role: 'employee', withOrg: false });
  await createOrgMembership(emp.id, org.id, { role: 'employee' });
  expect((await authed(request(app).post('/api/v1/seating/seats'), (await loginAs(emp)).access_token).send({ location_id: office.id, count: 1 })).status).toBeGreaterThanOrEqual(401);
  await prisma.$disconnect();
}, 120000);

test('a person who exits (or is deleted) gives the desk back instead of showing as someone from another office', async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE office_seats CASCADE');
  const admin = await createUser({ role: 'admin' });
  const token = (await loginAs(admin)).access_token;
  const orgId = (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id;
  const office = await prisma.location.create({ data: { org_id: orgId, name: 'Pune HQ' } });
  const person = async (name) => { const u = await createUser({ role: 'employee', name, withOrg: false }); const m = await createOrgMembership(u.id, orgId, { role: 'employee' }); return prisma.orgMembership.update({ where: { id: m.id }, data: { location_id: office.id } }); };
  const [exited, removed, next] = [await person('Exited'), await person('Removed'), await person('Next')];
  const api = (m, url) => authed(request(app)[m](`/api/v1/seating${url}`), token);
  await api('post', '/seats').send({ location_id: office.id, labels: ['A-1', 'A-2'] });
  const read = async () => (await api('get', `?location_id=${office.id}`)).body.data;
  const [a1, a2] = (await read()).seats;
  await api('put', `/seats/${a1.id}/person`).send({ org_membership_id: exited.id });
  await api('put', `/seats/${a2.id}/person`).send({ org_membership_id: removed.id });
  await prisma.orgMembership.update({ where: { id: exited.id }, data: { employment_status: 'terminated' } });
  await prisma.orgMembership.update({ where: { id: removed.id }, data: { deleted_at: new Date() } });
  const o = await read();
  expect(o.seats.map((s) => [s.people.length, s.others, s.free])).toEqual([[0, 0, 1], [0, 0, 1]]);
  expect((await api('put', `/seats/${a1.id}/person`).send({ org_membership_id: next.id })).status).toBe(200);
});

test('a person of another office is named so the desk can be freed; someone past their last working day gives it back', async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE office_seats CASCADE');
  const admin = await createUser({ role: 'admin' });
  const token = (await loginAs(admin)).access_token;
  const orgId = (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id;
  const pune = await prisma.location.create({ data: { org_id: orgId, name: 'Pune' } });
  const indore = await prisma.location.create({ data: { org_id: orgId, name: 'Indore' } });
  const person = async (name, data) => { const u = await createUser({ role: 'employee', name, withOrg: false }); const m = await createOrgMembership(u.id, orgId, { role: 'employee' }); return prisma.orgMembership.update({ where: { id: m.id }, data }); };
  const mover = await person('Mover', { location_id: pune.id });
  const gone = await person('Gone', { location_id: pune.id });
  const api = (m, url) => authed(request(app)[m](`/api/v1/seating${url}`), token);
  await api('post', '/seats').send({ location_id: pune.id, prefix: 'D-', count: 2 });
  const [d1, d2] = (await api('get', `?location_id=${pune.id}`)).body.data.seats;
  await api('put', `/seats/${d1.id}/person`).send({ org_membership_id: mover.id });
  await api('put', `/seats/${d2.id}/person`).send({ org_membership_id: gone.id });

  await prisma.orgMembership.update({ where: { id: mover.id }, data: { location_id: indore.id } });
  await prisma.orgMembership.update({ where: { id: gone.id }, data: { employment_status: 'notice_period', notice_end_date: new Date('2020-01-31') } });
  const { seats } = (await api('get', `?location_id=${pune.id}`)).body.data;
  expect(seats.find((s) => s.id === d1.id)).toMatchObject({ others: 0, people: [expect.objectContaining({ name: 'Mover', elsewhere: 'Indore', other_company: false })] });
  expect(seats.find((s) => s.id === d2.id)).toMatchObject({ others: 0, free: 1, people: [] });
  expect((await api('put', `/seats/${d1.id}/person`).send({ org_membership_id: null })).status).toBe(200);
});
