const prisma = require('../../config/db');

// Group Dashboard > Invoice numbers: the latest invoice number each company has raised, by invoice date. Two places raise sales invoices:
// Finance (client_invoices, per company workspace) and Book Keeping (group_invoices, numbered per legal entity and series). A Book Keeping
// invoice belongs to the company whose legal entity raised it; a legal entity with no workspace is listed on its own.
// Read only. A cancelled invoice stays in the list (marked) because its number is used up.

const RECENT = 10;
const day = (d) => (d ? d.toISOString().slice(0, 10) : null);
const num = (v) => (v === null || v === undefined ? null : Number(v));

// newest invoice date first; an invoice without a date goes last, then the newest record
const newestFirst = (a, b) =>
  (b.invoice_date || '').localeCompare(a.invoice_date || '') || b.created_at.localeCompare(a.created_at);

// cancelled invoices of Finance are soft deleted: naming deleted_at here keeps them (plain deleted ones stay out)
const FINANCE_WHERE = (orgId) => ({
  org_id: orgId,
  AND: [
    { OR: [{ deleted_at: null }, { cancelled_at: { not: null } }] },
    { OR: [{ invoice_number: { not: null } }, { cancelled_number: { not: null } }] },
  ],
});

const financeRow = (i) => ({
  id: i.id,
  source: 'finance',
  series: null,
  number: i.invoice_number || i.cancelled_number,
  invoice_date: day(i.invoice_date),
  // a Finance invoice hangs on the PROJECT; the client is the project's client account (the same name the invoice prints)
  party: i.client_account?.client_account?.name || i.client_account?.client_name || i.client_account?.name || null,
  project: i.client_account?.project_name || i.client_account?.name || null,
  amount: num(i.amount),
  currency: i.currency,
  cancelled: Boolean(i.cancelled_at),
  created_at: i.created_at.toISOString(),
});

const bookRow = (i) => ({
  id: i.id,
  source: 'book_keeping',
  series: i.series,
  number: i.number,
  invoice_date: day(i.invoice_date),
  party: i.buyer_name,
  amount: num(i.total),
  currency: i.currency,
  cancelled: i.status === 'cancelled',
  created_at: i.created_at.toISOString(),
});

async function financeInvoices(orgId) {
  const where = FINANCE_WHERE(orgId);
  const [count, rows] = await Promise.all([
    prisma.clientInvoice.count({ where }),
    prisma.clientInvoice.findMany({
      where,
      include: { client_account: { select: { name: true, project_name: true, client_name: true, client_account: { select: { name: true } } } } },
      orderBy: [{ invoice_date: { sort: 'desc', nulls: 'last' } }, { created_at: 'desc' }],
      take: RECENT,
    }),
  ]);
  return { count, rows: rows.map(financeRow) };
}

// per legal entity: the latest invoice of every series, and the newest few overall
async function bookInvoices(legalEntityId) {
  const order = [{ invoice_date: 'desc' }, { seq: 'desc' }];
  const [series, recent] = await Promise.all([
    prisma.groupInvoice.groupBy({ by: ['series'], where: { legal_entity_id: legalEntityId }, _count: { _all: true } }),
    prisma.groupInvoice.findMany({ where: { legal_entity_id: legalEntityId }, orderBy: order, take: RECENT }),
  ]);
  const latest = await Promise.all(
    series.map(async (s) => ({
      count: s._count._all,
      row: bookRow(await prisma.groupInvoice.findFirst({ where: { legal_entity_id: legalEntityId, series: s.series }, orderBy: order })),
    }))
  );
  return { count: series.reduce((t, s) => t + s._count._all, 0), rows: recent.map(bookRow), latest };
}

function companyEntry({ key, orgId, name, finance, books }) {
  const rows = [...(finance?.rows || []), ...books.flatMap((b) => b.rows.map((r) => ({ ...r, entity: b.entity })))].sort(newestFirst);
  const latestBySeries = [
    ...(finance?.rows.length ? [{ ...finance.rows[0], count: finance.count }] : []),
    ...books.flatMap((b) => b.latest.map((l) => ({ ...l.row, entity: b.entity, count: l.count }))),
  ].sort(newestFirst);
  return {
    key,
    org_id: orgId,
    name,
    count: (finance?.count || 0) + books.reduce((t, b) => t + b.count, 0),
    latest: rows[0] || null,
    series: latestBySeries,
    recent: rows.slice(0, RECENT),
  };
}

async function latestInvoiceNumbers(orgGroupIds) {
  const [orgs, entities] = await Promise.all([
    prisma.org.findMany({ where: { org_group_id: { in: orgGroupIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.legalEntity.findMany({ where: { org_group_id: { in: orgGroupIds } }, select: { id: true, name: true, workspace_id: true }, orderBy: { name: 'asc' } }),
  ]);
  const books = await Promise.all(entities.map(async (e) => ({ ...(await bookInvoices(e.id)), entity: e.name, workspace_id: e.workspace_id })));
  const orgIds = new Set(orgs.map((o) => o.id));

  const companies = await Promise.all(
    orgs.map(async (o) =>
      companyEntry({ key: o.id, orgId: o.id, name: o.name, finance: await financeInvoices(o.id), books: books.filter((b) => b.workspace_id === o.id) })
    )
  );
  // legal entities that are not one of the workspaces, only when they have raised something
  const alone = entities
    .map((e, index) => ({ e, b: books[index] }))
    .filter(({ e, b }) => b.count > 0 && !orgIds.has(e.workspace_id))
    .map(({ e, b }) => companyEntry({ key: `entity:${e.id}`, orgId: null, name: e.name, finance: null, books: [b] }));

  // companies that have invoiced come first, the most recent invoice on top
  const all = [...companies, ...alone].sort((a, b) => {
    if (!a.latest || !b.latest) return (a.latest ? 0 : 1) - (b.latest ? 0 : 1) || a.name.localeCompare(b.name);
    return newestFirst(a.latest, b.latest) || a.name.localeCompare(b.name);
  });
  return { companies: all };
}

module.exports = { latestInvoiceNumbers };
