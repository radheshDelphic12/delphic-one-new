import { useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import useSavedState from '../../lib/useSavedState.js';

// Sizes in px. The whole chart is laid out here in JS (not CSS flow) so the
// connector arrows can be drawn between exact points in one SVG.
const C = 64; // person circle diameter
const R = C / 2;
const GAP = 12; // between circles inside a box
const PAD = 16; // box padding
const LABEL = 24; // the team-name row between the members and the lead
const H_GAP = 40; // between sibling units
const V_GAP = 72; // between tree rows
const ROOT_W = 116;
const ROOT_H = 30;
const ROOT_STUB = 34; // the line running into the company node from below
const CAPTION = 28; // the office name (up to two lines) under a circle, when "Show office" is ticked
const MAX_COLS = 4;
const LAST = Number.MAX_SAFE_INTEGER;

function flatten(roots) {
  const flat = [];
  const walk = (node) => {
    flat.push(node);
    node.direct_reports?.forEach(walk);
  };
  roots.forEach(walk);
  return flat;
}

/**
 * Role / Department views reuse the team chart: every person is placed in a "team" named after their
 * designation (or department), so the same boxes, circles and arrows are drawn. A group hangs off the
 * manager of its most senior member (the one closest to the top of the reporting line); reporting
 * lines themselves are never changed. `keyOf` / `labelOf` / `orderOf` decide the grouping.
 */
export function regroupForTeamChart({ roots }, { keyOf, labelOf, orderOf }) {
  const depth = new Map();
  const walk = (node, d) => {
    depth.set(node.id, d);
    node.direct_reports?.forEach((c) => walk(c, d + 1));
  };
  roots.forEach((r) => walk(r, 0));
  const groups = new Map();
  const clone = (node) => {
    const key = keyOf(node);
    if (!groups.has(key)) groups.set(key, { id: key, name: labelOf(node), members: [], sort_order: orderOf(node) });
    groups.get(key).members.push(node);
    return { ...node, team_id: key, direct_reports: (node.direct_reports || []).map(clone) };
  };
  const newRoots = roots.map(clone);
  const teams = [...groups.values()].map((g) => {
    const top = [...g.members].sort((a, b) => depth.get(a.id) - depth.get(b.id) || (a.person?.name || '').localeCompare(b.person?.name || ''))[0];
    return { id: g.id, name: g.name, lead_membership_id: null, manager_membership_id: top?.manager_id || null, open_positions: 0, sort_order: g.sort_order };
  });
  return { roots: newRoots, teams };
}

const nameOf = (node) => node?.person?.name || '';
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b));

// A box: members in a grid, then the team-name row, then the lead (if any)
// centred at the bottom — the lead's seat may be a vacancy. `cap` is the room under each circle for its office.
function sizeBox(unit, cap = 0) {
  const n = unit.members.length;
  const cols = Math.max(1, Math.min(MAX_COLS, n));
  const rows = n ? Math.ceil(n / cols) : 0;
  unit.cols = cols;
  unit.width = Math.max(cols * C + (cols - 1) * GAP, C, 132) + PAD * 2;
  unit.height = PAD + (rows ? rows * (C + cap) + (rows - 1) * GAP : 0) + LABEL + (unit.lead ? C + cap : 0) + PAD;
}

/**
 * Turns the org chart payload into positioned units, company at the bottom:
 *   manager  — a person outside any team whom a team (or someone) reports to
 *   team     — HR Settings → Teams: members over the team name over the lead;
 *              open positions are vacant seats (the lead's first, if no lead)
 *   reports  — people with a manager but no team, boxed under that manager
 *   floating — drawn above the tree, unconnected: teams with neither a lead
 *              nor a reports-to manager, Contractors, and Not in a team
 * A team hangs off its reports-to manager, else its lead's manager; a person
 * off their manager. Siblings run left to right by team display order (a
 * manager takes the lowest order among the teams under them), then by name.
 * Reporting cycles or a missing manager fall back to the company.
 */
