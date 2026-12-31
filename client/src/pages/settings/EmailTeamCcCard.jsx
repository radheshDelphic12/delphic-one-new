import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

/**
 * Settings > Company (Admin): our own team addresses that are always copied (CC) on emails sent to clients, vendors and candidates, so the
 * team stays in the loop whoever sends the mail. The sender, and the account owner where there is one, are copied as well.
 */
export default function EmailTeamCcCard() {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [text, setText] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    apiClient.get('/orgs/current/email-cc').then(({ data }) => setText(data.data.emails.join('\n'))).catch((err) => pushError(apiErrorMessage(err, 'Could not load the CC list'), 'Something went wrong'));
  }, [user?.active_org?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const emails = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
      const { data } = await apiClient.put('/orgs/current/email-cc', { emails });
      setText(data.data.emails.join('\n'));
      pushSuccess('The team CC list is saved', 'Saved');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the CC list'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="email-team-cc">
      <div className="border-b border-tertiary-100 px-5 py-3.5">
        <h2 className="font-heading text-sm font-semibold text-tertiary-900">Team always in CC</h2>
        <p className="mt-0.5 text-xs text-tertiary-500">These addresses are copied on every email {user?.active_org?.name || 'this company'} sends to a client, vendor or candidate (invoices, reminders, shared profiles, timesheets, vendor requirements). The sender is always copied too, and so is the account owner on invoice and profile emails. Letters are not copied to this list: they carry salary and private signing links.</p>
      </div>
      <form onSubmit={save} className="space-y-3 px-5 py-4">
        <label className="block text-xs font-medium text-tertiary-600">Email addresses (one per line)
          <textarea className="mt-1 block h-28 w-full max-w-md rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={text ?? ''} onChange={(e) => setText(e.target.value)} disabled={text === null} placeholder="accounts@yourcompany.com" data-testid="email-team-cc-input" />
        </label>
        <button type="submit" className="btn-primary" disabled={saving || text === null} data-testid="email-team-cc-save">{saving ? 'Saving…' : 'Save'}</button>
      </form>
    </section>
  );
}
