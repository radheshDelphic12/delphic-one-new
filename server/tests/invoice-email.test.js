// Email invoice to the customer (Finance > Invoicing): the invoice PDF goes to the customer's contacts, a draft can be marked sent in
// the same step, and every send is audited and shown in the invoice's email history.
const { app, prisma, request, cleanDatabase, createUser, loginAs, createOrg, createOrgMembership, authed, unique } = require('./helpers');
const outbox = require('../src/lib/email/outbox');

const AUG = { period_month: 8, period_year: 2026 };
let ctx; let invoice;

async function seed() {
  const org = await createOrg({ name: 'Delphic', slug: unique('delphic-') });
  const adminUser = await createUser({ role: 'admin', name: 'Finance Admin' });
  await createOrgMembership(adminUser.id, org.id, { role: 'admin' });
  const adminToken = (await loginAs(adminUser)).access_token;
  await prisma.calendar.create({ data: { org_id: org.id, name: 'Company Calendar', is_default: true } });
  const customer = await prisma.account.create({
    data: { type: 'client', name: 'Miicare', stage: 'active', owner_id: adminUser.id, org_id: org.id, industry: 'IT', poc_name: 'Meera Accounts', poc_email: 'meera@miicare.test', additional_contacts: [{ name: 'Raj CFO', email: 'raj@miicare.test' }] },
  });
  const empUser = await createUser({ role: 'employee', name: 'An Employee' });
  await createOrgMembership(empUser.id, org.id, { role: 'employee' });
  const empToken = (await loginAs(empUser)).access_token;
  return { org, adminUser, adminToken, customer, empToken };
}

async function makeInvoice() {
  const res = await authed(request(app).post('/api/v1/calendars/projects'), ctx.adminToken).send({ name: 'Miicare Platform', service_category: 'managed_services', client_account_id: ctx.customer.id });
  const patch = await authed(request(app).patch(`/api/v1/billing/projects/${res.body.data.id}`), ctx.adminToken).send({ agreement_start_date: '2026-01-01', agreement_end_date: null, billing: { rate_type: 'monthly', rate: 50000, currency: 'INR' } });
  const created = await authed(request(app).post('/api/v1/billing/invoices'), ctx.adminToken).send({ client_account_id: patch.body.data.id, ...AUG, invoice_number: 'MII/2026/08', invoice_date: '2026-09-01' });
  if (created.status !== 201) throw new Error(`invoice failed: ${created.status} ${JSON.stringify(created.body)}`);
  return created.body.data;
}

const get = (token = ctx.adminToken) => authed(request(app).get(`/api/v1/billing/invoices/${invoice.id}/email`), token);
const post = (body, token = ctx.adminToken) => authed(request(app).post(`/api/v1/billing/invoices/${invoice.id}/email`), token).send(body);

beforeEach(async () => {
  await cleanDatabase();
  ctx = await seed();
  invoice = await makeInvoice();
}, 120000);
afterAll(async () => { await prisma.$disconnect(); });

