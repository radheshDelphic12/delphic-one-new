const prisma = require('../config/db');

// The month from which a holding group's reports are visible (Group Dashboard > "Group reports from"). Set by the group admin; nothing
// dated before it is shown in the group's reports (Financials, projections, drill-downs, GST & TDS, Book Keeping ...). The companies'
// own workspaces keep and show all their data; only the group view starts there. Null = no start month (everything is shown).
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TTL_MS = 30_000;
const cache = new Map(); // group ids key -> { value, at }

/** The start month of these groups (the latest one set, so no group shows data before its own start), or null. */
async function startMonthFor(groupIds) {
  const ids = [...new Set(groupIds || [])].sort();
  if (!ids.length) return null;
  const key = ids.join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const rows = await prisma.orgGroup.findMany({ where: { id: { in: ids } }, select: { reports_start_month: true } });
  const months = rows.map((r) => r.reports_start_month).filter(Boolean).sort();
  const value = months.length ? months[months.length - 1] : null;
  cache.set(key, { value, at: Date.now() });
  return value;
}

function forget() {
  cache.clear();
}

/** A month (YYYY-MM) or a day (YYYY-MM-DD) moved up to the start month when it is earlier; anything else is returned unchanged. */
function clampValue(value, start) {
  if (!start || typeof value !== 'string') return value;
  if (MONTH_RE.test(value)) return value < start ? start : value;
  if (DAY_RE.test(value)) return value < `${start}-01` ? `${start}-01` : value;
  return value;
}

/** A month range [from, to] that starts no earlier than the start month (and never ends before it). */
function clampRange(from, to, start) {
  if (!start) return { from, to };
  const f = from && from < start ? start : from;
  const t = to && to < start ? start : to;
  return { from: f, to: t };
}

const FROM_KEYS = ['from', 'date_from', 'from_date', 'start', 'start_date', 'since'];

/**
 * Express middleware for the group report routers (after authentication): a "from" in the query that is before the start month is
 * moved up to it, in the same format (month or day). A query with no "from" is left alone; the services that default one clamp it too.
 */
async function clampGroupQuery(req, res, next) {
  try {
    if (!req.user?.org_group_ids?.length || req.method !== 'GET') return next();
    const start = await startMonthFor(req.user.org_group_ids);
    if (start) {
      for (const k of FROM_KEYS) if (typeof req.query[k] === 'string') req.query[k] = clampValue(req.query[k], start);
      req.groupReportStart = start;
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { startMonthFor, forget, clampValue, clampRange, clampGroupQuery, MONTH_RE };