export function layoutTeamChart({ roots, teams = [] }, companyName, { attachUnassigned = false, companyAdminId = null, captions = false } = {}) {
  const cap = captions ? CAPTION : 0;
  const people = flatten(roots);
  const byId = new Map(people.map((p) => [p.id, p]));
  const units = [];
  const floatTeams = [];
  const home = new Map(); // person id -> unit that draws them

  for (const team of teams) {
    const lead = byId.get(team.lead_membership_id) || null;
    const members = people.filter((p) => p.team_id === team.id && p.id !== lead?.id).sort(byName);
    // One seat per open position, each carrying the office it is for (null = no office given).
    const open = Array.from({ length: team.open_positions || 0 }, (_, i) => ({ vacant: true, office: team.vacancy_offices?.[i] || null }));
    const leadSeat = lead || open.shift() || null;
    const seats = [...members, ...open];
    // A team with nobody in it yet (a new "Board of Directors") is still drawn, as an empty box, so planning can start from it.
    let managerId = team.manager_membership_id && byId.has(team.manager_membership_id) ? team.manager_membership_id : lead?.manager_id;
    // Group chart: a team nobody manages reports to its company's admin; the team the admin sits in hangs off the company itself.
    const hasAdmin = Boolean(companyAdminId && byId.has(companyAdminId));
    const adminInTeam = hasAdmin && (lead?.id === companyAdminId || members.some((m) => m.id === companyAdminId));
    if (hasAdmin && !adminInTeam && (!managerId || !byId.has(managerId))) managerId = companyAdminId;
    const unit = { id: `team:${team.id}`, kind: 'team', label: team.name, lead: leadSeat, members: seats, managerId, order: team.sort_order ?? 0 };
    if (adminInTeam && (!managerId || !byId.has(managerId))) {
      units.push(unit);
    } else if (!managerId || !byId.has(managerId)) {
      unit.kind = 'floating';
      floatTeams.push(unit);
    } else {
      units.push(unit);
    }
    if (lead && !home.has(lead.id)) home.set(lead.id, unit);
    members.forEach((m) => { if (!home.has(m.id)) home.set(m.id, unit); });
  }

  const loose = people.filter((p) => !home.has(p.id)).sort(byName);
  const managerIds = new Set(units.map((u) => u.managerId));
  loose.forEach((p) => { if (p.manager_id && byId.has(p.manager_id)) managerIds.add(p.manager_id); });
  const adminIsLoose = Boolean(companyAdminId && loose.some((p) => p.id === companyAdminId));
  // Group chart: people with nobody to report to report to their company's admin.
  const reportsTo = (p) => {
    if (p.manager_id && byId.has(p.manager_id)) return p.manager_id;
    return companyAdminId && p.id !== companyAdminId && byId.has(companyAdminId) && p.worker_type !== 'contractor' ? companyAdminId : null;
  };
  if (adminIsLoose && loose.some((p) => p.id !== companyAdminId && !(p.manager_id && byId.has(p.manager_id)) && p.worker_type !== 'contractor')) managerIds.add(companyAdminId);
  else if (adminIsLoose && units.some((u) => u.managerId === companyAdminId)) managerIds.add(companyAdminId);

  for (const person of loose) {
    if (!managerIds.has(person.id)) continue;
    const unit = { id: `mgr:${person.id}`, kind: 'manager', person, managerId: person.manager_id };
    units.push(unit);
    home.set(person.id, unit);
  }

  const reportsBoxes = new Map();
  const contractors = [];
  const unassigned = [];
  let companyReports = null;
  for (const person of loose) {
    if (home.has(person.id)) continue;
    const mgr = reportsTo(person);
    if (mgr) {
      if (!reportsBoxes.has(mgr)) {
        const unit = { id: `reports:${mgr}`, kind: 'reports', label: 'Direct reports', lead: null, members: [], managerId: mgr, order: LAST };
        reportsBoxes.set(mgr, unit);
        units.push(unit);
      }
      reportsBoxes.get(mgr).members.push(person);
    } else if (person.worker_type === 'contractor') {
      contractors.push(person);
    } else if (attachUnassigned) {
      // A company with no teams and no reporting lines: its people report to the company itself (its admin), so they
      // hang off the company node instead of floating loose.
      if (!companyReports) {
        companyReports = { id: 'reports:company', kind: 'reports', label: 'Direct reports', lead: null, members: [], managerId: null, order: LAST };
        units.push(companyReports);
      }
      companyReports.members.push(person);
    } else {
      unassigned.push(person);
    }
  }

  const root = { id: 'root', kind: 'root', label: companyName, width: ROOT_W, height: ROOT_H, children: [] };
  const parent = new Map();
  // A person's home can be a floating box (drawn unconnected, never given children): hang off the company instead.
  const placed = new Set(units);
  for (const u of units) {
    const target = home.get(u.managerId);
    parent.set(u.id, target && target !== u && placed.has(target) ? target : root);
  }
  // Break reporting cycles (A → B → A): the first unit that revisits hangs off the company.
  for (const u of units) {
    const seen = new Set([u.id]);
    let p = parent.get(u.id);
    while (p && p !== root) {
      if (seen.has(p.id)) { parent.set(u.id, root); break; }
      seen.add(p.id);
      p = parent.get(p.id);
    }
  }

  for (const u of units) {
    u.children = [];
    if (u.kind === 'manager') { u.width = C; u.height = C + cap; } else sizeBox(u, cap);
  }
  for (const u of units) parent.get(u.id).children.push(u);

  // Sibling order: a unit's rank is its own team order, or the lowest among
  // the teams below it — so a manager sits where their first team belongs.
  const rank = (u) => {
    if (u.rank !== undefined) return u.rank;
    u.rank = Math.min(u.kind === 'team' ? u.order : LAST, ...u.children.map(rank));
    return u.rank;
  };
  const label = (u) => u.label || nameOf(u.person);
  const sortChildren = (u) => {
    u.children.forEach(sortChildren);
    u.children.sort((a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b)));
  };
  root.children.forEach(rank);
  sortChildren(root);

  // Tidy tree, company at the bottom: each subtree is as wide as its children
  // side by side (or itself, if wider); a parent sits centred under them.
  const rowHeight = [];
  const measure = (u, depth) => {
    u.depth = depth;
    rowHeight[depth] = Math.max(rowHeight[depth] || 0, u.height);
    const kids = u.children.reduce((sum, c) => sum + measure(c, depth + 1), 0) + H_GAP * Math.max(0, u.children.length - 1);
    u.span = Math.max(u.width, kids);
    return u.span;
  };
  measure(root, 0);

  floatTeams.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  const floatBoxes = [
    ...floatTeams,
    { id: 'float:contractors', kind: 'floating', contractor: true, label: 'Contractor', lead: null, members: contractors },
    { id: 'float:unassigned', kind: 'floating', label: 'Not in a team', lead: null, members: unassigned },
  ].filter((b) => b.members.length > 0 || b.lead || b.id.startsWith('team:'));
  floatBoxes.forEach((b) => sizeBox(b, cap));
  const floatH = floatBoxes.reduce((m, b) => Math.max(m, b.height), 0);

  const rowBottom = [];
  let y = (floatH ? floatH + V_GAP : 0) + rowHeight.slice(1).reduce((s, h) => s + h + V_GAP, 0) + ROOT_H;
  for (let d = 0; d < rowHeight.length; d += 1) {
    rowBottom[d] = y;
    y -= rowHeight[d] + V_GAP;
  }
  const height = rowBottom[0] + ROOT_STUB;

  const place = (u, left) => {
    const kidsW = u.children.reduce((s, c) => s + c.span, 0) + H_GAP * Math.max(0, u.children.length - 1);
    let x = left + (u.span - kidsW) / 2;
    for (const c of u.children) {
      place(c, x);
      x += c.span + H_GAP;
    }
    u.x = left + (u.span - u.width) / 2;
    u.y = rowBottom[u.depth] - u.height;
  };
  place(root, 0);

  let fx = 0;
  for (const b of floatBoxes) {
    b.x = fx;
    b.y = 0;
    fx += b.width + H_GAP;
  }

  // Circle centres for every seat drawn in a box.
  const positionBox = (b) => {
    const gridW = b.cols * C + (b.cols - 1) * GAP;
    const startX = b.x + (b.width - gridW) / 2;
    const rows = b.members.length ? Math.ceil(b.members.length / b.cols) : 0;
    b.circles = b.members.map((seat, i) => ({
      seat,
      cx: startX + (i % b.cols) * (C + GAP) + R,
      cy: b.y + PAD + Math.floor(i / b.cols) * (C + cap + GAP) + R,
    }));
    b.labelY = b.y + PAD + (rows ? rows * (C + cap) + (rows - 1) * GAP : 0) + LABEL / 2;
    if (b.lead) b.leadCircle = { seat: b.lead, cx: b.x + b.width / 2, cy: b.y + b.height - PAD - cap - R };
  };
  units.filter((u) => u.kind !== 'manager').forEach(positionBox);
  floatBoxes.forEach(positionBox);

  // Arrow ends: a circle's centre with its radius (the arrow stops at the
  // rim), a box's edge, or the company node.
  const lowerEnd = (u) => {
    if (u.kind === 'manager') return { x: u.x + R, y: u.y + R, r: R };
    if (u.leadCircle) return { x: u.leadCircle.cx, y: u.leadCircle.cy, r: R };
    return { x: u.x + u.width / 2, y: u.y + u.height, r: 0 };
  };
  const upperEnd = (u) => {
    if (u.kind === 'root') return { x: u.x + u.width / 2, y: u.y, r: 0 };
    if (u.kind === 'manager') return { x: u.x + R, y: u.y + R, r: R };
    // A box's members sit above its lead, so a unit hanging off it leaves
    // from the box's top edge instead of crossing them.
    return { x: u.x + u.width / 2, y: u.y, r: 0 };
  };
  // From → to, trimmed to each end's rim; the arrowhead sits at `to`.
  const arrow = (id, from, to) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    return { id, x1: from.x + ux * from.r, y1: from.y + uy * from.r, x2: to.x - ux * to.r, y2: to.y - uy * to.r };
  };
  const lines = units.map((u) => arrow(u.id, upperEnd(parent.get(u.id)), lowerEnd(u)));
  // Inside a box with a lead, the lead points to each member.
  for (const b of [...units, ...floatBoxes]) {
    if (!b.leadCircle) continue;
    b.circles.forEach((c, i) => lines.push(arrow(`${b.id}:${i}`, { x: b.leadCircle.cx, y: b.leadCircle.cy, r: R }, { x: c.cx, y: c.cy, r: R })));
  }
  lines.push(arrow('root:stub', { x: root.x + ROOT_W / 2, y: height, r: 0 }, { x: root.x + ROOT_W / 2, y: root.y + ROOT_H, r: 0 }));

  const width = Math.max(root.span, fx - H_GAP, 0);
  return { root, roots: [root], units, floatBoxes, lines, width, height, extraSeats: [] };
}

