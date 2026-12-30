// Teams meetings created in the organiser's Outlook calendar (Microsoft Graph, replaced by a fake): client meetings and interview rounds.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createActiveClientAccount, createProfile, authed } = require('./helpers');
const env = require('../src/config/env');
const graph = require('../src/lib/microsoft/graphClient');

// createUser picks its own address: give a user a known one so the organiser in the Graph URL can be checked
async function withEmail(user, email) { await prisma.user.update({ where: { id: user.id }, data: { email } }); return { ...user, email }; }

const DAY = 24 * 60 * 60 * 1000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
let calls;
let failEvents;

function fakeGraph() {
  calls = [];
  failEvents = false;
  graph._reset();
  graph._setFetch(async (url, opts = {}) => {
    const u = String(url);
    const body = opts.body && typeof opts.body === 'string' && !u.includes('oauth2') ? JSON.parse(opts.body) : null;
    if (u.includes('oauth2/v2.0/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
    calls.push({ method: opts.method, url: u, body });
    if (failEvents) return { ok: false, status: 403, json: async () => ({ error: { code: 'ErrorAccessDenied', message: 'Access is denied' } }) };
    if (opts.method === 'POST' && /\/events$/.test(u)) return { ok: true, status: 201, json: async () => ({ id: 'evt-1', onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' } }) };
    return { ok: true, status: 204, json: async () => null };
  });
}

beforeEach(async () => {
  await cleanDatabase();
  env.teams = { enabled: true };
  env.msGraph = { tenantId: 't', clientId: 'c', clientSecret: 's' };
  fakeGraph();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('Teams meetings', () => {
  test('the status says whether the option is on', async () => {
    const admin = await createUser({ role: 'admin' });
    const token = (await loginAs(admin)).access_token;
    expect((await authed(request(app).get('/api/v1/integrations/teams/status'), token)).body.data.available).toBe(true);
    env.teams = { enabled: false };
    expect((await authed(request(app).get('/api/v1/integrations/teams/status'), token)).body.data.available).toBe(false);
  });

  test('a client meeting: Teams link saved, the Outlook event follows edits and cancel, a Graph failure never blocks saving', async () => {
    const bda = await withEmail(await createUser({ role: 'bda' }), 'bda.organiser@delphic.in');
    const colleague = await withEmail(await createUser({ role: 'admin' }), 'colleague@delphic.in');
    const token = (await loginAs(bda)).access_token;
    const account = await createActiveClientAccount(bda.id);
    await prisma.account.update({ where: { id: account.id }, data: { poc_email: 'client.contact@example.com', poc_name: 'Client Contact' } });
    const url = `/api/v1/accounts/${account.id}/meetings`;

    const made = await authed(request(app).post(url), token).send({ title: 'Quarterly review', mode: 'online', scheduled_at: at(2), duration_minutes: 45, attendee_ids: [colleague.id], create_teams_meeting: true });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ link: 'https://teams.microsoft.com/l/meetup-join/abc', online_meeting_provider: 'teams', external_event_id: 'evt-1', teams: { ok: true } });
    const create = calls.find((c) => c.method === 'POST' && /\/events$/.test(c.url));
    expect(create.url).toContain('/users/bda.organiser%40delphic.in/events');
    expect(create.body).toMatchObject({ isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' });
    expect(create.body.attendees.map((a) => a.emailAddress.address).sort()).toEqual(['client.contact@example.com', 'colleague@delphic.in']);

    // moving it moves the Outlook event
    const id = made.body.data.id;
    expect((await authed(request(app).patch(`${url}/${id}`), token).send({ scheduled_at: at(3) })).body.data.teams.ok).toBe(true);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/events/evt-1'))).toBe(true);
    // cancelling cancels it, and the meeting forgets the event
    const cancelled = await authed(request(app).patch(`${url}/${id}`), token).send({ status: 'cancelled' });
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/events/evt-1/cancel'))).toBe(true);
    expect(cancelled.body.data.status).toBe('cancelled');
    expect((await prisma.clientMeeting.findUnique({ where: { id } })).external_event_id).toBeNull();

    // Graph says no: the meeting is still saved and the user is told
    failEvents = true;
    const failed = await authed(request(app).post(url), token).send({ title: 'No luck', mode: 'online', scheduled_at: at(4), create_teams_meeting: true });
    expect(failed.status).toBe(201);
    expect(failed.body.data.teams.ok).toBe(false);
    expect(failed.body.data.link).toBeNull();
    expect(await prisma.clientMeeting.count({ where: { title: 'No luck' } })).toBe(1);

    // switched off: the request flag is ignored, nothing goes to Graph
    env.teams = { enabled: false };
    calls.length = 0;
    const off = await authed(request(app).post(url), token).send({ title: 'Plain', mode: 'online', link: 'https://meet.example/x', scheduled_at: at(5), create_teams_meeting: true });
    expect(off.body.data.link).toBe('https://meet.example/x');
    expect(calls).toHaveLength(0);
  });

  test('an interview round: the recruiter gets a Teams link, candidate and interviewer are invited by Outlook, a reschedule moves the event', async () => {
    const sales = await createUser({ role: 'sales' });
    const recruiter = await withEmail(await createUser({ role: 'recruiter', name: 'Sender HR' }), 'hr.organiser@delphic.in');
    const interviewer = await withEmail(await createUser({ role: 'bda', name: 'Harshit Dev' }), 'harshit@delphic.in');
    const tok = { sales: (await loginAs(sales)).access_token, recruiter: (await loginAs(recruiter)).access_token };
    const account = await createActiveClientAccount(sales.id);
    const req = await authed(request(app).post('/api/v1/requirements'), tok.sales).send({ account_id: account.id, title: 'Backend Developer', req_type: 'recruitment' });
    const seatId = (await authed(request(app).get(`/api/v1/requirements/${req.body.data.id}/seats`), tok.sales)).body.data[0].id;
    const profile = await createProfile(tok.recruiter, { name: 'Candidate One' });
    await prisma.profile.update({ where: { id: profile.id }, data: { email: 'candidate.one@example.com' } });
    const sub = await authed(request(app).post('/api/v1/submissions'), tok.recruiter).send({ requirement_seat_id: seatId, profile_id: profile.id, proposed_rate: 4000, proposed_rate_currency: 'INR' });
    const sid = sub.body.data.id;

    const made = await authed(request(app).post(`/api/v1/submissions/${sid}/interview-rounds`), tok.recruiter).send({ round_type: 'internal_r1', scheduled_at: at(2), duration_minutes: 30, interviewer_ids: [interviewer.id], create_teams_meeting: true });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ meeting_link: 'https://teams.microsoft.com/l/meetup-join/abc', online_meeting_provider: 'teams', teams: { ok: true } });
    const create = calls.find((c) => c.method === 'POST' && /\/events$/.test(c.url));
    expect(create.url).toContain('hr.organiser%40delphic.in');
    expect(create.body.subject).toMatch(/Candidate One.*Backend Developer/);
    expect(create.body.attendees.map((a) => a.emailAddress.address).sort()).toEqual(['candidate.one@example.com', 'harshit@delphic.in']);

    const rid = made.body.data.id;
    expect((await authed(request(app).patch(`/api/v1/interview-rounds/${rid}`), tok.recruiter).send({ scheduled_at: at(3) })).body.data.teams.ok).toBe(true);
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/events/evt-1'))).toBe(true);

    // Graph down: the round is saved without a link
    failEvents = true;
    const sub2 = await authed(request(app).post('/api/v1/submissions'), tok.recruiter).send({ requirement_seat_id: seatId, profile_id: (await createProfile(tok.recruiter, { name: 'Candidate Two' })).id, proposed_rate: 4000, proposed_rate_currency: 'INR' });
    const bad = await authed(request(app).post(`/api/v1/submissions/${sub2.body.data.id}/interview-rounds`), tok.recruiter).send({ round_type: 'internal_r1', scheduled_at: at(2), create_teams_meeting: true });
    expect(bad.status).toBe(201);
    expect(bad.body.data.teams.ok).toBe(false);
    expect(bad.body.data.meeting_link).toBeFalsy();
  });
});
