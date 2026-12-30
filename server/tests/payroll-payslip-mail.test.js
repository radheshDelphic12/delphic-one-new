// Once a payroll run is processed the payslips (PDF) and the salary credited notice can be mailed to everyone or to the people picked.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed } = require('./helpers');

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const ymd = (d) => d.toISOString().slice(0, 10);
const WEEKDAYS = (year, monthIdx0) => {
  const out = [];
  for (let d = 1; d <= 31; d += 1) {
    const date = new Date(Date.UTC(year, monthIdx0, d));
    if (date.getUTCMonth() !== monthIdx0) break;
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) out.push(ymd(date));
  }
  return out;
};
const MONTH = { period_month: 8, period_year: 2026 };
const call = (method, path, token) => authed(request(app)[method](`/api/v1/payroll${path}`), token);

async function seed() {
  const org = await createOrg();
  const adminUser = await createUser({ role: 'admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  const person = async (name) => {
    const user = await createUser({ role: 'recruiter', name });
    const membership = await createOrgMembership(user.id, org.id, { role: 'recruiter', joined_at: new Date('2026-01-01') });
    await prisma.salaryStructure.create({ data: { org_id: org.id, org_membership_id: membership.id, effective_from: new Date('2026-01-01'), ctc: 198000, components: { basic: 198000 }, created_by: adminUser.id } });
    await prisma.attendanceRecord.createMany({ data: WEEKDAYS(2026, 7).map((d) => ({ org_id: org.id, org_membership_id: membership.id, date: new Date(d), status: 'present' })) });
    return { user, membership, token: (await loginAs(user)).access_token };
  };
  return { org, adminUser, adminToken, person };
}

async function processedRun(ctx) {
  const run = (await call('post', '/runs', ctx.adminToken).send(MONTH)).body.data;
  const done = await call('post', `/runs/${run.id}/process`, ctx.adminToken).send({});
  expect(done.status).toBe(200);
  return run;
}
const outbox = (kind) => prisma.emailOutbox.findMany({ where: { kind }, orderBy: { created_at: 'asc' } });

describe('mail the payslips and the salary credited notice', () => {
  test('payslips go to all or to the picked people, once each unless sent again; the PDF is attached', async () => {
    const ctx = await seed();
    const a = await ctx.person('Asha Mail');
    const b = await ctx.person('Bilal Mail');
    const draft = (await call('post', '/runs', ctx.adminToken).send(MONTH)).body.data;
    expect((await call('post', `/runs/${draft.id}/email`, ctx.adminToken).send({ kind: 'payslip' })).status).toBe(409); // not processed yet
    const processed = await call('post', `/runs/${draft.id}/process`, ctx.adminToken).send({});
    expect(processed.status).toBe(200);
    const run = draft;

    const status0 = (await call('get', `/runs/${run.id}/mail-status`, ctx.adminToken)).body.data;
    expect(status0.rows.map((r) => r.name).sort()).toEqual(['Asha Mail', 'Bilal Mail']);
    expect(status0.summary).toMatchObject({ total: 2, payslip_sent: 0, paid: 0 });

    const one = await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'payslip', membership_ids: [a.membership.id] });
    expect(one.body.data).toMatchObject({ queued: 1, skipped: [] });
    const mails = await outbox('payslip');
    expect(mails).toHaveLength(1);
    expect(mails[0].to_email).toBe(a.user.email);
    expect(mails[0].attachment_name).toMatch(/Salary-Slip-2026-08\.pdf$/);

    const all = await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'payslip' });
    expect(all.body.data.queued).toBe(1);
    expect(all.body.data.skipped).toEqual([{ name: 'Asha Mail', reason: 'already_sent' }]);
    const again = await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'payslip', resend: true });
    expect(again.body.data.queued).toBe(2);
    expect(await outbox('payslip')).toHaveLength(4);

    const status1 = (await call('get', `/runs/${run.id}/mail-status`, ctx.adminToken)).body.data;
    expect(status1.summary.payslip_sent).toBe(2);
    expect((await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'bogus' })).status).toBe(422);
    expect((await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'payslip', membership_ids: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(422);
  });

  test('the salary credited notice goes only to people whose salary is recorded as paid, with the amount and reference', async () => {
    const ctx = await seed();
    const a = await ctx.person('Asha Paid');
    await ctx.person('Bilal Unpaid');
    const run = await processedRun(ctx);
    const pay = await call('put', '/salary-payments', ctx.adminToken).send({ org_membership_id: a.membership.id, period_month: 8, period_year: 2026, status: 'paid', paid_on: '2026-09-02', amount_paid: 16500, payment_mode: 'bank_transfer', transaction_id: 'UTR12345', bank_name: 'HDFC' });
    expect(pay.status).toBe(200);

    const sent = (await call('post', `/runs/${run.id}/email`, ctx.adminToken).send({ kind: 'salary_credit' })).body.data;
    expect(sent.queued).toBe(1);
    expect(sent.skipped).toEqual([{ name: 'Bilal Unpaid', reason: 'not_paid_yet' }]);
    const [mail] = await outbox('salary_credit');
    expect(mail.to_email).toBe(a.user.email);
    expect(mail.subject).toContain('August 2026');
    expect(mail.body_text).toContain('16,500.00');
    expect(mail.body_text).toContain('UTR12345');
    expect(mail.body_text).toContain('2026-09-02');

    const status = (await call('get', `/runs/${run.id}/mail-status`, ctx.adminToken)).body.data;
    expect(status.rows.find((r) => r.name === 'Asha Paid')).toMatchObject({ paid: true, amount_paid: 16500 });
    expect(status.summary).toMatchObject({ paid: 1, credit_sent: 1 });
  });

  test('only an admin may send, and an employee cannot read the status', async () => {
    const ctx = await seed();
    const a = await ctx.person('Asha Plain');
    const run = await processedRun(ctx);
    expect((await call('post', `/runs/${run.id}/email`, a.token).send({ kind: 'payslip' })).status).toBe(403);
    expect((await call('get', `/runs/${run.id}/mail-status`, a.token)).status).toBe(403);
    expect(await outbox('payslip')).toHaveLength(0);
  });
});
