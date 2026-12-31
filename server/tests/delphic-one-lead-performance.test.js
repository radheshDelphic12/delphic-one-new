jest.setTimeout(120000);
const { app, prisma, request, cleanDatabase, createUser, createOrg, createOrgMembership, loginAs, authed } = require('./helpers');

// Delphic One: the lead pipeline (BDA brings, Sales works), who sees what, the typed activity log, and the Performance report.

const D = '/api/v1/delphic-one';
let org; let admin; let bda; let bda2; let sales; let sales2;
const get = (path, query, who = admin) => authed(request(app).get(`${D}${path}`), who.token).query(query || {});
const post = (path, body, who = admin) => authed(request(app).post(`${D}${path}`), who.token).send(body || {});
const patch = (path, body, who = admin) => authed(request(app).patch(`${D}${path}`), who.token).send(body || {});
const todayIst = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

async function member(role, name) {
  const u = await createUser({ role, withOrg: false, name });
  await createOrgMembership(u.id, org.id, { role });
  return { id: u.id, token: (await loginAs(u)).access_token };
}

beforeEach(async () => {
  await cleanDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE dox_customers, dox_leads, dox_lead_notes, dox_invoices, dox_invoice_payments, invoice_followups');
  org = await createOrg({ name: 'Delphic One', slug: 'delphic-one' });
  await prisma.org.update({ where: { id: org.id }, data: { enabled_modules: ['delphic_one'] } });
  admin = await member('admin', 'Asha Admin');
  bda = await member('bda', 'Bina Bda');
  bda2 = await member('bda', 'Bharat Bda');
  sales = await member('sales', 'Sonu Sales');
  sales2 = await member('sales', 'Sana Sales');
});
afterAll(async () => { await prisma.$disconnect(); });

const soon = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
const newLead = (who, over = {}) => post('/leads', { company_name: 'Acme Co', contact_name: 'Ravi', ...over }, who);

describe('who brings and who works a lead', () => {
  test('a BDA brings a lead (BDA = self), sees only their own; Sales sees it only once it is assigned', async () => {
    const a = (await newLead(bda)).body.data;
    expect(a.bda_user_id).toBe(bda.id);
    expect(a.sales_user_id).toBeNull();
    await newLead(bda2, { company_name: 'Other Co' });
    expect((await get('/leads', {}, bda)).body.data.map((l) => l.company_name)).toEqual(['Acme Co']);
    expect((await get('/leads', {}, sales)).body.data).toHaveLength(0);
    expect((await get('/leads', {})).body.data).toHaveLength(2);

    // the BDA hands it to Sales; the move is written into the history
    const r = await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda);
    expect(r.status).toBe(200);
    expect(r.body.data.changed).toBe(1);
    const mine = (await get('/leads', {}, sales)).body.data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ bda_name: 'Bina Bda', sales_name: 'Sonu Sales' });
    expect((await get(`/leads/${a.id}/notes`, {}, sales)).body.data[0]).toMatchObject({ kind: 'assign' });
    expect((await get('/leads', {}, sales2)).body.data).toHaveLength(0);
    expect((await get(`/leads/${a.id}/notes`, {}, sales2)).status).toBe(404);
  });

  test('assign rules: only the admin changes the BDA; Sales cannot assign; a BDA only on their own leads; the person must have the right role', async () => {
    const a = (await newLead(bda)).body.data;
    expect((await post('/leads/assign', { lead_ids: [a.id], bda_user_id: bda2.id }, bda)).status).toBe(403);
    expect((await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, sales)).status).toBe(403);
    expect((await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda2)).status).toBe(404); // not their lead
    expect((await post('/leads/assign', { lead_ids: [a.id], sales_user_id: bda2.id })).status).toBe(422); // a BDA is not a Sales person
    expect((await post('/leads/assign', { lead_ids: [a.id], bda_user_id: bda2.id, sales_user_id: sales2.id })).body.data.changed).toBe(1);
    const row = (await get('/leads', {})).body.data[0];
    expect(row).toMatchObject({ bda_name: 'Bharat Bda', sales_name: 'Sana Sales' });
    expect((await get('/leads', { bda: bda.id })).body.data).toHaveLength(0);
    expect((await get('/leads', { sales: sales2.id })).body.data).toHaveLength(1);
    // a lead made by the admin starts with nobody; a filter finds those
    await newLead(admin, { company_name: 'Website Co' });
    expect((await get('/leads', { bda: 'none' })).body.data.map((l) => l.company_name)).toEqual(['Website Co']);
  });
});

