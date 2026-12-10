/**
 * Requirement > Suggestions: the profiles in our database and the vendors that fit a requirement (best match first), whose they are,
 * who our contact is, the checked / skipped / ignored marks, and the standard tech-stack names (vendor tech stacks saved and cleaned up in them).
 */
const { app, prisma, request, cleanDatabase, createUser, loginAs, createRequirement, createActiveClientAccount, createProfile, authed } = require('./helpers');
const skills = require('../src/lib/skills');

let admin;
let sales;
let rec;
let recToken;
let adminToken;
let salesToken;
let req;
let v1;
let v2;
let v3;
let p1;
let p2;
let p4;

const get = (token, p, q) => authed(request(app).get(`/api/v1${p}`).query(q || {}), token);
const put = (token, p, b) => authed(request(app).put(`/api/v1${p}`), token).send(b);
const del = (token, p, q) => authed(request(app).delete(`/api/v1${p}`).query(q || {}), token);
const post = (token, p, b) => authed(request(app).post(`/api/v1${p}`), token).send(b);
const suggestions = async (token = salesToken, q) => (await get(token, `/match-suggestions/requirements/${req.id}`, q)).body.data;

beforeAll(async () => {
  await cleanDatabase();
  admin = await createUser({ role: 'admin' });
  sales = await createUser({ role: 'sales' });
  rec = await createUser({ role: 'recruiter', name: 'Rita Recruiter' });
  adminToken = (await loginAs(admin)).access_token;
  salesToken = (await loginAs(sales)).access_token;
  recToken = (await loginAs(rec)).access_token;
  const client = await createActiveClientAccount(sales.id);
  req = await createRequirement(salesToken, client.id, {
    primary_tech_stack: ['PYTHON', 'django'],
    secondary_tech_stack: ['AWS'],
    experience_min: 3,
    experience_max: 8,
  });
  // vendors, created through the API so the tech stack goes through the same clean-up as in the app
  const mk = async (name, tags) => (await post(adminToken, '/accounts', { type: 'vendor', name, vendor_specializations: tags })).body.data;
  v1 = await mk('Alpha Vendor', ['PYTHON', ' Django ', 'Dot net']);
  v2 = await mk('Beta Vendor', ['Java']);
  v3 = await mk('Gamma Vendor', ['Flask']);
  p1 = await createProfile(recToken, { name: 'Perfect Fit', primary_skills: ['Python', 'Django', 'AWS'], total_experience_years: 5 });
  p2 = await createProfile(recToken, { name: 'Vendor Python', primary_skills: ['python'], total_experience_years: 5, source: 'vendor', vendor_account_id: v1.id });
  await createProfile(recToken, { name: 'Frontend Person', primary_skills: ['React'] });
  p4 = await createProfile(recToken, { name: 'Flask Person', primary_skills: ['Flask'], total_experience_years: 5 });
}, 120000);
afterAll(async () => { await prisma.$disconnect(); });

describe('standard tech-stack names', () => {
  test('the same skill written any way becomes one name', () => {
    const one = (raw) => skills.canonicalise(raw).map((s) => s.label);
    expect(one('python')).toEqual(['Python']);
    expect(one('PYTHON')).toEqual(['Python']);
    expect(one('Dot net')).toEqual(['.NET / ASP.NET']);
    expect(one('.NET/.NET Core')).toEqual(['.NET / ASP.NET']);
    expect(one('ROR')).toEqual(['Ruby on Rails']);
    expect(one('Mern')).toEqual(['MERN Stack']);
    expect(one('AI/ML')).toEqual(['AI / ML']);
    expect(one('Data Enginner (Remote)')).toEqual(['Data Engineering']);
    expect(one('Salesforce (Oniste- Bangalore)')).toEqual(['Salesforce']);
    expect(one('DotNet / Flutter / React Native / (Onsite- Ahmedabad)')).toEqual(['.NET / ASP.NET', 'Flutter', 'React Native']);
  });

  test('a name we do not know is tidied and reported, never lost; seniority words are dropped', () => {
    expect(skills.normaliseList(['machine vision', 'Senior', 'python', 'Python'])).toEqual({ labels: ['Machine Vision', 'Python'], unknown: ['Machine Vision'] });
  });

  test('a note in brackets that was split at its comma is dropped as a whole', () => {
    expect(skills.normaliseList(['Data Engineering (Jaipur', 'Bhopal)', 'python']).labels).toEqual(['Data Engineering', 'Python']);
  });

  test('a stack implies what it contains, one way only', () => {
    const has = (labels, label) => skills.expand(labels).has(skills.keyOf(label));
    expect(has(['MERN Stack'], 'React')).toBe(true);
    expect(has(['Spring / Spring Boot'], 'Java')).toBe(true);
    expect(has(['Java'], 'Spring / Spring Boot')).toBe(false);
  });

  test('the dropdown list is served to anyone signed in', async () => {
    const res = await get(recToken, '/match-suggestions/skills');
    expect(res.status).toBe(200);
    expect(res.body.data.find((s) => s.label === 'Python')).toMatchObject({ category: 'language' });
  });

  test('a vendor saved with messy tags is stored in the standard names', async () => {
    expect((await get(adminToken, `/accounts/${v1.id}`)).body.data.vendor_specializations).toEqual(['Python', 'Django', '.NET / ASP.NET']);
    const edited = await authed(request(app).patch(`/api/v1/accounts/${v2.id}`), adminToken).send({ vendor_specializations: ['java', 'JAVA', 'node'] });
    expect(edited.body.data.vendor_specializations).toEqual(['Java', 'Node.js']);
    await authed(request(app).patch(`/api/v1/accounts/${v2.id}`), adminToken).send({ vendor_specializations: ['Java'] });
  });
});

