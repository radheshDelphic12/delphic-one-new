import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import apiClient, { downloadAuthenticatedFile } from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';

const FIELD = 'w-full rounded-lg border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const lines = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
const ADDITIONAL = 'Additional skills (confirmed with the candidate)';

function Tile({ label, value, sub, tone }) {
  return (
    <div className="rounded-xl border border-tertiary-100 bg-white p-4 shadow-card">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-tertiary-500">{label}</p>
      <p className={`mt-1 font-heading text-3xl font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="mt-0.5 text-xs text-tertiary-500">{sub}</p>
    </div>
  );
}

/**
 * Pipeline > a submission > "Create client CV". The AI drafts the CV from the candidate's resume for this job; the numbers (match %
 * and ATS score) are plain rules and are shown honestly: what the resume cannot back is a gap, and a skill on the CV that the resume
 * does not mention has to be confirmed with the candidate (or removed) before the PDF and Word files can be created.
 */
export default function ClientCvDrawer({ open, onClose, submissionId, defaultTarget = 80, onCreated }) {
  const { pushError, pushInfo } = useAlerts();
  const base = `/submissions/${submissionId}/client-cv`;
  const [step, setStep] = useState('setup');
  const [target, setTarget] = useState(defaultTarget);
  const [busy, setBusy] = useState(false);
  const [cv, setCv] = useState(null);
  const [requirements, setRequirements] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [confirmed, setConfirmed] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [job, setJob] = useState(null);

  function close() { setStep('setup'); setCv(null); setAnalysis(null); setConfirmed([]); setDirty(false); setDocuments([]); onClose(); }

  async function generate() {
    setBusy(true);
    try {
      const { data } = await apiClient.post(`${base}/generate`, { target_percent: Number(target) || defaultTarget }, { timeout: 180000 });
      setCv(data.data.cv); setRequirements(data.data.requirements); setAnalysis(data.data.analysis); setJob(data.data.job); setConfirmed([]); setDirty(false); setStep('review');
    } catch (err) {
      pushError(apiErrorMessage(err, 'The CV could not be created'), 'Not created');
    } finally {
      setBusy(false);
    }
  }

  async function recheck(nextCv = cv, nextConfirmed = confirmed) {
    setBusy(true);
    try {
      const { data } = await apiClient.post(`${base}/analyse`, { cv: nextCv, requirements, confirmed: nextConfirmed, target_percent: Number(target) || defaultTarget });
      setCv(data.data.cv); setAnalysis(data.data.analysis); setDirty(false);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not check the numbers'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  // the candidate really has it: it joins the CV under its own heading and counts, and the confirmation is audited
  function confirmTerm(term) {
    const next = [...new Set([...confirmed, term])];
    const has = (cv.skills || []).some((g) => g.items.some((i) => i.toLowerCase() === term.toLowerCase()));
    const nextCv = has ? cv : { ...cv, skills: (cv.skills || []).some((g) => g.group === ADDITIONAL) ? cv.skills.map((g) => (g.group === ADDITIONAL ? { ...g, items: [...g.items, term] } : g)) : [...(cv.skills || []), { group: ADDITIONAL, items: [term] }] };
    setConfirmed(next);
    recheck(nextCv, next);
  }

  function removeTerm(term) {
    const nextCv = { ...cv, skills: (cv.skills || []).map((g) => ({ ...g, items: g.items.filter((i) => i.toLowerCase() !== term.toLowerCase()) })).filter((g) => g.items.length) };
    const next = confirmed.filter((c) => c.toLowerCase() !== term.toLowerCase());
    setConfirmed(next);
    recheck(nextCv, next);
  }

  async function create() {
    setBusy(true);
    try {
      const { data } = await apiClient.post(`${base}/render`, { cv, requirements, confirmed, target_percent: Number(target) || defaultTarget });
      setDocuments(data.data.documents); setAnalysis(data.data.analysis); setStep('done');
      pushInfo('The client CV (PDF and Word) is saved in this submission\'s files');
      onCreated?.(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'The files could not be created'), 'Not created');
    } finally {
      setBusy(false);
    }
  }

  const edit = (patch) => { setCv((c) => ({ ...c, ...patch })); setDirty(true); };
  const editSkillGroup = (index, text) => edit({ skills: cv.skills.map((g, i) => (i === index ? { ...g, items: text.split(',').map((s) => s.trim()).filter(Boolean) } : g)) });
  const editBullets = (index, text) => edit({ experience: cv.experience.map((e, i) => (i === index ? { ...e, bullets: lines(text) } : e)) });
  const blocked = Boolean(analysis?.unverified?.length);
  const gaps = useMemo(() => (analysis?.gaps || []).filter((g) => !confirmed.some((c) => c.toLowerCase() === g.term.toLowerCase())), [analysis, confirmed]);

  const footer = step === 'setup' ? (
    <><button type="button" className="btn-secondary" onClick={close}>Cancel</button><button type="button" className="btn-primary inline-flex items-center gap-2" disabled={busy} onClick={generate} data-testid="cv-generate">{busy ? <><Loader2 className="h-4 w-4 animate-spin" />Reading the resume...</> : <><Sparkles className="h-4 w-4" />Create CV</>}</button></>
  ) : step === 'review' ? (
    <><button type="button" className="btn-secondary" onClick={close}>Close</button>
      <button type="button" className="btn-secondary inline-flex items-center gap-2" disabled={busy || !dirty} onClick={() => recheck()}><RefreshCw className="h-4 w-4" />Check numbers again</button>
      <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={busy || blocked || dirty} onClick={create} data-testid="cv-create">{busy ? 'Working...' : 'Create PDF + Word'}</button></>
  ) : <button type="button" className="btn-primary" onClick={close}>Done</button>;

  return (
    <Drawer open={open} onClose={close} title="Create client CV" size="xl" tone="create" footer={footer}>
      {step === 'setup' && (
        <div className="space-y-4 text-sm text-tertiary-700">
          <p>The AI reads the candidate&apos;s resume and writes a client-ready CV in one professional template, leading with what this job asks for. You get a PDF to send and a Word file to edit.</p>
          <div className="rounded-lg border border-tertiary-100 bg-tertiary-50/60 p-3 text-xs leading-relaxed">
            <p className="font-semibold text-tertiary-900">What it will and will not do</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li>It rewords, reorders and highlights what the resume already says.</li>
              <li>It never invents skills, employers, dates, numbers or certifications. What the resume cannot back is shown to you as a gap.</li>
              <li>A skill you confirm with the candidate can be added; the confirmation is recorded.</li>
              <li>The candidate&apos;s phone and email are not printed on the CV.</li>
            </ul>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-tertiary-500">Match you are aiming for (% of the job&apos;s requirements)</span>
            <input type="number" min={1} max={100} className={`${FIELD} max-w-[8rem]`} value={target} onChange={(e) => setTarget(e.target.value)} data-testid="cv-target" />
            <span className="mt-1 block text-xs text-tertiary-500">The CV leads with the candidate&apos;s best real matches. If the resume supports less than this, you will see the honest number and what is missing.</span>
          </label>
        </div>
      )}

      {step === 'review' && cv && analysis && (
        <div className="space-y-5 text-sm">
          <p className="text-xs text-tertiary-500">{job?.title ? `For: ${job.title}${job.client ? ` · ${job.client}` : ''}` : ''}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Tile label="Match with the job" value={`${analysis.match_percent}%`} sub={analysis.reached ? `Reaches your ${analysis.target_percent}% target` : `Below your ${analysis.target_percent}% target - this is what the resume supports`} tone={analysis.reached ? 'text-green-700' : 'text-amber-700'} />
            <Tile label="ATS score" value={`${analysis.ats.score}/100`} sub="How well an applicant-tracking system can read it" tone={analysis.ats.score >= 80 ? 'text-green-700' : analysis.ats.score >= 60 ? 'text-amber-700' : 'text-red-700'} />
          </div>
          <details className="rounded-lg border border-tertiary-100 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-primary-700">How the ATS score is made</summary>
            <ul className="mt-2 space-y-2">
              {analysis.ats.breakdown.map((b) => (
                <li key={b.label}>
                  <div className="flex items-center justify-between text-xs"><span className="font-medium text-tertiary-800">{b.label}</span><span className="tabular-nums text-tertiary-600">{b.points} / {b.max}</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-tertiary-100"><div className="h-full rounded-full bg-primary-500" style={{ width: `${(b.points / b.max) * 100}%` }} /></div>
                  <p className="mt-0.5 text-[11px] text-tertiary-500">{b.note}</p>
                </li>
              ))}
            </ul>
          </details>

          {analysis.highlights.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Highlighted in the CV (matches the job)</p>
              <div className="flex flex-wrap gap-1.5">{analysis.highlights.map((h) => <span key={h} className="rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700">{h}</span>)}</div>
            </div>
          )}

          {analysis.unverified.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3" role="alert" data-testid="cv-unverified">
              <p className="flex items-center gap-2 font-semibold text-red-800"><AlertTriangle className="h-4 w-4" />On the CV, but not in the resume or profile</p>
              <p className="mt-0.5 text-xs text-red-700">Confirm each one with the candidate, or remove it. The files cannot be created until then.</p>
              <ul className="mt-2 space-y-1.5">
                {analysis.unverified.map((t) => (
                  <li key={t} className="flex flex-wrap items-center gap-2 rounded bg-white/70 px-2 py-1.5">
                    <span className="min-w-0 flex-1 font-medium text-tertiary-900">{t}</span>
                    <button type="button" className="btn-secondary text-xs" disabled={busy} onClick={() => confirmTerm(t)}>The candidate has this</button>
                    <button type="button" className="btn-ghost text-xs text-red-700" disabled={busy} onClick={() => removeTerm(t)}>Remove from CV</button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {gaps.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3" data-testid="cv-gaps">
              <p className="font-semibold text-amber-900">Not supported by the resume ({gaps.length})</p>
              <p className="mt-0.5 text-xs text-amber-800">These are left off the CV. If you have checked with the candidate and they do have it, confirm it and it will be added.</p>
              <ul className="mt-2 space-y-1.5">
                {gaps.map((g) => (
                  <li key={g.term} className="flex flex-wrap items-center gap-2 rounded bg-white/70 px-2 py-1.5">
                    <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{g.term}</span><span className="ml-2 text-[11px] uppercase text-tertiary-500">{g.kind === 'must' ? 'required' : 'nice to have'}</span></span>
                    <button type="button" className="btn-secondary text-xs" disabled={busy} onClick={() => confirmTerm(g.term)}>Confirmed with the candidate</button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">The CV (edit anything, then check the numbers again)</p>
            <label className="block"><span className="mb-1 block text-xs text-tertiary-500">Headline</span><input className={FIELD} value={cv.headline} onChange={(e) => edit({ headline: e.target.value })} /></label>
            <label className="block"><span className="mb-1 block text-xs text-tertiary-500">Professional summary</span><textarea className={FIELD} rows={3} value={cv.summary} onChange={(e) => edit({ summary: e.target.value })} /></label>
            {(cv.skills || []).map((g, i) => (
              <label key={`${g.group}-${i}`} className="block"><span className="mb-1 block text-xs text-tertiary-500">Skills: {g.group || 'Skills'} (comma separated)</span><input className={FIELD} value={g.items.join(', ')} onChange={(e) => editSkillGroup(i, e.target.value)} /></label>
            ))}
            {(cv.experience || []).map((e, i) => (
              <div key={`${e.company}-${i}`} className="rounded-lg border border-tertiary-100 p-3">
                <p className="font-semibold text-tertiary-900">{e.title}{e.company ? ` · ${e.company}` : ''}{e.period ? <span className="ml-2 text-xs font-normal text-tertiary-500">{e.period}</span> : null}</p>
                <textarea className={`${FIELD} mt-2`} rows={Math.min(8, Math.max(3, e.bullets.length + 1))} value={e.bullets.join('\n')} onChange={(ev) => editBullets(i, ev.target.value)} aria-label={`Bullets for ${e.title}`} />
                <p className="mt-1 text-[11px] text-tertiary-400">One bullet per line</p>
              </div>
            ))}
          </div>
          {dirty && <p className="text-xs text-amber-700">You changed the CV. Check the numbers again before creating the files.</p>}
        </div>
      )}

      {step === 'done' && analysis && (
        <div className="space-y-4 text-sm">
          <div className="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-4 text-green-900">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <div><p className="font-semibold">Client CV created: {analysis.match_percent}% match, ATS score {analysis.ats.score}/100</p><p className="mt-0.5 text-xs">Both files are saved in this submission&apos;s files. To email it to the client, use <b>Share profile on email</b> and choose the client CV as the attachment.</p></div>
          </div>
          <ul className="space-y-2">
            {documents.map((d) => (
              <li key={d.id} className="flex items-center gap-3 rounded-lg border border-tertiary-100 px-3 py-2.5">
                <FileText className="h-4 w-4 text-primary-600" />
                <span className="min-w-0 flex-1 truncate font-medium text-tertiary-900">{d.label}</span>
                <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-xs" onClick={() => downloadAuthenticatedFile(d.url, `${d.label}.${d.ext}`).catch((e) => pushError(e.message || 'Download failed', 'Something went wrong'))}><Download className="h-3.5 w-3.5" />Download {d.ext.toUpperCase()}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Drawer>
  );
}
