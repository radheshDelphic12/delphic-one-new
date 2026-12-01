const prisma = require('../../config/db');
const {
  dayKey, monthKey, reportFrom, reportTo, optionalDateRange, dateOnlyRange,
  recruiterSeatsClosedWhere, salesSeatsClosedWhere, salesClosedRequirementsWhere,
} = require('./reports.service');
const { closureWhere, closureDateOf } = require('./closureWhere');

/**
 * Report drill-down: the individual records behind one count in a report table.
 * The client sends back the identifiers of the row (person / account / day / month)
 * plus the report's current filters; each resolver rebuilds the same `where` the
 * report used for that count, so the list always adds up to the number clicked.
 */

const MAX_ROWS = 500;
const ACTIVE_REQUIREMENT_STATUSES = ['open', 'in_progress', 'on_hold'];
const SOURCE_LABEL = { direct: 'Bench', vendor: 'Vendor', linkedin: 'Market' };
const ACCOUNT_TYPE_LABEL = { client: 'Client', vendor: 'Vendor' };

const day = (value) => (value ? dayKey(value) : '—');
const dash = (value) => (value == null || value === '' ? '—' : value);
const titleCase = (value) => (value ? String(value).replace(/_/g, ' ') : '—');

// ---- date helpers --------------------------------------------------------------

/** The overlap of two Prisma date filters ({ gte, lte }); a missing side leaves the other as is. An empty overlap matches nothing. */
function intersectRange(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = {};
  const gte = [a.gte, b.gte].filter(Boolean);
  const lte = [a.lte, b.lte].filter(Boolean);
  if (gte.length) out.gte = new Date(Math.max(...gte.map((d) => d.getTime())));
  if (lte.length) out.lte = new Date(Math.min(...lte.map((d) => d.getTime())));
  return out;
}

/**
 * The window a drill-down row covers. One IST day (`date`) is already inside the report's range. A table grouped by
 * month (Joinings) sends the row's month (`month` = YYYY-MM) as well as the report's own range, and the list must
 * satisfy BOTH: a "This week" report with a row for October is October's joinings within this week, never the whole
 * month. (Reading the month alone listed records the report had filtered out, so the list outgrew the count.)
 */
function rangeOf(q, { dateOnly = false } = {}) {
  // `dateOnly`: the list filters a calendar-DATE column (see dateOnlyRange), so the bounds are plain days, not IST instants.
  const lo = (v) => (dateOnly ? dateOnlyRange(v, null).gte : reportFrom(v));
  const hi = (v) => (dateOnly ? dateOnlyRange(null, v).lte : reportTo(v));
  if (q.date) return { gte: lo(q.date), lte: hi(q.date) };
  const window = dateOnly ? dateOnlyRange(q.date_from, q.date_to) : optionalDateRange(q.date_from, q.date_to);
  if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
    const [y, m] = q.month.split('-').map(Number);
    const last = String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
    return intersectRange({ gte: lo(`${q.month}-01`), lte: hi(`${q.month}-${last}`) }, window);
  }
  return window;
}

// ---- record shapes (every resolver returns one of these) -------------------------

const PROFILE_COLUMNS = [
  { key: 'name', label: 'Candidate' },
  { key: 'source', label: 'Type' },
  { key: 'sourcer', label: 'Sourced by' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'date', label: 'Sourced on' },
];
const PROFILE_INCLUDE = {
  added_by_user: { select: { name: true } },
  vendor_account: { select: { name: true } },
};
const profileRow = (p) => ({
  id: p.id,
  link: `/profiles/${p.id}`,
  name: p.name,
  source: dash(SOURCE_LABEL[p.source] || p.source),
  sourcer: dash(p.added_by_user?.name),
  vendor: dash(p.vendor_account?.name),
  date: day(p.created_at),
});

const SUBMISSION_INCLUDE = {
  profile: { select: { id: true, name: true } },
  submitted_by_user: { select: { name: true } },
  seat: { select: { requirement: { select: { title: true, account: { select: { name: true } } } } } },
};
const submissionColumns = (dateLabel, dateKey) => [
  { key: 'name', label: 'Candidate' },
  { key: 'requirement', label: 'Requirement' },
  { key: 'client', label: 'Client' },
  { key: 'stage', label: 'Stage' },
  { key: 'recruiter', label: 'Submitted by' },
  { key: dateKey, label: dateLabel },
];
const submissionRow = (s, dateKey = 'date', dateValue = s.created_at) => ({
  id: s.id,
  link: s.profile?.id ? `/profiles/${s.profile.id}` : null,
  name: dash(s.profile?.name),
  requirement: dash(s.seat?.requirement?.title),
  client: dash(s.seat?.requirement?.account?.name),
  stage: titleCase(s.stage),
  recruiter: dash(s.submitted_by_user?.name),
  [dateKey]: day(dateValue),
});

