import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { hasNeed, isPermissionMode } from '../../lib/access.js';
import ClientCvDrawer from './ClientCvDrawer.jsx';

/**
 * "Create client CV" on a submission - an extra feature that is OFF until an admin switches it on (Hiring setup > Client CV), so
 * nothing shows by default. Shown to the people who can share the profile (admin, recruiter, sales, or submissions.update).
 */
export default function ClientCvButton({ submissionId, onCreated }) {
  const { user } = useAuth();
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(false);
  const allowed = isPermissionMode(user) ? hasNeed(user, 'submissions.update') : ['admin', 'recruiter', 'sales'].includes(user?.role);
  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    apiClient.get('/client-cv/settings').then(({ data }) => { if (live) setSettings(data.data); }).catch(() => { if (live) setSettings(null); });
    return () => { live = false; };
  }, [allowed]);
  if (!allowed || !settings?.is_enabled) return null;
  return (
    <>
      <button type="button" className="btn-secondary inline-flex items-center gap-1.5" data-testid="client-cv" onClick={() => setOpen(true)}>
        <FileText className="h-4 w-4" aria-hidden="true" /> Create client CV
      </button>
      <ClientCvDrawer open={open} onClose={() => setOpen(false)} submissionId={submissionId} defaultTarget={settings.default_target_percent} onCreated={onCreated} />
    </>
  );
}
