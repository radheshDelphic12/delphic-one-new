const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const outbox = require('../../lib/email/outbox');
const { isMasterWorkspace } = require('../../middleware/requireMasterWorkspace');
const { projectListWhere } = require('../../lib/projectScope');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');
const { addMinutes } = require('./clock');

// Escalations: something needs immediate attention. It has a priority with time limits, an owner ("I'm on it"), and every step is
// mailed to the people it concerns (never to clients). A minute job moves it up when nobody answers in time.

const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
const PRIORITY_NAMES = { P1: 'Critical', P2: 'High', P3: 'Medium', P4: 'Low' };
const GROUPS = ['it_team', 'management', 'project_team', 'project_leads', 'manager'];
const LINK_TYPES = ['general', 'project', 'pm_project', 'pm_ticket', 'requirement', 'client'];
// What an escalation can be linked to, any number of each: the client, the projects, the contracts and the resources (people) involved.
const LINK_KINDS = ['client', 'project', 'contract', 'resource'];
const OPEN_STATUSES = ['open', 'acknowledged', 'in_progress'];
const DEFAULT_CATEGORIES = ['Server / app down', 'Security', 'Deployment failed', 'Data issue', 'Access', 'Client complaint', 'Delivery delay', 'Other'];
const DEFAULT_RULES = {
  P1: { ack_minutes: 15, resolve_minutes: 240, business_hours: false, update_minutes: 60, notify: ['it_team', 'management', 'project_team', 'manager'] },
  P2: { ack_minutes: 60, resolve_minutes: 1440, business_hours: false, update_minutes: 0, notify: ['project_team', 'manager'] },
  P3: { ack_minutes: 240, resolve_minutes: 1620, business_hours: true, update_minutes: 0, notify: ['project_leads'] },
  P4: { ack_minutes: 540, resolve_minutes: 3780, business_hours: true, update_minutes: 0, notify: [] },
};
const ALLOWED_ATTACHMENT_EXT = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.log', '.png', '.jpg', '.jpeg', '.webp'];

const text = (max) => z.string().trim().max(max);
const uuidList = z.array(z.string().uuid()).max(200);
const createSchema = z.object({
  title: text(160).min(3),
  description: text(5000).min(3),
  impact: text(1000).optional(),
  priority: z.enum(PRIORITIES),
  category: text(60).min(1),
  link_type: z.enum(LINK_TYPES).default('general'),
  link_id: z.string().uuid().optional(),
  links: z.array(z.object({ kind: z.enum(LINK_KINDS), id: z.string().uuid() })).max(80).optional(),
  owner_id: z.string().uuid().optional(),
  extra_user_ids: uuidList.optional(),
  notify_everyone: z.boolean().optional(),
});
const actionSchema = z.object({
  action: z.enum(['acknowledge', 'start', 'update', 'resolve', 'close', 'reopen', 'assign', 'priority', 'add_people']),
  note: text(5000).optional(),
  root_cause: text(3000).optional(),
  prevention: text(3000).optional(),
  owner_id: z.string().uuid().optional(),
  priority: z.enum(PRIORITIES).optional(),
  user_ids: uuidList.optional(),
});
const ruleSchema = z.object({
  ack_minutes: z.number().int().min(5).max(20000),
  resolve_minutes: z.number().int().min(15).max(100000),
  business_hours: z.boolean(),
  update_minutes: z.number().int().min(0).max(10000),
  notify: z.array(z.enum(GROUPS)),
});
const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  it_team: uuidList.optional(),
  management: uuidList.optional(),
  priorities: z.object({ P1: ruleSchema, P2: ruleSchema, P3: ruleSchema, P4: ruleSchema }).partial().optional(),
  categories: z.array(text(60).min(1)).min(1).max(40).optional(),
});

const unique = (list) => [...new Set(list.filter(Boolean))];
const code = (n) => `ESC-${String(n).padStart(4, '0')}`;

// ---- settings