const REQUIREMENT_COLUMNS = [
  { key: 'title', label: 'Requirement' },
  { key: 'client', label: 'Client' },
  { key: 'status', label: 'Status' },
  { key: 'priority', label: 'Priority' },
  { key: 'sales_owner', label: 'Sales owner' },
  { key: 'date', label: 'Created' },
];
const REQUIREMENT_INCLUDE = {
  account: { select: { name: true } },
  sales_owner: { select: { name: true } },
};
const requirementRow = (r) => ({
  id: r.id,
  link: `/requirements/${r.id}`,
  title: r.title,
  client: dash(r.account?.name),
  status: titleCase(r.status),
  priority: titleCase(r.priority),
  sales_owner: dash(r.sales_owner?.name),
  date: day(r.created_at),
});

const ACCOUNT_COLUMNS = [
  { key: 'name', label: 'Account' },
  { key: 'type', label: 'Type' },
  { key: 'stage', label: 'Stage' },
  { key: 'brought_by', label: 'Brought by' },
  { key: 'owner', label: 'POC' },
  { key: 'date', label: 'Created' },
];
const ACCOUNT_INCLUDE = {
  owner: { select: { name: true } },
  origin_owner: { select: { name: true } },
};
const accountRow = (a, extra = {}) => ({
  id: extra.id || a.id,
  link: `/accounts/${a.id}`,
  name: a.name,
  type: dash(ACCOUNT_TYPE_LABEL[a.type] || (a.type ? titleCase(a.type) : 'Unclassified')),
  stage: titleCase(a.stage),
  brought_by: dash(a.origin_owner?.name),
  owner: dash(a.owner?.name),
  date: day(a.created_at),
  ...extra,
});

const ROUND_COLUMNS = [
  { key: 'name', label: 'Candidate' },
  { key: 'requirement', label: 'Requirement' },
  { key: 'client', label: 'Client' },
  { key: 'interviewer', label: 'Interviewer' },
  { key: 'result', label: 'Result' },
  { key: 'date', label: 'Round date' },
];

// ---- resolvers --------------------------------------------------------------------

const list = (title, columns, rows, total) => ({
  title,
  columns,
  rows,
  total,
  truncated: total > rows.length,
});

async function profiles(title, where) {
  const [total, rows] = await Promise.all([
    prisma.profile.count({ where }),
    prisma.profile.findMany({ where, include: PROFILE_INCLUDE, orderBy: { created_at: 'desc' }, take: MAX_ROWS }),
  ]);
  return list(title, PROFILE_COLUMNS, rows.map(profileRow), total);
}

async function submissions(title, where, { dateLabel = 'Submitted on', dateOf } = {}) {
  const [total, rows] = await Promise.all([
    prisma.submission.count({ where }),
    prisma.submission.findMany({ where, include: SUBMISSION_INCLUDE, orderBy: { created_at: 'desc' }, take: MAX_ROWS }),
  ]);
  return list(
    title,
    submissionColumns(dateLabel, 'date'),
    rows.map((s) => submissionRow(s, 'date', dateOf ? dateOf(s) : s.created_at)),
    total
  );
}

async function requirements(title, where) {
  const [total, rows] = await Promise.all([
    prisma.requirement.count({ where }),
    prisma.requirement.findMany({ where, include: REQUIREMENT_INCLUDE, orderBy: { created_at: 'desc' }, take: MAX_ROWS }),
  ]);
  return list(title, REQUIREMENT_COLUMNS, rows.map(requirementRow), total);
}