describe('the pipeline and the activity log', () => {
  test('stages in order, typed activities, planned vs done, and each stage move in the history', async () => {
    const a = (await newLead(bda)).body.data;
    await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda);
    const note = (body, who = sales) => post(`/leads/${a.id}/notes`, body, who);
    expect((await note({ note: 'Introduction call', kind: 'call', stage: 'contacted' })).status).toBe(201);
    expect((await note({ note: 'First meeting booked', kind: 'meeting', status: 'scheduled', meeting_mode: 'online', meeting_at: soon(24) })).body.data.note.status).toBe('scheduled');
    const held = (await note({ note: 'Met at their office', kind: 'meeting', status: 'done', stage: 'first_meeting', next_followup_date: todayIst() })).body.data;
    expect(held.lead).toMatchObject({ stage: 'first_meeting', next_followup_date: todayIst() });
    expect((await note({ note: 'Second round', kind: 'meeting', stage: 'second_meeting' })).body.data.lead.stage).toBe('second_meeting');
    expect((await note({ note: 'Pricing sent', kind: 'follow_up', stage: 'follow_up' })).body.data.lead.stage).toBe('follow_up');
    expect((await note({ note: 'Demo on Friday', kind: 'demo', status: 'scheduled', meeting_mode: 'online', meeting_at: soon(24) })).status).toBe(201);
    expect((await note({ note: 'Demo given', kind: 'demo', stage: 'demo' })).body.data.lead.stage).toBe('demo');
    expect((await note({ note: 'Trying it', kind: 'trial', stage: 'trial' })).body.data.lead.stage).toBe('trial');
    expect((await note({ note: 'x', stage: 'won' })).status).toBe(422); // winning is Convert
    const list = (await get('/leads', {}, sales)).body.data[0];
    expect(list.work).toMatchObject({ meetings: 2, followups: 2, demos: 1 }); // the call and the follow-up count as follow-ups; planned ones do not
    const history = (await get(`/leads/${a.id}/notes`, {}, sales)).body.data;
    expect(history.filter((n) => n.stage_to).map((n) => n.stage_to).reverse()).toEqual(['contacted', 'first_meeting', 'second_meeting', 'follow_up', 'demo', 'trial']);
    expect((await note({ note: 'no', kind: 'bogus' })).status).toBe(422);
    // an edit that changes the stage is also written down
    expect((await patch(`/leads/${a.id}`, { stage: 'lost', lost_reason: 'No budget' }, sales)).body.data.stage).toBe('lost');
    expect((await get(`/leads/${a.id}/notes`, {}, sales)).body.data[0]).toMatchObject({ kind: 'stage', stage_to: 'lost' });
  });

  test('Sales turns a lead into an Active customer they manage; a BDA cannot convert and reads the customer read-only', async () => {
    const a = (await newLead(bda)).body.data;
    await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda);
    expect((await post(`/leads/${a.id}/convert`, { status: 'active' }, bda)).status).toBe(403);
    const r = await post(`/leads/${a.id}/convert`, { status: 'active', plan_name: 'IT Services' }, sales);
    expect(r.status).toBe(201);
    expect(r.body.data.customer).toMatchObject({ status: 'active', owner_user_id: sales.id, trial_ends_on: null });
    expect(r.body.data.lead.stage).toBe('won');
    const c = r.body.data.customer;
    expect((await get('/customers', {}, sales)).body.data.map((x) => x.id)).toEqual([c.id]);
    expect((await get('/customers', {}, sales2)).body.data).toHaveLength(0);
    expect((await get('/customers', {}, bda)).body.data.map((x) => x.id)).toEqual([c.id]); // came from their lead
    expect((await get('/customers', {}, bda2)).body.data).toHaveLength(0);
    expect((await patch(`/customers/${c.id}`, { users_count: 5 }, bda)).status).toBe(403);
    expect((await patch(`/customers/${c.id}`, { users_count: 5 }, sales2)).status).toBe(404);
    // Sales cannot hand the customer to someone else; the admin can
    expect((await patch(`/customers/${c.id}`, { users_count: 5, owner_user_id: sales2.id }, sales)).body.data.owner_user_id).toBe(sales.id);
    expect((await patch(`/customers/${c.id}`, { owner_user_id: sales2.id })).body.data.owner_user_id).toBe(sales2.id);
    // the earlier way still works: a customer on a trial
    const b = (await newLead(admin, { company_name: 'Trial Co' })).body.data;
    expect((await post(`/leads/${b.id}/convert`, { trial_days: 10 })).body.data.customer).toMatchObject({ status: 'trial' });
  });

  test('assigning Sales again moves the customer with it', async () => {
    const a = (await newLead(bda)).body.data;
    await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda);
    const c = (await post(`/leads/${a.id}/convert`, { status: 'active' }, sales)).body.data.customer;
    await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales2.id });
    expect((await get('/customers', {}, sales2)).body.data.map((x) => x.id)).toEqual([c.id]);
  });
});

