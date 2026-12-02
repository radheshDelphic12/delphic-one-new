import { useState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { useAuth } from '../../lib/authContext.jsx';
import { hasNeed, isPermissionMode } from '../../lib/access.js';
import EmailComposeModal from '../../components/EmailComposeModal.jsx';

const kb = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * "Share profile on email" on a submission: opens the email dialog. The candidate's resume is checked first - the mail cannot go
 * until it exists, is a PDF or Word file, is readable and small enough - and the dialog says what is wrong in plain words.
 * Shown to the people the server lets share (admin, recruiter, sales, or whoever holds submissions.update on a company with permissions).
 */
export default function ShareProfileButton({ submissionId, onShared }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const allowed = isPermissionMode(user) ? hasNeed(user, 'submissions.update') : ['admin', 'recruiter', 'sales'].includes(user?.role);
  if (!allowed) return null;
  return (
    <>
      <button type="button" className="btn-secondary inline-flex items-center gap-1.5" data-testid="share-profile" onClick={() => setOpen(true)}>
        <Send className="h-4 w-4" aria-hidden="true" /> Share profile on email
      </button>
      <EmailComposeModal
        open={open}
        onClose={() => setOpen(false)}
        title="Share profile on email"
        previewUrl={`/submissions/${submissionId}/share-email`}
        sendUrl={`/submissions/${submissionId}/share-email`}
        sendLabel="Send profile"
        blockers={(d) => (d.resume?.ok ? [] : d.resume?.issues || ['The resume could not be checked'])}
        renderTop={(d) => (
          <div className="rounded-lg border border-tertiary-100 bg-tertiary-50/60 px-3 py-2 text-xs text-tertiary-700">
            <p className="font-semibold text-tertiary-900">{d.candidate}{d.job ? ` · ${d.job}` : ''}{d.client ? ` · ${d.client}` : ''}</p>
            {d.resume?.ok ? (
              <p className="mt-0.5 inline-flex items-center gap-1.5 text-green-700"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Resume checked: <b>{d.resume.name}</b> ({kb(d.resume.size)}) is attached</p>
            ) : null}
            <p className="mt-0.5 text-tertiary-500">The email carries the candidate summary and the resume. Pay, rates and margin are never included.</p>
          </div>
        )}
        initialExtra={{ attach: '' }}
        renderOptions={(d, extra, setExtra) => (d.client_cvs?.length ? (
          <fieldset className="space-y-1.5 rounded-lg border border-tertiary-100 px-3 py-2">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Attach</legend>
            <label className="flex items-center gap-2 text-tertiary-700"><input type="radio" name="share-attach" checked={!extra.attach} onChange={() => setExtra({ ...extra, attach: '' })} />The candidate&apos;s own resume</label>
            {d.client_cvs.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-tertiary-700"><input type="radio" name="share-attach" checked={extra.attach === c.id} onChange={() => setExtra({ ...extra, attach: c.id })} />{c.label} <span className="text-xs text-tertiary-400">{new Date(c.at).toLocaleDateString()}</span></label>
            ))}
          </fieldset>
        ) : null)}
        extraPayload={(extra) => (extra.attach ? { attach_document_id: extra.attach } : {})}
        attachment={(d, extra) => {
          const cv = extra.attach && d.client_cvs?.find((c) => c.id === extra.attach);
          if (cv) return { url: `/submissions/${submissionId}/share-email/attachment?document_id=${cv.id}`, name: `${cv.label}.${cv.ext}` };
          return d.resume?.name ? { url: `/submissions/${submissionId}/share-email/attachment`, name: d.resume.name } : null;
        }}
        onSent={onShared}
      />
    </>
  );
}