async function settingsOf(orgId) {
  const row = await prisma.escalationSetting.findUnique({ where: { org_id: orgId } });
  const rules = {};
  for (const p of PRIORITIES) rules[p] = { ...DEFAULT_RULES[p], ...(row?.priorities?.[p] || {}) };
  return {
    enabled: row?.enabled ?? (await isMasterWorkspace(orgId)),
    it_team: row?.it_team || [],
    management: row?.management || [],
    priorities: rules,
    categories: row?.categories?.length ? row.categories : DEFAULT_CATEGORIES,
  };
}

async function saveSettings(orgId, body) {
  const current = await prisma.escalationSetting.findUnique({ where: { org_id: orgId } });
  const data = { ...body };
  if (body.priorities) data.priorities = { ...(current?.priorities || {}), ...body.priorities };
  for (const key of ['it_team', 'management']) {
    if (!body[key]) continue;
    const found = await prisma.orgMembership.findMany({ where: { id: { in: body[key] }, org_id: orgId, left_at: null }, select: { id: true } });
    data[key] = found.map((m) => m.id);
  }
  await prisma.escalationSetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  return settingsOf(orgId);
}

// ---- people

// Every active member of the company.
async function members(orgId) {
  const rows = await prisma.orgMembership.findMany({
    where: { org_id: orgId, left_at: null, employment_status: { not: 'terminated' }, person: { active: true } },
    select: { id: true, role: true, manager_id: true, person: { select: { id: true, name: true, email: true } } },
    orderBy: { person: { name: 'asc' } },
  });
  return rows.map((m) => ({ membership_id: m.id, user_id: m.person.id, name: m.person.name, email: m.person.email, role: m.role, manager_id: m.manager_id }));
}

// Who belongs to what the escalation is about: { team, leads } as user ids. Every link counts: the old single link and each client, project,
// contract and resource linked to it.
async function linkPeople(orgId, e, all) {
  const byMembership = new Map(all.map((m) => [m.membership_id, m.user_id]));
  const active = new Set(all.map((m) => m.user_id));
  const userOf = (ids) => unique(ids.map((id) => byMembership.get(id)));
  const team = [];
  const leads = [];
  const add = (r) => { team.push(...r.team); leads.push(...r.leads); };

  const ofAccounts = async (accountIds) => {
    if (!accountIds.length) return { team: [], leads: [] };
    const accounts = await prisma.account.findMany({ where: { id: { in: accountIds }, org_id: orgId }, select: { owner_id: true } });
    const assigned = await prisma.projectMemberAssignment.findMany({ where: { org_id: orgId, account_id: { in: accountIds } }, select: { org_membership_id: true } });
    const lead = unique(accounts.map((a) => a.owner_id)).filter((id) => active.has(id));
    return { team: unique([...userOf(assigned.map((a) => a.org_membership_id)), ...lead]), leads: lead };
  };

  const rows = e.id ? await prisma.escalationLink.findMany({ where: { escalation_id: e.id }, select: { kind: true, ref_id: true } }) : [];
  const links = [...rows.map((r) => ({ kind: r.kind, id: r.ref_id })), ...(e.link_id && ['project', 'client'].includes(e.link_type) ? [{ kind: e.link_type, id: e.link_id }] : [])];
  const idsOf = (kind) => unique(links.filter((l) => l.kind === kind).map((l) => l.id));

  const projectIds = idsOf('project');
  add(await ofAccounts(projectIds));
  // a client: its owner and everybody allocated to any of its projects
  const clientIds = idsOf('client');
  if (clientIds.length) {
    const projects = await prisma.account.findMany({ where: { org_id: orgId, client_account_id: { in: clientIds } }, select: { id: true } });
    add(await ofAccounts(unique([...clientIds, ...projects.map((p) => p.id)])));
  }
  // a contract: the contract's lead, or (a project's own contract) that project's people
  const contractIds = idsOf('contract');
  if (contractIds.length) {
    const contracts = await prisma.contract.findMany({ where: { id: { in: contractIds }, org_id: orgId }, select: { lead_id: true } });
    const leadUsers = unique(contracts.map((c) => c.lead_id)).filter((id) => active.has(id));
    add({ team: leadUsers, leads: leadUsers });
    add(await ofAccounts(contractIds));
  }
  // the resources involved are part of the team
  team.push(...userOf(idsOf('resource')));

  if (e.link_id && (e.link_type === 'pm_project' || e.link_type === 'pm_ticket')) {
    let projectId = e.link_id;
    let assignee = [];
    if (e.link_type === 'pm_ticket') {
      const t = await prisma.pmTicket.findFirst({ where: { id: e.link_id, org_id: orgId }, select: { project_id: true, assignee_membership_id: true } });
      if (t) { projectId = t.project_id; assignee = [t.assignee_membership_id]; }
      else projectId = null;
    }
    const project = projectId ? await prisma.pmProject.findFirst({ where: { id: projectId, org_id: orgId }, select: { owner_membership_id: true, members: { select: { membership_id: true, role: true } } } }) : null;
    const members = project?.members || [];
    const projectLeads = userOf([project?.owner_membership_id, ...members.filter((m) => m.role === 'lead').map((m) => m.membership_id), ...assignee]);
    add({ team: unique([...userOf(members.map((m) => m.membership_id)), ...projectLeads]), leads: projectLeads });
  }
  if (e.link_id && e.link_type === 'requirement') {
    const reqRows = await prisma.requirementAssignment.findMany({ where: { requirement_id: e.link_id, unassigned_at: null }, select: { user_id: true } });
    const ids = unique(reqRows.map((r) => r.user_id));
    add({ team: ids, leads: ids });
  }
  return { team: unique(team), leads: unique(leads) };
}

