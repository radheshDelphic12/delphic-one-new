const { z } = require('zod');
const prisma = require('../../config/db');

// Group Dashboard > Map: every place of every group company that has a latitude / longitude, tagged with its company - offices (or their
// check-in fence), Zephyr properties, clients' offices, projects, Valterra sites, Novarex outlets and other work sites - plus the offices,
// properties, clients and projects that still have no coordinates, so they can be set from the same page.

const num = (v) => (v === null || v === undefined ? null : Number(v));
const has = (r) => r.latitude !== null && r.latitude !== undefined && r.longitude !== null && r.longitude !== undefined;

const coordinatesSchema = z.object({
  kind: z.enum(['office', 'property', 'client', 'project']),
  id: z.string().uuid(),
  // null clears the point
  latitude: z.coerce.number().min(-90).max(90).nullable(),
  longitude: z.coerce.number().min(-180).max(180).nullable(),
}).refine((v) => (v.latitude === null) === (v.longitude === null), 'Give both latitude and longitude, or clear both');

async function groupOrgs(groupIds) {
  return prisma.org.findMany({ where: { org_group_id: { in: groupIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
}

async function points(groupIds) {
  const orgs = await groupOrgs(groupIds);
  const orgIds = orgs.map((o) => o.id);
  const company = new Map(orgs.map((o) => [o.id, o.name]));
  const [offices, fences, properties, accounts, sites, outlets, workSites, partyOffices] = await Promise.all([
    prisma.location.findMany({ where: { org_id: { in: orgIds } }, select: { id: true, org_id: true, name: true, city: true, address: true, latitude: true, longitude: true } }),
    prisma.officeGeofence.findMany({ where: { org_id: { in: orgIds } }, select: { location_id: true, latitude: true, longitude: true } }),
    prisma.zxProperty.findMany({ where: { org_id: { in: orgIds }, deleted_at: null }, select: { id: true, org_id: true, code: true, name: true, city: true, address: true, status: true, latitude: true, longitude: true } }),
    prisma.account.findMany({
      where: { org_id: { in: orgIds }, deleted_at: null, OR: [{ type: 'client' }, { is_project: true }] },
      select: { id: true, org_id: true, type: true, is_project: true, name: true, project_name: true, project_code: true, stage: true, location: true, billing_address: true, latitude: true, longitude: true },
    }),
    prisma.vtSite.findMany({ where: { org_id: { in: orgIds } }, select: { id: true, org_id: true, code: true, name: true, status: true, latitude: true, longitude: true } }),
    prisma.nxOutlet.findMany({ where: { org_id: { in: orgIds } }, select: { id: true, org_id: true, code: true, name: true, status: true, latitude: true, longitude: true } }),
    prisma.workSite.findMany({ where: { org_id: { in: orgIds } }, select: { id: true, org_id: true, name: true, city: true, latitude: true, longitude: true } }),
    // the extra offices of clients and vendors, added on the account itself
    prisma.accountOffice.findMany({
      where: { latitude: { not: null }, longitude: { not: null }, account: { org_id: { in: orgIds }, deleted_at: null, is_project: false, type: { in: ['client', 'vendor'] } } },
      select: { id: true, label: true, city: true, address: true, latitude: true, longitude: true, account: { select: { id: true, org_id: true, name: true, type: true } } },
    }),
  ]);
  const placedAccounts = new Set(partyOffices.map((o) => o.account.id));
  const fenceOf = new Map(fences.map((f) => [f.location_id, f]));
  const out = [];
  const missing = [];
  const add = (kind, r, extra) => out.push({ kind, id: r.id, company: company.get(r.org_id) || null, org_id: r.org_id, lat: num(r.latitude), lng: num(r.longitude), ...extra });

  for (const o of offices) {
    const fence = fenceOf.get(o.id);
    const src = has(o) ? o : fence && has(fence) ? fence : null;
    if (src) add('office', { ...o, latitude: src.latitude, longitude: src.longitude }, { name: o.name, detail: [o.city, o.address].filter(Boolean).join(' · ') || null, editable: true, from_fence: src === fence });
    else missing.push({ kind: 'office', id: o.id, name: o.name, company: company.get(o.org_id) || null, detail: o.city || null });
  }
  for (const p of properties) {
    const label = `${p.code} ${p.name}`;
    if (has(p)) add('property', p, { name: label, detail: [p.city, p.status].filter(Boolean).join(' · ') || null, editable: true });
    else missing.push({ kind: 'property', id: p.id, name: label, company: company.get(p.org_id) || null, detail: p.city || null });
  }
  for (const a of accounts) {
    const kind = a.is_project ? 'project' : 'client';
    const label = a.is_project ? `${a.project_code ? `${a.project_code} ` : ''}${a.project_name || a.name}` : a.name;
    if (has(a)) add(kind, a, { name: label, detail: [a.is_project ? a.name : null, a.location, a.stage].filter(Boolean).join(' · ') || null, editable: true });
    // only clients we work with (active) and projects are asked for; leads would flood the list
    else if (a.is_project || (a.stage === 'active' && !placedAccounts.has(a.id))) missing.push({ kind, id: a.id, name: label, company: company.get(a.org_id) || null, detail: a.location || a.billing_address || null });
  }
  for (const o of partyOffices) add(o.account.type, { ...o, org_id: o.account.org_id }, { name: `${o.account.name} - ${o.label}`, detail: [o.city, o.address].filter(Boolean).join(' · ') || null, editable: false, account_id: o.account.id });
  for (const s of sites) if (has(s)) add('site', s, { name: `${s.code} ${s.name}`, detail: s.status, editable: false });
  for (const s of outlets) if (has(s)) add('outlet', s, { name: `${s.code} ${s.name}`, detail: s.status, editable: false });
  for (const s of workSites) if (has(s)) add('work_site', s, { name: s.name, detail: s.city || null, editable: false });

  const byName = (a, b) => String(a.name).localeCompare(String(b.name));
  return { companies: orgs, points: out.sort(byName), missing: missing.sort(byName), generated_at: new Date().toISOString() };
}

async function setCoordinates(groupIds, { kind, id, latitude, longitude }) {
  const orgIds = (await groupOrgs(groupIds)).map((o) => o.id);
  const data = { latitude, longitude };
  const where = { id, org_id: { in: orgIds } };
  if (kind === 'office') {
    if (!(await prisma.location.findFirst({ where, select: { id: true } }))) return { error: 'not_found' };
    await prisma.location.update({ where: { id }, data });
  } else if (kind === 'property') {
    if (!(await prisma.zxProperty.findFirst({ where: { ...where, deleted_at: null }, select: { id: true } }))) return { error: 'not_found' };
    await prisma.zxProperty.update({ where: { id }, data });
  } else {
    const a = await prisma.account.findFirst({ where: { ...where, deleted_at: null }, select: { id: true, is_project: true, type: true } });
    if (!a || (kind === 'project' ? !a.is_project : a.is_project || a.type !== 'client')) return { error: 'not_found' };
    await prisma.account.update({ where: { id }, data });
  }
  return { ok: true, kind, id, latitude, longitude };
}

module.exports = { coordinatesSchema, points, setCoordinates };