describe('suggestions for a requirement', () => {
  test('profiles come best match first, with who they are and who our contact is', async () => {
    const { profiles, requirement } = await suggestions();
    expect(requirement).toMatchObject({ primary: ['Python', 'Django'], secondary: ['AWS'] });
    expect(profiles.items.map((p) => [p.name, p.percent])).toEqual([['Perfect Fit', 100], ['Vendor Python', 56], ['Flask Person', 51]]);

    const fit = profiles.items[0];
    expect(fit).toMatchObject({ source_group: 'market', source_label: 'Market: direct', vendor: null });
    expect(fit.our_poc).toMatchObject({ name: 'Rita Recruiter', role: 'Recruiter' });
    expect(fit.matched.map((m) => m.label)).toEqual(['Python', 'Django', 'AWS']);

    const viaVendor = profiles.items[1];
    expect(viaVendor).toMatchObject({ source_group: 'vendor', source_label: 'Vendor: Alpha Vendor' });
    expect(viaVendor.vendor).toMatchObject({ id: v1.id, name: 'Alpha Vendor' });
    expect(viaVendor.our_poc).toMatchObject({ id: admin.id, role: 'Vendor owner' });
    expect(viaVendor.missing.map((m) => m.label)).toEqual(['Django', 'AWS']);
    // Flask covers Python, but only by implication
    expect(profiles.items[2].matched[0]).toMatchObject({ label: 'Python', via: 'implied' });
  });

  test('vendors come best match first, by their standard tech stack', async () => {
    const { vendors } = await suggestions();
    expect(vendors.items.map((v) => [v.name, v.percent])).toEqual([['Alpha Vendor', 86], ['Gamma Vendor', 36]]);
    expect(vendors.items[0]).toMatchObject({ already_shared: false, our_poc: { id: admin.id, role: 'Vendor owner' } });
    expect(vendors.items[0].tech_stack).toEqual(['Python', 'Django', '.NET / ASP.NET']);
  });

  test('a requirement with no tech stack says so instead of guessing', async () => {
    const bare = await createRequirement(salesToken, (await createActiveClientAccount(sales.id)).id, {});
    const body = (await get(salesToken, `/match-suggestions/requirements/${bare.id}`)).body.data;
    expect(body.no_tech_stack).toBe(true);
    expect(body.profiles.items).toEqual([]);
  });

  test('a recruiter sees only the requirements they are assigned to', async () => {
    expect((await get(recToken, `/match-suggestions/requirements/${req.id}`)).status).toBe(403);
    await prisma.requirementAssignment.create({ data: { requirement_id: req.id, user_id: rec.id, role_on_req: 'recruiter', assigned_by: sales.id } });
    expect((await get(recToken, `/match-suggestions/requirements/${req.id}`)).status).toBe(200);
    expect((await get(salesToken, '/match-suggestions/requirements/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});

describe('checked / skipped / ignored', () => {
  test('a marked suggestion leaves the list, shows under "Show marked" with who marked it, and can be taken back', async () => {
    const marked = await put(recToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'profile', target_id: p2.id, status: 'ignored', note: 'wrong location' });
    expect(marked.status).toBe(200);
    let list = (await suggestions()).profiles;
    expect(list.items.map((p) => p.name)).toEqual(['Perfect Fit', 'Flask Person']);
    expect(list.hidden).toBe(1);

    list = (await suggestions(salesToken, { include_marked: 'true' })).profiles;
    expect(list.items.find((p) => p.id === p2.id).mark).toMatchObject({ status: 'ignored', note: 'wrong location', by: 'Rita Recruiter' });

    // changing the mark replaces it (one mark per suggestion)
    await put(salesToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'profile', target_id: p2.id, status: 'skipped' });
    expect(await prisma.requirementMatchMark.count({ where: { requirement_id: req.id, target_id: p2.id } })).toBe(1);

    expect((await del(recToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'profile', target_id: p2.id })).status).toBe(200);
    expect((await suggestions()).profiles.items.map((p) => p.name)).toContain('Vendor Python');
  });

  test('vendors are marked the same way; the mark belongs to this requirement only', async () => {
    await put(salesToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'vendor', target_id: v3.id, status: 'checked' });
    expect((await suggestions()).vendors.items.map((v) => v.name)).toEqual(['Alpha Vendor']);
    const other = await createRequirement(salesToken, (await createActiveClientAccount(sales.id)).id, { primary_tech_stack: ['Flask'] });
    expect((await get(salesToken, `/match-suggestions/requirements/${other.id}`)).body.data.vendors.items.map((v) => v.name)).toEqual(['Gamma Vendor']);
  });

  test('only the three statuses, and only for something that exists', async () => {
    expect((await put(salesToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'profile', target_id: p1.id, status: 'maybe' })).status).toBe(422);
    expect((await put(salesToken, `/match-suggestions/requirements/${req.id}/marks`, { kind: 'vendor', target_id: p1.id, status: 'ignored' })).status).toBe(404);
  });
});

describe('standardise the vendors that already exist', () => {
  test('a dry run shows the changes; applying rewrites them; only an admin may', async () => {
    await prisma.account.update({ where: { id: v2.id }, data: { vendor_specializations: ['Dot net', 'Data Enginner (Remote)', 'weird thing'] } });
    expect((await post(recToken, '/match-suggestions/standardise-vendor-tech', {})).status).toBe(403);

    const dry = (await post(adminToken, '/match-suggestions/standardise-vendor-tech', {})).body.data;
    expect(dry).toMatchObject({ applied: false });
    expect(dry.changes.find((c) => c.id === v2.id)).toMatchObject({ after: ['.NET / ASP.NET', 'Data Engineering', 'Weird Thing'] });
    expect(dry.unknown).toEqual([{ label: 'Weird Thing', count: 1 }]);
    expect((await prisma.account.findUnique({ where: { id: v2.id } })).vendor_specializations).toEqual(['Dot net', 'Data Enginner (Remote)', 'weird thing']);

    const done = (await post(adminToken, '/match-suggestions/standardise-vendor-tech', { apply: true })).body.data;
    expect(done).toMatchObject({ applied: true });
    expect((await prisma.account.findUnique({ where: { id: v2.id } })).vendor_specializations).toEqual(['.NET / ASP.NET', 'Data Engineering', 'Weird Thing']);
    // running it again changes nothing
    expect((await post(adminToken, '/match-suggestions/standardise-vendor-tech', {})).body.data.changed).toBe(0);
  });
});

describe('a requirement without a tech stack, search, and whose profiles a recruiter sees', () => {
  let other;
  let otherToken;
  let titled;

  beforeAll(async () => {
    other = await createUser({ role: 'recruiter', name: 'Other Recruiter' });
    otherToken = (await loginAs(other)).access_token;
    await createProfile(otherToken, { name: 'Other Data Person', current_designation: 'Senior Data Engineer', primary_skills: ['Databricks'], total_experience_years: 6 });
    await createProfile(otherToken, { name: 'Other Python Person', primary_skills: ['Python'], total_experience_years: 6 });
    titled = await createRequirement(salesToken, (await createActiveClientAccount(sales.id)).id, { title: 'Senior Data Engineer' });
    await prisma.requirementAssignment.createMany({ data: [
      { requirement_id: titled.id, user_id: rec.id, role_on_req: 'recruiter', assigned_by: sales.id },
      { requirement_id: titled.id, user_id: other.id, role_on_req: 'recruiter', assigned_by: sales.id },
    ] });
  });
  const forTitled = async (token, q) => (await get(token, `/match-suggestions/requirements/${titled.id}`, q)).body.data;

  test('with no stack typed, the skills named in the title are matched', async () => {
    const body = await forTitled(adminToken);
    expect(body.requirement).toMatchObject({ skills_from: 'title', primary: ['Data Engineering'] });
    expect(body.profiles.items.map((p) => p.name)).toEqual(['Other Data Person']); // by its designation and by Databricks, which implies Data Engineering
  });

  test('a recruiter sees only the profiles they added; an admin sees everyone\'s', async () => {
    expect((await forTitled(adminToken)).requirement.scope).toBe('all');
    const mine = await forTitled(rec.id ? recToken : adminToken);
    expect(mine.requirement.scope).toBe('mine');
    expect(mine.profiles.items).toEqual([]); // the profiles of the other recruiter are not shown to rec
    const theirs = await forTitled(otherToken);
    expect(theirs.profiles.items.map((p) => p.name)).toEqual(['Other Data Person']);
  });

  test('a stack of only "Data" does not hide the title: the title is added and the unknown tag dropped', async () => {
    const half = await createRequirement(salesToken, (await createActiveClientAccount(sales.id)).id, { title: 'Data Engineer', primary_tech_stack: ['Data'] });
    const body = (await get(adminToken, `/match-suggestions/requirements/${half.id}`)).body.data;
    expect(body.requirement).toMatchObject({ skills_from: 'stack_title', primary: ['Data Engineering'] });
    expect(body.profiles.items.map((p) => p.name)).toEqual(['Other Data Person']);
  });

  test('the search box finds by tech stack or title, and says what it matched', async () => {
    const python = await forTitled(adminToken, { q: 'python' });
    expect(python.requirement.skills_from).toBe('search');
    expect(python.profiles.items.map((p) => p.name).sort()).toEqual(['Flask Person', 'Other Python Person', 'Perfect Fit', 'Vendor Python']);
    const byTitle = await forTitled(adminToken, { q: 'data engineer' });
    expect(byTitle.requirement.primary).toEqual(['Data Engineering']);
    expect(byTitle.profiles.items.map((p) => p.name)).toEqual(['Other Data Person']);
    // a recruiter searching still sees only their own
    expect((await forTitled(otherToken, { q: 'python' })).profiles.items.map((p) => p.name)).toEqual(['Other Python Person']);
  });

  test('a word that is not a known skill is looked for in the profile text', async () => {
    const body = await forTitled(adminToken, { q: 'perfect' });
    expect(body.profiles.items.map((p) => p.name)).toEqual(['Perfect Fit']);
  });

  test('skills are found in a title as whole words, longest name first', () => {
    expect(skills.skillsInText('Senior Data Engineer')).toEqual(['Data Engineering']);
    expect(skills.skillsInText('JavaScript and React Native dev')).toEqual(['JavaScript', 'React Native']);
    expect(skills.skillsInText('Node.js and C++ and C#')).toEqual(['Node.js', 'C++', 'C#']);
    expect(skills.skillsInText('Back Office Accountant')).toEqual([]);
  });
});

describe('AI interview results in the suggestions', () => {
  const interview = async (profileId, extra) => {
    const org = await prisma.org.findFirst({ where: { slug: 'test-org' } });
    const seat = await prisma.requirementSeat.findFirst({ where: { requirement_id: req.id } });
    const someone = await prisma.user.findFirst();
    const submission = await prisma.submission.create({ data: { requirement_seat_id: seat.id, profile_id: profileId, submitted_by: someone.id } });
    await prisma.aiInterview.create({ data: { org_id: org.id, submission_id: submission.id, candidate_name: 'x', status: 'completed', token: `t-${submission.id}`, pass_percentage: 60, expires_at: new Date(Date.now() + 86400000), invited_by: someone.id, ...extra } });
  };

  test('a profile rejected in the AI interview is not suggested; a passed one says so', async () => {
    const before = (await suggestions()).profiles.items;
    expect(before.length).toBeGreaterThan(1);
    const [first, second] = before;
    await interview(first.id, { outcome: 'below_pass', score_percent: 30 });
    await interview(second.id, { outcome: 'below_pass', override_outcome: 'pass', score_percent: 55 });
    const after = (await suggestions()).profiles.items;
    expect(after.map((p) => p.id)).not.toContain(first.id);
    expect(after.find((p) => p.id === second.id).ai_interview).toEqual({ result: 'pass', percent: 55 });
  });
});