async function groupsFor(orgId, e, settings, all) {
  const byMembership = new Map(all.map((m) => [m.membership_id, m]));
  const userOf = (ids) => unique(ids.map((id) => byMembership.get(id)?.user_id));
  const link = await linkPeople(orgId, e, all);
  const managerOf = (userId) => byMembership.get(all.find((m) => m.user_id === userId)?.manager_id)?.user_id;
  const admins = all.filter((m) => m.role === 'admin').map((m) => m.user_id);
  return {
    it_team: userOf(settings.it_team),
    management: unique([...admins, ...userOf(settings.management)]),
    project_team: link.team,
    project_leads: link.leads,
    manager: unique([managerOf(e.raised_by), managerOf(e.owner_id)]),
  };
}

// The people a priority's rules name, plus the owner and anyone added by hand. Never only the raiser.
async function recipientsOf(orgId, e, settings, all) {
  const groups = await groupsFor(orgId, e, settings, all);
  let ids = settings.priorities[e.priority].notify.flatMap((g) => groups[g] || []);
  if (!ids.some((id) => id !== e.raised_by)) ids = groups.it_team.length ? groups.it_team : groups.management;
  return unique([...ids, e.owner_id, ...e.extra_user_ids]);
}

// ---- mail and bell

const stamp = (d) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
const appUrl = () => String(env.corsOrigin || '').split(',')[0].trim().replace(/\/$/, '');

const KIND_NAME = { client: 'Client', project: 'Project', contract: 'Contract', resource: 'Resource' };
/** The things an escalation is about, as short lines: each linked client / project / contract / resource, then the old single link when it is not a copy of one. */
function aboutOf(e, links = []) {
  const lines = links.map((l) => `${KIND_NAME[l.kind] || l.kind}: ${l.label}`);
  if (e.link_label && !['project', 'client'].includes(e.link_type)) lines.push(e.link_label);
  return lines;
}