describe('Email invoice to the customer', () => {
  test('the preview lists the customer\'s contacts, the exact text and the PDF name, and sends nothing', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.customer).toMatchObject({ name: 'Miicare' });
    expect(d.contacts.map((c) => c.email)).toEqual(['meera@miicare.test', 'raj@miicare.test']);
    expect(d.invoice).toMatchObject({ number: 'MII/2026/08', status: 'draft', currency: 'INR' });
    expect(d.mark_sent_offered).toBe(true);
    expect(d.pdf_name).toBe('MII-2026-08.pdf');
    expect(d.subject).toBe('Invoice MII/2026/08 from Delphic');
    expect(d.body_text).toContain('Dear Meera Accounts,');
    expect(d.body_text).toContain('invoice MII/2026/08');
    expect(await prisma.emailOutbox.count({ where: { kind: 'invoice_email' } })).toBe(0);
  });

  test('sending a draft queues ONE mail to all recipients (one thread) with the CC on it and the PDF attached, marks it sent, logs it', async () => {
    const res = await post({ to: ['meera@miicare.test', 'raj@miicare.test'], cc: ['ca@outside.test'], message: 'Thank you for your business.', cc_me: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ queued: 1, marked_sent: true, to: ['meera@miicare.test', 'raj@miicare.test'], cc: ['ca@outside.test', ctx.adminUser.email] });
    const rows = await prisma.emailOutbox.findMany({ where: { kind: 'invoice_email' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ to_email: 'meera@miicare.test, raj@miicare.test', cc_email: `ca@outside.test, ${ctx.adminUser.email}`, attachment_name: 'MII-2026-08.pdf', subject: 'Invoice MII/2026/08 from Delphic' });
    expect(rows[0].body_text).toContain('Dear Meera Accounts and Raj CFO,');
    expect(rows[0].body_text).toContain('Thank you for your business.');
    const sentMail = [];
    await outbox.processQueue({ transport: { sendMail: async (m) => { sentMail.push(m); } } });
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0].attachments[0]).toMatchObject({ filename: 'MII-2026-08.pdf', contentType: 'application/pdf' });
    expect(sentMail[0].attachments[0].content.slice(0, 4).toString()).toBe('%PDF');
    const after = await prisma.clientInvoice.findUnique({ where: { id: invoice.id } });
    expect(after.status).toBe('sent');
    expect(after.sent_at).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { action: 'invoice_emailed', entity_id: invoice.id } })).toBe(1);
    const history = (await get()).body.data.history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ by: 'Finance Admin', marked_sent: true, delivery: 'sent' });
    expect((await get()).body.data.mark_sent_offered).toBe(false);
  });

  test('the signature is optional: none unless sent, and when sent it replaces the plain sign-off under "Regards,"', async () => {
    const pre = (await get()).body.data;
    expect(pre.signature_default).toContain('Finance Admin');
    expect(pre.signature_default).toContain('Delphic');
    expect(pre.signature_default).toContain(`Email: ${ctx.adminUser.email}`);
    // not ticked: the mail ends at "Regards," - no name, company or other signature lines
    await post({ to: ['meera@miicare.test'], mark_sent: false });
    let row = await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email' }, orderBy: { created_at: 'desc' } });
    expect(row.body_text.trim().endsWith('Regards,')).toBe(true);
    expect(row.body_text).not.toContain('Finance Admin');
    expect(row.body_text).not.toContain('Email: ');
    // ticked (and edited for this mail): the signature follows "Regards," once, nothing repeated
    await post({ to: ['meera@miicare.test'], mark_sent: false, signature: 'Finance Admin\nAccounts Manager\nDelphic\nPhone: +91 90000 00000' });
    row = await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email' }, orderBy: { created_at: 'desc' } });
    expect(row.body_text.trim().endsWith('Regards,\nFinance Admin\nAccounts Manager\nDelphic\nPhone: +91 90000 00000')).toBe(true);
    expect(row.body_text.match(/Finance Admin/g)).toHaveLength(1);
  });

  test('the greeting is optional: the standard one unless told, none when unticked, or the sender\'s own', async () => {
    const latest = async () => (await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email' }, orderBy: { created_at: 'desc' } })).body_text;
    await post({ to: ['meera@miicare.test'], mark_sent: false });
    expect((await latest()).startsWith('Dear Meera Accounts,\n\nPlease find attached invoice')).toBe(true);
    // unticked: the mail starts straight with the message
    await post({ to: ['meera@miicare.test'], mark_sent: false, salutation: '' });
    let text = await latest();
    expect(text.startsWith('Please find attached invoice')).toBe(true);
    expect(text).not.toContain('Dear');
    // edited: that greeting, once, on one line
    await post({ to: ['meera@miicare.test'], mark_sent: false, salutation: 'Hi Meera,\n' });
    text = await latest();
    expect(text.startsWith('Hi Meera,\n\nPlease find attached invoice')).toBe(true);
    expect(text).not.toContain('Dear');
    expect((await post({ to: ['meera@miicare.test'], salutation: 'x'.repeat(201) })).status).toBe(422);
  });

  test('a draft can be emailed without marking it sent; an invoice already sent can be emailed again (a resend)', async () => {
    const first = await post({ to: ['meera@miicare.test'], mark_sent: false });
    expect(first.body.data).toMatchObject({ queued: 1, marked_sent: false });
    expect((await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).status).toBe('draft');
    await authed(request(app).post(`/api/v1/billing/invoices/${invoice.id}/status`), ctx.adminToken).send({ status: 'sent' });
    const sentAt = (await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).sent_at;
    const again = await post({ to: ['raj@miicare.test'] });
    expect(again.status).toBe(200);
    expect(again.body.data.marked_sent).toBe(false); // already sent: nothing to mark
    expect((await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).sent_at).toEqual(sentAt);
    expect((await get()).body.data.history).toHaveLength(2);
  });

  test('if marking the draft sent fails after the mail is queued, the send is still logged and answered as done (so it is not sent twice)', async () => {
    const billing = require('../src/modules/billing/billing.service');
    const spy = jest.spyOn(billing, 'transitionInvoice').mockRejectedValueOnce(new Error('boom'));
    const res = await post({ to: ['meera@miicare.test'] });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ queued: 1, marked_sent: false, mark_error: 'mark_sent_failed' });
    expect((await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).status).toBe('draft');
    expect(await prisma.emailOutbox.count({ where: { kind: 'invoice_email' } })).toBe(1);
    const log = await prisma.auditLog.findFirst({ where: { action: 'invoice_emailed', entity_id: invoice.id } });
    expect(log.snapshot).toMatchObject({ marked_sent: false, mark_error: 'mark_sent_failed' });
  });

  test('our team list is always in CC, even when the sender unticks everyone; internal mails are left alone', async () => {
    const team = await authed(request(app).put('/api/v1/orgs/current/email-cc'), ctx.adminToken).send({ emails: ['Founder@Delphic.test', 'accounts@delphic.test', 'founder@delphic.test'] });
    expect(team.status).toBe(200);
    expect(team.body.data.emails).toEqual(['founder@delphic.test', 'accounts@delphic.test']);
    expect((await authed(request(app).put('/api/v1/orgs/current/email-cc'), ctx.adminToken).send({ emails: ['not-an-address'] })).status).toBe(422);
    expect((await authed(request(app).put('/api/v1/orgs/current/email-cc'), ctx.empToken).send({ emails: [] })).status).toBe(403);

    expect((await post({ to: ['meera@miicare.test'], mark_sent: false })).status).toBe(200);
    const row = await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email' } });
    expect(row.cc_email.split(', ').sort()).toEqual(['accounts@delphic.test', ctx.adminUser.email, 'founder@delphic.test'].sort());
    // a team member who is also a recipient is not copied twice
    await prisma.emailOutbox.deleteMany({});
    await post({ to: ['meera@miicare.test', 'accounts@delphic.test'], mark_sent: false });
    expect((await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email' } })).cc_email.split(', ')).not.toContain('accounts@delphic.test');
    // a mail to our own staff does not get the team list
    await outbox.enqueue(prisma, { orgId: ctx.org.id, kind: 'leave_applied', to: { email: 'hr@delphic.test' }, subject: 'Leave', text: 'x' });
    expect((await prisma.emailOutbox.findFirst({ where: { kind: 'leave_applied' } })).cc_email).toBeNull();
  });

  test('the preview keeps our side in CC: the sender and the customer account owner', async () => {
    const d = (await get()).body.data;
    expect(d.cc_suggestions).toEqual([{ email: ctx.adminUser.email, name: 'Finance Admin', role: 'You' }]); // the admin owns the account too: listed once
  });

  test('a payment reminder is only for a sent, unpaid invoice; it states what is pending, attaches the PDF and is logged as a follow-up', async () => {
    const remind = (body) => authed(request(app).post(`/api/v1/billing/invoices/${invoice.id}/email`), ctx.adminToken).send({ mode: 'reminder', ...body });
    expect((await authed(request(app).get(`/api/v1/billing/invoices/${invoice.id}/email?mode=reminder`), ctx.adminToken)).status).toBe(409); // still a draft
    expect((await remind({ to: ['meera@miicare.test'] })).status).toBe(409);
    await authed(request(app).post(`/api/v1/billing/invoices/${invoice.id}/status`), ctx.adminToken).send({ status: 'sent' });
    await prisma.clientInvoice.update({ where: { id: invoice.id }, data: { due_date: new Date('2026-09-15'), next_followup_date: new Date('2026-12-20') } });
    const pre = (await authed(request(app).get(`/api/v1/billing/invoices/${invoice.id}/email?mode=reminder`), ctx.adminToken)).body.data;
    expect(pre.mode).toBe('reminder');
    expect(pre.subject.startsWith('Payment reminder: Invoice MII/2026/08 - INR ')).toBe(true);
    expect(pre.subject.endsWith(' pending')).toBe(true);
    expect(pre.body_text).toContain('is still unpaid');
    expect(pre.body_text).toContain('Due date: 2026-09-15 (');
    expect(pre.body_text).toContain(' days overdue)');
    expect(pre.mark_sent_offered).toBe(false);
    const res = await remind({ to: ['meera@miicare.test', 'raj@miicare.test'], cc: ['ca@outside.test'] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ queued: 1, followup_logged: true });
    const row = await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_reminder' } });
    expect(row).toMatchObject({ to_email: 'meera@miicare.test, raj@miicare.test', cc_email: `ca@outside.test, ${ctx.adminUser.email}`, attachment_name: 'MII-2026-08.pdf' }); // the sender is always in CC
    const fu = await prisma.invoiceFollowup.findFirst({ where: { invoice_id: invoice.id } });
    expect(fu.note).toBe(`Payment reminder emailed to meera@miicare.test, raj@miicare.test (cc ca@outside.test, ${ctx.adminUser.email})`);
    // the next follow-up date is kept unless a new one is chosen
    expect((await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).next_followup_date.toISOString().slice(0, 10)).toBe('2026-12-20');
    await remind({ to: ['meera@miicare.test'], next_followup_date: '2026-12-27' });
    expect((await prisma.clientInvoice.findUnique({ where: { id: invoice.id } })).next_followup_date.toISOString().slice(0, 10)).toBe('2026-12-27');
    const history = (await get()).body.data.history;
    expect(history.map((h) => h.kind)).toEqual(['reminder', 'reminder']);
    // a fully paid invoice gets no reminder
    await prisma.clientInvoice.update({ where: { id: invoice.id }, data: { status: 'paid' } });
    expect((await remind({ to: ['meera@miicare.test'] })).status).toBe(409);
  });

  test('the default invoice email list of a customer: offered ticked, optional, and saved from the send screen', async () => {
    // no default saved: nothing is preselected by the server (the screen ticks the main contact)
    let d = (await get()).body.data;
    expect(d.default_to).toEqual([]);
    expect(d.can_save_default).toBe(true);

    // a default list saved on the account (it may hold an address that is not a saved contact)
    const saved = await authed(request(app).patch(`/api/v1/accounts/${ctx.customer.id}`), ctx.adminToken).send({ invoice_email_defaults: [{ email: 'Raj@Miicare.test', name: 'Raj CFO' }, { email: 'accounts@miicare.test', name: '' }] });
    expect(saved.status).toBe(200);
    expect(saved.body.data.invoice_email_defaults).toEqual([{ email: 'raj@miicare.test', name: 'Raj CFO' }, { email: 'accounts@miicare.test', name: null }]);
    d = (await get()).body.data;
    expect(d.default_to).toEqual(['raj@miicare.test', 'accounts@miicare.test']);
    expect(d.contacts.map((c) => c.email)).toEqual(['meera@miicare.test', 'raj@miicare.test', 'accounts@miicare.test']);
    expect(d.contacts.find((c) => c.email === 'accounts@miicare.test').role).toBe('Default list');

    // the default is only a starting choice: a send to someone else works and leaves the list as it was
    expect((await post({ to: ['meera@miicare.test'], mark_sent: false })).status).toBe(200);
    expect((await prisma.account.findUnique({ where: { id: ctx.customer.id } })).invoice_email_defaults).toHaveLength(2);

    // "keep this list for next time" replaces the default with the To list of that email, audited
    const res = await post({ to: ['meera@miicare.test', 'raj@miicare.test'], mark_sent: false, save_default: true });
    expect(res.status).toBe(200);
    expect(res.body.data.default_saved).toBe(true);
    expect((await prisma.account.findUnique({ where: { id: ctx.customer.id } })).invoice_email_defaults).toEqual([{ email: 'meera@miicare.test', name: 'Meera Accounts' }, { email: 'raj@miicare.test', name: 'Raj CFO' }]);
    expect(await prisma.auditLog.count({ where: { action: 'account_invoice_email_defaults', entity_id: ctx.customer.id } })).toBe(1);
    // an empty list clears the default; duplicates and bad addresses are refused
    expect((await authed(request(app).patch(`/api/v1/accounts/${ctx.customer.id}`), ctx.adminToken).send({ invoice_email_defaults: [] })).body.data.invoice_email_defaults).toEqual([]);
    expect((await authed(request(app).patch(`/api/v1/accounts/${ctx.customer.id}`), ctx.adminToken).send({ invoice_email_defaults: [{ email: 'a@x.test' }, { email: 'A@x.test' }] })).status).toBe(422);
    expect((await authed(request(app).patch(`/api/v1/accounts/${ctx.customer.id}`), ctx.adminToken).send({ invoice_email_defaults: [{ email: 'nope' }] })).status).toBe(422);
  });

  test('bad recipients, a cancelled invoice and a person without finance access are all refused; nothing is queued', async () => {
    expect((await post({ to: ['nobody'] })).status).toBe(422);
    expect((await post({ to: [] })).status).toBe(422);
    expect((await post({ to: ['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test', 'e@x.test', 'f@x.test', 'g@x.test'] })).status).toBe(422);
    expect((await get(ctx.empToken)).status).toBe(403);
    expect((await post({ to: ['meera@miicare.test'] }, ctx.empToken)).status).toBe(403);
    expect((await authed(request(app).get('/api/v1/billing/invoices/00000000-0000-4000-8000-000000000000/email'), ctx.adminToken)).status).toBe(404);
    await prisma.clientInvoice.update({ where: { id: invoice.id }, data: { cancelled_at: new Date(), cancel_reason: 'wrong customer' } });
    expect((await post({ to: ['meera@miicare.test'] })).status).toBe(409);
    expect(await prisma.emailOutbox.count({ where: { kind: 'invoice_email' } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'invoice_emailed' } })).toBe(0);
  });
});

