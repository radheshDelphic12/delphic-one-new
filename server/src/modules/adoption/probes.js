const { Prisma } = require('@prisma/client');
const prisma = require('../../config/db');

// Turns a registry probe ({ model, actor: 'u:col' | 'm:col' | 'x:col', date, where }) into one SQL query that says, for every company and
// person, how many records they saved in the period and when they last did. Table and column names come from the Prisma schema (never
// from a request), and `validateProbe` checks them, so nothing here can be steered by input.

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const q = (name) => `"${String(name).replace(/"/g, '""')}"`;
const dbName = (item) => item.dbName || item.name;

function describe(probe) {
  const model = MODELS.get(probe.model);
  if (!model) throw new Error(`Unknown model ${probe.model}`);
  const field = (name) => model.fields.find((f) => f.name === name);
  const [kind, col] = String(probe.actor).split(':');
  const actor = field(col);
  const date = field(probe.date);
  const hasOrg = Boolean(field('org_id'));
  return { model, field, kind, actorField: actor, dateField: date, hasOrg, table: dbName(model) };
}

/** Problems with a probe (empty = fine): unknown model or column, wrong kind of actor, a date that is not a date. */
function validateProbe(probe) {
  const problems = [];
  let d;
  try { d = describe(probe); } catch (e) { return [e.message]; }
  if (!['u', 'm', 'x'].includes(d.kind)) problems.push(`${probe.model}: actor must start with u: m: or x:`);
  if (!d.actorField) problems.push(`${probe.model}.${String(probe.actor).split(':')[1]} does not exist`);
  if (!d.dateField) problems.push(`${probe.model}.${probe.date} does not exist`);
  else if (d.dateField.type !== 'DateTime') problems.push(`${probe.model}.${probe.date} is not a date`);
  for (const [col] of probe.where || []) if (!d.field(col)) problems.push(`${probe.model}.${col} does not exist`);
  if (d.actorField && d.kind !== 'x') {
    // when the column is a real relation, the prefix must match what it points to
    const rel = d.model.fields.find((f) => f.relationFromFields && f.relationFromFields.includes(d.actorField.name));
    if (rel) {
      const target = rel.type;
      if (d.kind === 'u' && target !== 'User') problems.push(`${probe.model}.${d.actorField.name} points to ${target}, not User (use m: for an OrgMembership)`);
      if (d.kind === 'm' && target !== 'OrgMembership') problems.push(`${probe.model}.${d.actorField.name} points to ${target}, not OrgMembership`);
    }
  }
  return problems;
}

/**
 * One row per (company, person): n = records in [since, now], n_prev = records in [prevSince, since), last_at / first_at over all time.
 * A table with no org_id column comes back with org_id null (a group-level feature).
 */
async function runProbe(probe, since, prevSince) {
  const d = describe(probe);
  const actorCol = `t.${q(dbName(d.actorField))}`;
  const dateCol = `t.${q(dbName(d.dateField))}`;
  const person = d.kind === 'm' ? 'm."person_id"' : actorCol;
  const join = d.kind === 'm' ? `JOIN "org_memberships" m ON m."id" = ${actorCol}` : '';
  const params = [since, prevSince];
  const wheres = [`${person} IS NOT NULL`];
  for (const [col, values] of probe.where || []) {
    params.push(values);
    wheres.push(`t.${q(dbName(d.field(col)))}::text = ANY($${params.length}::text[])`);
  }
  const orgSel = d.hasOrg ? 't."org_id"' : 'NULL::uuid';
  const sql = `
    SELECT ${orgSel} AS org_id, ${person}::text AS person_id,
           COUNT(*) FILTER (WHERE ${dateCol} >= $1::timestamp)::int AS n,
           COUNT(*) FILTER (WHERE ${dateCol} >= $2::timestamp AND ${dateCol} < $1::timestamp)::int AS n_prev,
           MAX(${dateCol}) AS last_at, MIN(${dateCol}) AS first_at
    FROM ${q(d.table)} t ${join}
    WHERE ${wheres.join(' AND ')}
    GROUP BY 1, 2`;
  return prisma.$queryRawUnsafe(sql, ...params);
}

module.exports = { validateProbe, runProbe, MODELS };