/** One mail for the whole list (so a reply reaches everyone) and a bell notification each. Never throws. */
async function tell(e, { all, to, cc = [], headline, note, type = 'escalation_updated', actorId = null }) {
  try {
    const links = await prisma.escalationLink.findMany({ where: { escalation_id: e.id }, orderBy: { created_at: 'asc' }, select: { kind: true, label: true } });
    const byUser = new Map(all.map((m) => [m.user_id, m]));
    const toList = unique(to).map((id) => byUser.get(id)).filter(Boolean);
    if (!toList.length) return;
    const nameOf = (id) => byUser.get(id)?.name;
    const lines = [
      headline,
      '',
      `${code(e.number)}: ${e.title}`,
      `Priority: ${e.priority} ${PRIORITY_NAMES[e.priority]}`,
      `Category: ${e.category}`,
      ...(aboutOf(e, links).length ? [`About: ${aboutOf(e, links).join('; ')}`] : []),
      `Raised by: ${nameOf(e.raised_by) || 'Unknown'} on ${stamp(e.created_at)} IST`,
      `Owner: ${nameOf(e.owner_id) || 'Nobody yet'}`,
      ...(e.status === 'open' ? [`Please respond by: ${stamp(e.ack_due_at)} IST`] : []),
      ...(OPEN_STATUSES.includes(e.status) ? [`Resolve by: ${stamp(e.resolve_due_at)} IST`] : []),
      ...(note ? ['', note] : []),
      ...(e.impact ? ['', `Impact: ${e.impact}`] : []),
      '',
      e.description,
      '',
      `Open it: ${appUrl()}/escalations?open=${e.id}`,
    ];
    await outbox.enqueue(prisma, {
      orgId: e.org_id,
      kind: 'escalation',
      to: toList.map((m) => ({ email: m.email, name: m.name })),
      cc: unique(cc).map((id) => byUser.get(id)).filter(Boolean).map((m) => ({ email: m.email, name: m.name })),
      subject: e.subject,
      text: lines.join('\n'),
    });
    const { notify } = require('../../lib/notifications');
    await notify(prisma, {
      type, actorId, recipientIds: unique([...to, ...cc]),
      context: { skipAdmins: true, orgId: e.org_id, escalationId: e.id, escalationCode: code(e.number), escalationTitle: e.title, priority: e.priority, headline },
    });
  } catch (err) {
    logger.error('escalation_tell_failed', { escalation: e.id, err });
  }
}

// ---- reading

function view(e, names, now = new Date(), links = []) {
  const open = OPEN_STATUSES.includes(e.status);
  return {
    id: e.id,
    number: e.number,
    code: code(e.number),
    title: e.title,
    description: e.description,
    impact: e.impact,
    priority: e.priority,
    category: e.category,
    status: e.status,
    link_type: e.link_type,
    link_id: e.link_id,
    link_label: e.link_label,
    links: links.map((l) => ({ kind: l.kind, id: l.ref_id, label: l.label })),
    raised_by: e.raised_by,
    raised_by_name: names.get(e.raised_by) || 'Unknown',
    owner_id: e.owner_id,
    owner_name: e.owner_id ? names.get(e.owner_id) || 'Unknown' : null,
    ack_due_at: e.ack_due_at,
    resolve_due_at: e.resolve_due_at,
    acknowledged_at: e.acknowledged_at,
    resolved_at: e.resolved_at,
    closed_at: e.closed_at,
    resolution: e.resolution,
    root_cause: e.root_cause,
    prevention: e.prevention,
    escalation_level: e.escalation_level,
    created_at: e.created_at,
    ack_late: (e.acknowledged_at || (open ? now : e.resolved_at || now)) > e.ack_due_at,
    resolve_late: (e.resolved_at || now) > e.resolve_due_at,
  };
}

