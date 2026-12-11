import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, Video } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

/** A shared AI interview recording: opened from a public link, no login. Shows the candidate's name and the video, nothing else. */
export default function SharedRecordingPage() {
  const { token } = useParams();
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [part, setPart] = useState(0);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    apiClient.get(`/public/ai-interviews/recording-share/${token}`)
      .then(({ data }) => setView(data.data))
      .catch((err) => setError(apiErrorMessage(err, 'This recording link is not available')));
  }, [token]);

  const src = `/api/v1/public/ai-interviews/recording-share/${token}/stream?part=${part}`;
  return (
    <main className="flex min-h-screen items-start justify-center bg-canvas-muted px-4 py-10">
      <section className="w-full max-w-3xl rounded-2xl border border-tertiary-100 bg-white p-5 shadow-soft" data-testid="shared-recording">
        <h1 className="flex items-center gap-2 font-heading text-lg font-semibold text-tertiary-900"><Video className="h-5 w-5 text-primary-600" /> Interview recording</h1>
        {error && <p className="mt-3 text-sm text-tertiary-600">{error}</p>}
        {!error && !view && <p className="mt-3 text-sm text-tertiary-500">Loading…</p>}
        {view && (
          <>
            <p className="mt-1 text-sm text-tertiary-700">{view.candidate_name}</p>
            {view.parts.length > 1 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {view.parts.map((p, i) => <button key={i} type="button" aria-pressed={part === i} className={`rounded-lg border px-3 py-1 text-xs ${part === i ? 'border-primary-500 bg-primary-50 font-semibold text-primary-700' : 'border-tertiary-200 text-tertiary-700'}`} onClick={() => { setPart(i); setBroken(false); }}>Part {i + 1}</button>)}
              </div>
            )}
            <video key={src} className="mt-3 w-full rounded-xl bg-black" controls playsInline preload="metadata" src={src} onError={() => setBroken(true)} />
            {broken && <p className="mt-2 text-sm text-danger-700">The video could not be played here. Use Download, or try Chrome or Edge.</p>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-tertiary-500">
              <span>Confidential. {view.expires_at ? `Available until ${new Date(view.expires_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}.` : ''}</span>
              <a className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline" href={`${src}&download=true`}><Download className="h-3.5 w-3.5" /> Download</a>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
