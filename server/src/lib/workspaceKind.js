const prisma = require('../config/db');

// Marks each company object sent to the app with `is_customer_workspace`: a Delphic One customer workspace runs the product modules
// (like the master workspace) on its entitlement, so the menu and the route guards show them there. One query for the whole list.
async function withWorkspaceKind(orgs) {
  const list = (orgs || []).filter(Boolean);
  if (!list.length) return orgs;
  const rows = await prisma.saasCustomer.findMany({
    where: { org_id: { in: [...new Set(list.map((o) => o.id))] }, status: { not: 'deleted' } },
    select: { org_id: true },
  });
  const customers = new Set(rows.map((r) => r.org_id));
  for (const o of list) o.is_customer_workspace = customers.has(o.id);
  return orgs;
}

module.exports = { withWorkspaceKind };