async function namesFor(ids) {
  const rows = await prisma.user.findMany({ where: { id: { in: unique(ids) } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function list(orgId, actor) {
  const rows = await prisma.escalation.findMany({ where: { org_id: orgId, deleted_at: null }, orderBy: { created_at: 'desc' }, take: 2000 });
  const names = await namesFor(rows.flatMap((r) => [r.raised_by, r.owner_id]));
  const linkRows = await prisma.escalationLink.findMany({ where: { org_id: orgId, escalation_id: { in: rows.map((r) => r.id) } }, orderBy: { created_at: 'asc' } });
  const linksBy = new Map();
  for (const l of linkRows) linksBy.set(l.escalation_id, [...(linksBy.get(l.escalation_id) || []), l]);
  const rank = (r) => (OPEN_STATUSES.includes(r.status) ? 0 : 1);
  // open ones first, most urgent on top; the rest newest first
  return rows.map((r) => ({ ...view(r, names, new Date(), linksBy.get(r.id) || []), can_delete: rightsOf(r, actor).delete })).sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.priority.localeCompare(b.priority) || a.resolve_due_at - b.resolve_due_at : b.created_at - a.created_at));
}

function rightsOf(e, actor) {
  const lead = actor.isAdmin || e.owner_id === actor.userId;
  const raiser = e.raised_by === actor.userId;
  const open = OPEN_STATUSES.includes(e.status);
  return {
    acknowledge: e.status === 'open' && (!e.owner_id || lead),
    start: e.status === 'acknowledged' && lead,
    update: e.status !== 'closed',
    resolve: open && lead,
    close: e.status === 'resolved' && (lead || raiser),
    reopen: ['resolved', 'closed'].includes(e.status) && (lead || raiser),
    assign: open && lead,
    priority: open && lead,
    add_people: open && (lead || raiser),
    // an admin at any time; the raiser only while nobody has taken it up (raised by mistake)
    delete: actor.isAdmin || (raiser && e.status === 'open' && !e.acknowledged_at),
  };
}

async function detail(orgId, id, actor) {
  const e = await prisma.escalation.findFirst({ where: { id, org_id: orgId, deleted_at: null }, include: { events: { orderBy: { created_at: 'asc' } }, attachments: { orderBy: { created_at: 'asc' } }, links: { orderBy: { created_at: 'asc' } } } });
  if (!e) return null;
  const settings = await settingsOf(orgId);
  const all = await members(orgId);
  const mailed = await recipientsOf(orgId, e, settings, all);
  const names = await namesFor([e.raised_by, e.owner_id, ...mailed, ...e.events.map((v) => v.actor_id), ...e.attachments.map((a) => a.uploaded_by)]);
  return {
    ...view(e, names, new Date(), e.links),
    people: mailed.map((userId) => ({ user_id: userId, name: names.get(userId) || 'Unknown' })),
    events: e.events.map((v) => ({ id: v.id, action: v.action, note: v.note, by: v.actor_id ? names.get(v.actor_id) || 'Unknown' : 'Delphic One', created_at: v.created_at })),
    attachments: e.attachments.map((a) => ({ id: a.id, name: a.name, by: names.get(a.uploaded_by) || 'Unknown', created_at: a.created_at })),
    can: rightsOf(e, actor),
  };
}

// What an escalation can be about.
async function linkOptions(orgId) {
  const [projects, pmProjects, pmTickets, requirements, clients, contracts, resources] = await Promise.all([
    prisma.account.findMany({ where: projectListWhere(orgId), select: { id: true, name: true, project_name: true, agreement_start_date: true, agreement_end_date: true, contract_status: true }, orderBy: { name: 'asc' }, take: 1000 }),
    prisma.pmProject.findMany({ where: { org_id: orgId }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }),
    prisma.pmTicket.findMany({ where: { org_id: orgId, resolved_at: null }, select: { id: true, number: true, title: true, project: { select: { code: true } } }, orderBy: { created_at: 'desc' }, take: 500 }),
    prisma.requirement.findMany({ where: { org_id: orgId, status: 'open' }, select: { id: true, title: true, account: { select: { name: true } } }, orderBy: { title: 'asc' }, take: 1000 }),
    prisma.account.findMany({ where: { org_id: orgId, type: 'client' }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 2000 }),
    prisma.contract.findMany({ where: { org_id: orgId }, select: { id: true, title: true, counterparty_name: true }, orderBy: { title: 'asc' }, take: 1000 }),
    prisma.orgMembership.findMany({ where: { org_id: orgId, employment_status: { in: WORKING_STATUSES } }, select: { id: true, employee_code: true, person: { select: { name: true } } }, take: 3000 }),
  ]);
  const day = (d) => d.toISOString().slice(0, 10);
  // A project's own contract is the client agreement it runs under (its start / end dates), plus any contract kept in the Contracts module.
  const agreements = projects.filter((p) => p.agreement_start_date).map((p) => ({ id: p.id, label: `${p.project_name || p.name} - agreement ${day(p.agreement_start_date)}${p.agreement_end_date ? ` to ${day(p.agreement_end_date)}` : ''}${p.contract_status === 'completed' ? ' (completed)' : p.contract_status === 'on_hold' ? ' (on hold)' : ''}` }));
  return {
    project: projects.map((p) => ({ id: p.id, label: p.project_name || p.name })),
    pm_project: pmProjects.map((p) => ({ id: p.id, label: `${p.code} ${p.name}` })),
    pm_ticket: pmTickets.map((t) => ({ id: t.id, label: `${t.project.code}-${t.number} ${t.title}` })),
    requirement: requirements.map((r) => ({ id: r.id, label: r.account?.name ? `${r.title} (${r.account.name})` : r.title })),
    client: clients.map((c) => ({ id: c.id, label: c.name })),
    contract: [...contracts.map((c) => ({ id: c.id, label: `${c.title} - ${c.counterparty_name}` })), ...agreements].sort((a, b) => a.label.localeCompare(b.label)),
    resource: resources.filter((m) => m.person?.name).map((m) => ({ id: m.id, label: m.employee_code ? `${m.person.name} (${m.employee_code})` : m.person.name })).sort((a, b) => a.label.localeCompare(b.label)),
  };
}

// ---- changes

const addEvent = (e, actorId, action, note) => prisma.escalationEvent.create({ data: { org_id: e.org_id, escalation_id: e.id, actor_id: actorId, action, note: note || null } });

const dueDates = (from, rule) => ({ ack_due_at: addMinutes(from, rule.ack_minutes, rule.business_hours), resolve_due_at: addMinutes(from, rule.resolve_minutes, rule.business_hours) });

async function create(orgId, actor, body, now = new Date()) {
  const settings = await settingsOf(orgId);
  if (!settings.categories.includes(body.category)) return { error: 'bad_category' };
  const all = await members(orgId);
  const known = new Set(all.map((m) => m.user_id));
  if (body.owner_id && !known.has(body.owner_id)) return { error: 'person_not_found' };
  let link = { link_type: 'general', link_id: null, link_label: null };
  if (body.link_type !== 'general') {
    const found = (await linkOptions(orgId))[body.link_type].find((o) => o.id === body.link_id);
    if (!found) return { error: 'link_not_found' };
    link = { link_type: body.link_type, link_id: found.id, link_label: found.label };
  }
  // every client / project / contract / resource it is about (the old single project / client link counts too)
  const wanted = [...(body.links || []), ...(['project', 'client'].includes(body.link_type) && body.link_id ? [{ kind: body.link_type, id: body.link_id }] : [])];
  const options = wanted.length ? await linkOptions(orgId) : null;
  const linkRows = [];
  for (const w of wanted) {
    if (linkRows.some((r) => r.kind === w.kind && r.ref_id === w.id)) continue;
    const found = options[w.kind].find((o) => o.id === w.id);
    if (!found) return { error: 'link_not_found' };
    linkRows.push({ org_id: orgId, kind: w.kind, ref_id: found.id, label: found.label });
  }
  const counter = await prisma.escalationSetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, seq: 1 }, update: { seq: { increment: 1 } } });
  const extra = unique([...(body.extra_user_ids || []), ...(body.notify_everyone ? all.map((m) => m.user_id) : [])]).filter((id) => known.has(id));
  const e = await prisma.escalation.create({
    data: {
      org_id: orgId,
      number: counter.seq,
      title: body.title,
      description: body.description,
      impact: body.impact || null,
      priority: body.priority,
      category: body.category,
      ...link,
      raised_by: actor.userId,
      owner_id: body.owner_id || null,
      extra_user_ids: extra,
      subject: `[${body.priority}][${code(counter.seq)}] ${body.title}`,
      ...dueDates(now, settings.priorities[body.priority]),
      created_at: now,
      last_update_at: now,
    },
  });
  if (linkRows.length) await prisma.escalationLink.createMany({ data: linkRows.map((r) => ({ ...r, escalation_id: e.id })) });
  await addEvent(e, actor.userId, 'raised', null);
  await tell(e, { all, to: await recipientsOf(orgId, e, settings, all), cc: [actor.userId], headline: `${actor.name} raised an escalation that needs attention.`, type: 'escalation_raised', actorId: actor.userId });
  return { id: e.id };
}

