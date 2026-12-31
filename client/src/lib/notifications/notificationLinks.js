/**
 * Notification → in-app route mapping + a tiny relative-time formatter. Shared by
 * the bell, the notifications page, and the calendar.
 */

export function entityLink({ entity_type, entity_id, metadata } = {}) {
  switch (entity_type) {
    case 'account':
      return entity_id ? `/accounts/${entity_id}` : '/accounts';
    case 'dox_lead':
      return entity_id ? `/delphic-one/leads?open=${entity_id}` : '/delphic-one/leads';
    case 'requirement':
      return entity_id ? `/requirements/${entity_id}` : '/requirements';
    case 'submission':
      return entity_id ? `/submissions/${entity_id}` : '/submissions';
    case 'profile':
      return entity_id ? `/profiles/${entity_id}` : '/profiles';
    // managers and HR land on Settings > Resignations; an employee has no such tab, so they land on Account (their own card)
    case 'resignation':
      return '/settings?tab=resignations';
    // Speak Up: a handler lands in the inbox, the person who raised it in My complaints
    // a candidate a vendor put forward: the point of contact lands on the inbox at the top of Submissions
    case 'vendor_submission':
      return '/submissions';
    case 'whistle_case':
      return metadata?.audience === 'reporter' ? '/speak-up?tab=mine' : '/speak-up?tab=inbox';
    // asset tickets: the employee who raised it lands on My assets, the people who manage assets on Asset requests
    case 'asset_ticket':
      return metadata?.audience === 'raiser' ? '/people?section=my-assets' : '/people?section=asset-requests';
    case 'vault_entry':
      return '/password-vault';
    case 'platform_wallet':
      return '/finance?section=payments';
    case 'pay_queue':
      return '/payment-approvals';
    case 'escalation':
      return entity_id ? `/escalations?open=${entity_id}` : '/escalations';
    case 'pm_ticket':
      return metadata?.project_id && entity_id ? `/pm/projects/${metadata.project_id}?ticket=${entity_id}` : '/pm';
    case 'interview_round': {
      const submissionId = metadata?.submission_id;
      return submissionId ? `/submissions/${submissionId}#interview-rounds` : '/calendar';
    }
    default:
      return '/notifications';
  }
}

const UNITS = [
  ['year', 31536000],
  ['month', 2592000],
  ['week', 604800],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
];

/** "just now", "5m ago", "3h ago", "Yesterday", "Mar 12". */
export function formatRelative(value) {
  if (!value) return '';
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const secs = Math.round(diffMs / 1000);

  if (secs < 45) return 'just now';
  for (const [unit, unitSecs] of UNITS) {
    const n = Math.floor(secs / unitSecs);
    if (n >= 1) {
      if (unit === 'day' && n === 1) return 'Yesterday';
      if (unit === 'minute') return `${n}m ago`;
      if (unit === 'hour') return `${n}h ago`;
      if (unit === 'day' && n < 7) return `${n}d ago`;
      return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
  }
  return 'just now';
}
