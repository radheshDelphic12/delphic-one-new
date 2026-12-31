import { useEffect, useState } from 'react';
import apiClient from '../lib/apiClient.js';
import { apiErrorMessage } from '../lib/alerts/apiErrorMessage.js';

const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const emailsIn = (text) => String(text || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

/** What is ticked to begin with: the address the server prefers, else whichever exists, else the fallback typed into "Other". */
export function startPick(emails, fallback = '') {
  if (!emails) return { company: false, personal: false, other: fallback };
  const first = emails.prefer === 'personal' ? (emails.personal ? 'personal' : 'company') : (emails.company ? 'company' : 'personal');
  return { company: first === 'company' && Boolean(emails.company), personal: first === 'personal' && Boolean(emails.personal), other: emails.company || emails.personal ? '' : fallback };
}

/** The addresses the choice stands for. */
export function pickedEmails(emails, pick) {
  if (!pick) return [];
  const list = [pick.personal && emails?.personal, pick.company && emails?.company, ...emailsIn(pick.other)];
  return [...new Set(list.filter(Boolean).map((e) => e.toLowerCase()))];
}

/**
 * "Send to": tick the company email, the personal one or both, and type any other address. When the person has no personal email it
 * can be added here; it is saved on their People record.
 */
export default function RecipientEmails({ emails, value, onChange, onSaved }) {
  const [adding, setAdding] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const missing = Boolean(emails) && !emails.personal;

  useEffect(() => {
    setSuggestions([]);
    if (!missing) return;
    apiClient.get('/orgs/personal-email-suggestions', { params: { membership_id: emails.membership_id } })
      .then(({ data }) => setSuggestions(data.data?.[0]?.suggestions || []))
      .catch(() => {});
  }, [missing, emails?.membership_id]);

  async function savePersonal(address) {
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.put(`/orgs/memberships/${emails.membership_id}/details`, { personal_email: address });
      setAdding('');
      onSaved(data.data.personal_email);
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save the personal email'));
    } finally {
      setBusy(false);
    }
  }

  const box = (key, label) => (
    <label className={`flex items-center gap-2 px-3 py-2 ${emails[key] ? 'text-tertiary-900' : 'text-tertiary-400'}`}>
      <input type="checkbox" checked={Boolean(value[key] && emails[key])} disabled={!emails[key]} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} data-testid={`send-to-${key}`} />
      <span className="w-28 shrink-0 text-xs font-medium">{label}</span>
      <span className="min-w-0 break-all text-sm">{emails[key] || 'Not saved'}</span>
    </label>
  );

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-tertiary-600">Send to</legend>
      {emails && (
        <div className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
          {box('personal', 'Personal email')}
          {box('company', 'Company email')}
        </div>
      )}
      {missing && (
        <div className="space-y-1">
          <div className="flex gap-2">
            <input type="email" aria-label="Add personal email" placeholder="Add their personal email" className={`${input} !mt-0`} value={adding} onChange={(e) => setAdding(e.target.value)} />
            <button type="button" className="btn-secondary shrink-0 text-xs" disabled={busy || !EMAIL.test(adding.trim())} onClick={() => savePersonal(adding.trim())}>Save to People</button>
          </div>
          {suggestions.map((s) => (
            <p key={s.email} className="text-xs text-tertiary-500">
              On a candidate profile ({s.match === 'phone' ? 'same phone number' : 'same name only, please check'}): <b className="break-all">{s.email}</b>{' '}
              <button type="button" className="font-medium text-primary-700 hover:underline" disabled={busy} onClick={() => savePersonal(s.email)}>Use this</button>
            </p>
          ))}
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        </div>
      )}
      <label className="block text-xs font-medium text-tertiary-600">{emails ? 'Other address (optional; separate several with commas)' : 'Email address (separate several with commas)'}
        <input className={input} value={value.other} onChange={(e) => onChange({ ...value, other: e.target.value })} data-testid="letter-send-to" />
      </label>
    </fieldset>
  );
}