async function act(orgId, id, actor, body, now = new Date()) {
  const e = await prisma.escalation.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!e) return null;
  if (!rightsOf(e, actor)[body.action]) return { error: 'not_allowed' };
  const settings = await settingsOf(orgId);
  const all = await members(orgId);
  const person = (userId) => all.find((m) => m.user_id === userId);
  const data = { last_update_at: now };
  const note = body.note || null;
  let headline;
  switch (body.action) {
    case 'acknowledge':
      Object.assign(data, { status: 'acknowledged', acknowledged_at: e.acknowledged_at || now, owner_id: actor.userId });
      headline = `${actor.name} is on it.`;
      break;
    case 'start':
      data.status = 'in_progress';
      headline = `${actor.name} started working on it.`;
      break;
    case 'update':
      if (!note) return { error: 'note_required' };
      headline = `${actor.name} added an update.`;
      break;
    case 'resolve':
      if (!note) return { error: 'note_required' };
      if (['P1', 'P2'].includes(e.priority) && !(body.root_cause && body.prevention)) return { error: 'root_cause_required' };
      Object.assign(data, { status: 'resolved', resolved_at: now, acknowledged_at: e.acknowledged_at || now, owner_id: e.owner_id || actor.userId, resolution: note, root_cause: body.root_cause || null, prevention: body.prevention || null });
      headline = `${actor.name} resolved it.`;
      break;
    case 'close':
      Object.assign(data, { status: 'closed', closed_at: now });
      headline = `${actor.name} closed it.`;
      break;
    case 'reopen':
      if (!note) return { error: 'note_required' };
      // a new round: fresh time limits from now
      Object.assign(data, { status: 'open', acknowledged_at: null, resolved_at: null, closed_at: null, resolve_alert_at: null, escalation_level: 0, ...dueDates(now, settings.priorities[e.priority]) });
      headline = `${actor.name} reopened it.`;
      break;
    case 'assign':
      if (!person(body.owner_id)) return { error: 'person_not_found' };
      data.owner_id = body.owner_id;
      headline = `${actor.name} made ${person(body.owner_id).name} the owner.`;
      break;
    case 'priority':
      if (!body.priority || body.priority === e.priority) return { error: 'bad_priority' };
      Object.assign(data, { priority: body.priority, resolve_alert_at: null, escalation_level: 0, ...dueDates(e.created_at, settings.priorities[body.priority]) });
      headline = `${actor.name} changed the priority from ${e.priority} to ${body.priority}.`;
      break;
    case 'add_people': {
      const added = unique(body.user_ids || []).filter((u) => person(u) && !e.extra_user_ids.includes(u));
      if (!added.length) return { error: 'person_not_found' };
      data.extra_user_ids = [...e.extra_user_ids, ...added];
      headline = `${actor.name} added ${added.map((u) => person(u).name).join(', ')}.`;
      break;
    }
    default:
      return { error: 'not_allowed' };
  }
  const next = await prisma.escalation.update({ where: { id: e.id }, data });
  await addEvent(next, actor.userId, body.action, note || (['assign', 'priority', 'add_people'].includes(body.action) ? headline : null));
  const extraNote = [note, body.action === 'resolve' && body.root_cause ? `Root cause: ${body.root_cause}` : '', body.action === 'resolve' && body.prevention ? `So it does not happen again: ${body.prevention}` : ''].filter(Boolean).join('\n');
  await tell(next, { all, to: unique([...(await recipientsOf(orgId, next, settings, all)), next.raised_by]), headline, note: extraNote, actorId: actor.userId });
  return { id: e.id };
}

