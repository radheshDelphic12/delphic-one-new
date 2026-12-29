const prisma = require('../../config/db');
const exchangeRates = require('../billing/exchangeRates.service');
const challanWallet = require('./challanWallet');
const taxOptions = require('./taxOptions');

// Group Dashboard > GST & TDS (docs/features/GROUP-TAX-TRACKING.md). Reads the invoices that already exist (Delphic's client invoices with their
// contract charge lines, and the Book Keeping invoice generator) and tells, per invoice and per period: base amount, GST, TDS, what is payable and
// what is paid. On top of that three small registers: TDS refunds received, GST paid to the government, TDS deposited for vendors.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** A contract charge line is GST when its label says so (IGST / CGST / SGST included), TDS when it says TDS; anything else is "other". */
function chargeKind(line) {
  if (line.tax_kind === 'gst' || line.tax_kind === 'tds') return line.tax_kind;
  const label = String(line.label || '');
  if (/gst/i.test(label)) return 'gst';
  if (/tds/i.test(label)) return 'tds';
  return 'other';
}

/** Financial year (April-March) of a date: { label: 'FY 2026-27', start: 2026 }. */
function fyOf(date) {
  const d = new Date(date);
  const m = d.getUTCMonth() + 1;
  const y = d.getUTCFullYear();
  const start = m >= 4 ? y : y - 1;
  return { label: `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`, start };
}

/** Indian GST quarter of a month: Apr-Jun = Q1 ... Jan-Mar = Q4 of the financial year. */
function quarterOf(year, month) {
  const fyStart = month >= 4 ? year : year - 1;
  const q = Math.floor(((month + 8) % 12) / 3) + 1;
  const first = [4, 7, 10, 1][q - 1];
  const last = [6, 9, 12, 3][q - 1];
  return { key: `${fyStart}-Q${q}`, label: `Q${q} FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')} (${MONTH_NAMES[first - 1]}-${MONTH_NAMES[last - 1]})`, order: fyStart * 10 + q, lastMonth: last, fyStart };
}

function monthRange(from, to) {
  const parse = (s) => (/^\d{4}-\d{2}$/.test(s || '') ? { y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)) } : null);
  const a = parse(from);
  const b = parse(to);
  return {
    start: a ? new Date(Date.UTC(a.y, a.m - 1, 1)) : null,
    end: b ? new Date(Date.UTC(b.y, b.m, 0, 23, 59, 59, 999)) : null,
  };
}

