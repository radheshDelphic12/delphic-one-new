import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';

const total = (body) => body.pagination?.total ?? (body.data || []).length;

// Each shortcut's live figure as { to: text }. An approver sees what waits for them, everyone else their own pending ones.
// A figure the person may not read, or that fails to load, is simply left out; it never shows a made-up zero.
const SOURCES = {
  '/people': async () => {
    const { data } = await apiClient.get('/orgs/memberships');
    const n = (data.data || []).filter((m) => (m.worker_type || 'full_time_employee') === 'full_time_employee').length;
    return n ? `${n} employee${n === 1 ? '' : 's'}` : null;
  },
  '/attendance': async (isAdmin) => {
    const { data } = await apiClient.get(isAdmin ? '/leave/requests' : '/leave/requests/me', { params: { status: 'pending', limit: 1 } });
    const n = total(data);
    return n ? `${n} leave pending` : null;
  },
  '/finance': async () => {
    const approvals = await apiClient.get('/expenses/claims/approvals').then(({ data }) => (data.data || []).length).catch(() => 0);
    if (approvals) return `${approvals} to approve`;
    const { data } = await apiClient.get('/expenses/claims/me', { params: { status: 'pending', limit: 1 } });
    const n = total(data);
    return n ? `${n} claim${n === 1 ? '' : 's'} pending` : null;
  },
};

export function useShortcutCounts(links, isAdmin, orgId) {
  const [counts, setCounts] = useState({});
  const paths = links.map((l) => l.to).filter((to) => SOURCES[to]).join(',');
  useEffect(() => {
    let live = true;
    setCounts({});
    paths.split(',').filter(Boolean).forEach((to) => {
      SOURCES[to](isAdmin).then((text) => { if (live && text) setCounts((c) => ({ ...c, [to]: text })); }).catch(() => {});
    });
    return () => { live = false; };
  }, [paths, isAdmin, orgId]);
  return counts;
}