const SEAT_COLUMNS = [
  { key: 'requirement', label: 'Requirement' },
  { key: 'seat', label: 'Seat' },
  { key: 'client', label: 'Client' },
  { key: 'name', label: 'Closed with' },
  { key: 'closed', label: 'Seat closed on' },
  { key: 'joined', label: 'Joined on' },
];
async function seats(title, where) {
  const [total, rows] = await Promise.all([
    prisma.requirementSeat.count({ where }),
    prisma.requirementSeat.findMany({
      where,
      include: {
        requirement: { select: { id: true, title: true, account: { select: { name: true } } } },
        submissions: { where: { stage: 'closed' }, select: { profile: { select: { name: true } } }, take: 1 },
      },
      orderBy: [{ closed_at: 'desc' }, { joined_at: 'desc' }],
      take: MAX_ROWS,
    }),
  ]);
  return list(title, SEAT_COLUMNS, rows.map((s) => ({
    id: s.id,
    link: s.requirement?.id ? `/requirements/${s.requirement.id}` : null,
    requirement: dash(s.requirement?.title),
    seat: dash(s.seat_label),
    client: dash(s.requirement?.account?.name),
    name: dash(s.submissions[0]?.profile?.name),
    closed: day(s.closed_at),
    joined: day(s.joined_at),
  })), total);
}

async function accounts(title, where) {
  const [total, rows] = await Promise.all([
    prisma.account.count({ where }),
    prisma.account.findMany({ where, include: ACCOUNT_INCLUDE, orderBy: { created_at: 'desc' }, take: MAX_ROWS }),
  ]);
  return list(title, ACCOUNT_COLUMNS, rows.map((a) => accountRow(a)), total);
}

async function rounds(title, where) {
  const [total, rows] = await Promise.all([
    prisma.interviewRound.count({ where }),
    prisma.interviewRound.findMany({
      where,
      orderBy: { scheduled_at: 'desc' },
      take: MAX_ROWS,
      select: {
        id: true,
        scheduled_at: true,
        result: true,
        interviewer_name: true,
        interviewers: { select: { user: { select: { name: true } } } },
        submission: {
          select: {
            profile: { select: { id: true, name: true } },
            seat: { select: { requirement: { select: { title: true, account: { select: { name: true } } } } } },
          },
        },
      },
    }),
  ]);
  return list(
    title,
    ROUND_COLUMNS,
    rows.map((r) => ({
      id: r.id,
      link: r.submission?.profile?.id ? `/profiles/${r.submission.profile.id}` : null,
      name: dash(r.submission?.profile?.name),
      requirement: dash(r.submission?.seat?.requirement?.title),
      client: dash(r.submission?.seat?.requirement?.account?.name),
      interviewer: dash(r.interviewers.map((i) => i.user?.name).filter(Boolean).join(', ') || r.interviewer_name),
      result: titleCase(r.result),
      date: day(r.scheduled_at),
    })),
    total
  );
}

/** Account stage events (account -> meeting_scheduled), one row per event like the report counts them. */
async function meetingEvents(title, q, { converted = false } = {}) {
  const range = rangeOf(q);
  const where = {
    entity_type: 'account',
    to_stage: 'meeting_scheduled',
    ...(range ? { changed_at: range } : {}),
    ...(q.person_id ? { changed_by: q.person_id } : {}),
    ...(q.client_id ? { entity_id: q.client_id } : {}),
  };
  const events = await prisma.stageHistory.findMany({ where, orderBy: { changed_at: 'desc' } });
  const accountRows = events.length
    ? await prisma.account.findMany({
        where: {
          id: { in: [...new Set(events.map((e) => e.entity_id))] },
          ...(converted ? { stage: 'active' } : {}),
          ...(q.account_type ? { type: q.account_type === 'unclassified' ? null : q.account_type } : {}),
        },
        include: ACCOUNT_INCLUDE,
      })
    : [];
  const byId = new Map(accountRows.map((a) => [a.id, a]));
  // "Converted" counts each account once however often it was rescheduled; "scheduled" counts every event.
  const seen = new Set();
  const kept = events.filter((e) => {
    if (!byId.has(e.entity_id)) return false;
    if (!converted) return true;
    if (seen.has(e.entity_id)) return false;
    seen.add(e.entity_id);
    return true;
  });
  const rows = kept
    .slice(0, MAX_ROWS)
    .map((e) => accountRow(byId.get(e.entity_id), { id: e.id, date: day(e.changed_at) }));
  const total = kept.length;
  return list(title, ACCOUNT_COLUMNS.map((c) => (c.key === 'date' ? { ...c, label: 'Meeting scheduled on' } : c)), rows, total);
}

const profileScope = (q) => ({
  on_bench: false,
  ...(q.source ? { source: q.source } : {}),
});