async function orgIdsOf(groupIds, orgId) {
  const orgs = await prisma.org.findMany({ where: { org_group_id: { in: groupIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const chosen = Array.isArray(orgId) ? (orgId.length ? new Set(orgId) : null) : orgId ? new Set([orgId]) : null; // one company, a list of companies, or all
  const wanted = chosen ? orgs.filter((o) => chosen.has(o.id)) : orgs;
  return { all: orgs, ids: wanted.map((o) => o.id) };
}

/** Prisma filter for a record that belongs to one company (or to the whole group when org_id is empty): `orgId` may be one id or a list. */
function orgOrGroup(orgId) {
  const list = Array.isArray(orgId) ? orgId : orgId ? [orgId] : [];
  return list.length ? { OR: [{ org_id: { in: list } }, { org_id: null }] } : {};
}

// ---- invoices ---------------------------------------------------------------------------------------------------------

function splitCharges(lines) {
  const out = { gst: 0, tds: 0, other: 0, lines: [] };
  for (const l of lines || []) {
    const kind = chargeKind(l);
    const amount = num(l.amount); // signed: negative = deducted
    if (kind === 'tds') out.tds += Math.abs(amount);
    else out[kind] += amount;
    out.lines.push({ label: l.label, kind, amount: round2(amount) });
  }
  out.gst = round2(out.gst);
  out.tds = round2(out.tds);
  out.other = round2(out.other);
  return out;
}

/**
 * The figures of one invoice. A single-project invoice keeps its charges in `details`; a combined (consolidated) invoice keeps
 * them in each contract of `items`, and its own `details` carries only the net total - so the contracts are added up here.
 * Order of the money: base amount - adjustment = base after adjustment; GST and TDS are worked out on that; payable = base + GST - TDS.
 */
function invoiceFigures(items, fallbackAmount) {
  const parts = Array.isArray(items.items) && items.items.length ? items.items : [items];
  let gross = 0; let adjustment = 0; let base = 0; let total = 0; let gst = 0; let tds = 0; let other = 0;
  const lines = [];
  for (const part of parts) {
    const d = part.details || {};
    const split = splitCharges(d.charges);
    const partBase = num(d.subtotal ?? d.amount ?? (parts.length === 1 ? fallbackAmount : 0));
    const adj = num(d.adjustment_amount);
    base += partBase;
    adjustment += adj;
    gross += d.base_amount != null ? num(d.base_amount) : partBase - adj;
    total += num(d.total_amount ?? (partBase + split.gst + split.other - split.tds));
    gst += split.gst; tds += split.tds; other += split.other;
    for (const l of split.lines) lines.push(parts.length > 1 && part.project?.name ? { ...l, label: `${l.label} (${part.project.name})` } : l);
  }
  return { gross: round2(gross), adjustment: round2(adjustment), base: round2(base), total: round2(total), gst: round2(gst), tds: round2(tds), other: round2(other), lines, contracts: parts.length > 1 ? parts.length : 0 };
}

function taxMode(gst, tds) {
  if (gst > 0 && tds > 0) return 'gst_tds';
  if (gst > 0) return 'gst';
  if (tds > 0) return 'tds';
  return 'none';
}

// The invoices whose BILLING month (the period the invoice is for) falls in the range, whatever day they were generated on. `start` / `end` are the month edges.
function billingMonthWhere(start, end) {
  if (!start && !end) return {};
  const firstYear = start ? start.getUTCFullYear() : end.getUTCFullYear() - 30;
  const lastYear = end ? end.getUTCFullYear() : start.getUTCFullYear() + 30;
  const parts = [];
  for (let y = firstYear; y <= lastYear; y += 1) {
    const lo = start && y === start.getUTCFullYear() ? start.getUTCMonth() + 1 : 1;
    const hi = end && y === end.getUTCFullYear() ? end.getUTCMonth() + 1 : 12;
    parts.push({ period_year: y, period_month: { gte: lo, lte: hi } });
  }
  return { OR: parts };
}

/** Every invoice of the chosen companies, with its tax split. `basis` 'billing' picks them by billing month instead of invoice date. */
async function loadInvoices(groupIds, { orgId, from, to, currency, allTimeUntilEnd = false, basis = 'invoice' } = {}) {
  const { ids: orgIds, all } = await orgIdsOf(groupIds, orgId);
  const orgName = new Map(all.map((o) => [o.id, o.name]));
  const { start, end } = monthRange(from, to);
  const range = () => ({ ...(start && !allTimeUntilEnd ? { gte: start } : {}), ...(end ? { lte: end } : {}) });
  const dated = (field, fallback) => (start || end ? { OR: [{ [field]: range() }, { [field]: null, [fallback]: range() }] } : {});

  const clientRows = await prisma.clientInvoice.findMany({
    where: { org_id: { in: orgIds }, deleted_at: null, status: { in: ['sent', 'paid'] }, ...(currency ? { currency } : {}), ...(basis === 'billing' ? billingMonthWhere(start && !allTimeUntilEnd ? start : null, end) : dated('invoice_date', 'created_at')) },
    include: { client_account: { select: { name: true, project_name: true, project_code: true, client_name: true, client_account: { select: { name: true } } } } },
    orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }],
  });
  const payments = clientRows.length
    ? await prisma.paymentRecord.findMany({ where: { kind: 'client_invoice', reference_id: { in: clientRows.map((r) => r.id) }, deleted_at: null }, select: { reference_id: true, amount: true } })
    : [];
  const paidBy = new Map();
  for (const p of payments) paidBy.set(p.reference_id, round2((paidBy.get(p.reference_id) || 0) + num(p.amount)));
  // Issued credit notes written against an invoice reduce what the client still owes on it.
  const credits = clientRows.length
    ? await prisma.creditNote.groupBy({ by: ['invoice_id'], where: { invoice_kind: 'client_invoice', status: 'issued', invoice_id: { in: clientRows.map((r) => r.id) } }, _sum: { amount: true } })
    : [];
  const creditedBy = new Map(credits.map((c) => [c.invoice_id, round2(num(c._sum.amount))]));

  const rows = clientRows.map((r) => {
    const items = r.line_items && !Array.isArray(r.line_items) ? r.line_items : {};
    const fig = invoiceFigures(items, num(r.amount));
    const split = { gst: fig.gst, tds: fig.tds, other: fig.other, lines: fig.lines };
    const base = fig.base;
    const total = fig.total;
    const date = r.invoice_date || r.created_at;
    const recorded = paidBy.get(r.id) || 0;
    const paid = round2(Math.min(total, r.status === 'paid' && recorded === 0 ? total : recorded));
    const project = items.project?.name || r.client_account?.project_name || r.client_account?.name || null;
    return {
      key: `client_invoice:${r.id}`,
      kind: 'client_invoice',
      id: r.id,
      org_id: r.org_id,
      company: orgName.get(r.org_id) || '',
      number: r.invoice_number || null,
      client: r.client_account?.client_account?.name || items.project?.client_name || r.client_account?.client_name || r.client_account?.name || null,
      project,
      invoice_date: ymd(date),
      fy: fyOf(date).label,
      period_year: basis === 'billing' && r.period_year ? r.period_year : new Date(date).getUTCFullYear(),
      period_month: basis === 'billing' && r.period_month ? r.period_month : new Date(date).getUTCMonth() + 1,
      // The billing month of the invoice itself (what Finance > Invoices shows as its Period); it can differ from the invoice date.
      billing_month: r.period_month || null,
      billing_year: r.period_year || null,
      currency: r.currency,
      status: r.status,
      gross_base: fig.gross,
      adjustment: fig.adjustment,
      contracts: fig.contracts,
      base: round2(base),
      gst: split.gst,
      tds: split.tds,
      other: split.other,
      total: round2(total),
      paid,
      credited: creditedBy.get(r.id) || 0,
      // an invoice marked paid is closed (older ones were settled on the amount before GST / TDS); credit notes reduce the balance
      pending: r.status === 'paid' ? 0 : round2(Math.max(total - paid - (creditedBy.get(r.id) || 0), 0)),
      tax_mode: taxMode(split.gst, split.tds),
      lines: split.lines,
    };
  });

  // The Book Keeping invoice generator: GST lines and the TDS the buyer deducts.
  const gRange = (start || end) ? { invoice_date: { ...(start && !allTimeUntilEnd ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {};
  const groupRows = await prisma.groupInvoice.findMany({
    where: { org_group_id: { in: groupIds }, status: 'issued', ...(currency ? { currency } : {}), ...gRange, ...(Array.isArray(orgId) ? (orgId.length ? { OR: [{ workspace_id: { in: orgId } }, { workspace_id: null, legal_entity: { workspace_id: { in: orgId } } }] } : {}) : orgId ? { OR: [{ workspace_id: orgId }, { workspace_id: null, legal_entity: { workspace_id: orgId } }] } : {}) },
    include: { payments: { where: { deleted_at: null }, select: { amount: true } }, legal_entity: { select: { name: true, workspace_id: true } } },
    orderBy: { invoice_date: 'desc' },
  });
  for (const g of groupRows) {
    const gst = round2(num(g.cgst) + num(g.sgst) + num(g.igst));
    const tds = round2(num(g.tds_amount));
    const total = round2(num(g.total) - tds); // payable: amount + GST - TDS
    const paid = round2(Math.min(total, g.payments.reduce((s, p) => s + num(p.amount), 0)));
    const d = new Date(g.invoice_date);
    rows.push({
      key: `group_invoice:${g.id}`,
      kind: 'group_invoice',
      id: g.id,
      // the company the invoice is tagged with ("For company"), else the company the legal entity belongs to
      org_id: g.workspace_id || g.legal_entity?.workspace_id || null,
      // named like the company's own invoices (one name per company), else the legal entity's name
      company: orgName.get(g.workspace_id) || orgName.get(g.legal_entity?.workspace_id) || g.legal_entity?.name || '',
      number: g.number,
      client: g.buyer_name,
      project: null,
      invoice_date: ymd(g.invoice_date),
      fy: fyOf(d).label,
      period_year: d.getUTCFullYear(),
      period_month: d.getUTCMonth() + 1,
      currency: g.currency,
      status: paid >= total && total > 0 ? 'paid' : paid > 0 ? 'part_paid' : 'sent',
      base: round2(num(g.subtotal)),
      gst,
      tds,
      other: 0,
      total: round2(total),
      paid,
      pending: round2(Math.max(total - paid, 0)),
      tax_mode: taxMode(gst, tds),
      lines: [...(gst ? [{ label: g.type === 'gst' ? 'GST' : 'Tax', kind: 'gst', amount: gst }] : []), ...(tds ? [{ label: 'TDS', kind: 'tds', amount: -tds }] : [])],
    });
  }
  rows.sort((a, b) => String(b.invoice_date).localeCompare(String(a.invoice_date)));
  return rows;
}

function totalsByCurrency(rows) {
  const by = {};
  for (const r of rows) {
    const t = (by[r.currency] ||= { currency: r.currency, invoices: 0, base: 0, gst: 0, tds: 0, other: 0, total: 0, paid: 0, pending: 0, no_tax_invoices: 0 });
    t.invoices += 1;
    for (const k of ['base', 'gst', 'tds', 'other', 'total', 'paid', 'pending']) t[k] = round2(t[k] + r[k]);
    if (r.tax_mode === 'none') t.no_tax_invoices += 1;
  }
  return Object.values(by).sort((a, b) => (a.currency === 'INR' ? -1 : b.currency === 'INR' ? 1 : a.currency.localeCompare(b.currency)));
}

async function invoices(groupIds, q) {
  const [loaded, marks, tracking, skips] = await Promise.all([loadInvoices(groupIds, q), challanMarks(groupIds), taxOptions.getTracking(groupIds), taxOptions.skipsOf(groupIds, 'gst')]);
  // only rupee GST is paid by a challan; a month the group does not track is neither "in" nor "not in" a challan (gst_skipped)
  const rows = loaded.map((r) => {
    if (r.currency !== 'INR' || !(r.gst > 0)) return r;
    if (!taxOptions.tracked(tracking.gst, r.period_year, r.period_month)) return { ...r, gst_skipped: true };
    return skips.has(r.key) ? { ...r, gst_skipped: 'invoice' } : { ...r, gst_challan: marks.gst.get(r.key) || null };
  });
  return { rows, totals: totalsByCurrency(rows) };
}

/** The record a skip is asked for, with the amount of that tax on it (INR only: only rupee tax is paid by a challan). null when it is not in the group. */
async function skipTarget(groupIds, tax, type, id) {
  if (type === 'client_invoice' || type === 'group_invoice') {
    const invoice = (await loadInvoices(groupIds, { currency: 'INR' })).find((r) => r.key === `${type}:${id}`);
    return invoice ? { amount: invoice.gst } : null;
  }
  const { ids: orgIds } = await orgIdsOf(groupIds);
  if (type === 'salary_tds') {
    const a = await prisma.salaryAdjustment.findFirst({ where: { id, org_id: { in: orgIds }, kind: 'tds' }, select: { amount: true } });
    return a ? { amount: num(a.amount) } : null;
  }
  const field = tax === 'gst' ? 'gst_amount' : 'tds_amount';
  const row = type === 'vendor_purchase'
    ? await prisma.vendorPurchase.findFirst({ where: { id, org_id: { in: orgIds } }, select: { [field]: true, currency: true } })
    : await prisma.projectVendorInvoice.findFirst({ where: { id, org_id: { in: orgIds } }, select: { [field]: true, currency: true } });
  return row ? { amount: row.currency === 'INR' ? num(row[field]) : 0 } : null;
}

/** Skip one record (sales or vendor GST, salary or vendor TDS) from challan tracking, or undo it. A record a challan already pays stays where it is. */
async function setSkip(groupIds, user, body) {
  const tax = body.tax || 'gst';
  if (body.on) {
    const target = await skipTarget(groupIds, tax, body.source_type, body.source_id);
    if (!target) return { error: 'invoice_not_found' };
    if (!(target.amount > 0)) return { error: tax === 'gst' ? 'no_gst' : 'no_tds' };
    if ((await challanMarks(groupIds))[tax].has(`${body.source_type}:${body.source_id}`)) return { error: 'skip_in_challan' };
  }
  await taxOptions.setSkip(groupIds, user.id, { ...body, tax });
  await audit(user, body.on ? `${tax}_skip` : `${tax}_unskip`, body.source_id, body.on ? `${tax.toUpperCase()} skipped from challan tracking` : `${tax.toUpperCase()} tracked in challans again`, { source_type: body.source_type });
  return { ...body, tax };
}

async function options(groupIds) {
  const { all } = await orgIdsOf(groupIds);
  const used = await prisma.clientInvoice.findMany({ where: { org_id: { in: all.map((o) => o.id) }, deleted_at: null }, distinct: ['currency'], select: { currency: true } });
  return { companies: all.map((o) => ({ id: o.id, name: o.name })), currencies: [...new Set(['INR', ...used.map((u) => u.currency)])] };
}

// ---- TDS receivable ----------------------------------------------------------------------------------------------------

async function tdsReceivable(groupIds, q) {
  const [rows, receipts, marks] = await Promise.all([
    loadInvoices(groupIds, q),
    prisma.tdsReceipt.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null }, orderBy: { received_on: 'asc' } }),
    prisma.tdsPortalMark.findMany({ where: { org_group_id: { in: groupIds } } }),
  ]);
  const markBy = new Map(marks.map((m) => [`${m.invoice_kind}:${m.invoice_id}`, ymd(m.checked_on)]));
  const receivedBy = new Map();
  const receiptsBy = new Map();
  for (const r of receipts) {
    const k = `${r.invoice_kind}:${r.invoice_id}`;
    receivedBy.set(k, round2((receivedBy.get(k) || 0) + num(r.amount)));
    if (!receiptsBy.has(k)) receiptsBy.set(k, []);
    receiptsBy.get(k).push({ id: r.id, amount: num(r.amount), received_on: ymd(r.received_on), reference: r.reference, note: r.note, portal_reflected: r.portal_reflected, portal_checked_on: r.portal_checked_on ? ymd(r.portal_checked_on) : null });
  }
  const items = rows.filter((r) => r.tds > 0).map((r) => {
    const fraction = r.total > 0 ? Math.min(1, r.paid / r.total) : 0;
    const deducted = round2(r.tds * fraction);
    const received = receivedBy.get(r.key) || 0;
    const outstanding = round2(Math.max(deducted - received, 0));
    const status = deducted === 0 ? 'not_deducted' : received >= deducted ? 'received' : received > 0 ? 'part_received' : 'receivable';
    return {
      key: r.key, kind: r.kind, id: r.id, company: r.company, number: r.number, client: r.client, project: r.project, invoice_date: r.invoice_date, fy: r.fy, currency: r.currency,
      base: r.base, total: r.total, paid: r.paid, tds_expected: r.tds, tds_deducted: deducted, tds_yet_to_deduct: round2(r.tds - deducted), received, outstanding, status,
      receipts: receiptsBy.get(r.key) || [],
      refunds_not_on_portal: (receiptsBy.get(r.key) || []).filter((x) => !x.portal_reflected).length,
      // ticked by hand on the invoice once its TDS refund shows on the portal (with or without a refund entry here)
      on_portal: markBy.has(r.key) || ((receiptsBy.get(r.key) || []).length > 0 && receiptsBy.get(r.key).every((x) => x.portal_reflected)),
      on_portal_checked_on: markBy.get(r.key) || null,
    };
  });
  const by = {};
  for (const i of items) {
    const t = (by[i.currency] ||= { currency: i.currency, invoices: 0, expected: 0, deducted: 0, yet_to_deduct: 0, received: 0, outstanding: 0 });
    t.invoices += 1;
    t.expected = round2(t.expected + i.tds_expected);
    t.deducted = round2(t.deducted + i.tds_deducted);
    t.yet_to_deduct = round2(t.yet_to_deduct + i.tds_yet_to_deduct);
    t.received = round2(t.received + i.received);
    t.outstanding = round2(t.outstanding + i.outstanding);
  }
  const fy = {};
  for (const i of items) {
    const t = (fy[`${i.fy}|${i.currency}`] ||= { fy: i.fy, currency: i.currency, deducted: 0, received: 0, outstanding: 0 });
    t.deducted = round2(t.deducted + i.tds_deducted);
    t.received = round2(t.received + i.received);
    t.outstanding = round2(t.outstanding + i.outstanding);
  }
  return { items, totals: Object.values(by), by_fy: Object.values(fy).sort((a, b) => b.fy.localeCompare(a.fy)) };
}

async function addTdsReceipt(groupIds, user, body) {
  const rows = await loadInvoices(groupIds, { allTimeUntilEnd: true });
  const inv = rows.find((r) => r.key === `${body.invoice_kind}:${body.invoice_id}`);
  if (!inv) return { error: 'invoice_not_found' };
  if (!(inv.tds > 0)) return { error: 'no_tds' };
  const existing = await prisma.tdsReceipt.aggregate({ where: { invoice_kind: body.invoice_kind, invoice_id: body.invoice_id, deleted_at: null }, _sum: { amount: true } });
  const received = num(existing._sum.amount);
  if (received + body.amount > inv.tds + 0.005) return { error: 'over_tds', tds: inv.tds, received };
  const row = await prisma.tdsReceipt.create({
    data: { org_group_id: groupIds[0], org_id: inv.org_id, invoice_kind: body.invoice_kind, invoice_id: body.invoice_id, amount: body.amount, currency: inv.currency, received_on: new Date(body.received_on), reference: body.reference || null, note: body.note || null, portal_reflected: Boolean(body.portal_reflected), portal_checked_on: body.portal_reflected ? new Date(new Date().toISOString().slice(0, 10)) : null, created_by: user.id },
  });
  await audit(user, 'tds_receipt_add', row.id, `TDS refund ${body.amount} ${inv.currency} on ${inv.number || inv.id}`, { invoice: inv.key, amount: body.amount });
  return { receipt: row };
}

/** Tick (or untick), on the invoice itself, that its TDS refund shows on the portal; its refund entries are ticked with it. */
async function setTdsInvoicePortal(groupIds, user, { invoice_kind: kind, invoice_id: id, reflected }) {
  const inv = (await loadInvoices(groupIds, { allTimeUntilEnd: true })).find((r) => r.key === `${kind}:${id}`);
  if (!inv) return { error: 'invoice_not_found' };
  if (!(inv.tds > 0)) return { error: 'no_tds' };
  const today = new Date(new Date().toISOString().slice(0, 10));
  const key = { org_group_id_invoice_kind_invoice_id: { org_group_id: groupIds[0], invoice_kind: kind, invoice_id: id } };
  if (reflected) await prisma.tdsPortalMark.upsert({ where: key, update: {}, create: { org_group_id: groupIds[0], invoice_kind: kind, invoice_id: id, checked_on: today, checked_by: user.id } });
  else await prisma.tdsPortalMark.deleteMany({ where: { org_group_id: { in: groupIds }, invoice_kind: kind, invoice_id: id } });
  await prisma.tdsReceipt.updateMany({ where: { org_group_id: { in: groupIds }, invoice_kind: kind, invoice_id: id, deleted_at: null }, data: { portal_reflected: reflected, portal_checked_on: reflected ? today : null } });
  await audit(user, 'tds_invoice_portal', id, `${inv.number || id}: TDS refund ${reflected ? 'shows' : 'does not show'} on the portal`, { invoice: inv.key, portal_reflected: reflected });
  return { on_portal: reflected };
}

/** Tick (or untick) that a TDS refund shows on the income tax portal. */
async function setTdsReceiptPortal(groupIds, user, id, reflected) {
  const row = await prisma.tdsReceipt.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null } });
  if (!row) return { error: 'not_found' };
  const updated = await prisma.tdsReceipt.update({ where: { id }, data: { portal_reflected: reflected, portal_checked_on: reflected ? new Date(new Date().toISOString().slice(0, 10)) : null } });
  await audit(user, 'tds_receipt_portal', id, reflected ? 'Marked as shown on the income tax portal' : 'Marked as not shown on the income tax portal', { amount: num(row.amount), portal_reflected: reflected });
  return { receipt: updated };
}