async function remove(orgId, id, actor, now = new Date()) {
  const e = await prisma.escalation.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!e) return null;
  if (!rightsOf(e, actor).delete) return { error: 'not_allowed' };
  await prisma.escalation.update({ where: { id }, data: { deleted_at: now, deleted_by: actor.userId } });
  await addEvent(e, actor.userId, 'deleted', null);
  // people who were asked to act on it are told to stop
  if (OPEN_STATUSES.includes(e.status)) {
    const settings = await settingsOf(orgId);
    const all = await members(orgId);
    const to = unique([...(await recipientsOf(orgId, e, settings, all)), e.raised_by]);
    const byUser = new Map(all.map((m) => [m.user_id, m]));
    await outbox.enqueue(prisma, {
      orgId,
      kind: 'escalation',
      to: to.map((u) => byUser.get(u)).filter(Boolean).map((m) => ({ email: m.email, name: m.name })),
      subject: e.subject,
      text: `${actor.name} deleted ${code(e.number)}: ${e.title}\n\nNo action is needed on it.`,
    });
  }
  return { id };
}

// ---- files

async function addAttachment(orgId, id, actor, file) {
  const e = await prisma.escalation.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!e) {
    fs.promises.unlink(file.path).catch(() => {});
    return null;
  }
  const name = String(file.originalname || 'file').slice(0, 200);
  await prisma.escalationAttachment.create({ data: { org_id: orgId, escalation_id: id, name, path: path.basename(file.path), uploaded_by: actor.userId } });
  await addEvent(e, actor.userId, 'attachment', name);
  return { id };
}