// ---- Group chart: one group superadmin at the bottom, every company above, each company's people above that.
const COMPANY_GAP = 110;
const GROUP_ROOT_W = 176;
const ADMIN_CAPTION = 34;

function arrowLine(id, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return { id, x1: from.x + ux * from.r, y1: from.y + uy * from.r, x2: to.x - ux * to.r, y2: to.y - uy * to.r };
}

/**
 * Every company is laid out exactly like the single-company team chart, side by side with their company
 * nodes on one line; the group superadmin (the same person is the admin of each company) sits below
 * them all with an arrow up to every company. A company that is not live yet shows as a dashed
 * "Coming soon" node with nobody under it.
 */
export function layoutGroupChart(companies, adminName, { captions = false } = {}) {
  // "Coming soon" only while the company has nothing in it: once teams or people are added they must show, flag or not.
  const soonOf = (c) => Boolean(c.org.enabled_modules?.includes('coming_soon')) && !(c.roots || []).length && !(c.teams || []).length;
  // A company with no teams has nothing to draw its people under, so they hang off the company (its admin is the group superadmin).
  const parts = companies.map((c) => ({ c, chart: layoutTeamChart({ roots: soonOf(c) ? [] : c.roots, teams: soonOf(c) ? [] : c.teams || [] }, c.org.name, { attachUnassigned: !(c.teams || []).length, companyAdminId: soonOf(c) ? null : c.company_admin_id, captions }) }));
  const top = Math.max(...parts.map((p) => p.chart.height), ROOT_H + ROOT_STUB);
  const units = [];
  const floatBoxes = [];
  const lines = [];
  const roots = [];
  let x = 0;
  for (const { c, chart } of parts) {
    const soon = soonOf(c);
    const dx = x + (soon ? 0 : 0);
    const dy = top - chart.height;
    const shiftBox = (b) => {
      b.x += dx;
      b.y += dy;
      if (b.labelY !== undefined) b.labelY += dy;
      b.circles?.forEach((k) => { k.cx += dx; k.cy += dy; });
      if (b.leadCircle) { b.leadCircle.cx += dx; b.leadCircle.cy += dy; }
    };
    chart.units.forEach(shiftBox);
    chart.floatBoxes.forEach(shiftBox);
    units.push(...chart.units);
    floatBoxes.push(...chart.floatBoxes);
    chart.lines.filter((l) => l.id !== 'root:stub').forEach((l) => lines.push({ ...l, id: `${c.org.id}:${l.id}`, x1: l.x1 + dx, x2: l.x2 + dx, y1: l.y1 + dy, y2: l.y2 + dy }));
    const root = chart.root;
    const widen = (GROUP_ROOT_W - ROOT_W) / 2;
    roots.push({ id: `root:${c.org.id}`, x: root.x + dx - widen, y: root.y + dy, width: GROUP_ROOT_W, soon, label: soon ? `${c.org.name} - Coming soon` : `${c.org.name} (${c.headcount})` });
    x += Math.max(chart.width, GROUP_ROOT_W) + COMPANY_GAP;
  }
  const width = Math.max(x - COMPANY_GAP, C);
  const adminCx = width / 2;
  const adminCy = top + V_GAP + R;
  const admin = { seat: { person: { name: adminName }, name: adminName, vacant: false }, cx: adminCx, cy: adminCy, caption: 'Group Super Admin - admin of every company' };
  for (const r of roots) lines.push(arrowLine(`admin:${r.id}`, { x: adminCx, y: adminCy, r: R }, { x: r.x + r.width / 2, y: r.y + ROOT_H, r: 0 }));
  return { root: null, roots, units, floatBoxes, lines, width, height: adminCy + R + ADMIN_CAPTION, extraSeats: [admin] };
}