async function removeRecord(model, action, groupIds, user, id, reason) {
  const row = await prisma[model].findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null } });
  if (!row) return { error: 'not_found' };
  await prisma[model].update({ where: { id }, data: { deleted_at: new Date(), deleted_by: user.id, delete_reason: reason || null } });
  await audit(user, action, id, reason || 'Removed', { amount: num(row.amount) });
  return { deleted: true };
}
const removeTdsReceipt = (g, u, id, reason) => removeRecord('tdsReceipt', 'tds_receipt_remove', g, u, id, reason);

function audit(user, action, entityId, reason, snapshot) {
  return prisma.auditLog.create({ data: { actor_id: user.id, org_id: user.org_id || null, action, entity_type: 'group_tax', entity_id: entityId, reason, snapshot } });
}

// ---- challans ----------------------------------------------------------------------------------------------------------

const KIND_LABEL = {
  gst: 'GST payment',
  gst_credit: 'GST credit set off',
  tds_salary: 'TDS on salaries (employees)',
  tds_vendor: 'TDS on vendor / contractor payments',
  advance_tax: 'Advance tax / income tax',
  pf: 'PF',
  esi: 'ESI',
  pt: 'Professional tax',
  other: 'Other',
};

const mappedTotals = (list) => {
  const sum = (side) => round2((list || []).filter((m) => m.side === side).reduce((s, m) => s + num(m.amount), 0));
  const output = sum('output');
  const input = sum('input');
  const withheld = sum('withheld');
  return { output, input, withheld, net: round2(output - input + withheld) };
};

const serializeChallan = (c, orgName, walletEntries) => ({
  id: c.id,
  interest_amount: num(c.interest_amount),
  fee_amount: num(c.fee_amount),
  total_paid: challanWallet.totalPaid(c),
  mappings: Array.isArray(c.mappings) ? c.mappings : [],
  mapped: mappedTotals(c.mappings),
  wallet: walletEntries?.get(c.id)
    ? { id: walletEntries.get(c.id).wallet_id, name: walletEntries.get(c.id).wallet.name, mode: walletEntries.get(c.id).mode }
    : null,
  kind: c.kind,
  kind_label: KIND_LABEL[c.kind] || c.kind,
  org_id: c.org_id,
  company: c.org_id ? orgName.get(c.org_id) || '' : 'All companies',
  challan_number: c.challan_number,
  bsr_code: c.bsr_code,
  bank: c.bank,
  period_month: c.period_month,
  period_year: c.period_year,
  period: c.covers_months === 3 ? `Quarter ending ${MONTH_NAMES[c.period_month - 1]} ${c.period_year}` : `${MONTH_NAMES[c.period_month - 1]} ${c.period_year}`,
  covers_months: c.covers_months,
  amount: num(c.amount),
  paid_on: ymd(c.paid_on),
  parties: Array.isArray(c.parties) ? c.parties : [],
  note: c.note,
  has_file: Boolean(c.file_path),
  file_name: c.file_name,
  fy: fyOf(c.paid_on).label,
});