async function attachmentFile(orgId, attachmentId) {
  const a = await prisma.escalationAttachment.findFirst({ where: { id: attachmentId, org_id: orgId, escalation: { deleted_at: null } } });
  if (!a) return null;
  const file = path.resolve(env.uploadDir, path.basename(a.path));
  return fs.existsSync(file) ? { file, name: a.name } : null;
}

// ---- the minute job: move it up when the time limit passes

async function tick(now = new Date()) {
  const rows = await prisma.escalation.findMany({ where: { status: { in: OPEN_STATUSES }, deleted_at: null }, take: 1000 });
  const cache = new Map();
  const contextOf = async (orgId) => {
    if (!cache.has(orgId)) cache.set(orgId, { settings: await settingsOf(orgId), all: await members(orgId) });
    return cache.get(orgId);
  };
  const done = { escalated: 0, overdue: 0, reminded: 0 };
  for (const e of rows) {
    const { settings, all } = await contextOf(e.org_id);
    if (!settings.enabled) continue;
    const rule = settings.priorities[e.priority];
    const groups = await groupsFor(e.org_id, e, settings, all);

    // nobody answered: lead, then manager, then management, one step per further response time
    if (e.status === 'open' && e.escalation_level < 3 && now >= addMinutes(e.ack_due_at, e.escalation_level * rule.ack_minutes, rule.business_hours)) {
      const level = e.escalation_level + 1;
      let to = level === 1 ? unique([...groups.project_leads, ...groups.it_team]) : level === 2 ? groups.manager : groups.management;
      if (!to.length) to = groups.management;
      const next = await prisma.escalation.update({ where: { id: e.id }, data: { escalation_level: level } });
      await addEvent(next, null, 'escalated', `No response in time. Escalated, step ${level} of 3.`);
      await tell(next, { all, to, cc: [next.raised_by, next.owner_id], headline: `Nobody has responded yet. Escalation step ${level} of 3.`, type: 'escalation_overdue' });
      done.escalated += 1;
    }

    if (!e.resolve_alert_at && now >= e.resolve_due_at) {
      const next = await prisma.escalation.update({ where: { id: e.id }, data: { resolve_alert_at: now } });
      await addEvent(next, null, 'overdue', 'The resolve time has passed.');
      await tell(next, { all, to: unique([next.owner_id, ...groups.manager, ...groups.management]), headline: 'The time to resolve this has passed.', type: 'escalation_overdue' });
      done.overdue += 1;
    }

    const last = Math.max(e.last_update_at.getTime(), e.last_reminded_at?.getTime() || 0);
    if (rule.update_minutes && e.owner_id && e.status !== 'open' && now.getTime() - last >= rule.update_minutes * 60000) {
      const next = await prisma.escalation.update({ where: { id: e.id }, data: { last_reminded_at: now } });
      await tell(next, { all, to: [next.owner_id], headline: `Please post an update: there has been none for ${rule.update_minutes} minutes.`, type: 'escalation_overdue' });
      done.reminded += 1;
    }
  }
  return done;
}

module.exports = {
  PRIORITIES, PRIORITY_NAMES, GROUPS, LINK_TYPES, ALLOWED_ATTACHMENT_EXT,
  createSchema, actionSchema, settingsSchema,
  settingsOf, saveSettings, members, list, detail, linkOptions, create, act, remove, addAttachment, attachmentFile, tick,
};