describe('Performance report', () => {
  async function scene() {
    const a = (await newLead(bda, { company_name: 'Alpha' })).body.data;
    const b = (await newLead(bda, { company_name: 'Beta' })).body.data;
    await newLead(bda2, { company_name: 'Gamma' });
    await post('/leads/assign', { lead_ids: [a.id, b.id], sales_user_id: sales.id }, bda);
    const note = (id, body) => post(`/leads/${id}/notes`, body, sales);
    await note(a.id, { note: 'planned', kind: 'meeting', status: 'scheduled', meeting_mode: 'online', meeting_at: soon(24) });
    await note(a.id, { note: 'held', kind: 'meeting', status: 'done', stage: 'first_meeting' });
    await note(a.id, { note: 'chased', kind: 'follow_up', stage: 'follow_up' });
    await note(a.id, { note: 'demo planned', kind: 'demo', status: 'scheduled', meeting_mode: 'online', meeting_at: soon(24) });
    await note(a.id, { note: 'demo done', kind: 'demo', stage: 'demo' });
    await note(a.id, { note: 'trial', kind: 'trial', stage: 'trial' });
    await post(`/leads/${a.id}/convert`, { status: 'active' }, sales);
    await note(b.id, { note: 'not interested', kind: 'call', stage: 'lost', reason: 'No budget' });
    return { a, b };
  }

  test('counts per person: leads brought by the BDA, the work and the outcomes by Sales; a person sees only their own row', async () => {
    await scene();
    const rep = (await get('/performance')).body.data;
    const row = (id) => rep.people.find((p) => p.id === id);
    expect(row(bda.id)).toMatchObject({ leads_added: 2, meetings_held: 0 });
    expect(row(bda2.id)).toMatchObject({ leads_added: 1 });
    expect(row(sales.id)).toMatchObject({ leads_added: 0, meetings_scheduled: 1, meetings_held: 1, followups: 2, demos_scheduled: 1, demos_held: 1, trials_started: 1, became_active: 1, not_active: 1 });
    expect(row(sales.id)).toMatchObject({ open_leads: 0, customers: 1 });
    expect(rep.totals).toMatchObject({ leads_added: 3, meetings_held: 1, became_active: 1 });
    const today = rep.days.find((d) => d.date === todayIst());
    expect(today).toMatchObject({ leads_added: 3, meetings_held: 1, demos_held: 1 });

    // month by month: this month holds the same counts as the person table, each person once, and a month has its own dates
    const thisMonth = rep.months[0];
    expect(thisMonth.month).toBe(todayIst().slice(0, 7));
    expect(thisMonth.people.find((p) => p.id === bda.id)).toMatchObject({ leads_added: 2 });
    expect(thisMonth.people.find((p) => p.id === sales.id)).toMatchObject({ meetings_held: 1, became_active: 1 });
    expect(thisMonth.totals).toMatchObject({ leads_added: 3, meetings_held: 1, became_active: 1 });
    expect(thisMonth.from).toBe(`${thisMonth.month}-01`);
    // partial until the month's last day, when the range covers the whole month
    const lastDay = new Date(Date.parse(todayIst()) + 86400000).getUTCDate() === 1;
    expect(thisMonth.partial).toBe(!lastDay);
    const year = (await get('/performance', { from: `${todayIst().slice(0, 4)}-01-01`, to: todayIst() })).body.data;
    expect(year.months).toHaveLength(Number(todayIst().slice(5, 7)));
    expect(year.months.reduce((n, m) => n + m.totals.leads_added, 0)).toBe(year.totals.leads_added);

    const own = (await get('/performance', {}, sales)).body.data;
    expect(own.months[0].people.map((p) => p.id)).toEqual([sales.id]); // a person sees only their own month rows
    expect(own.scope).toBe('own');
    expect(own.people.map((p) => p.id)).toEqual([sales.id]);
    expect((await get('/performance', { user_id: bda.id }, sales)).body.data.people.map((p) => p.id)).toEqual([sales.id]); // cannot ask for someone else
    expect((await get('/performance', { user_id: bda.id })).body.data.people.map((p) => p.id)).toEqual([bda.id]);
    expect((await get('/performance', {}, bda)).body.data.people.map((p) => p.id)).toEqual([bda.id]);
  });

  test('a range outside the work shows zeros; bad ranges are refused; the day filter and Excel work', async () => {
    await scene();
    const old = (await get('/performance', { from: '2020-01-01', to: '2020-01-31' })).body.data;
    expect(old.totals.leads_added).toBe(0);
    expect(old.days).toHaveLength(31);
    expect((await get('/performance', { from: '2026-02-01', to: '2026-01-01' })).status).toBe(422);
    expect((await get('/performance', { from: '2020-01-01', to: '2023-01-31' })).status).toBe(422);
    const x = await authed(request(app).get(`${D}/performance/export`), admin.token).query({}).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(x.status).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    expect(x.body.slice(0, 2).toString()).toBe('PK');
  });

  test('every count opens the records behind it, with the work done on each lead', async () => {
    const { a } = await scene();
    const leads = (await get('/performance/details', { metric: 'leads_added', user_id: bda.id })).body.data;
    expect(leads.type).toBe('leads');
    expect(leads.rows.map((r) => r.company).sort()).toEqual(['Alpha', 'Beta']);
    const alpha = leads.rows.find((r) => r.company === 'Alpha');
    expect(alpha).toMatchObject({ bda: 'Bina Bda', sales: 'Sonu Sales', work: { meetings: 1, followups: 1, demos: 1 } });
    const held = (await get('/performance/details', { metric: 'meetings_held', user_id: sales.id })).body.data;
    expect(held.type).toBe('activities');
    expect(held.rows).toHaveLength(1);
    expect(held.rows[0]).toMatchObject({ company: 'Alpha', lead_id: a.id, by: 'Sonu Sales', note: 'held' });
    expect((await get('/performance/details', { metric: 'followups', user_id: sales.id, day: '2020-01-01' })).body.data.rows).toHaveLength(0);
    expect((await get('/performance/details', { metric: 'customers', user_id: sales.id })).body.data.rows.map((r) => r.company)).toEqual(['Alpha']);
    expect((await get('/performance/details', { metric: 'nonsense' })).status).toBe(422);
    // a BDA cannot read someone else's records
    expect((await get('/performance/details', { metric: 'leads_added', user_id: bda2.id }, bda)).body.data.rows.map((r) => r.company).sort()).toEqual(['Alpha', 'Beta']);
  });

  test('leads that were deleted do not count', async () => {
    const { b } = await scene();
    await prisma.doxLead.update({ where: { id: b.id }, data: { deleted_at: new Date() } });
    const rep = (await get('/performance')).body.data;
    expect(rep.totals.leads_added).toBe(2);
    expect(rep.totals.not_active).toBe(0);
  });
});