/** Who a challan can cover: the employees of the group's companies and the vendors. */
async function parties(groupIds, { orgId } = {}) {
  const { ids: orgIds, all } = await orgIdsOf(groupIds, orgId);
  const orgName = new Map(all.map((o) => [o.id, o.name]));
  const [members, vendors] = await Promise.all([
    prisma.orgMembership.findMany({ where: { org_id: { in: orgIds }, worker_type: { not: 'contractor' } }, select: { id: true, org_id: true, employee_code: true, person: { select: { name: true } } } }),
    prisma.account.findMany({ where: { org_id: { in: orgIds }, type: 'vendor', deleted_at: null }, select: { id: true, org_id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  members.sort((a, b) => String(a.person?.name || '').localeCompare(String(b.person?.name || '')));
  return {
    employees: members.map((m) => ({ id: m.id, label: m.person?.name || 'Unknown', hint: [m.employee_code, orgName.get(m.org_id)].filter(Boolean).join(' · ') })),
    vendors: vendors.map((v) => ({ id: v.id, label: v.name, hint: orgName.get(v.org_id) || '' })),
  };
}

async function challans(groupIds, { orgId, from, to, kind } = {}) {
  const { all } = await orgIdsOf(groupIds);
  const orgName = new Map(all.map((o) => [o.id, o.name]));
  const { start, end } = monthRange(from, to);
  const rows = await prisma.taxChallan.findMany({
    where: { org_group_id: { in: groupIds }, deleted_at: null, ...(kind ? { kind } : {}), ...orgOrGroup(orgId), ...((start || end) ? { paid_on: { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } } : {}) },
    orderBy: [{ paid_on: 'desc' }, { created_at: 'desc' }],
  });
  const entries = await challanWallet.entriesOf(rows.map((c) => c.id));
  const items = rows.map((c) => serializeChallan(c, orgName, entries));
  const by = {};
  for (const c of items) {
    const t = (by[c.kind] ||= { kind: c.kind, label: c.kind_label, challans: 0, amount: 0, interest: 0, fee: 0 });
    t.challans += 1;
    t.amount = round2(t.amount + c.amount);
    t.interest = round2(t.interest + c.interest_amount);
    t.fee = round2(t.fee + c.fee_amount);
  }
  return { items, totals: Object.values(by), kinds: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) };
}

/** `parties` must be employees / vendors of the group; labels are taken from the register, never trusted from the form. */
async function cleanParties(groupIds, list) {
  if (!list?.length) return { parties: [] };
  const p = await parties(groupIds);
  const emp = new Map(p.employees.map((e) => [e.id, e]));
  const ven = new Map(p.vendors.map((v) => [v.id, v]));
  const out = [];
  for (const x of list) {
    const found = x.kind === 'employee' ? emp.get(x.id) : ven.get(x.id);
    if (!found) return { error: 'party_not_found' };
    out.push({ kind: x.kind, id: x.id, label: found.label, ...(x.amount ? { amount: round2(x.amount) } : {}) });
  }
  return { parties: out };
}

// ---- what a challan pays (mapping) -------------------------------------------------------------------------------------
// A GST challan pays: GST on sales invoices (output) minus GST on vendor invoices (input). A vendor TDS challan pays the TDS withheld on vendor
// invoices, a salary TDS challan the TDS taken from salaries. One record is paid once: it cannot sit on two challans of the same tax.

const MAPPABLE_KINDS = ['gst', 'tds_vendor', 'tds_salary'];
const family = (kind) => (kind === 'gst' ? ['gst'] : ['tds_vendor', 'tds_salary']);
const refOf = (m) => `${m.source}:${m.id}`;

/** Everything a challan of this kind could pay (INR), whatever the month. */
async function mappable(groupIds, kind, orgId) {
  const all_ = await mappableAll(groupIds, kind, orgId);
  const tracking = await taxOptions.getTracking(groupIds);
  const t = kind === 'gst' ? tracking.gst : tracking.tds;
  const skips = await taxOptions.skipsOf(groupIds, kind === 'gst' ? 'gst' : 'tds');
  return all_.filter((r) => taxOptions.tracked(t, r.year, r.month) && !skips.has(refOf(r)));
}

async function mappableAll(groupIds, kind, orgId) {
  const { ids: orgIds, all } = await orgIdsOf(groupIds, orgId);
  const orgName = new Map(all.map((o) => [o.id, o.name]));
  if (kind === 'tds_salary') {
    const adj = await prisma.salaryAdjustment.findMany({ where: { org_id: { in: orgIds }, kind: 'tds' }, include: { org_membership: { select: { employee_code: true, person: { select: { name: true } } } } } });
    return adj.filter((a) => num(a.amount) > 0).map((a) => ({
      source: 'salary_tds', id: a.id, side: 'withheld', company: orgName.get(a.org_id) || '', number: a.org_membership?.employee_code || null, party: a.org_membership?.person?.name || '',
      date: null, year: a.period_year, month: a.period_month, amount: num(a.amount),
    }));
  }
  const field = kind === 'gst' ? 'gst_amount' : 'tds_amount';
  const where = { [field]: { gt: 0 }, currency: 'INR' };
  const vendorInvoices = await prisma.projectVendorInvoice.findMany({ where: { org_id: { in: orgIds }, ...where }, include: { vendor_account: { select: { name: true } } } });
  vendorInvoices.push(...await vendorPurchasesAsInvoices(orgIds, where));
  const out = vendorInvoices.map((r) => ({
    source: r.is_purchase ? 'vendor_purchase' : 'vendor_invoice', id: r.id, side: kind === 'gst' ? 'input' : 'withheld', company: orgName.get(r.org_id) || '', number: r.invoice_number || null,
    party: r.vendor_account?.name || '', date: ymd(r.invoice_date), ...vendorMonth(r, 'invoice'), amount: num(r[field]),
  }));
  if (kind !== 'gst') return out;
  const sales = (await loadInvoices(groupIds, { orgId, currency: 'INR' })).filter((r) => r.gst > 0);
  return [
    ...sales.map((r) => ({ source: r.kind, id: r.id, side: 'output', company: r.company, number: r.number, party: r.client || '', date: r.invoice_date, year: r.period_year, month: r.period_month, amount: r.gst })),
    ...out,
  ];
}

/** `${source}:${id}` -> the other live challan of this tax that already pays it. */
async function takenBy(groupIds, kind, exceptId) {
  const rows = await prisma.taxChallan.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null, kind: { in: family(kind) }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { challan_number: true, paid_on: true, mappings: true } });
  const map = new Map();
  for (const c of rows) for (const m of Array.isArray(c.mappings) ? c.mappings : []) map.set(refOf(m), c.challan_number || `paid on ${ymd(c.paid_on)}`);
  return map;
}

/** `${source}:${id}` -> the challan that pays it, for GST and for TDS apart (a vendor bill carries both). */
async function challanMarks(groupIds) {
  const rows = await prisma.taxChallan.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null, kind: { in: MAPPABLE_KINDS } }, select: { id: true, kind: true, challan_number: true, paid_on: true, mappings: true } });
  const gstMarks = new Map();
  const tdsMarks = new Map();
  for (const c of rows) {
    const mark = { id: c.id, number: c.challan_number || null, paid_on: ymd(c.paid_on) };
    for (const m of Array.isArray(c.mappings) ? c.mappings : []) (c.kind === 'gst' ? gstMarks : tdsMarks).set(refOf(m), mark);
  }
  return { gst: gstMarks, tds: tdsMarks };
}

/** The list to tick in the challan form: the records of the challan's month (or quarter), plus whatever this challan already pays. */
async function challanCandidates(groupIds, { kind, orgId, period_month: month, period_year: year, covers_months: covers = 1, challan_id: challanId }) {
  if (!MAPPABLE_KINDS.includes(kind)) return { items: [] };
  const last = year * 12 + month - 1;
  const own = challanId ? await prisma.taxChallan.findFirst({ where: { id: challanId, org_group_id: { in: groupIds }, deleted_at: null }, select: { mappings: true } }) : null;
  const mine = new Set((Array.isArray(own?.mappings) ? own.mappings : []).map(refOf));
  const taken = await takenBy(groupIds, kind, challanId);
  const items = (await mappable(groupIds, kind, orgId))
    .filter((r) => { const at = r.year * 12 + r.month - 1; return mine.has(refOf(r)) || (at <= last && at > last - covers); })
    .map((r) => ({ ...r, period: `${MONTH_NAMES[r.month - 1]} ${r.year}`, taken_by: taken.get(refOf(r)) || null }))
    .sort((a, b) => a.side.localeCompare(b.side) * -1 || a.party.localeCompare(b.party) || String(a.number).localeCompare(String(b.number)));
  return { items };
}

/** Amounts and labels come from the records themselves, never from the form. */
async function cleanMappings(groupIds, kind, orgId, list, challanId) {
  if (!list?.length) return { mappings: [] };
  if (!MAPPABLE_KINDS.includes(kind)) return { error: 'mapping_kind' };
  const byRef = new Map((await mappable(groupIds, kind, orgId || undefined)).map((r) => [refOf(r), r]));
  const taken = await takenBy(groupIds, kind, challanId);
  const out = new Map();
  for (const wanted of list) {
    const found = byRef.get(refOf(wanted));
    if (!found) return { error: 'mapping_not_found' };
    if (taken.has(refOf(wanted))) return { error: 'mapping_taken', number: found.number || found.party, challan: taken.get(refOf(wanted)) };
    out.set(refOf(wanted), { source: found.source, id: found.id, side: found.side, number: found.number, party: found.party, company: found.company, amount: found.amount });
  }
  return { mappings: [...out.values()] };
}

async function createChallan(groupIds, user, body, file) {
  const checked = await cleanParties(groupIds, body.parties);
  if (checked.error) return checked;
  const mapped = await cleanMappings(groupIds, body.kind, body.org_id, body.mappings);
  if (mapped.error) return mapped;
  let wallet = null;
  if (body.wallet_payment && body.kind !== 'gst_credit') {
    const allowed = await challanWallet.check(groupIds, body.wallet_payment.wallet_id);
    if (allowed.error) return allowed;
    wallet = allowed.wallet;
  }
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.taxChallan.create({
      data: {
        org_group_id: groupIds[0], org_id: body.org_id || null, kind: body.kind, challan_number: body.challan_number || null, bsr_code: body.bsr_code || null, bank: body.bank || null,
        period_month: body.period_month, period_year: body.period_year, covers_months: body.covers_months, amount: body.amount, paid_on: new Date(body.paid_on), parties: checked.parties, note: body.note || null,
        interest_amount: body.interest_amount || 0, fee_amount: body.fee_amount || 0, mappings: mapped.mappings,
        ...(file ? { file_path: file.path, file_name: file.originalname.slice(0, 150), file_mime: file.mimetype } : {}), created_by: user.id,
      },
    });
    if (wallet) await challanWallet.sync(tx, { user, challan: created, label: KIND_LABEL[created.kind], choice: body.wallet_payment, wallet });
    return created;
  });
  await audit(user, 'tax_challan_add', row.id, `${KIND_LABEL[body.kind]} ${body.amount}${body.challan_number ? ` · challan ${body.challan_number}` : ''}`, { kind: body.kind, amount: body.amount, challan_number: body.challan_number || null, parties: checked.parties.length, mapped: mapped.mappings.length, wallet: wallet?.name || null });
  return { challan: row };
}

async function updateChallan(groupIds, user, id, body, file) {
  const existing = await prisma.taxChallan.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  const data = {};
  for (const k of ['kind', 'challan_number', 'bsr_code', 'bank', 'period_month', 'period_year', 'covers_months', 'amount', 'note', 'org_id']) if (body[k] !== undefined) data[k] = body[k] === '' ? null : body[k];
  if (body.paid_on) data.paid_on = new Date(body.paid_on);
  if (body.parties !== undefined) {
    const checked = await cleanParties(groupIds, body.parties);
    if (checked.error) return checked;
    data.parties = checked.parties;
  }
  if (file) Object.assign(data, { file_path: file.path, file_name: file.originalname.slice(0, 150), file_mime: file.mimetype });
  for (const k of ['interest_amount', 'fee_amount']) if (body[k] !== undefined) data[k] = body[k];
  const kind = data.kind || existing.kind;
  const orgId = data.org_id !== undefined ? data.org_id : existing.org_id;
  if (body.mappings !== undefined || kind !== existing.kind || orgId !== existing.org_id) {
    const mapped = await cleanMappings(groupIds, kind, orgId, body.mappings ?? existing.mappings, id);
    if (mapped.error) return mapped;
    data.mappings = mapped.mappings;
  }
  let wallet = null;
  if (body.wallet_payment && kind !== 'gst_credit') {
    const allowed = await challanWallet.check(groupIds, body.wallet_payment.wallet_id);
    if (allowed.error) return allowed;
    wallet = allowed.wallet;
  }
  const entry = (await challanWallet.entriesOf([id])).get(id);
  const row = await prisma.$transaction(async (tx) => {
    const saved = await tx.taxChallan.update({ where: { id }, data });
    await challanWallet.sync(tx, { user, challan: saved, label: KIND_LABEL[saved.kind], existing: entry, choice: body.wallet_payment, wallet });
    return saved;
  });
  await audit(user, 'tax_challan_edit', id, `Challan ${row.challan_number || id} edited`, { before: { amount: num(existing.amount), challan_number: existing.challan_number }, after: { amount: num(row.amount), challan_number: row.challan_number } });
  return { challan: row };
}

// removing a challan also takes its wallet entry back; what it paid becomes free to map again
async function removeChallan(groupIds, user, id, reason) {
  const result = await removeRecord('taxChallan', 'tax_challan_remove', groupIds, user, id, reason);
  if (!result.error) await prisma.$transaction((tx) => challanWallet.unlink(tx, user.id, id));
  return result;
}

async function challanFile(groupIds, id) {
  const c = await prisma.taxChallan.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null }, select: { file_path: true, file_name: true } });
  return c?.file_path ? { path: c.file_path, name: c.file_name || 'challan' } : null;
}