function circleClass(seat) {
  if (seat.vacant) return 'border-slate-700 bg-[#c9a7e0]';
  if (seat.employment_status === 'notice_period') return 'border-amber-600 bg-amber-200';
  if (seat.employment_status === 'pending_onboarding') return 'border-dashed border-slate-700 bg-[#9fc9f0]';
  return 'border-slate-700 bg-[#9fc9f0]';
}

function Seat({ seat, cx, cy, showOffice = false }) {
  const office = seat.vacant ? seat.office : seat.location?.name;
  const title = seat.vacant
    ? ['Open position', seat.office].filter(Boolean).join(' · ')
    : [nameOf(seat), seat.designation?.name, seat.employee_code, seat.location?.name].filter(Boolean).join(' · ');
  return (
    <>
    <div
      className={`absolute flex items-center justify-center rounded-full border p-1.5 text-center ${circleClass(seat)}`}
      style={{ left: cx - R, top: cy - R, width: C, height: C }}
      title={title}
    >
      {!seat.vacant && <span className="line-clamp-3 break-words text-[9.5px] font-semibold leading-tight text-slate-900">{nameOf(seat)}</span>}
    </div>
    {showOffice && (
      <p
        className={`absolute line-clamp-2 break-words rounded bg-white/90 px-0.5 text-center text-[9px] leading-[11px] ${office ? 'text-slate-800' : 'italic text-slate-500'}`}
        style={{ left: cx - R - 7, top: cy + R + 2, width: C + 14 }}
        title={office || 'No office set'}
      >
        {office || 'No office'}
      </p>
    )}
    </>
  );
}

