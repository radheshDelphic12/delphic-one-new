import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, PenLine, Trash2 } from 'lucide-react';
import apiClient, { fetchAuthenticatedBlob, downloadAuthenticatedFile } from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { promptAction } from '../../lib/confirmAction.js';
import PdfPage, { PageNav, usePdf } from './PdfPage.jsx';
import SignaturePad from './SignaturePad.jsx';

const API = '/api/v1/document-centre';

/**
 * The signing page. When the sender placed boxes for this signer, they click each box to put their signature (or the stamp) in it and finish.
 * A document sent without boxes: the signer drags their signature onto the page and sizes it. The original is never changed: a signed copy is made.
 */
export default function SigningStudio({ request, signature, stamp = null, canStamp = true, onClose, onDone }) {
  const { pushError, pushSuccess } = useAlerts();
  const [signed, setSigned] = useState(false);
  // read again after signing, so the page shows the signature as it was written into the document
  const { pdf, loading, error } = usePdf(() => fetchAuthenticatedBlob(`${API}/sign-requests/${request.id}/current`), `${request.id}-${signed}`);
  const [pageNo, setPageNo] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [placements, setPlacements] = useState([]); // { id, kind, page, x, y, width } as fractions of the page, from the top-left; kind = signature | stamp
  const [selected, setSelected] = useState(null);
  const [aspect, setAspect] = useState(0.35); // signature height / width
  const [stampAspect, setStampAspect] = useState(1); // stamp height / width
  const [busy, setBusy] = useState(false);
  const [savingSignature, setSavingSignature] = useState(false);
  const [filled, setFilled] = useState([]); // indexes of my boxes already clicked
  // a person whose step is only to read it and confirm sees no signature tray; when others sign after me the signed copy is not final yet
  const viewOnly = request.step_role === 'view';
  const laterSigners = (request.steps || []).filter((s) => !s.current && s.status === 'waiting' && s.role === 'sign');
  const myStep = (request.steps || []).find((s) => s.current);
  const boxes = viewOnly ? [] : myStep?.fields || [];
  const guided = boxes.length > 0;
  // boxes of the people after me: shown so I can see where they will sign
  const otherBoxes = (request.steps || []).filter((s) => !s.current && s.status === 'waiting').flatMap((s) => (s.fields || []).map((f) => ({ ...f, who: s.user?.name })));
  const allFilled = guided && boxes.every((_, i) => filled.includes(i));
  const overlayRef = useRef(null);
  const drag = useRef(null);

  useEffect(() => { if (error) pushError(error, 'Not opened'); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  // open on the first page where I have to sign
  useEffect(() => { if (boxes.length) setPageNo(Math.min(...boxes.map((b) => b.page))); }, [request.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveSignature(image) {
    setSavingSignature(true);
    try { await apiClient.put('/document-centre/signatures/me', { image }); pushSuccess('Signature saved'); onDone?.(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save the signature'), 'Not saved'); } finally { setSavingSignature(false); }
  }
  function fill(i) {
    if (!signature) { pushError('Add your signature first (on the right)', 'No signature yet'); return; }
    setFilled((cur) => (cur.includes(i) ? cur : [...cur, i]));
    // nothing left to sign on this page: go to the next box
    const left = boxes.filter((_, k) => k !== i && !filled.includes(k));
    if (left.length && !left.some((b) => b.page === boxes[i].page)) setPageNo(left[0].page);
  }

  const sigHeightFraction = useCallback((width, kind = 'signature') => (size.h ? (width * size.w * (kind === 'stamp' ? stampAspect : aspect)) / size.h : 0), [size, aspect, stampAspect]);
  const add = (page, cx, cy, kind = 'signature') => {
    const width = kind === 'stamp' ? 0.16 : 0.22;
    const hFrac = sigHeightFraction(width, kind);
    const x = Math.min(Math.max(cx - width / 2, 0), 1 - width);
    const y = Math.min(Math.max(cy - hFrac / 2, 0), Math.max(1 - hFrac, 0));
    const p = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, page, x, y, width };
    setPlacements((cur) => [...cur, p]);
    setSelected(p.id);
  };

  function onDrop(e) {
    e.preventDefault();
    const r = overlayRef.current.getBoundingClientRect();
    const kind = e.dataTransfer?.getData('text/plain') === 'stamp' && stamp ? 'stamp' : 'signature';
    add(pageNo, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, kind);
  }
  function startMove(e, p) {
    e.preventDefault();
    e.stopPropagation();
    setSelected(p.id);
    const r = overlayRef.current.getBoundingClientRect();
    drag.current = { id: p.id, dx: e.clientX - r.left - p.x * r.width, dy: e.clientY - r.top - p.y * r.height };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function moveIt(e) {
    const d = drag.current;
    if (!d) return;
    const r = overlayRef.current.getBoundingClientRect();
    setPlacements((cur) => cur.map((p) => {
      if (p.id !== d.id) return p;
      const hFrac = sigHeightFraction(p.width, p.kind);
      return { ...p, x: Math.min(Math.max((e.clientX - r.left - d.dx) / r.width, 0), 1 - p.width), y: Math.min(Math.max((e.clientY - r.top - d.dy) / r.height, 0), Math.max(1 - hFrac, 0)) };
    }));
  }
  const endMove = () => { drag.current = null; };
  const current = placements.find((p) => p.id === selected);
  const resize = (value) => setPlacements((cur) => cur.map((p) => (p.id === selected ? { ...p, width: value, x: Math.min(p.x, 1 - value) } : p)));
  const remove = (id) => { setPlacements((cur) => cur.filter((p) => p.id !== id)); if (selected === id) setSelected(null); };

  async function finish() {
    setBusy(true);
    try {
      await apiClient.post(`/document-centre/sign-requests/${request.id}/sign`, { placements: guided ? [] : placements.map(({ kind, page, x, y, width }) => ({ kind, page, x, y, width })) });
      pushSuccess('Document signed');
      setSigned(true);
      onDone?.();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not sign the document'), 'Not signed'); } finally { setBusy(false); }
  }
  async function seen() {
    setBusy(true);
    try {
      await apiClient.post(`/document-centre/sign-requests/${request.id}/seen`);
      pushSuccess('Confirmed. It goes to the next person');
      onDone?.();
      onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not confirm'), 'Not confirmed'); } finally { setBusy(false); }
  }
  async function decline() {
    const reason = await promptAction(viewOnly ? 'Why are you sending this back? (required)\nThe person who sent it will see this.' : 'Why are you not signing this document? (required)\nThe person who sent it will see this.');
    if (reason === null) return;
    try {
      await apiClient.post(`/document-centre/sign-requests/${request.id}/decline`, { reason: reason.trim() });
      pushSuccess('Sent back without signing');
      onDone?.();
      onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not send it back'), 'Not sent'); }
  }

  const pages = pdf?.numPages || 0;
  return (
    <div className="space-y-3" data-testid="signing-studio">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <button type="button" className="text-xs text-primary-700 hover:underline" onClick={onClose}>&larr; Back to the list</button>
          <h3 className="font-heading text-base font-semibold text-tertiary-900">{request.title}</h3>
          <p className="text-xs text-tertiary-500">{[request.entity_name, request.doc_type, `from ${request.requested_by?.name || ''}`].filter(Boolean).join(' · ')}{request.note ? ` · "${request.note}"` : ''}</p>
        </div>
        {signed && laterSigners.length > 0 ? null : signed ? (
          <button type="button" className="btn-primary inline-flex items-center gap-1.5" data-testid="download-signed" onClick={() => downloadAuthenticatedFile(`${API}/sign-requests/${request.id}/signed`, `${request.title}-signed.pdf`).catch((e) => pushError(e.message, 'Download failed'))}><Download className="h-4 w-4" />Download the signed PDF</button>
        ) : (
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={decline} data-testid="decline-sign">{viewOnly ? 'Send back' : 'Do not sign'}</button>
            {viewOnly
              ? <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={busy || !pdf} onClick={seen} data-testid="mark-seen"><Eye className="h-4 w-4" />{busy ? 'Confirming…' : 'I have seen it'}</button>
              : <button type="button" className="btn-primary" disabled={busy || !signature || (guided ? !allFilled : !placements.some((p) => p.kind === 'signature'))} onClick={finish} data-testid="finish-signing">{busy ? 'Signing…' : guided ? `Sign and finish (${filled.length}/${boxes.length})` : `Sign and finish (${placements.length})`}</button>}
          </div>
        )}
      </div>

      {signed && <p className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800" data-testid="signed-banner">{laterSigners.length > 0 ? `Signed. It now goes to ${(request.steps || []).find((s) => s.status === 'waiting')?.user?.name || 'the next person'}; the finished copy is ready when everyone in the order has signed.` : 'Signed. The signed copy is saved; the person who sent it can download it or attach it to the record.'}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <div className="min-w-0">
          <PageNav pageNo={pageNo} pages={pages} onChange={setPageNo} hint={signed ? 'Your signature is on the document' : viewOnly ? 'Read the document, then press "I have seen it"' : guided ? 'Click each highlighted box to sign it' : 'Drag your signature onto the page, then move it where you want it'} />
          {loading && <p className="py-6 text-center text-sm text-tertiary-500">Opening the document…</p>}
          <PdfPage pdf={pdf} pageNo={pageNo} onSize={setSize}>
            {!signed && !viewOnly && guided && (
              <div className="absolute inset-0" data-testid="page-overlay">
                {otherBoxes.filter((f) => f.page === pageNo).map((f, i) => (
                  <div key={`o${i}`} className="absolute flex items-center justify-center rounded border border-dashed border-tertiary-400 bg-tertiary-100/50 text-[10px] text-tertiary-600" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` }}><span className="truncate px-1">{f.who}</span></div>
                ))}
                {boxes.map((f, i) => {
                  if (f.page !== pageNo) return null;
                  const done = filled.includes(i);
                  const picture = f.kind === 'stamp' ? stamp : signature;
                  return (
                    <button
                      key={i}
                      type="button"
                      data-testid={f.kind === 'stamp' ? 'stamp-box' : 'sign-box'}
                      onClick={() => fill(i)}
                      className={`absolute flex items-center justify-center overflow-hidden rounded text-[11px] font-semibold ${done ? 'border border-green-500 bg-white/40' : 'border-2 border-amber-500 bg-amber-100/80 text-amber-900 hover:bg-amber-200'}`}
                      style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` }}
                    >
                      {done && picture ? <img src={picture} alt={f.kind === 'stamp' ? 'Company stamp' : 'Your signature'} className="h-full w-full object-contain" /> : done ? 'Stamp' : f.kind === 'stamp' ? 'Click to stamp' : 'Click to sign'}
                    </button>
                  );
                })}
              </div>
            )}
            {!signed && !viewOnly && !guided && (
              <div
                ref={overlayRef}
                className="absolute inset-0"
                data-testid="page-overlay"
                onDragOver={(e) => e.preventDefault()}
                onDrop={onDrop}
                onPointerMove={moveIt}
                onPointerUp={endMove}
                onPointerDown={() => setSelected(null)}
              >
                {placements.filter((p) => p.page === pageNo).map((p) => (
                  <img
                    key={p.id}
                    src={p.kind === 'stamp' ? stamp : signature}
                    alt={p.kind === 'stamp' ? 'Company stamp' : 'Your signature'}
                    draggable={false}
                    data-testid={p.kind === 'stamp' ? 'placed-stamp' : 'placed-signature'}
                    onPointerDown={(e) => startMove(e, p)}
                    onLoad={(e) => { if (e.currentTarget.naturalWidth) (p.kind === 'stamp' ? setStampAspect : setAspect)(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth); }}
                    className={`absolute cursor-move touch-none select-none ${selected === p.id ? 'outline outline-2 outline-primary-500' : 'outline outline-1 outline-dashed outline-primary-300'}`}
                    style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.width * 100}%` }}
                  />
                ))}
              </div>
            )}
          </PdfPage>
        </div>

        <aside className="space-y-3">
          {(request.steps || []).length > 1 && (
            <div className="rounded-xl border border-tertiary-100 bg-white p-3 text-xs text-tertiary-600" data-testid="studio-order">
              <p className="font-semibold text-tertiary-700">The order</p>
              <ol className="mt-1 space-y-0.5">
                {request.steps.map((s, i) => {
                  const done = s.status === 'done' || (signed && s.current);
                  return <li key={i} className={done ? 'text-green-700' : s.current ? 'font-semibold text-tertiary-900' : ''}>{i + 1}. {s.user?.name}{s.role === 'view' ? ' (views)' : ''}{done ? ' ✓' : ''}{s.current ? ' - you' : ''}</li>;
                })}
              </ol>
            </div>
          )}
          {viewOnly && <p className="rounded-xl border border-tertiary-100 bg-white p-3 text-xs text-tertiary-600">Your step is only to read this. Press &quot;I have seen it&quot; when you are done; the next person is then asked to sign. If something is wrong, use &quot;Send back&quot; and say why.</p>}
          {!viewOnly && !signed && !signature && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3" data-testid="studio-signature-pad">
              <p className="mb-2 text-xs font-semibold text-tertiary-800">Add your signature first. It is saved for next time.</p>
              <SignaturePad onSave={saveSignature} busy={savingSignature} />
            </div>
          )}
          {guided && !signed && (
            <div className="rounded-xl border border-tertiary-100 bg-white p-3 text-xs text-tertiary-600" data-testid="my-boxes">
              <p className="font-semibold text-tertiary-700">Your boxes ({filled.length}/{boxes.length} done)</p>
              <ul className="mt-1 space-y-1">
                {boxes.map((f, i) => <li key={i}><button type="button" className="text-primary-700 hover:underline" onClick={() => setPageNo(f.page)}>{f.kind === 'stamp' ? 'Stamp' : 'Signature'} · page {f.page}</button>{filled.includes(i) ? ' ✓' : ''}</li>)}
              </ul>
              {!allFilled && <button type="button" className="btn-secondary mt-2 inline-flex w-full items-center justify-center gap-1.5" disabled={!signature || !pdf} data-testid="fill-all-boxes" onClick={() => { setFilled(boxes.map((_, i) => i)); setPageNo(boxes[0].page); }}><PenLine className="h-4 w-4" />Fill all my boxes</button>}
            </div>
          )}
          {!viewOnly && !guided && signature && (<>
          <div className="rounded-xl border border-tertiary-100 bg-white p-3">
            <p className="text-xs font-semibold text-tertiary-700">Your signature</p>
            <div className="mt-2 flex items-center justify-center rounded-lg border border-dashed border-tertiary-300 bg-canvas-muted p-3">
              <img src={signature} alt="Your signature to drag" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'signature')} className="max-h-20 max-w-full cursor-grab" data-testid="signature-tray" onLoad={(e) => { if (e.currentTarget.naturalWidth) setAspect(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth); }} />
            </div>
            <button type="button" className="btn-secondary mt-2 w-full" disabled={signed || !pdf} data-testid="add-signature" onClick={() => add(pageNo, 0.7, 0.85)}>Add to this page</button>
          </div>
          {stamp ? (
            <div className="rounded-xl border border-tertiary-100 bg-white p-3">
              <p className="text-xs font-semibold text-tertiary-700">Company stamp</p>
              <div className="mt-2 flex items-center justify-center rounded-lg border border-dashed border-tertiary-300 bg-canvas-muted p-3">
                <img src={stamp} alt="Company stamp to drag" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'stamp')} className="max-h-20 max-w-full cursor-grab" data-testid="stamp-tray" onLoad={(e) => { if (e.currentTarget.naturalWidth) setStampAspect(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth); }} />
              </div>
              <button type="button" className="btn-secondary mt-2 w-full" disabled={signed || !pdf} data-testid="add-stamp" onClick={() => add(pageNo, 0.45, 0.85, 'stamp')}>Stamp this page</button>
            </div>
          ) : canStamp ? <p className="rounded-xl border border-tertiary-100 bg-white p-3 text-[11px] text-tertiary-500">No company stamp is set up. A document admin adds it under Sign documents &gt; Company stamp.</p> : null}
          {current && (
            <div className="rounded-xl border border-tertiary-100 bg-white p-3" data-testid="placement-controls">
              <p className="text-xs font-semibold text-tertiary-700">Selected {current.kind === 'stamp' ? 'stamp' : 'signature'} (page {current.page})</p>
              <label className="mt-2 block text-xs text-tertiary-600">Size
                <input type="range" min="0.08" max="0.6" step="0.01" value={current.width} onChange={(e) => resize(Number(e.target.value))} className="mt-1 w-full" aria-label="Signature size" />
              </label>
              <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs text-danger-600 hover:underline" onClick={() => remove(current.id)}><Trash2 className="h-3.5 w-3.5" />Remove this one</button>
            </div>
          )}
          <div className="rounded-xl border border-tertiary-100 bg-white p-3 text-xs text-tertiary-600">
            <p className="font-semibold text-tertiary-700">Placed ({placements.length})</p>
            {placements.length === 0 ? <p className="mt-1">Nothing yet. Drag the signature onto a page.</p> : (
              <ul className="mt-1 space-y-1">
                {placements.map((p) => (
                  <li key={p.id} className="flex items-center justify-between"><button type="button" className="text-primary-700 hover:underline" onClick={() => { setPageNo(p.page); setSelected(p.id); }}>{p.kind === 'stamp' ? 'Stamp' : 'Signature'} · page {p.page}</button><button type="button" aria-label="Remove" className="text-tertiary-400 hover:text-danger-600" onClick={() => remove(p.id)}>&times;</button></li>
                ))}
              </ul>
            )}
          </div>
          </>)}
        </aside>
      </div>
    </div>
  );
}