// ---- GST payable -------------------------------------------------------------------------------------------------------

async function gst(groupIds, { orgId, from, to, by = 'month', basis = 'invoice' } = {}) {
  // INR invoices only; everything up to the end of the range, so the balance carries the earlier months.
  const tracking = await taxOptions.getTracking(groupIds);
  const skips = await taxOptions.skipsOf(groupIds, 'gst');
  const rows = (await loadInvoices(groupIds, { orgId, to, currency: 'INR', allTimeUntilEnd: true, basis })).filter((r) => r.gst > 0 && taxOptions.tracked(tracking.gst, r.period_year, r.period_month) && !skips.has(r.key));
  const allPayments = await prisma.taxChallan.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null, kind: { in: ['gst', 'gst_credit'] }, ...orgOrGroup(orgId) }, orderBy: { paid_on: 'asc' } });
  const payments = allPayments.filter((p) => taxOptions.tracked(tracking.gst, p.period_year, p.period_month));
  const marks = await challanMarks(groupIds);
  const bucketOf = (year, month) => (by === 'quarter' ? quarterOf(year, month) : { key: `${year}-${String(month).padStart(2, '0')}`, label: `${MONTH_NAMES[month - 1]} ${year}`, order: year * 100 + month });
  const buckets = new Map();
  const ensure = (b) => { if (!buckets.has(b.key)) buckets.set(b.key, { key: b.key, label: b.label, order: b.order, collected: 0, vendor_gst: 0, paid: 0, credits: 0, invoices: [], payments: [] }); return buckets.get(b.key); };
  for (const r of rows) {
    const b = ensure(bucketOf(r.period_year, r.period_month));
    b.collected = round2(b.collected + r.gst);
    b.invoices.push({ key: r.key, company: r.company, number: r.number, client: r.client, invoice_date: r.invoice_date, base: r.base, gst: r.gst, challan: marks.gst.get(r.key) || null });
  }
  for (const p of payments) {
    const b = ensure(bucketOf(p.period_year, p.period_month));
    const amount = num(p.amount);
    if (p.kind === 'gst_credit') b.credits = round2(b.credits + amount); else b.paid = round2(b.paid + amount);
    // the vendor GST ticked on a payment challan is already taken off the payable below (every vendor invoice's GST is), so it is shown but not counted twice
    const setOff = p.kind === 'gst' ? mappedTotals(p.mappings).input : 0;
    b.payments.push({ input_credit: setOff, interest_amount: num(p.interest_amount), fee_amount: num(p.fee_amount), id: p.id,kind: p.kind === 'gst_credit' ? 'credit' : 'payment', amount, paid_on: ymd(p.paid_on), challan_number: p.challan_number, has_file: Boolean(p.file_path), note: p.note, covers_months: p.covers_months, period_month: p.period_month, period_year: p.period_year });
  }
  const vendorGst = await vendorGstIn(groupIds, { orgId, from, to, basis });
  // GST still to pay = GST collected - GST on vendor invoices - GST challans paid. The vendor GST of every month up to the end of the range
  // counts (the balance carries the earlier months, like the invoices do); a skipped bill or an untracked month is left out.
  const vendorAll = await vendorGstIn(groupIds, { orgId, to, basis });
  for (const r of vendorAll.rows.filter((x) => !x.skipped)) {
    const b = ensure(bucketOf(r.year, r.month));
    b.vendor_gst = round2(b.vendor_gst + r.gst);
  }
  const { start } = monthRange(from, null);
  const list = [...buckets.values()].sort((a, b) => a.order - b.order);
  let running = 0;
  for (const b of list) {
    b.payable = round2(b.collected - b.vendor_gst - b.paid - b.credits);
    running = round2(running + b.payable);
    b.balance = running; // carried forward: what is still owed up to and including this period
  }
  const inRange = start ? list.filter((b) => b.order >= (by === 'quarter' ? quarterOf(start.getUTCFullYear(), start.getUTCMonth() + 1).order : start.getUTCFullYear() * 100 + start.getUTCMonth() + 1)) : list;
  const totals = inRange.reduce((t, b) => ({ collected: round2(t.collected + b.collected), vendor_gst: round2(t.vendor_gst + b.vendor_gst), paid: round2(t.paid + b.paid), credits: round2(t.credits + b.credits) }), { collected: 0, vendor_gst: 0, paid: 0, credits: 0 });
  const shownVendorGst = { ...vendorGst, rows: vendorGst.rows.map((r) => ({ ...r, challan: marks.gst.get(`${r.source}:${r.id}`) || null })) };
  return { tracking: tracking.gst, by, periods: inRange.slice().reverse(), vendor_gst: shownVendorGst, totals: { ...totals, payable_in_range: round2(totals.collected - totals.vendor_gst - totals.paid - totals.credits), balance: list.length ? list[list.length - 1].balance : 0 } };
}

/** GST charged on vendor invoices of the months shown (INR): the GST the group pays to vendors, which it can usually claim back as input credit. */
async function vendorGstIn(groupIds, { orgId, from, to, basis = 'invoice' } = {}) {
  const { ids: orgIds, all } = await orgIdsOf(groupIds, orgId);
  const orgName = new Map(all.map((o) => [o.id, o.name]));
  const { start, end } = monthRange(from, to);
  const key = (y, m) => y * 100 + m;
  const tracking = (await taxOptions.getTracking(groupIds)).gst;
  const skips = await taxOptions.skipsOf(groupIds, 'gst');
  const inv = await prisma.projectVendorInvoice.findMany({
    where: { org_id: { in: orgIds }, gst_amount: { gt: 0 }, currency: 'INR' },
    include: { vendor_account: { select: { name: true } }, account: { select: { name: true, project_name: true } } },
    orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }],
  });
  inv.push(...await vendorPurchasesAsInvoices(orgIds, { gst_amount: { gt: 0 }, currency: 'INR' }));
  const rows = inv.filter((r) => {
    const m = vendorMonth(r, basis);
    return taxOptions.tracked(tracking, m.year, m.month) && (!start || key(m.year, m.month) >= key(start.getUTCFullYear(), start.getUTCMonth() + 1)) && (!end || key(m.year, m.month) <= key(end.getUTCFullYear(), end.getUTCMonth() + 1));
  }).map((r) => ({
    id: r.id, source: r.is_purchase ? 'vendor_purchase' : 'vendor_invoice', company: orgName.get(r.org_id) || '', vendor: r.vendor_account?.name || '', project: r.is_purchase ? 'Purchase (no project)' : r.account?.project_name || r.account?.name || null, number: r.invoice_number,
    invoice_date: ymd(r.invoice_date), period: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}`, year: vendorMonth(r, basis).year, month: vendorMonth(r, basis).month, base: num(r.amount), gst: num(r.gst_amount),
    skipped: skips.has(`${r.is_purchase ? 'vendor_purchase' : 'vendor_invoice'}:${r.id}`),
  }));
  // a skipped bill stays in the list (marked) but is not counted in the total
  return { total: round2(rows.filter((r) => !r.skipped).reduce((s, r) => s + r.gst, 0)), skipped_total: round2(rows.filter((r) => r.skipped).reduce((s, r) => s + r.gst, 0)), rows };
}

// ---- TDS withheld (employees' salary TDS, vendors) and deposited ------------------------------------------------------

/** Normal vendor purchases (a vendor bill with no client project): shaped like a project vendor invoice so the GST / TDS views list them together. */
async function vendorPurchasesAsInvoices(orgIds, where) {
  const rows = await prisma.vendorPurchase.findMany({
    where: { org_id: { in: orgIds }, status: 'active', ...where },
    include: { vendor_account: { select: { name: true } } },
    orderBy: [{ bill_date: 'desc' }, { created_at: 'desc' }],
  });
  return rows.map((r) => ({ ...r, invoice_number: r.bill_number, invoice_date: r.bill_date, other_amount: 0, account: null, is_purchase: true }));
}

/** The month a vendor invoice counts in: its invoice date (when the tax is withheld / charged), or the billing month it is for. */
function vendorMonth(r, basis) {
  if ((basis === 'billing' || !r.invoice_date) && r.period_year && r.period_month) return { year: r.period_year, month: r.period_month };
  const d = new Date(r.invoice_date || r.created_at);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

async function tdsPayable(groupIds, { orgId, from, to, currency, basis = 'invoice' } = {}) {
  const { ids: orgIds } = await orgIdsOf(groupIds, orgId);
  const { start, end } = monthRange(from, to);
  const orgs = new Map((await prisma.org.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  const key = (y, m) => y * 100 + m;
  const inRange = (r) => (!start || key(r.period_year, r.period_month) >= key(start.getUTCFullYear(), start.getUTCMonth() + 1)) && (!end || key(r.period_year, r.period_month) <= key(end.getUTCFullYear(), end.getUTCMonth() + 1));

  const marks = await challanMarks(groupIds);
  const tracking = await taxOptions.getTracking(groupIds);
  const profitMarks = await taxOptions.marksOf(groupIds);
  const skips = await taxOptions.skipsOf(groupIds, 'tds');
  // vendors: the TDS set on a vendor invoice
  const invAll = await prisma.projectVendorInvoice.findMany({
    where: { org_id: { in: orgIds }, tds_amount: { gt: 0 }, ...(currency ? { currency } : {}) },
    include: { vendor_account: { select: { name: true } }, account: { select: { name: true, project_name: true, project_code: true } } },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }],
  });
  // Normal vendor purchases (no project) withhold TDS too.
  invAll.push(...await vendorPurchasesAsInvoices(orgIds, { tds_amount: { gt: 0 }, ...(currency ? { currency } : {}) }));
  // months the group does not track (skipped from a month on, or switched off) leave the payable balance altogether
  const inv = invAll.filter((r) => { const m = vendorMonth(r, basis); return taxOptions.tracked(tracking.tds, m.year, m.month); });
  const vendorRows = inv.filter((r) => { const m = vendorMonth(r, basis); return inRange({ period_year: m.year, period_month: m.month }); }).map((r) => ({
    id: r.id, company: orgs.get(r.org_id) || '', vendor: r.vendor_account?.name || '', project: r.is_purchase ? 'Purchase (no project)' : r.account?.project_name || r.account?.name || null, number: r.invoice_number,
    period: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}`, period_month: r.period_month, period_year: r.period_year, currency: r.currency,
    base: num(r.amount), gst: num(r.gst_amount), tds: num(r.tds_amount), adjustment: num(r.adjustment_amount), net_payable: round2(num(r.amount) + num(r.gst_amount) + num(r.other_amount) - num(r.tds_amount) + num(r.adjustment_amount)), invoice_date: ymd(r.invoice_date),
    ...(r.currency === 'INR' ? { challan: marks.tds.get(`${r.is_purchase ? 'vendor_purchase' : 'vendor_invoice'}:${r.id}`) || null } : {}),
    source_type: r.is_purchase ? 'vendor_purchase' : 'vendor_invoice', as_profit: profitMarks.has(`${r.is_purchase ? 'vendor_purchase' : 'vendor_invoice'}:${r.id}`),
    skipped: r.currency === 'INR' && skips.has(`${r.is_purchase ? 'vendor_purchase' : 'vendor_invoice'}:${r.id}`),
  }));

  // employees: the TDS adjustment on the month's salary
  const adj = (await prisma.salaryAdjustment.findMany({
    where: { org_id: { in: orgIds }, kind: 'tds' },
    include: { org_membership: { select: { employee_code: true, person: { select: { name: true } } } } },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }],
  })).filter((a) => taxOptions.tracked(tracking.tds, a.period_year, a.period_month));
  const employeeRows = adj.filter(inRange).map((a) => ({
    id: a.id, company: orgs.get(a.org_id) || '', employee: a.org_membership?.person?.name || '', employee_code: a.org_membership?.employee_code || null,
    period: `${MONTH_NAMES[a.period_month - 1]} ${a.period_year}`, period_month: a.period_month, period_year: a.period_year, tds: num(a.amount), note: a.note, challan: marks.tds.get(`salary_tds:${a.id}`) || null,
    source_type: 'salary_tds', as_profit: profitMarks.has(`salary_tds:${a.id}`), skipped: skips.has(`salary_tds:${a.id}`),
  }));

  const deposits = (await prisma.taxChallan.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null, kind: { in: ['tds_salary', 'tds_vendor'] }, ...orgOrGroup(orgId) }, orderBy: { paid_on: 'desc' } }))
    .filter((d) => taxOptions.tracked(tracking.tds, d.period_year, d.period_month));
  const summary = (withheldAll, kind) => {
    const deposited = deposits.filter((d) => d.kind === kind).reduce((s, d) => s + num(d.amount), 0);
    return { withheld: round2(withheldAll), deposited: round2(deposited), to_deposit: round2(withheldAll - deposited) };
  };
  const depositEntries = await challanWallet.entriesOf(deposits.map((d) => d.id));
  const by = {};
  for (const r of vendorRows.filter((x) => !x.skipped)) {
    const t = (by[r.currency] ||={ currency: r.currency, vendors_invoices: 0, withheld: 0 });
    t.vendors_invoices += 1;
    t.withheld = round2(t.withheld + r.tds);
  }
  return {
    tracking: tracking.tds,
    rows: vendorRows,
    totals: Object.values(by),
    employee_rows: employeeRows,
    deposits: deposits.map((d) => serializeChallan(d, orgs, depositEntries)),
    // INR only (a deposit is made in rupees): everything withheld so far minus everything deposited
    // a skipped record (already deposited outside the challans) is left out of what is withheld
    inr: summary(inv.filter((r) => r.currency === 'INR' && !skips.has(`${r.is_purchase ? 'vendor_purchase' : 'vendor_invoice'}:${r.id}`)).reduce((s, r) => s + num(r.tds_amount), 0), 'tds_vendor'),
    employees: summary(adj.filter((a) => !skips.has(`salary_tds:${a.id}`)).reduce((s, a) => s + num(a.amount), 0), 'tds_salary'),
    skipped: { employees: round2(employeeRows.filter((r) => r.skipped).reduce((s, r) => s + r.tds, 0)), vendors: round2(vendorRows.filter((r) => r.skipped).reduce((s, r) => s + r.tds, 0)) },
  };
}