const RESOLVERS = {
  // ---- HR report ----
  'hr:sourcing': (q) => {
    const range = rangeOf(q);
    return profiles('Profiles sourced', {
      ...profileScope(q),
      ...(range ? { created_at: range } : {}),
      ...(q.person_id ? { added_by: q.person_id } : {}),
    });
  },
  'hr:submissions': (q) => {
    const range = rangeOf(q);
    return submissions('Submissions', {
      ...(range ? { created_at: range } : {}),
      profile: { ...profileScope(q), ...(q.person_id ? { added_by: q.person_id } : {}) },
    });
  },
  'hr:submitted_to_client': async (q) => {
    const range = rangeOf(q);
    const history = await prisma.stageHistory.findMany({
      where: { entity_type: 'submission', to_stage: 'submitted_to_client', ...(range ? { changed_at: range } : {}) },
      orderBy: { changed_at: 'asc' },
      select: { entity_id: true, changed_at: true },
    });
    const at = new Map();
    for (const h of history) if (!at.has(h.entity_id)) at.set(h.entity_id, h.changed_at);
    return submissions(
      'Profiles submitted to client',
      { id: { in: [...at.keys()] }, profile: { ...profileScope(q), ...(q.person_id ? { added_by: q.person_id } : {}) } },
      { dateLabel: 'Submitted to client on', dateOf: (s) => at.get(s.id) }
    );
  },
  'hr:round1_by_sourcer': (q) => hrRounds(q, { by: 'sourcer' }),
  'hr:round1_by_interviewer': (q) => hrRounds(q, { by: 'interviewer' }),

  // ---- Joinings ----
  'joinings:by_sourcer': (q) => joinedSubmissions(q, 'Joinings by sourcer', { profile: { added_by: q.person_id } }),
  'joinings:by_vendor': (q) => joinedSubmissions(q, 'Joinings by vendor', { profile: { vendor_account_id: q.person_id } }),
  'joinings:by_sales_poc': (q) =>
    joinedSubmissions(q, 'Joinings by sales POC', {
      seat: { requirement: { sales_owner_id: q.person_id || null } },
    }),
  'joinings:by_interviewer': (q) => {
    const types = q.metric === 'l1' ? ['internal_r1'] : q.metric === 'l2' ? ['internal_r2'] : ['internal_r1', 'internal_r2'];
    const interviewer = q.person_id
      ? { interviewers: { some: { user_id: q.person_id } } }
      : { interviewers: { none: {} }, interviewer_name: q.person_name || null };
    return joinedSubmissions(q, 'Joinings by interviewer', {
      interview_rounds: { some: { round_type: { in: types }, ...interviewer } },
    });
  },

  // ---- BDA reports ----
  'bda-reports:accounts_created': (q) => {
    const range = rangeOf(q);
    return accounts('Accounts brought', {
      origin_owner_id: q.person_id || { not: null },
      ...(q.client_id ? { id: q.client_id } : {}),
      ...(q.account_type ? { type: q.account_type === 'unclassified' ? null : q.account_type } : {}),
      ...(range ? { created_at: range } : {}),
    });
  },
  'bda-reports:meetings_scheduled': (q) =>
    meetingEvents(q.metric === 'converted_to_active' ? 'Meetings converted to active' : 'Meetings scheduled', q, {
      converted: q.metric === 'converted_to_active',
    }),
  'bda-reports:meetings_conversion': (q) =>
    meetingEvents(q.metric === 'converted_to_active' ? 'Meetings converted to active' : 'Meetings scheduled', q, {
      converted: q.metric === 'converted_to_active',
    }),
  'bda-reports:requirements_brought_counts': (q) => {
    const range = rangeOf(q);
    // only client accounts have requirements: a vendor / unclassified type filter matches none
    if (q.account_type && q.account_type !== 'client') return requirements('Requirements from BDA clients', { id: { in: [] } });
    return requirements('Requirements from BDA clients', {
      ...(range ? { created_at: range } : {}),
      account: {
        type: 'client',
        origin_owner_id: q.person_id || { not: null },
        ...(q.client_id ? { id: q.client_id } : {}),
      },
    });
  },

  // ---- Sales reports ----
  'sales-reports:requirements_created': (q) => {
    const range = rangeOf(q);
    return requirements('Requirements created', {
      sales_owner_id: q.person_id,
      ...(q.client_id ? { account_id: q.client_id } : {}),
      ...(range ? { created_at: range } : {}),
    });
  },
  'sales-reports:meetings_attended': (q) => {
    const range = rangeOf(q);
    return accounts('Meetings attended', {
      meeting_date: range || { not: null },
      meeting_attendees: { some: { user_id: q.person_id, user: { role: { in: ['sales', 'admin'] } } } },
      ...(q.client_id ? { id: q.client_id } : {}),
    });
  },
  'sales-reports:profiles_submitted_to_client': async (q) => {
    const range = rangeOf(q);
    const history = await prisma.stageHistory.findMany({
      where: { entity_type: 'submission', to_stage: 'submitted_to_client', ...(range ? { changed_at: range } : {}) },
      orderBy: { changed_at: 'asc' },
      select: { entity_id: true, changed_at: true },
    });
    const at = new Map();
    for (const h of history) if (!at.has(h.entity_id)) at.set(h.entity_id, h.changed_at);
    return submissions(
      'Profiles submitted to client',
      {
        id: { in: [...at.keys()] },
        seat: { requirement: { sales_owner_id: q.person_id, ...(q.client_id ? { account_id: q.client_id } : {}) } },
      },
      { dateLabel: 'Submitted to client on', dateOf: (s) => at.get(s.id) }
    );
  },

  // ---- Recruiter reports ----
  'recruiter-reports:profiles_submitted_to_client': async (q) => {
    const range = rangeOf(q);
    const history = await prisma.stageHistory.findMany({
      where: { entity_type: 'submission', to_stage: 'submitted_to_client', ...(range ? { changed_at: range } : {}) },
      orderBy: { changed_at: 'asc' },
      select: { entity_id: true, changed_at: true },
    });
    const at = new Map();
    for (const h of history) if (!at.has(h.entity_id)) at.set(h.entity_id, h.changed_at);
    return submissions(
      'Profiles submitted to client',
      {
        id: { in: [...at.keys()] },
        ...(q.person_id ? { submitted_by: q.person_id } : {}),
        ...(q.client_id ? { seat: { requirement: { account_id: q.client_id } } } : {}),
      },
      { dateLabel: 'Submitted to client on', dateOf: (s) => at.get(s.id) }
    );
  },

  // ---- Performance reports (one row per person; every count rebuilt with the report's own `where`) ----
  'sales-performance:main': (q) => {
    const from = reportFrom(q.date_from);
    const to = reportTo(q.date_to);
    if (q.metric === 'requirements_closed') {
      return requirements('Requirements closed', salesClosedRequirementsWhere(q.person_id, from, to));
    }
    if (q.metric === 'closures_count') {
      return submissions(
        'Joinings',
        { seat: { requirement: { sales_owner_id: q.person_id } }, actual_joining_date: dateOnlyRange(q.date_from, q.date_to) },
        { dateLabel: 'Joined on', dateOf: (s) => s.actual_joining_date }
      );
    }
    return seats('Seats closed', salesSeatsClosedWhere(q.person_id, from, to, q.date_from, q.date_to));
  },
  'recruiter-performance:main': async (q) => {
    const from = reportFrom(q.date_from);
    const to = reportTo(q.date_to);
    if (q.metric === 'closures_count') {
      // the report counts this recruiter's submissions of the period whose joining date falls in the period
      const subs = await prisma.submission.findMany({
        where: { submitted_by: q.person_id, created_at: { gte: from, lte: to }, actual_joining_date: { not: null } },
        select: { id: true, actual_joining_date: true },
      });
      const ids = subs.filter((s) => s.actual_joining_date >= from && s.actual_joining_date <= to).map((s) => s.id);
      return submissions('Joinings', { id: { in: ids } }, { dateLabel: 'Joined on', dateOf: (s) => s.actual_joining_date });
    }
    return seats('Seats closed', recruiterSeatsClosedWhere(q.person_id, from, to, q.date_from, q.date_to));
  },

  // ---- Coverage reports ----
  'clients-without-requirements:main': (q) =>
    requirements('Active requirements', { account_id: q.account_id, status: { in: ACTIVE_REQUIREMENT_STATUSES } }),
  'recruiter-vendor-gaps:main': (q) => {
    const range = rangeOf(q);
    const profileWhere = {
      vendor_account_id: q.account_id,
      ...(q.recruiter_id ? { added_by: q.recruiter_id } : {}),
      ...(range ? { created_at: range } : {}),
    };
    // "Submitted" counts profiles that have at least one submission (not submissions).
    return q.metric === 'profiles_submitted'
      ? profiles('Profiles submitted from this vendor', { ...profileWhere, submissions: { some: {} } })
      : profiles('Profiles sourced from this vendor', profileWhere);
  },
};