describe('Overview and access', () => {
  test('leads that came in today / this week / this month, and who may open Performance', async () => {
    await newLead(bda);
    await newLead(bda);
    expect((await get('/summary')).body.data.leads.added).toEqual({ today: 2, week: 2, month: 2 });
    const caps = async (who) => (await get('/me', {}, who)).body.data.caps;
    expect(await caps(admin)).toEqual(expect.arrayContaining(['assign', 'performance', 'team']));
    expect(await caps(bda)).toEqual(expect.arrayContaining(['leadsEdit', 'assign', 'performance']));
    expect(await caps(bda)).not.toContain('customersEdit');
    expect(await caps(bda)).not.toContain('invoices');
    expect(await caps(sales)).toEqual(expect.arrayContaining(['customersEdit', 'performance']));
    expect(await caps(sales)).not.toContain('assign');
    expect((await get('/people', {}, sales)).body.data.map((p) => p.name)).toEqual(expect.arrayContaining(['Bina Bda', 'Sana Sales']));
  });
});

describe('same rules as Delphic Global: lock, reactivate, meetings with details, stuck, origin, notifications', () => {
  const when = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
  async function assigned(over = {}) {
    const a = (await newLead(bda, over)).body.data;
    await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales.id }, bda);
    return a;
  }

  test('Not active needs a reason, locks the lead, and only Reactivate (with a reason) opens it again', async () => {
    const a = await assigned();
    const note = (body, who = sales) => post(`/leads/${a.id}/notes`, body, who);
    expect((await note({ note: 'no', stage: 'lost' })).status).toBe(422);
    expect((await patch(`/leads/${a.id}`, { stage: 'lost' }, sales)).status).toBe(422);
    expect((await note({ note: 'Dropped out', stage: 'lost', reason: 'Went with another vendor' })).body.data.lead).toMatchObject({ stage: 'lost', is_locked: true });
    expect((await note({ note: 'more' })).status).toBe(423);
    expect((await patch(`/leads/${a.id}`, { notes: 'x' }, sales)).status).toBe(423);
    expect((await post('/leads/assign', { lead_ids: [a.id], sales_user_id: sales2.id }, bda)).status).toBe(423);
    expect((await post(`/leads/${a.id}/convert`, { status: 'active' }, sales)).status).toBe(423);
    expect((await post(`/leads/${a.id}/reactivate`, { stage: 'follow_up' }, sales)).status).toBe(422); // a reason is needed
    expect((await post(`/leads/${a.id}/reactivate`, { stage: 'won', reason: 'They came back' }, sales)).status).toBe(422);
    const back = await post(`/leads/${a.id}/reactivate`, { stage: 'follow_up', reason: 'They came back' }, sales);
    expect(back.body.data).toMatchObject({ stage: 'follow_up', is_locked: false, lost_reason: null });
    expect((await note({ note: 'Talked again' })).status).toBe(201);
    expect((await post(`/leads/${a.id}/reactivate`, { stage: 'new', reason: 'again' }, sales)).status).toBe(409); // not Not active any more
    const history = (await get(`/leads/${a.id}/notes`, {}, sales)).body.data.map((n) => n.note);
    expect(history).toEqual(expect.arrayContaining(['[reactivated] They came back']));
  });

  test('a planned meeting needs the mode and the date and time (and the place when offline); attendees are tagged', async () => {
    const a = await assigned();
    const note = (body) => post(`/leads/${a.id}/notes`, { kind: 'meeting', note: 'Meeting', ...body }, sales);
    expect((await note({ status: 'scheduled' })).status).toBe(422);
    expect((await note({ status: 'scheduled', meeting_mode: 'offline', meeting_at: when(24) })).status).toBe(422);
    expect((await note({ status: 'scheduled', meeting_mode: 'online', meeting_at: when(24), attendee_ids: [admin.id, sales2.id] })).status).toBe(201);
    const off = await note({ status: 'scheduled', meeting_mode: 'offline', location: 'Their office, Indore', meeting_at: when(48), duration_minutes: 45, attendee_ids: [bda.id] });
    expect(off.body.data.note).toMatchObject({ meeting_mode: 'offline', location: 'Their office, Indore', duration_minutes: 45, attendee_ids: [bda.id] });
    // the people tagged hear about it
    const bell = (await authed(request(app).get('/api/v1/notifications'), sales2.token)).body.data;
    expect(JSON.stringify(bell)).toContain('Meeting planned');
    // the schedule lists planned meetings: Sales sees the ones on their leads, a tagged person sees theirs
    expect((await get('/schedule', { to: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }, sales)).body.data).toHaveLength(2);
    expect((await get('/schedule', { to: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }, sales2)).body.data).toHaveLength(1);
    expect((await get('/schedule', { to: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }, bda2)).body.data).toHaveLength(0);
  });

  test('marking a planned meeting done keeps it counted as scheduled, counts it held, and counts each tagged person as attended', async () => {
    const a = await assigned();
    const planned = (await post(`/leads/${a.id}/notes`, { kind: 'meeting', note: 'Booked', status: 'scheduled', meeting_mode: 'online', meeting_at: when(1), attendee_ids: [bda.id, sales2.id] }, sales)).body.data.note;
    expect((await patch(`/leads/${a.id}/notes/${planned.id}`, { status: 'done' }, sales)).body.data.status).toBe('done');
    expect((await patch(`/leads/${a.id}/notes/${planned.id}`, { meeting_mode: 'offline' }, sales)).status).toBe(422); // offline needs the place
    expect((await patch(`/leads/${a.id}/notes/${planned.id}`, { meeting_mode: 'offline', location: 'Cafe' }, sales)).status).toBe(200);
    const rep = (await get('/performance')).body.data;
    const row = (id) => rep.people.find((p) => p.id === id);
    expect(row(sales.id)).toMatchObject({ meetings_scheduled: 1, meetings_held: 1 });
    expect(row(bda.id)).toMatchObject({ meetings_attended: 1 });
    expect(row(sales2.id)).toMatchObject({ meetings_attended: 1 });
    const att = (await get('/performance/details', { metric: 'meetings_attended', user_id: sales2.id })).body.data.rows;
    expect(att).toHaveLength(1);
    expect(att[0].attendees.sort()).toEqual(['Bina Bda', 'Sana Sales']);
    const hist = (await get(`/leads/${a.id}/notes`, {}, sales)).body.data.filter((n) => n.kind === 'edit').map((n) => n.note);
    expect(hist).toEqual(expect.arrayContaining(['Meeting marked done', 'Meeting details updated']));
    expect((await patch(`/leads/${a.id}/notes/${planned.id}`, { status: 'done' }, sales2)).status).toBe(404); // not their lead
  });

  test('stuck leads: open and untouched for 7 days; a lead is stuck until someone works it', async () => {
    const a = await assigned({ company_name: 'Old Lead' });
    await assigned({ company_name: 'Fresh Lead' });
    await prisma.doxLead.update({ where: { id: a.id }, data: { created_at: new Date(Date.now() - 9 * 86400000) } });
    expect((await get('/leads', { stuck: 'stuck' }, sales)).body.data.map((l) => l.company_name)).toEqual(['Old Lead']);
    expect((await get('/leads', { stuck: 'not_stuck' }, sales)).body.data.map((l) => l.company_name)).toEqual(['Fresh Lead']);
    expect((await get('/leads', {}, sales)).body.data.find((l) => l.company_name === 'Old Lead').is_stuck).toBe(true);
    expect((await get('/summary')).body.data.leads.stuck).toBe(1);
    await post(`/leads/${a.id}/notes`, { note: 'Called', kind: 'call' }, sales);
    expect((await get('/leads', { stuck: 'stuck' }, sales)).body.data).toHaveLength(0);
  });

  test('the credit for bringing a lead stays with whoever first brought it; edits are written into the history; assignments notify', async () => {
    const a = (await newLead(admin, { company_name: 'Web Co', contact_phone: '111' })).body.data;
    await post('/leads/assign', { lead_ids: [a.id], bda_user_id: bda.id, sales_user_id: sales.id });
    await post('/leads/assign', { lead_ids: [a.id], bda_user_id: bda2.id });
    const rep = (await get('/performance')).body.data;
    expect(rep.people.find((p) => p.id === bda.id).leads_added).toBe(1); // the first BDA keeps the credit
    expect(rep.people.find((p) => p.id === bda2.id).leads_added).toBe(0);
    await patch(`/leads/${a.id}`, { contact_phone: '222', company_name: 'Web Co Ltd' }, sales);
    expect((await get(`/leads/${a.id}/notes`, {}, sales)).body.data[0]).toMatchObject({ kind: 'edit', note: 'Details changed: company, phone' });
    expect(JSON.stringify((await authed(request(app).get('/api/v1/notifications'), sales.token)).body.data)).toContain('Lead assigned to you');
  });

  test('a lead that becomes Active tells the BDA who brought it, Sales and the admins; Performance also comes as a PDF', async () => {
    const a = await assigned();
    await post(`/leads/${a.id}/convert`, { status: 'active' }, sales);
    expect(JSON.stringify((await authed(request(app).get('/api/v1/notifications'), bda.token)).body.data)).toContain('Lead became Active');
    expect(JSON.stringify((await authed(request(app).get('/api/v1/notifications'), admin.token)).body.data)).toContain('Lead became Active');
    const pdf = await authed(request(app).get(`${D}/performance/export.pdf`), admin.token).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect(pdf.body.slice(0, 4).toString()).toBe('%PDF');
  });
});