describe('Several invoices in one email', () => {
  const many = (ids, token = ctx.adminToken) => authed(request(app).get(`/api/v1/billing/invoices-email?ids=${ids.join(',')}`), token);
  const sendMany = (body, token = ctx.adminToken) => authed(request(app).post('/api/v1/billing/invoices-email'), token).send(body);

  async function secondInvoice() {
    const copy = await prisma.clientInvoice.findUnique({ where: { id: invoice.id } });
    const { id, created_at, updated_at, ...rest } = copy;
    return prisma.clientInvoice.create({ data: { ...rest, period_month: 7, invoice_number: 'MII/2026/07', line_items: rest.line_items ?? undefined } });
  }

  test('one mail lists them all and carries a PDF for each, or one combined PDF; every invoice records it', async () => {
    const second = await secondInvoice();
    const ids = [invoice.id, second.id];
    const preview = (await many(ids)).body.data;
    expect(preview.invoices.map((i) => i.pdf_name)).toEqual(['MII-2026-08.pdf', 'MII-2026-07.pdf']);
    expect(preview.subject).toBe('Invoices MII/2026/08, MII/2026/07 from Delphic');
    expect(preview.body_text).toContain('Please find attached 2 invoices.');
    expect(preview.body_text).toContain('Total: INR 1,00,000.00');
    expect(preview.bytes.separate).toBeGreaterThan(0);
    expect(preview.bytes.single).toBeLessThan(preview.max_bytes);

    const res = await sendMany({ ids, to: ['meera@miicare.test'] });
    expect(res.status).toBe(200);
    const [row] = await prisma.emailOutbox.findMany({ where: { kind: 'invoice_email' } });
    expect(row.attachments.map((a) => a.name)).toEqual(['MII-2026-08.pdf', 'MII-2026-07.pdf']);
    const mails = [];
    await outbox.processQueue({ transport: { sendMail: async (m) => mails.push(m) } });
    expect(mails).toHaveLength(1);
    expect(mails[0].attachments).toHaveLength(2);
    expect(mails[0].attachments.every((a) => a.content.slice(0, 4).toString() === '%PDF')).toBe(true);
    expect((await prisma.clientInvoice.findMany({ where: { id: { in: ids } } })).map((i) => i.status)).toEqual(['sent', 'sent']);
    for (const id of ids) expect((await authed(request(app).get(`/api/v1/billing/invoices/${id}/email`), ctx.adminToken)).body.data.history).toHaveLength(1);

    expect((await sendMany({ ids, to: ['meera@miicare.test'], format: 'single' })).status).toBe(200);
    const single = await prisma.emailOutbox.findFirst({ where: { kind: 'invoice_email', status: 'queued' } });
    expect(single.attachments.map((a) => a.name)).toEqual(['invoices.pdf']);
  });

  test('another customer\'s invoice can never go in the same mail, and only finance may send', async () => {
    const other = await prisma.account.create({ data: { type: 'client', name: 'Someone Else', stage: 'active', owner_id: ctx.adminUser.id, org_id: ctx.org.id, industry: 'IT' } });
    const foreign = await secondInvoice();
    await prisma.clientInvoice.update({ where: { id: foreign.id }, data: { client_account_id: other.id } });
    const ids = [invoice.id, foreign.id];
    expect((await many(ids)).status).toBe(422);
    expect((await sendMany({ ids, to: ['meera@miicare.test'] })).status).toBe(422);
    expect((await sendMany({ ids: [invoice.id], to: ['meera@miicare.test'] }, ctx.empToken)).status).toBe(403);
    expect(await prisma.emailOutbox.count({ where: { kind: 'invoice_email' } })).toBe(0);
  });
});
