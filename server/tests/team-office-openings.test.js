/** Open positions of a team by office: HR Settings > Teams, the seating hiring plan and the org chart. */
const { app, prisma, request, cleanDatabase, createUser, createOrgMembership, loginAs, authed } = require('./helpers');

test('open positions are split by office and shown on the seating hiring plan and the org chart', async () => {
  await cleanDatabase();
  const admin = await createUser({ role: 'admin' });
  const token = (await loginAs(admin)).access_token;
  const orgId = (await prisma.orgMembership.findFirst({ where: { person_id: admin.id } })).org_id;
  const pune = await prisma.location.create({ data: { org_id: orgId, name: 'Pune' } });
  const indore = await prisma.location.create({ data: { org_id: orgId, name: 'Indore' } });
  const api = (m, url) => authed(request(app)[m](`/api/v1${url}`), token);

  const tooMany = await api('post', '/teams').send({ name: 'Eng', open_positions: 1, office_openings: [{ location_id: pune.id, positions: 2 }] });
  expect(tooMany.status).toBe(409);
  const made = await api('post', '/teams').send({ name: 'Eng', open_positions: 4, office_openings: [{ location_id: pune.id, positions: 2 }, { location_id: indore.id, positions: 1 }] });
  expect(made.status).toBe(201);
  const team = made.body.data;
  expect(team.office_openings.map((o) => [o.location_name, o.positions])).toEqual([['Indore', 1], ['Pune', 2]]);
  // the total cannot drop below what the offices already hold
  expect((await api('patch', `/teams/${team.id}`).send({ open_positions: 2 })).status).toBe(409);
  const elsewhere = await prisma.org.create({ data: { name: 'Other Co', slug: `other-${Date.now()}`, org_group_id: (await prisma.org.findUnique({ where: { id: orgId } })).org_group_id } });
  const foreign = await prisma.location.create({ data: { org_id: elsewhere.id, name: 'Dubai' } });
  expect((await api('patch', `/teams/${team.id}`).send({ office_openings: [{ location_id: foreign.id, positions: 1 }] })).status).toBe(404);

  const asha = await createUser({ role: 'employee', name: 'Asha', withOrg: false });
  const membership = await createOrgMembership(asha.id, orgId, { role: 'employee' });
  await prisma.orgMembership.update({ where: { id: membership.id }, data: { location_id: pune.id, team_id: team.id } });

  const plan = (await api('get', `/seating?location_id=${pune.id}`)).body.data;
  expect(plan.hiring_plan.teams.find((t) => t.team === 'Eng')).toMatchObject({ current: ['Asha'], joining: [], open: 2 });
  expect(plan.hiring_plan).toMatchObject({ open: 2, unplaced_open: 1 });
  expect(plan.summary).toMatchObject({ open_positions: 2, open_positions_unplaced: 1 });

  const chart = (await api('get', '/org-chart')).body.data;
  expect(chart.teams.find((t) => t.name === 'Eng').vacancy_offices).toEqual(['Indore', 'Pune', 'Pune', null]);

  // taking the split away leaves every position without an office
  expect((await api('patch', `/teams/${team.id}`).send({ office_openings: [] })).status).toBe(200);
  expect((await api('get', `/seating?location_id=${pune.id}`)).body.data.hiring_plan).toMatchObject({ open: 0, unplaced_open: 4 });
});