// People drawn in a box (lead + members), and its open (vacant) seats.
const seatsOf = (unit) => [...(unit.lead ? [unit.lead] : []), ...(unit.members || [])];
const headcount = (unit) => seatsOf(unit).filter((s) => !s.vacant).length;
const vacancies = (unit) => seatsOf(unit).filter((s) => s.vacant).length;
const newHires = (unit) => seatsOf(unit).filter((s) => !s.vacant && s.employment_status === 'pending_onboarding').length;

function Box({ unit }) {
  const border = unit.contractor ? 'border-[3px] border-sky-400' : unit.kind === 'reports' ? 'border border-dashed border-slate-500' : 'border border-slate-600';
  const current = headcount(unit);
  const hires = newHires(unit);
  const open = vacancies(unit);
  return (
    <>
      <div className={`absolute bg-[#fde59a] ${border}`} style={{ left: unit.x, top: unit.y, width: unit.width, height: unit.height }} />
      <p
        className="absolute truncate px-2 text-center text-[10.5px] font-bold text-slate-900"
        style={{ left: unit.x, top: unit.labelY - 8, width: unit.width, lineHeight: '16px' }}
        title={`${unit.label} — ${current} current${hires ? ` (${hires} new hire${hires === 1 ? '' : 's'})` : ''}${open ? `, ${open} open → target ${current + open}` : ''}`}
      >
        {unit.label} ({current}{hires ? ` · ${hires} new` : ''}{open ? ` · ${open} open → ${current + open}` : ''})
      </p>
    </>
  );
}

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.2];

/**
 * Team view: each HR team is a box — members over the team name over the
 * lead — hanging off the manager it reports to, down to the company at the
 * bottom, with teams nobody manages yet and contractors above the tree.
 * Reporting lines are still manager_id; teams, leads, reports-to, open
 * positions and order come from People → HR Settings → Teams.
 */