/**
 * Every tax of the months chosen, added up (INR): GST on the invoices, TDS withheld from salaries and vendors, what was already
 * deposited or set off for those months and what is left. TDS the clients deducted is shown apart (it comes back as a refund).
 */
async function summary(groupIds, q = {}) {
  const { orgId, from, to, basis = 'invoice' } = q;
  const [gstData, tds, bills] = await Promise.all([
    gst(groupIds, { orgId, from, to, basis }),
    tdsPayable(groupIds, { orgId, from, to, basis }),
    invoices(groupIds, { orgId, from, to, basis, currency: 'INR' }),
  ]);
  const { start, end } = monthRange(from, to);
  const index = (y, m) => y * 12 + m;
  const inMonths = (y, m) => (!start || index(y, m) >= index(start.getUTCFullYear(), start.getUTCMonth() + 1)) && (!end || index(y, m) <= index(end.getUTCFullYear(), end.getUTCMonth() + 1));
  // TDS challans count in the month they were paid FOR
  const challanRows = await prisma.taxChallan.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null, kind: { in: ['tds_salary', 'tds_vendor'] }, ...orgOrGroup(orgId) }, select: { kind: true, amount: true, period_month: true, period_year: true } });
  const tdsTracking = (await taxOptions.getTracking(groupIds)).tds;
  const deposited = (kind) => round2(challanRows.filter((c) => c.kind === kind && inMonths(c.period_year, c.period_month) && taxOptions.tracked(tdsTracking, c.period_year, c.period_month)).reduce((s, c) => s + num(c.amount), 0));
  const line = (key, label, charged, done) => ({ key, label, amount: round2(charged), deposited: round2(done), balance: round2(charged - done) });
  const lines = [
    line('gst', 'GST on invoices', gstData.totals.collected, gstData.totals.vendor_gst + gstData.totals.paid + gstData.totals.credits),
    line('tds_salary', 'TDS on salaries', tds.employee_rows.filter((r) => !r.skipped).reduce((s, r) => s + r.tds, 0), deposited('tds_salary')),
    line('tds_vendor', 'TDS on vendor payments', tds.rows.filter((r) => r.currency === 'INR' && !r.skipped).reduce((s, r) => s + r.tds, 0), deposited('tds_vendor')),
  ];
  const sum = (k) => round2(lines.reduce((s, l) => s + l[k], 0));
  return {
    lines,
    total: { amount: sum('amount'), deposited: sum('deposited'), balance: sum('balance') },
    client_tds: round2(bills.totals.find((t) => t.currency === 'INR')?.tds || 0),
  };
}

/**
 * The TDS the group counts as its own profit (marked case by case on the TDS payable screen), by the month it was withheld (INR only).
 * Returns [{ month: 'YYYY-MM', amount }] for the months from..to (YYYY-MM).
 */
async function tdsProfitByMonth(groupIds, { from, to } = {}) {
  const marks = await prisma.tdsProfitMark.findMany({ where: { org_group_id: { in: groupIds } }, select: { source_type: true, source_id: true } });
  if (!marks.length) return [];
  const ids = (type) => marks.filter((m) => m.source_type === type).map((m) => m.source_id);
  const [salary, invoices, purchases] = await Promise.all([
    prisma.salaryAdjustment.findMany({ where: { id: { in: ids('salary_tds') }, kind: 'tds' }, select: { amount: true, period_year: true, period_month: true } }),
    prisma.projectVendorInvoice.findMany({ where: { id: { in: ids('vendor_invoice') }, currency: 'INR' } }),
    prisma.vendorPurchase.findMany({ where: { id: { in: ids('vendor_purchase') }, currency: 'INR', status: 'active' } }),
  ]);
  const byMonth = new Map();
  const add = (year, month, amount) => {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if ((from && key < from) || (to && key > to)) return;
    byMonth.set(key, round2((byMonth.get(key) || 0) + amount));
  };
  for (const a of salary) add(a.period_year, a.period_month, num(a.amount));
  for (const r of [...invoices, ...purchases.map((p) => ({ ...p, invoice_date: p.bill_date }))]) { const m = vendorMonth(r, 'invoice'); add(m.year, m.month, num(r.tds_amount)); }
  return [...byMonth.entries()].map(([month, amount]) => ({ month, amount })).sort((a, b) => a.month.localeCompare(b.month));
}

// ---- Book Keeping > Receivables (per group, off until a group admin switches it on) -------------------------------------------------

const DEFAULT_SINCE = '2026-09';

/** Every holding group of the caller with its Receivables switch. */
async function receivableSetting(groupIds) {
  const [groups, rows] = await Promise.all([
    prisma.orgGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.groupReceivableSetting.findMany({ where: { org_group_id: { in: groupIds } } }),
  ]);
  const by = new Map(rows.map((r) => [r.org_group_id, r]));
  return { groups: groups.map((g) => ({ id: g.id, name: g.name, enabled: Boolean(by.get(g.id)?.enabled), since_month: by.get(g.id)?.since_month || DEFAULT_SINCE })) };
}

async function setReceivableSetting(groupIds, user, { org_group_id: groupId, enabled, since_month: since }) {
  if (!groupIds.includes(groupId)) return { error: 'not_found' };
  const data = { enabled, ...(since ? { since_month: since } : {}), updated_by: user.id };
  await prisma.groupReceivableSetting.upsert({ where: { org_group_id: groupId }, update: data, create: { org_group_id: groupId, ...data } });
  return receivableSetting(groupIds);
}

/**
 * Every client invoice of the switched-on groups from `since_month` (by BILLING month, not invoice date) with what is paid and pending, the
 * GST and TDS still to collect, and what the group is left with: money in hand (banks + cash) minus the GST and TDS still to deposit, and the same
 * if every pending invoice were collected. Money figures are INR; other currencies show only in the table totals.
 */
/** "USD:83.5, AED:22.7" -> Map(currency -> INR per unit); anything that is not a positive number is ignored. */
function parseRates(text) {
  const out = new Map();
  for (const part of String(text || '').split(',')) {
    const [cur, val] = part.split(':').map((x) => x && x.trim());
    const n = Number(val);
    if (/^[A-Z]{3}$/.test(cur || '') && cur !== 'INR' && Number.isFinite(n) && n > 0) out.set(cur, n);
  }
  return out;
}

/**
 * What the group owes its vendors from `since` (billing month): project vendor invoices (paid = the paid vendor payments of the same vendor and
 * month) and normal vendor purchases (paid = the recorded payment). Payable is after the TDS we withhold, so that TDS is not counted twice (it
 * sits in "TDS still to deposit"). `toInr(amount, currency)` converts; a currency with no rate counts as 0. Cancelled purchases are left out.
 */