function hrRounds(q, { by }) {
  const range = rangeOf(q);
  const where = {
    round_type: 'internal_r1',
    ...(range ? { scheduled_at: range } : {}),
    ...(q.metric === 'completed' ? { result: { in: ['pass', 'fail'] } } : {}),
    ...(q.metric === 'shortlisted' ? { result: 'pass' } : {}),
    submission: {
      profile: {
        ...profileScope(q),
        ...(by === 'sourcer' && q.person_id ? { added_by: q.person_id } : {}),
      },
    },
    ...(by === 'interviewer' && q.person_id ? { interviewers: { some: { user_id: q.person_id } } } : {}),
    ...(by === 'interviewer' && !q.person_id
      ? { interviewers: { none: {} }, interviewer_name: q.person_name || null }
      : {}),
  };
  const label = { scheduled: 'Round 1 scheduled', completed: 'Round 1 completed', shortlisted: 'Round 1 shortlisted' };
  return rounds(label[q.metric] || label.scheduled, where);
}

// The Joinings report counts a closed candidate whose seat closed in the range or who joined in it, on its closure date (seat closed,
// else joining date), grouped by month. The list takes the same rows and keeps those whose closure date is in the clicked month / day.
async function joinedSubmissions(q, title, extraWhere) {
  const closedRange = optionalDateRange(q.date_from, q.date_to);
  const rows = await prisma.submission.findMany({
    where: { ...closureWhere(closedRange, dateOnlyRange(q.date_from, q.date_to)), ...extraWhere },
    select: { id: true, actual_joining_date: true, seat: { select: { closed_at: true } } },
  });
  const dateById = new Map();
  for (const r of rows) {
    const when = closureDateOf(r, closedRange);
    if (!when) continue;
    if (q.month && /^\d{4}-\d{2}$/.test(q.month) && monthKey(when).sort !== q.month) continue;
    if (q.date && dayKey(when) !== q.date) continue;
    dateById.set(r.id, when);
  }
  return submissions(title, { id: { in: [...dateById.keys()] } }, { dateLabel: 'Seat closed / joined on', dateOf: (s) => dateById.get(s.id) });
}

