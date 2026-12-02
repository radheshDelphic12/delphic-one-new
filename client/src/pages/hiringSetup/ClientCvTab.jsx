import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { FIELD_INPUT } from '../../components/ui/formLayout.jsx';

/**
 * Admin settings of the Client CV feature. It is an extra: off until switched on here, and then a "Create client CV" button appears
 * on a candidate's submission. Nothing else in the hiring flow depends on it.
 */
export default function ClientCvTab({ isAdmin }) {
  const { pushInfo, pushError } = useAlerts();
  const [settings, setSettings] = useState(null);
  const [target, setTarget] = useState(80);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get('/client-cv/settings').then(({ data }) => { setSettings(data.data); setTarget(data.data.default_target_percent); }).catch((err) => pushError(apiErrorMessage(err, 'Could not load the Client CV settings'), 'Something went wrong'));
  }, [pushError]);

  async function save(patch) {
    setBusy(true);
    try {
      const { data } = await apiClient.put('/client-cv/settings', patch);
      setSettings(data.data); setTarget(data.data.default_target_percent);
      pushInfo('Client CV settings saved');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <p className="text-sm text-tertiary-500">Loading...</p>;
  return (
    <div className="max-w-2xl space-y-5 rounded-2xl border border-tertiary-100 bg-white p-5 shadow-card">
      <div>
        <h2 className="font-heading text-sm font-semibold text-tertiary-900">Client CV</h2>
        <p className="mt-1 text-sm text-tertiary-600">An extra feature. When it is on, a recruiter can open a candidate&apos;s submission and choose <b>Create client CV</b>: the AI turns the candidate&apos;s resume into a professional, client-ready CV (PDF and Word) for that job, shows how well it matches the job and its ATS score, and the CV can be sent to the client with <b>Share profile on email</b>.</p>
      </div>
      <label className="flex cursor-pointer items-start gap-2 text-sm text-tertiary-800">
        <input type="checkbox" className="mt-1" checked={settings.is_enabled} disabled={!isAdmin || busy} onChange={(e) => save({ is_enabled: e.target.checked })} data-testid="cv-enabled" />
        <span><span className="font-medium">Switch Client CV on for this company</span><span className="block text-xs text-tertiary-500">Off by default. Nothing appears on submissions while it is off.</span></span>
      </label>
      <div>
        <label className="mb-1 block text-xs font-medium text-tertiary-600">Default match to aim for (%)</label>
        <div className="flex items-center gap-2">
          <input type="number" min={1} max={100} className={`${FIELD_INPUT} max-w-[8rem]`} value={target} disabled={!isAdmin || busy} onChange={(e) => setTarget(e.target.value === '' ? '' : Number(e.target.value))} />
          <button type="button" className="btn-secondary" disabled={!isAdmin || busy || !target || target === settings.default_target_percent} onClick={() => save({ default_target_percent: Number(target) })}>Save</button>
        </div>
        <p className="mt-1 text-xs text-tertiary-500">The starting value of the match box (for example 80 or 90). A recruiter can change it for each CV.</p>
      </div>
      <div className="rounded-lg border border-tertiary-100 bg-tertiary-50/60 p-3 text-xs leading-relaxed text-tertiary-600">
        <p className="font-semibold text-tertiary-800">How it stays honest</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          <li>The CV only rewords, reorders and highlights what the candidate&apos;s resume and profile say. Nothing is invented.</li>
          <li>The match % and the ATS score are worked out by fixed rules on the finished CV, not reported by the AI.</li>
          <li>A requirement the resume cannot back is shown as a gap. A recruiter can add it only by confirming with the candidate, and that confirmation is recorded.</li>
        </ul>
      </div>
      {!settings.ai_configured && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">The AI key (ANTHROPIC_API_KEY) is not set on the server, so CVs cannot be created yet. It is the same key the AI interview uses.</p>}
      {!isAdmin && <p className="text-xs text-tertiary-500">Only an admin can change these settings.</p>}
    </div>
  );
}