async function vendorPayables(groupIds, { orgId, from, to }, toInr) {
  const { ids: orgIds } = await orgIdsOf(groupIds, orgId);
  const { start, end } = monthRange(from, to);
  const key = (y, m) => y * 100 + m;
  const inRange = (y, m) => (!start || key(y, m) >= key(start.getUTCFullYear(), start.getUTCMonth() + 1)) && (!end || key(y, m) <= key(end.getUTCFullYear(), end.getUTCMonth() + 1));
  const [invoices, payments, purchases] = await Promise.all([
    prisma.projectVendorInvoice.findMany({ where: { org_id: { in: orgIds } } }),
    prisma.vendorPayment.findMany({ where: { org_id: { in: orgIds }, status: 'paid', vendor_account_id: { not: null } } }),
    prisma.vendorPurchase.findMany({ where: { org_id: { in: orgIds }, status: 'active' } }),
  ]);
  const out = { billed: 0, gst: 0, gst_to_pay: 0, tds: 0, paid: 0, to_pay: 0, bills: 0, unpaid_bills: 0 };
  const items = []; // what is still to pay, per vendor and month (project bills) or per purchase: the records behind to_pay
  // project invoices: grouped by company + vendor + month, because the payment is made per vendor per month
  const groups = new Map();
  for (const r of invoices) {
    if (!inRange(r.period_year, r.period_month)) continue;
    const k = `${r.org_id}|${r.vendor_account_id}|${r.period_year}-${r.period_month}|${r.currency}`;
    const g = groups.get(k) || { currency: r.currency, payable: 0, paid: 0, count: 0, gst: 0, org_id: r.org_id, vendor_id: r.vendor_account_id, period: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}`, numbers: [] };
    if (r.invoice_number) g.numbers.push(r.invoice_number);
    g.gst += num(r.gst_amount);
    g.payable += num(r.amount) + num(r.gst_amount) + num(r.other_amount) - num(r.tds_amount) + num(r.adjustment_amount);
    g.count += 1;
    out.billed += toInr(num(r.amount) + num(r.gst_amount) + num(r.other_amount) + num(r.adjustment_amount), r.currency);
    out.gst += toInr(num(r.gst_amount), r.currency);
    out.tds += toInr(num(r.tds_amount), r.currency);
    groups.set(k, g);
  }
  for (const p of payments) {
    const g = groups.get(`${p.org_id}|${p.vendor_account_id}|${p.period_year}-${p.period_month}|${p.currency}`);
    if (g) g.paid += num(p.amount);
  }
  for (const g of groups.values()) {
    const paid = Math.min(g.paid, Math.max(g.payable, 0));
    const pending = Math.max(g.payable - g.paid, 0);
    out.bills += g.count;
    if (pending > 0.005) out.unpaid_bills += g.count;
    out.paid += toInr(paid, g.currency);
    out.to_pay += toInr(pending, g.currency);
    // the part of what is still to pay that is GST (in proportion)
    if (g.payable > 0) out.gst_to_pay += toInr(g.gst * (pending / g.payable), g.currency);
    if (pending > 0.005) items.push({ org_id: g.org_id, vendor_id: g.vendor_id, period: g.period, ref: g.numbers.join(', ') || null, kind: 'project_bills', currency: g.currency, payable: round2(g.payable), paid: round2(g.paid), pending: round2(pending), gst: g.payable > 0 ? round2(g.gst * (pending / g.payable)) : 0 });
  }
  for (const r of purchases) {
    if (!inRange(r.period_year, r.period_month)) continue;
    const payable = num(r.amount) + num(r.gst_amount) - num(r.tds_amount) + num(r.adjustment_amount);
    const paid = r.paid_on ? (r.paid_amount === null || r.paid_amount === undefined ? payable : num(r.paid_amount)) : 0;
    const pending = Math.max(payable - paid, 0);
    out.bills += 1;
    if (pending > 0.005) out.unpaid_bills += 1;
    out.billed += toInr(num(r.amount) + num(r.gst_amount) + num(r.adjustment_amount), r.currency);
    out.gst += toInr(num(r.gst_amount), r.currency);
    out.tds += toInr(num(r.tds_amount), r.currency);
    out.paid += toInr(Math.min(paid, Math.max(payable, 0)), r.currency);
    out.to_pay += toInr(pending, r.currency);
    if (payable > 0) out.gst_to_pay += toInr(num(r.gst_amount) * (pending / payable), r.currency);
    if (pending > 0.005) items.push({ org_id: r.org_id, vendor_id: r.vendor_account_id, period: `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}`, ref: r.bill_number || null, kind: 'purchase', currency: r.currency, payable: round2(payable), paid: round2(paid), pending: round2(pending), gst: payable > 0 ? round2(num(r.gst_amount) * (pending / payable)) : 0 });
  }
  for (const k of ['billed', 'gst', 'gst_to_pay', 'tds', 'paid', 'to_pay']) out[k] = round2(out[k]);
  const names = new Map((await prisma.account.findMany({ where: { id: { in: [...new Set(items.map((i) => i.vendor_id).filter(Boolean))] } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]));
  const orgNames = new Map((await prisma.org.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
  out.items = items.map((i) => ({ ...i, vendor: names.get(i.vendor_id) || '', company: orgNames.get(i.org_id) || '' }));
  return out;
}

async function receivables(groupIds, { orgId, currency, from, to, rates } = {}) {
  const { groups } = await receivableSetting(groupIds);
  const on = groups.filter((g) => g.enabled);
  if (!on.length) return { enabled: false, groups };
  const onIds = on.map((g) => g.id);
  const since = from || on.map((g) => g.since_month).sort()[0];
  const q = { orgId, currency, from: since, to: to || undefined, basis: 'billing' };
  // GST and TDS still to deposit are read the way the GST payable and TDS payable tabs read them: everything up to the end of the chosen month (this month when none is chosen), so a bill dated in a later month is not counted yet
  const upTo = to || new Date().toISOString().slice(0, 7);
  const cash = require('../cashPosition/cash.service');
  const [rows, tdsRec, gstView, tdsPay, position] = await Promise.all([
    loadInvoices(onIds, q),
    tdsReceivable(onIds, q),
    // the same GST figure as the GST & TDS tab: months counted by invoice date (tax falls due on the invoice date), not the billing month
    // the same groups, in the same order, as the GST payable and TDS payable tabs (the tracking start month is read from the first group)
    gst(groupIds, { orgId, to: upTo }),
    tdsPayable(groupIds, { orgId, to: upTo }),
    cash.position(onIds, {}),
  ]);
  const list = rows.map((r) => ({ ...r, billing_label: r.billing_month && r.billing_year ? `${MONTH_NAMES[r.billing_month - 1]} ${r.billing_year}` : `${MONTH_NAMES[r.period_month - 1]} ${r.period_year}` }))
    .sort((a, b) => (b.billing_year || b.period_year) * 100 + (b.billing_month || b.period_month) - ((a.billing_year || a.period_year) * 100 + (a.billing_month || a.period_month)) || String(b.invoice_date).localeCompare(String(a.invoice_date)));
  const inr = list.filter((r) => r.currency === 'INR');
  const pendingInr = round2(inr.reduce((s, r) => s + r.pending, 0));
  const gstPending = round2(inr.reduce((s, r) => s + (r.total > 0 && r.pending > 0 ? r.gst * (r.pending / r.total) : 0), 0));
  const tdsOutstanding = tdsRec.totals.find((t) => t.currency === 'INR')?.outstanding || 0;
  const picked = Array.isArray(orgId) && orgId.length ? new Set(orgId) : null;
  // companies chosen: money in hand = the INR wallets those companies own (a wallet named Receivable only mirrors the invoices); all companies: the group's whole INR cash
  const mineWallet = (o) => !picked || picked.has(o.owner_org_id);
  const inHand = picked
    ? round2((position.funds || []).filter(mineWallet).reduce((a, o) => a + o.wallets.filter((w) => w.currency === 'INR' && String(w.name).toLowerCase() !== 'receivable').reduce((x, w) => x + (Number(w.balance) || 0), 0), 0))
    : Number(position.totals?.INR || 0);
  const gstToDeposit = Number(gstView.totals?.balance || 0); // the GST payable tab's "GST still to pay" as it shows (a negative one is an excess paid / credit)
  // TDS still to deposit = TDS withheld from vendors + TDS withheld from salaries - TDS challans paid (one figure: an excess deposit on one side is not lost)
  const tdsToDeposit = round2((tdsPay.inr?.to_deposit || 0) + (tdsPay.employees?.to_deposit || 0));
  const freeNow = round2(inHand - gstToDeposit - tdsToDeposit);
  const wallets = await receivableWallets(onIds, inr);

  // What is still to collect in every currency, and in INR: foreign amounts are converted at the rate typed on the screen, else the rate the
  // company's finance set (Finance > exchange rates). A currency with no rate anywhere is listed but left out of the INR total.
  const custom = parseRates(rates);
  const saved = new Map();
  for (const id of new Set([...list.map((r) => r.org_id), ...(await orgIdsOf(onIds, orgId)).ids])) saved.set(id, await exchangeRates.inrRates(id));
  const byCur = new Map();
  for (const r of list) {
    if (!(r.pending > 0)) continue;
    const t = byCur.get(r.currency) || { currency: r.currency, pending: 0, gst: 0, inr: 0, unconverted: 0 };
    const gstPart = r.total > 0 ? r.gst * (r.pending / r.total) : 0;
    t.pending = round2(t.pending + r.pending);
    t.gst = round2(t.gst + gstPart);
    const rate = r.currency === 'INR' ? 1 : (custom.get(r.currency) ?? saved.get(r.org_id)?.get(r.currency) ?? null);
    if (rate === null) t.unconverted = round2(t.unconverted + r.pending); else t.inr = round2(t.inr + r.pending * rate);
    byCur.set(r.currency, t);
  }
  const toCollectByCurrency = [...byCur.values()].map((t) => ({
    currency: t.currency, pending: t.pending, gst_in_pending: t.gst, pending_inr: round2(t.inr), unconverted: t.unconverted,
    rate: t.currency === 'INR' ? 1 : (t.pending > 0 && t.unconverted < t.pending ? round2(t.inr / (t.pending - t.unconverted)) : null),
    rate_source: t.currency === 'INR' ? null : custom.has(t.currency) ? 'typed' : t.unconverted >= t.pending ? 'none' : 'saved',
  })).sort((a, b) => (a.currency === 'INR' ? -1 : b.currency === 'INR' ? 1 : a.currency.localeCompare(b.currency)));
  const allInr = round2(toCollectByCurrency.reduce((s, t) => s + t.pending_inr, 0));

  // The whole picture in INR (foreign currencies at the same rates): what was billed, what came in, what is still to come, and the TDS in its
  // three states - deducted so far by clients (a claim on the tax department), received back, and not yet deducted (on invoices the client has
  // not paid yet; it will be deducted when they pay, so it is not money to collect from the client).
  const rateOfCurrency = (cur) => {
    if (cur === 'INR') return 1;
    if (custom.has(cur)) return custom.get(cur);
    for (const m of saved.values()) if (m.has(cur)) return m.get(cur);
    return null;
  };
  const toInrAll = (amount, cur) => { const rate = rateOfCurrency(cur); return rate === null ? 0 : amount * rate; };
  const sumInr = (arr, pick) => round2(arr.reduce((a, x) => a + toInrAll(pick(x), x.currency), 0));
  const tdsTotals = tdsRec.totals;
  const billedInr = round2(list.reduce((a, r) => a + toInrAll(r.total + r.tds, r.currency), 0));
  const receivedInr = round2(list.reduce((a, r) => a + toInrAll(r.paid, r.currency), 0));
  const tdsBalance = {
    expected: sumInr(tdsTotals, (t) => t.expected),
    deducted: sumInr(tdsTotals, (t) => t.deducted),
    received_back: sumInr(tdsTotals, (t) => t.received),
    to_claim: sumInr(tdsTotals, (t) => t.outstanding),
    yet_to_deduct: sumInr(tdsTotals, (t) => t.yet_to_deduct),
  };
  // wallets in every currency (a USD or AED wallet counts at the same rates; one with no rate is listed, not added)
  // every active wallet: those under a bank account and those not mapped to one yet
  const heldBy = {};
  // a wallet named Receivable only mirrors the invoices still to collect: it is not money in hand (counting it would count the invoices twice)
  for (const o of (position.funds || []).filter(mineWallet)) for (const w of o.wallets.filter((x) => String(x.name).toLowerCase() !== 'receivable')) heldBy[w.currency] = (heldBy[w.currency] || 0) + (Number(w.balance) || 0);
  const walletsByCurrency = Object.entries(heldBy).map(([cur, amount]) => {
    const rate = rateOfCurrency(cur);
    return { currency: cur, amount: round2(Number(amount) || 0), rate, amount_inr: rate === null ? 0 : round2((Number(amount) || 0) * rate) };
  }).filter((w) => w.amount !== 0).sort((a, b) => (a.currency === 'INR' ? -1 : b.currency === 'INR' ? 1 : a.currency.localeCompare(b.currency)));
  const rateTable = Object.fromEntries([...new Set([...list.map((r) => r.currency), ...walletsByCurrency.map((w) => w.currency)])].map((cur) => [cur, rateOfCurrency(cur)]));
  const inHandAllInr = round2(walletsByCurrency.reduce((s, w) => s + w.amount_inr, 0));
  const gstBalance = { collected: round2(Number(gstView.totals?.collected || 0)), deposited: round2(Number(gstView.totals?.paid || 0) + Number(gstView.totals?.credits || 0) + Number(gstView.totals?.vendor_gst || 0)), to_deposit: round2(gstToDeposit) };
  // What we still owe vendors (after the TDS we withhold) comes off the overall balance, like the GST and TDS still to deposit.
  const vendors = await vendorPayables(onIds, { orgId, from: since, to: to || undefined }, toInrAll);
  const netPosition = round2(freeNow + allInr + tdsBalance.to_claim - vendors.to_pay);
  const leftAfterCollecting = round2(freeNow + allInr + tdsBalance.to_claim + tdsBalance.yet_to_deduct);
  // company by company: what each has billed, received and still has to collect (foreign amounts at the same rates), so the screen can be read per company
  const companies = (await orgIdsOf(onIds)).all;
  const byCompany = companies.map((c) => {
    const mine = list.filter((r) => r.org_id === c.id);
    const pending = mine.filter((r) => r.pending > 0);
    return {
      org_id: c.id, name: c.name, invoices: mine.length, pending_invoices: pending.length,
      billed: round2(mine.reduce((a, r) => a + toInrAll(r.total + r.tds, r.currency), 0)),
      received: round2(mine.reduce((a, r) => a + toInrAll(r.paid, r.currency), 0)),
      to_collect: round2(pending.reduce((a, r) => a + toInrAll(r.pending, r.currency), 0)),
      gst_in_pending: round2(pending.filter((r) => r.currency === 'INR').reduce((a, r) => a + (r.total > 0 ? r.gst * (r.pending / r.total) : 0), 0)),
    };
  }).filter((c) => c.invoices > 0);
  const balance = {
    billed: billedInr, received: receivedInr, to_collect: allInr, tds: tdsBalance, gst: gstBalance,
    in_hand: round2(inHand), tds_to_deposit: tdsToDeposit, vendors, net_position: netPosition,
    by_currency: toCollectByCurrency.filter((t) => t.currency !== 'INR').map((t) => ({ currency: t.currency, pending: t.pending, rate: t.rate, pending_inr: t.pending_inr })),
  };
  return {
    enabled: true,
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    wallets,
    groups,
    since_month: since,
    rows: list,
    totals: totalsByCurrency(list),
    funds: {
      currency: 'INR',
      in_hand: round2(inHand),
      in_hand_all_inr: inHandAllInr, // wallets of every currency, foreign ones converted
      in_hand_by_currency: walletsByCurrency,
      rates: rateTable, // INR per 1 unit; null = no rate known
      to_collect: pendingInr, // INR invoices only
      to_collect_all_inr: allInr, // every currency, foreign ones converted
      to_collect_by_currency: toCollectByCurrency,
      balance,
      by_company: byCompany,
      gst_in_pending: gstPending,
      tds_to_receive: round2(tdsOutstanding),
      gst_to_deposit: round2(gstToDeposit),
      tds_to_deposit: tdsToDeposit,
      left_now: freeNow,
      // Left after collecting = left now + to collect from clients (without TDS) + TDS to claim back (already deducted) + TDS not deducted yet
      left_after_collection: leftAfterCollecting,
      vendor_to_pay: vendors.to_pay,
      left_after_vendors: round2(leftAfterCollecting - vendors.to_pay),
    },
  };
}

/** Active INR wallets named "Receivable": their book balance next to what the invoices say is pending (the owning company's, or the whole group's when the wallet has no company). */
async function receivableWallets(groupIds, inrRows) {
  const calc = require('../cashPosition/cash.calc');
  const list = await prisma.wallet.findMany({
    where: { org_group_id: { in: groupIds }, active: true, currency: 'INR', name: { equals: 'Receivable', mode: 'insensitive' } },
    include: { owner_org: { select: { name: true } }, owner_legal_entity: { select: { name: true, workspace_id: true } }, transactions: { where: { deleted_at: null } } },
    orderBy: { created_at: 'asc' },
  });
  const pendingByOrg = new Map();
  let all = 0;
  for (const r of inrRows) { pendingByOrg.set(r.org_id, round2((pendingByOrg.get(r.org_id) || 0) + r.pending)); all = round2(all + r.pending); }
  return list.map((w) => {
    const orgId = w.owner_org_id || w.owner_legal_entity?.workspace_id || null;
    const expected = orgId ? pendingByOrg.get(orgId) || 0 : all;
    const balance = Number(calc.walletBalance(w.opening_balance, w.transactions).toFixed(2));
    return {
      id: w.id, group_id: w.org_group_id, owner: w.owner_org?.name || w.owner_legal_entity?.name || 'Whole group',
      balance, expected: round2(expected), difference: round2(expected - balance), in_sync: Math.abs(expected - balance) < 0.005,
    };
  });
}

/** Bring the Receivable wallets to what the invoices say: one audited manual entry for the difference (in or out), nothing else is touched. */
async function syncReceivableWallets(groupIds, user, { walletId, ...q } = {}) {
  const data = await receivables(groupIds, q);
  if (!data.enabled) return { error: 'receivables_off' };
  const targets = (data.wallets || []).filter((w) => !w.in_sync && (!walletId || w.id === walletId));
  const today = new Date(new Date().toISOString().slice(0, 10));
  const done = [];
  for (const w of targets) {
    const amount = Math.abs(w.difference);
    await prisma.$transaction(async (tx) => {
      const row = await tx.walletTransaction.create({ data: {
        wallet_id: w.id, date: today, direction: w.difference > 0 ? 'in' : 'out', amount, mode: 'other', category: 'Receivable sync',
        notes: `Brought to the pending client invoices from ${data.since_month} (was ${w.balance}, now ${w.expected})`, reference_type: 'manual', created_by: user.id,
      } });
      await tx.walletAudit.create({ data: { org_group_id: w.group_id, entity_type: 'transaction', entity_id: row.id, action: 'create', after: JSON.parse(JSON.stringify(row)), actor_id: user.id } });
    });
    done.push(w.id);
  }
  return { synced: done.length, ...(await receivables(groupIds, q)) };
}

/** Mark / un-mark a TDS deduction as the group's own profit (only a record of the group's own companies). */
async function setProfitMark(groupIds, userId, body) {
  const { ids } = await orgIdsOf(groupIds);
  const model = { salary_tds: prisma.salaryAdjustment, vendor_invoice: prisma.projectVendorInvoice, vendor_purchase: prisma.vendorPurchase }[body.source_type];
  const found = await model.findFirst({ where: { id: body.source_id, org_id: { in: ids } }, select: { id: true } });
  if (!found) return { error: 'not_found' };
  return taxOptions.setMark(groupIds, userId, body);
}

module.exports = {
  tdsProfitByMonth, getTracking: taxOptions.getTracking, setSkip, saveTracking: taxOptions.saveTracking, setProfitMark,
  summary,
  syncReceivableWallets,
  receivableSetting, setReceivableSetting, receivables,
  options, invoices, tdsReceivable, addTdsReceipt, setTdsInvoicePortal, setTdsReceiptPortal, removeTdsReceipt, gst, tdsPayable,
  challanCandidates, challans, parties, createChallan,updateChallan, removeChallan, challanFile, KIND_LABEL,
  chargeKind, fyOf, quarterOf,
};