/** Who may open a drill-down — the same roles that may open the report itself. */
const REPORT_ROLES = {
  hr: ['admin'],
  joinings: ['admin', 'sales'],
  'bda-reports': ['admin', 'bda'],
  'sales-reports': ['admin', 'sales'],
  'recruiter-reports': ['admin', 'recruiter'],
  'clients-without-requirements': ['admin', 'sales', 'bda'],
  'recruiter-vendor-gaps': ['admin', 'recruiter'],
  'sales-performance': ['admin'],
  'recruiter-performance': ['admin', 'sales', 'recruiter'],
};

async function drilldown(user, query) {
  const roles = REPORT_ROLES[query.report];
  if (!roles) return { error: 'unknown_report' };
  // HR: on the permission model Reports > HR reports decides (the derived role of a Reports-only person may read 'admin'); elsewhere the role
  if (query.report === 'hr' && user.access?.mode === 'permissions') {
    if (user.access.level === 'employee' && !user.access.permissions?.['reports.hr']) return { error: 'forbidden' };
  } else if (!roles.includes(user.role)) return { error: 'forbidden' };
  const resolver = RESOLVERS[`${query.report}:${query.table}`];
  if (!resolver) return { error: 'unknown_table' };

  const q = { ...query };
  // The reports scope these callers to their own rows; the drill-down must not widen that.
  if (query.report === 'bda-reports' && user.role === 'bda') q.person_id = user.id;
  if (query.report === 'sales-reports' && user.role === 'sales') q.person_id = user.id;
  if (query.report === 'recruiter-vendor-gaps' && user.role === 'recruiter') q.recruiter_id = user.id;
  if (query.report === 'recruiter-reports' && user.role === 'recruiter') q.person_id = user.id;
  if (query.report === 'recruiter-performance' && user.role === 'recruiter') q.person_id = user.id;
  // a performance row is one person: without one the list would widen to everyone
  if (['sales-performance', 'recruiter-performance'].includes(query.report) && !q.person_id) return { error: 'unknown_table' };
  if (query.report === 'clients-without-requirements' && user.role === 'bda') {
    const owned = await prisma.account.count({ where: { id: q.account_id, owner_id: user.id } });
    if (!owned) return { error: 'forbidden' };
  }

  return { data: await resolver(q) };
}

module.exports = { drilldown, REPORT_ROLES };