export default function TeamChart({ data, companyName, group, hint = 'Teams, leads, reports-to, open positions and order: People → HR Settings → Teams.' }) {
  // The group chart puts every company side by side: with many companies start zoomed out so they all fit on screen.
  const [zoom, setZoom] = useState(group ? (group.companies.length > 5 ? 0 : 2) : 3);
  const [showOffice, setShowOffice] = useSavedState('orgChart.showOffice', false);
  const chart = useMemo(
    () => (group ? layoutGroupChart(group.companies, group.adminName, { captions: showOffice }) : layoutTeamChart(data, companyName, { captions: showOffice })),
    [data, companyName, group, showOffice]
  );
  const scale = ZOOMS[zoom];
  const boxes = [...chart.units.filter((u) => u.kind !== 'manager'), ...chart.floatBoxes];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-tertiary-500">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-slate-700 bg-[#9fc9f0]" /> Employee</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-slate-700 bg-[#c9a7e0]" /> Open position</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-dashed border-slate-700 bg-[#9fc9f0]" /> New hire</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-amber-600 bg-amber-200" /> Notice period</span>
          <span>{hint}</span>
        </div>
        <label className="ml-auto flex items-center gap-1.5 text-sm text-tertiary-700">
          <input type="checkbox" checked={showOffice} onChange={(e) => setShowOffice(e.target.checked)} data-testid="org-show-office" />
          Show office
        </label>
        <div className="inline-flex items-center rounded-lg border border-tertiary-200 bg-white shadow-sm">
          <button type="button" className="p-1.5 text-tertiary-600 hover:bg-tertiary-50 disabled:opacity-40" onClick={() => setZoom((z) => z - 1)} disabled={zoom === 0} aria-label="Zoom out"><Minus className="h-3.5 w-3.5" /></button>
          <span className="w-10 text-center tabular-nums text-tertiary-700">{Math.round(scale * 100)}%</span>
          <button type="button" className="p-1.5 text-tertiary-600 hover:bg-tertiary-50 disabled:opacity-40" onClick={() => setZoom((z) => z + 1)} disabled={zoom === ZOOMS.length - 1} aria-label="Zoom in"><Plus className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className="overflow-auto rounded-xl border border-tertiary-200 bg-[#e8e8e8] p-8">
        <div style={{ width: chart.width * scale, height: chart.height * scale }}>
          <div className="relative origin-top-left" style={{ width: chart.width, height: chart.height, transform: `scale(${scale})` }}>
            {boxes.map((b) => <Box key={b.id} unit={b} />)}
            <svg className="pointer-events-none absolute inset-0 overflow-visible" width={chart.width} height={chart.height} aria-hidden="true">
              <defs>
                <marker id="org-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="#1e293b" />
                </marker>
              </defs>
              {chart.lines.map((l) => (
                <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#1e293b" strokeWidth="1" markerEnd="url(#org-arrow)" />
              ))}
            </svg>
            {boxes.flatMap((b) => [
              ...b.circles.map((c, i) => <Seat key={`${b.id}:${i}`} seat={c.seat} cx={c.cx} cy={c.cy} showOffice={showOffice} />),
              ...(b.leadCircle ? [<Seat key={`${b.id}:lead`} seat={b.leadCircle.seat} cx={b.leadCircle.cx} cy={b.leadCircle.cy} showOffice={showOffice} />] : []),
            ])}
            {chart.units.filter((u) => u.kind === 'manager').map((u) => <Seat key={u.id} seat={u.person} cx={u.x + R} cy={u.y + R} showOffice={showOffice} />)}
            {chart.roots.map((r) => (
              <div
                key={r.id || 'root'}
                className={`absolute flex items-center justify-center rounded-lg border px-2 text-center text-[11px] font-bold text-slate-900 ${r.soon ? 'border-dashed border-slate-400 bg-slate-100 text-slate-500' : 'border-slate-700 bg-[#9ee0b8]'}`}
                style={{ left: r.x, top: r.y, width: r.width || ROOT_W, height: ROOT_H }}
                title={r.label || companyName}
              >
                <span className="truncate">{r.label || companyName}</span>
              </div>
            ))}
            {chart.extraSeats.map((e) => (
              <div key="group-admin">
                <Seat seat={e.seat} cx={e.cx} cy={e.cy} />
                <p className="absolute text-center text-[11px] font-bold text-slate-800" style={{ left: e.cx - 130, top: e.cy + R + 6, width: 260 }}>{e.caption}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
