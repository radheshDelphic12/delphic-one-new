const prisma = require('../../config/db');

/**
 * The hiring plan of one office, team by team: who works there now, who is joining and how many positions are open there.
 * Open positions given to no office are reported apart ("office not set"); a company with a single office has them all there.
 */
async function hiringPlan(orgId, locationId, officeCount, { working, joining }) {
  const teams = await prisma.team.findMany({
    where: { org_id: orgId },
    select: { id: true, name: true, open_positions: true, office_openings: { select: { location_id: true, positions: true } } },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
  });
  const names = (list, teamId) => list.filter((p) => (p.team_id || null) === teamId).map((p) => p.person?.name || 'Unknown').sort((a, b) => a.localeCompare(b));
  const rows = [];
  const unplaced = [];
  for (const team of teams) {
    const given = team.office_openings.reduce((sum, o) => sum + o.positions, 0);
    let rest = Math.max(0, team.open_positions - given);
    let open = team.office_openings.find((o) => o.location_id === locationId)?.positions || 0;
    if (officeCount === 1) { open += rest; rest = 0; }
    if (rest) unplaced.push({ team_id: team.id, team: team.name, open: rest });
    rows.push({ team_id: team.id, team: team.name, current: names(working, team.id), joining: names(joining, team.id), open });
  }
  const known = new Set(teams.map((t) => t.id));
  const loose = (list) => list.map((p) => (known.has(p.team_id) ? p : { ...p, team_id: null }));
  rows.push({ team_id: null, team: 'Not in a team', current: names(loose(working), null), joining: names(loose(joining), null), open: 0 });
  const shown = rows.filter((r) => r.current.length || r.joining.length || r.open);
  return {
    teams: shown,
    current: shown.reduce((sum, r) => sum + r.current.length, 0),
    joining: shown.reduce((sum, r) => sum + r.joining.length, 0),
    open: shown.reduce((sum, r) => sum + r.open, 0),
    unplaced,
    unplaced_open: unplaced.reduce((sum, r) => sum + r.open, 0),
  };
}

module.exports = { hiringPlan };
