import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, FileSignature } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import SignaturePad from '../documents/SignaturePad.jsx';

const day = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** The person a letter is for reads it and signs it here, from the private link in their email. No login. */
export default function LetterSignPage() {
  const { token } = useParams();
  const [letter, setLetter] = useState(null);
  const [problem, setProblem] = useState('');
  const [name, setName] = useState('');
  const [signature, setSignature] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = `/public/letter-sign/${encodeURIComponent(token)}`;

  useEffect(() => {
    let live = true;
    apiClient.get(url)
      .then(({ data }) => { if (live) { setLetter(data.data); setName(data.data.recipient_name); } })
      .catch((err) => { if (live) setProblem(apiErrorMessage(err, 'This link does not work')); });
    return () => { live = false; };
  }, [url]);

  async function download() {
    try {
      const { data } = await apiClient.get(`${url}/pdf`, { responseType: 'blob' });
      const href = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = href;
      a.download = `${letter.serial_number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setError('Could not download the letter. Please try again.');
    }
  }

  async function sign() {
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post(url, { name: name.trim(), signature, agree });
      setLetter((l) => ({ ...l, signed_at: data.data.signed_at }));
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not sign the letter'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas-muted px-4 py-8">
      <div className="mx-auto max-w-xl rounded-2xl border border-tertiary-100 bg-white p-6 shadow-card" data-testid="letter-sign-page">
        {problem ? <p className="text-sm text-tertiary-700" role="alert">{problem}</p> : !letter ? <p className="text-sm text-tertiary-500">Loading…</p> : (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">{letter.company}</p>
              <h1 className="mt-1 flex items-center gap-2 font-heading text-lg font-semibold text-tertiary-900"><FileSignature className="h-5 w-5 text-primary-600" />{letter.title}</h1>
              <p className="text-xs text-tertiary-500">For {letter.recipient_name} · Ref {letter.serial_number}{letter.company_signed_by ? ` · signed by ${letter.company_signed_by} on ${day(letter.company_signed_at)}` : ''}</p>
            </div>
            <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={download}><Download className="h-4 w-4" />{letter.signed_at ? 'Download your signed copy' : 'Read the letter (PDF)'}</button>

            {letter.signed_at ? (
              <p className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-800" data-testid="letter-sign-done"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />Thank you. This letter was signed by both parties on {day(letter.signed_at)}. A copy is emailed to you.</p>
            ) : (
              <>
                <label className="block text-xs font-medium text-tertiary-600">Your full name
                  <input className="mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </label>
                <div>
                  <p className="mb-1 text-xs font-medium text-tertiary-600">Your signature</p>
                  {signature ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <img src={signature} alt="Your signature" className="h-16 rounded-lg border border-tertiary-200 bg-white p-2" />
                      <button type="button" className="btn-ghost text-xs" onClick={() => setSignature('')}>Change</button>
                    </div>
                  ) : <SignaturePad onSave={setSignature} saveLabel="Use this signature" />}
                </div>
                <label className="flex items-start gap-2 text-sm text-tertiary-800">
                  <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                  I have read this letter and I accept it. The signature above is mine.
                </label>
                {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
                <button type="button" className="btn-primary w-full" disabled={busy || !signature || !agree || name.trim().length < 2} onClick={sign} data-testid="letter-sign-submit">{busy ? 'Signing…' : 'Sign the letter'}</button>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
