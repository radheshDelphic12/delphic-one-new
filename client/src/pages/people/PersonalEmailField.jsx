import { useCallback, useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { PeekField } from '../../components/ui/PeekFields.jsx';
import EmailLink from '../../components/ui/EmailLink.jsx';
import { EMAIL } from '../../components/RecipientEmails.jsx';

// The person's own address, on their employment card. Read from the admin-or-self details call, so colleagues never receive it.
export default function PersonalEmailField({ membershipId, canEdit }) {
  const { pushError, pushInfo } = useAlerts();
  const [email, setEmail] = useState(undefined); // undefined = not allowed or still loading
  const [draft, setDraft] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const url = `/orgs/memberships/${membershipId}/details`;

  const load = useCallback(() => {
    apiClient.get(url).then(({ data }) => setEmail(data.data.personal_email || null)).catch(() => setEmail(undefined));
  }, [url]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    setSuggestions([]);
    if (!canEdit || email !== null) return;
    apiClient.get('/orgs/personal-email-suggestions', { params: { membership_id: membershipId } })
      .then(({ data }) => setSuggestions(data.data?.[0]?.suggestions || []))
      .catch(() => {});
  }, [canEdit, email, membershipId]);

  async function save(value) {
    setBusy(true);
    try {
      const { data } = await apiClient.put(url, { personal_email: value });
      setEmail(data.data.personal_email || null);
      setDraft(null);
      pushInfo('Personal email saved');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the email'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  if (email === undefined) return null;
  return (
    <PeekField label="Personal email">
      {draft === null ? (
        <>
          {email ? <EmailLink email={email} /> : 'Not added'}
          {canEdit && (
            <button type="button" className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline" onClick={() => setDraft(email || '')} data-testid="personal-email-edit">
              <Pencil className="h-3 w-3" /> {email ? 'Edit' : 'Add'}
            </button>
          )}
          {suggestions.map((s) => (
            <span key={s.email} className="mt-1 block text-xs text-tertiary-500">
              Profiles ({s.match === 'phone' ? 'same phone' : 'same name, please check'}): <span className="break-all">{s.email}</span>{' '}
              <button type="button" className="font-medium text-primary-700 hover:underline" disabled={busy} onClick={() => save(s.email)}>Use this</button>
            </span>
          ))}
        </>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); save(draft.trim()); }}>
          <input type="email" aria-label="Personal email" autoFocus className="min-w-0 flex-1 rounded-lg border border-tertiary-200 px-2 py-1 text-sm" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" className="btn-primary !px-2.5 !py-1 text-xs" disabled={busy || (draft.trim() !== '' && !EMAIL.test(draft.trim()))}>Save</button>
          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={() => setDraft(null)}>Cancel</button>
        </form>
      )}
    </PeekField>
  );
}
