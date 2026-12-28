import { useEffect, useState } from 'react';
import apiClient from './apiClient.js';

// Escalations (urgent items with a priority, an owner and time limits): API calls and shared wording.
export const deleteQuestion = (row) => `Delete ${row.code} "${row.title}"? It is removed from the list and the report.`;
const unwrap = (p) => p.then((r) => r.data.data);

export const escalationApi = {
  meta: () => unwrap(apiClient.get('/escalations/meta')),
  list: () => unwrap(apiClient.get('/escalations')),
  links: () => unwrap(apiClient.get('/escalations/links')),
  get: (id) => unwrap(apiClient.get(`/escalations/${id}`)),
  create: (body) => unwrap(apiClient.post('/escalations', body)),
  act: (id, body) => unwrap(apiClient.post(`/escalations/${id}/actions`, body)),
  remove: (id) => unwrap(apiClient.delete(`/escalations/${id}`)),
  attach: (id, file) => {
    const form = new FormData();
    form.append('file', file);
    return unwrap(apiClient.post(`/escalations/${id}/attachments`, form));
  },
  settings: () => unwrap(apiClient.get('/escalations/settings')),
  saveSettings: (body) => unwrap(apiClient.put('/escalations/settings', body)),
};

export const PRIORITY_TONE = { P1: 'red', P2: 'amber', P3: 'blue', P4: 'gray' };
export const STATUS_LABEL = { open: 'Open', acknowledged: 'Acknowledged', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
export const STATUS_TONE = { open: 'red', acknowledged: 'amber', in_progress: 'blue', resolved: 'green', closed: 'gray' };
export const ACTIVE_STATUSES = ['open', 'acknowledged', 'in_progress'];
export const LINK_TYPE_LABEL = { general: 'General', project: 'Project', pm_project: 'Project Management project', pm_ticket: 'Project Management ticket', requirement: 'Requirement', client: 'Client' };
// What an escalation is linked to, any number of each. The "About" menu keeps the rest (a Project Management project or ticket, a requirement).
export const LINK_KINDS = ['client', 'project', 'contract', 'resource'];
export const LINK_KIND_LABEL = { client: 'Clients', project: 'Projects', contract: 'Contracts', resource: 'Resources involved' };
export const ABOUT_TYPES = ['general', 'pm_project', 'pm_ticket', 'requirement'];
export const linksOf = (row, kind) => (row.links || []).filter((l) => l.kind === kind);
/** Everything a row is about, as short text: the linked clients, projects, contracts and resources, then the old single link when it is a different kind. */
export const aboutText = (row) => [...(row.links || []).map((l) => l.label), ...(row.link_label && !['project', 'client'].includes(row.link_type) ? [row.link_label] : [])].join(', ');
export const GROUP_LABEL = { it_team: 'IT team', management: 'Management', project_team: 'Project team', project_leads: 'Project leads', manager: 'Reporting manager' };

export const dateTime = (v) => (v ? new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function duration(ms) {
  const min = Math.round(Math.abs(ms) / 60000);
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
  return `${Math.round(min / 1440)} days`;
}

/** The clock that matters now: time to respond while nobody has it, then time to resolve. */
export function timeLeft(row, now = Date.now()) {
  if (!ACTIVE_STATUSES.includes(row.status)) return null;
  const waiting = row.status === 'open';
  const ms = new Date(waiting ? row.ack_due_at : row.resolve_due_at).getTime() - now;
  const what = waiting ? 'respond' : 'resolve';
  return { late: ms < 0, text: ms < 0 ? `${duration(ms)} late to ${what}` : `${duration(ms)} to ${what}` };
}

/** For the menu: is the module on in this company (or can this person switch it on)? */
export function useEscalationSummary(active, orgId) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    let live = true;
    setSummary(null);
    if (active) escalationApi.meta().then((m) => { if (live) setSummary({ enabled: m.enabled, can_manage: m.can_manage }); }).catch(() => {});
    return () => { live = false; };
  }, [active, orgId]);
  return summary;
}
