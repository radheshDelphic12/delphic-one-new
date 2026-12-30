import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Eye, FileSignature, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import apiClient, { downloadAuthenticatedFile } from '../../lib/apiClient.js';
import { lazyPage } from '../../lib/lazyPage.js';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed, isAdminUser } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import { useClientAccountOptions, useVendorAccountOptions, useOrgMembershipOptions, useProjectOptions } from '../../lib/lookups.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import SignaturePad from './SignaturePad.jsx';
import { isRequestId, withoutRequestId } from './signLinks.js';

const SigningStudio = lazyPage(() => import('./SigningStudio.jsx'));
const FieldPlacer = lazyPage(() => import('./FieldPlacer.jsx'));
const API = '/api/v1/document-centre';
const TAGS = [['client', 'Client'], ['vendor', 'Vendor'], ['employee', 'Employee'], ['project', 'Project'], ['invoice', 'Invoice'], ['other', 'Something else']];
const KIND_LABEL = { client: 'Client', vendor: 'Vendor', employee: 'Employee', project: 'Project' };
const STATUS = { pending: ['amber', 'Waiting for signature'], signed: ['green', 'Signed'], declined: ['red', 'Not signed'], cancelled: ['gray', 'Cancelled'] };
const label = 'block text-xs font-medium text-tertiary-600';
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
const when = (d) => (d ? String(d).slice(0, 10) : '');

const dayTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
function stepState(r, s) {
  if (s.status === 'done') return [s.role === 'view' ? `Seen ${dayTime(s.at)}` : `Signed ${dayTime(s.at)}`, 'text-green-700'];
  if (s.status === 'declined') return ['Did not sign', 'text-danger-600'];
  if (s.status === 'informed') return ['Sent the signed copy', 'text-tertiary-500'];
  if (s.current) return [`${s.role === 'view' ? 'Reading it' : 'Pending'} · with them since ${dayTime(r.waiting_since)}`, 'font-semibold text-warning-700'];
  return [r.status === 'pending' ? 'Not sent to them yet' : '—', 'text-tertiary-400'];
}
/** The people on a request in the order they act, each with where they stand. */
function SignerOrder({ r }) {
  return (
    <ol className="space-y-1 text-xs" data-testid="sign-order-list">
      {(r.steps || []).map((s, i) => {
        const [text, tone] = stepState(r, s);
        return (
          <li key={i}>
            <span className="text-tertiary-900">{i + 1}. {s.user?.name}{s.role === 'view' ? ' (views)' : ''}</span>
            <span className={`block pl-3.5 text-[11px] ${tone}`}>{text}</span>
          </li>
        );
      })}
    </ol>
  );
}
function statusOf(r) {
  const [tone, text] = STATUS[r.status] || ['gray', r.status];
  if (r.status === 'signed') return [tone, r.signer_count > 1 ? 'Signed by everyone' : 'Signed'];
  if (r.status === 'pending') return [tone, r.step_role === 'view' ? `With ${r.signer?.name} to read` : `Waiting for ${r.signer?.name}`];
  return [tone, text];
}

/** The company stamp (seal): uploaded once by whoever manages documents; signers drag it onto a document next to their signature. */
function StampCard({ stamp, reload, canManage }) {
  const { pushError, pushSuccess } = useAlerts();
  const [busy, setBusy] = useState(false);
  if (!canManage && !stamp?.has_stamp) return null;
  function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/i.test(file.type)) { pushError('Use a PNG (best with a transparent background) or JPEG picture of the stamp', 'Not a picture'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      try { await apiClient.put('/document-centre/stamp', { image: reader.result }); pushSuccess('Company stamp saved'); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save the stamp'), 'Not saved'); } finally { setBusy(false); }
    };
    reader.readAsDataURL(file);
  }
  async function remove() {
    if (!await confirmAction('Remove the company stamp? Documents can then be signed without it until a new one is added.')) return;
    try { await apiClient.delete('/document-centre/stamp'); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not remove it'), 'Not removed'); }
  }
  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="stamp-card">
      <h3 className="font-heading text-sm font-semibold text-tertiary-900">Company stamp</h3>
      <p className="mt-0.5 text-xs text-tertiary-500">The company seal, placed on a document next to the signature while signing. Upload a clear PNG, ideally with a transparent background.</p>
      {stamp?.has_stamp ? <div className="mt-3 inline-block rounded-xl border border-tertiary-100 bg-canvas-muted p-3"><img src={stamp.image} alt="Company stamp" className="max-h-24" data-testid="company-stamp" /></div> : <p className="mt-2 text-sm text-tertiary-500">No stamp yet.</p>}
      {canManage && (
        <div className="mt-3 flex flex-wrap gap-2">
          <label className={`btn-secondary inline-flex cursor-pointer items-center gap-1.5 ${busy ? 'pointer-events-none opacity-60' : ''}`}><Upload className="h-4 w-4" />{stamp?.has_stamp ? 'Replace stamp' : 'Upload stamp'}<input type="file" accept="image/png,image/jpeg" className="hidden" onChange={pick} data-testid="stamp-file" /></label>
          {stamp?.has_stamp && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={remove}>Remove</button>}
        </div>
      )}
      {stamp?.has_stamp && (
        <label className="mt-3 flex items-center gap-2 text-sm text-tertiary-700">
          <input
            type="checkbox"
            checked={stamp.on_invoices !== false}
            disabled={!canManage || busy}
            data-testid="stamp-on-invoices"
            onChange={async (e) => {
              setBusy(true);
              try { await apiClient.patch('/document-centre/stamp', { on_invoices: e.target.checked }); pushSuccess(e.target.checked ? 'The stamp now prints on invoices' : 'The stamp no longer prints on invoices'); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); } finally { setBusy(false); }
            }}
          />
          Also print it on our invoice PDFs (client invoices and Book Keeping invoices), next to the signature
        </label>
      )}
    </section>
  );
}

/** Your own signature: drawn or uploaded once, kept private, used only when you sign. */
function SignatureCard({ signature, reload, canSign }) {
  const { pushError, pushSuccess } = useAlerts();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save(image) {
    setBusy(true);
    try { await apiClient.put('/document-centre/signatures/me', { image }); pushSuccess('Signature saved'); setEditing(false); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save the signature'), 'Not saved'); } finally { setBusy(false); }
  }
  async function remove() {
    if (!await confirmAction('Remove your signature? Nobody can sign with it until you add one again.')) return;
    try { await apiClient.delete('/document-centre/signatures/me'); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not remove it'), 'Not removed'); }
  }
  if (!canSign) return null;
  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="signature-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">My signature</h3>
          <p className="mt-0.5 text-xs text-tertiary-500">Only you can sign with it, and only when you open a document sent to you. It is never shown to anyone else.</p>
        </div>
        {signature?.has_signature && !editing && (
          <div className="flex gap-2"><button type="button" className="btn-secondary" onClick={() => setEditing(true)}>Replace</button><button type="button" className="btn-ghost text-danger-600" onClick={remove}>Remove</button></div>
        )}
      </div>
      {signature?.has_signature && !editing ? (
        <div className="mt-3 inline-block rounded-xl border border-tertiary-100 bg-canvas-muted p-3"><img src={signature.image} alt="Your signature" className="max-h-24" data-testid="my-signature" /></div>
      ) : (
        <div className="mt-3">
          {!signature?.has_signature && <p className="mb-2 text-sm text-warning-700">You have not added a signature yet.</p>}
          <SignaturePad onSave={save} busy={busy} />
          {editing && <button type="button" className="mt-2 text-xs text-tertiary-600 underline" onClick={() => setEditing(false)}>Keep the current one</button>}
        </div>
      )}
    </section>
  );
}

/** Add or edit a template: what stays the same every time a document of this kind goes for signature. */
function TemplateDrawer({ template, signers, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const open = template !== null;
  const [f, setF] = useState({ name: '', title: '', tag_kind: 'other', doc_type: '', note: '' });
  const [steps, setSteps] = useState([]);
  const [reqs, setReqs] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (template === null) return;
    setF({ name: template.name || '', title: template.title || '', tag_kind: template.tag_kind || 'other', doc_type: template.doc_type || '', note: template.note || '' });
    setSteps((template.steps || []).map((s, i) => ({ key: i + 1, user_id: s.user_id, role: s.role })));
    apiClient.get('/document-centre/requirements').then(({ data }) => setReqs(data.data || [])).catch(() => setReqs([]));
  }, [template]);
  const types = reqs.filter((r) => r.kind === f.tag_kind);
  const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target.value, ...(k === 'tag_kind' ? { doc_type: '' } : {}) }));
  const setStep = (i, patch) => setSteps((cur) => cur.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i, d) => setSteps((cur) => { const next = [...cur]; const j = i + d; if (j < 0 || j >= next.length) return cur; [next[i], next[j]] = [next[j], next[i]]; return next; });
  const addStep = () => setSteps((cur) => [...cur, { key: Math.max(0, ...cur.map((s) => s.key)) + 1, user_id: '', role: 'sign' }]);
  const stepsOk = steps.every((s) => s.user_id) && new Set(steps.map((s) => s.user_id)).size === steps.length;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    const body = { name: f.name.trim(), title: f.title.trim() || null, tag_kind: f.tag_kind, doc_type: f.doc_type || null, note: f.note.trim() || null, steps: steps.map((s) => ({ user_id: s.user_id, role: s.role })) };
    try {
      if (template.id) await apiClient.patch(`/document-centre/sign-templates/${template.id}`, body); else await apiClient.post('/document-centre/sign-templates', body);
      pushSuccess('Template saved');
      onSaved();
      onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save the template'), 'Not saved'); } finally { setBusy(false); }
  }
  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="md"
      tone={template?.id ? 'edit' : 'create'}
      title={template?.id ? 'Edit template' : 'New template'}
      footer={<><button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" form="sign-template-form" className="btn-primary" disabled={busy || !f.name.trim() || !stepsOk} data-testid="template-save">{busy ? 'Saving…' : 'Save template'}</button></>}
    >
      <form id="sign-template-form" onSubmit={save} className="space-y-3" data-testid="sign-template-form">
        <p className="text-xs text-tertiary-500">A template keeps what is the same every time: the title, what it is for, which document it is and who signs in which order. When you send a document you still choose the PDF and place the sign boxes.</p>
        <label className={label}>Template name<input required className={input} aria-label="Template name" value={f.name} maxLength={80} onChange={set('name')} placeholder="e.g. Employee ID proof" /></label>
        <label className={label}>Document title (optional)<input className={input} value={f.title} maxLength={200} onChange={set('title')} placeholder="Filled in when you start from this template" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>What is it for?<select className={input} value={f.tag_kind} onChange={set('tag_kind')}>{TAGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className={label}>Which document?
            <select className={input} value={f.doc_type} onChange={set('doc_type')} disabled={!types.length}><option value="">Not specified</option>{types.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}</select>
          </label>
        </div>
        <label className={label}>Note (optional)<textarea rows={2} className={input} maxLength={500} value={f.note} onChange={set('note')} /></label>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-tertiary-600">Who signs, and in which order</legend>
          {steps.map((s, i) => (
            <div key={s.key} className="flex flex-wrap items-center gap-2 rounded-xl border border-tertiary-100 bg-canvas-muted p-2">
              <span className="w-5 text-center text-xs font-semibold text-tertiary-500">{i + 1}</span>
              <select aria-label={`Person ${i + 1}`} className="min-w-[10rem] flex-1 rounded-xl border border-tertiary-200 bg-white px-2 py-1.5 text-sm" value={s.user_id} onChange={(e) => setStep(i, { user_id: e.target.value })}>
                <option value="">Choose…</option>
                {signers.filter((x) => x.id === s.user_id || !steps.some((t) => t.user_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <select aria-label={`What person ${i + 1} does`} className="rounded-xl border border-tertiary-200 bg-white px-2 py-1.5 text-sm" value={s.role} onChange={(e) => setStep(i, { role: e.target.value })}><option value="sign">Signs</option><option value="view">Only views</option></select>
              <span className="inline-flex items-center">
                <button type="button" aria-label="Move up" className="rounded p-1 text-tertiary-500 hover:bg-white disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" aria-label="Move down" className="rounded p-1 text-tertiary-500 hover:bg-white disabled:opacity-30" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" aria-label="Remove this person" className="rounded p-1 text-tertiary-500 hover:bg-white hover:text-danger-600" onClick={() => setSteps((cur) => cur.filter((_, k) => k !== i))}><X className="h-4 w-4" /></button>
              </span>
            </div>
          ))}
          <button type="button" className="btn-secondary inline-flex items-center gap-1 text-xs" onClick={addStep} data-testid="template-add-person"><Plus className="h-3.5 w-3.5" />Add a person</button>
        </fieldset>
      </form>
    </Drawer>
  );
}

/** The saved templates: anyone who sends documents starts from one; managers add, edit and delete them. */
function TemplatesCard({ templates, signers, canManage, reload }) {
  const { pushError, pushSuccess } = useAlerts();
  const [editing, setEditing] = useState(null); // null = closed, {} = new, a template = editing it
  if (!canManage && !templates.length) return null;
  const nameOf = (id) => signers.find((x) => x.id === id)?.name || 'Someone';
  async function remove(t) {
    if (!await confirmAction(`Delete the template "${t.name}"? Documents already sent from it are not touched.`)) return;
    try { await apiClient.delete(`/document-centre/sign-templates/${t.id}`); pushSuccess('Template deleted'); reload(); } catch (err) { pushError(apiErrorMessage(err, 'Could not delete the template'), 'Not deleted'); }
  }
  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="sign-templates">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">Templates</h3>
          <p className="mt-0.5 text-xs text-tertiary-500">Saved ways of sending a document for signature: the title, what it is for, which document it is and who signs, so you do not set it up each time.</p>
        </div>
        {canManage && <button type="button" className="btn-secondary inline-flex items-center gap-1" data-testid="new-sign-template" onClick={() => setEditing({})}><Plus className="h-4 w-4" />New template</button>}
      </div>
      {templates.length === 0 ? <p className="mt-3 text-sm text-tertiary-500">No template yet.</p> : (
        <ul className="mt-3 divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
          {templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" data-testid="sign-template-row">
              <div className="min-w-0">
                <p className="font-medium text-tertiary-900">{t.name}</p>
                <p className="text-xs text-tertiary-500">{TAGS.find(([k]) => k === t.tag_kind)?.[1] || 'Something else'}{t.doc_type ? ` · ${t.doc_type}` : ''}{t.steps.length ? ` · ${t.steps.map((s) => nameOf(s.user_id)).join(' → ')}` : ''}</p>
              </div>
              {canManage && (
                <span className="flex gap-1">
                  <button type="button" className="btn-secondary inline-flex items-center gap-1 text-xs" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`} data-testid="edit-sign-template"><Pencil className="h-3.5 w-3.5" />Edit</button>
                  <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => remove(t)} aria-label={`Delete ${t.name}`}>Delete</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <TemplateDrawer template={editing} signers={signers} onClose={() => setEditing(null)} onSaved={reload} />
    </section>
  );
}

/**
 * Attach a signed copy: HR says WHERE it goes. Which kind of record (client, vendor, employee, project), which one, and which document it is
 * (for an employee: Offer / appointment letter, ID proof, Address proof ...), so it lands in the right column of People > Documents.
 * What was chosen when the document was sent is filled in already.
 */
function AttachDrawer({ request, onClose, onDone }) {
  const { pushError, pushSuccess } = useAlerts();
  const open = Boolean(request);
  const [kind, setKind] = useState('');
  const [entityId, setEntityId] = useState('');
  const [docType, setDocType] = useState('');
  const [reqs, setReqs] = useState([]);
  const [busy, setBusy] = useState(false);
  const clients = useClientAccountOptions(open);
  const vendors = useVendorAccountOptions(open);
  const people = useOrgMembershipOptions(open);
  const projects = useProjectOptions(open);
  useEffect(() => {
    if (!request) return;
    const k = KIND_LABEL[request.tag_kind] ? request.tag_kind : '';
    setKind(k); setEntityId(k && request.entity_id ? request.entity_id : ''); setDocType(request.doc_type || '');
    apiClient.get('/document-centre/requirements').then(({ data }) => setReqs(data.data || [])).catch(() => setReqs([]));
  }, [request]);
  const options = kind === 'client' ? clients : kind === 'vendor' ? vendors : kind === 'employee' ? people : kind === 'project' ? projects : [];
  const types = reqs.filter((r) => r.kind === kind);
  // the slot chosen when it was sent only counts if this kind has it
  const slot = types.some((t) => t.name === docType) ? docType : '';
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiClient.post(`/document-centre/sign-requests/${request.id}/attach`, { tag_kind: kind, entity_id: entityId, doc_type: slot });
      const who = options.find((o) => o.value === entityId)?.label || request.entity_name || 'the record';
      pushSuccess(`Attached to ${who}${slot ? ` as ${slot}` : ''}`);
      onDone();
      onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not attach it'), 'Not attached'); } finally { setBusy(false); }
  }
  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="md"
      tone="edit"
      title={request ? `Attach the signed copy · ${request.title}` : ''}
      footer={<><button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" form="attach-signed-form" className="btn-primary" disabled={busy || !kind || !entityId} data-testid="attach-confirm">{busy ? 'Attaching…' : 'Attach'}</button></>}
    >
      <form id="attach-signed-form" onSubmit={save} className="space-y-3" data-testid="attach-signed-form">
        <p className="text-xs text-tertiary-500">Say where the signed copy goes. It is saved in the documents of that record, and counts as the document you pick being on file in People &gt; Documents.</p>
        <fieldset>
          <legend className="text-xs font-medium text-tertiary-600">Attach it to a</legend>
          <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Kind of record">
            {Object.entries(KIND_LABEL).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={kind === k} data-testid={`attach-kind-${k}`} onClick={() => { setKind(k); setEntityId(''); setDocType(''); }} className={`rounded-xl border px-3 py-1.5 text-sm font-medium ${kind === k ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-200 bg-white text-tertiary-700 hover:bg-tertiary-50'}`}>{l}</button>
            ))}
          </div>
        </fieldset>
        {kind && (
          <label className={label}>{KIND_LABEL[kind]}
            <SearchableSelect className="mt-1" ariaLabel="Record to attach to" value={entityId} onChange={setEntityId} placeholder="Choose…" searchPlaceholder="Search…" options={options} />
          </label>
        )}
        {kind && (
          <label className={label}>Which document is it?
            <select className={input} value={slot} onChange={(e) => setDocType(e.target.value)} data-testid="attach-doc-type">
              <option value="">Not one of the listed documents</option>
              {types.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
            </select>
            <span className="mt-0.5 block text-[11px] text-tertiary-500">{types.length ? `The list is what must be on file for a ${KIND_LABEL[kind].toLowerCase()} (People > Documents > What must be on file).` : 'Nothing is listed for this kind yet.'}</span>
          </label>
        )}
      </form>
    </Drawer>
  );
}

/** Ask someone to sign a PDF, and tag it: which client, vendor or employee it belongs to and what kind of document it is. */
function NewRequestDrawer({ open, signers, templates = [], canStamp, onClose, onCreated }) {
  const { pushError, pushSuccess } = useAlerts();
  const [file, setFile] = useState(null);
  const [f, setF] = useState({ title: '', tag_kind: 'client', entity_id: '', doc_type: '', note: '' });
  const [steps, setSteps] = useState([{ key: 1, user_id: '', role: 'sign', fields: [] }]); // the people in the order they act
  const [placing, setPlacing] = useState(false); // second screen: the boxes on the document
  const [reqs, setReqs] = useState([]);
  const [busy, setBusy] = useState(false);
  const clients = useClientAccountOptions(open);
  const vendors = useVendorAccountOptions(open);
  const people = useOrgMembershipOptions(open);
  const projects = useProjectOptions(open);
  useEffect(() => {
    if (!open) return;
    setFile(null); setF({ title: '', tag_kind: 'client', entity_id: '', doc_type: '', note: '' });
    setSteps([{ key: 1, user_id: '', role: 'sign', fields: [] }]);
    setPlacing(false);
    apiClient.get('/document-centre/requirements').then(({ data }) => setReqs(data.data || [])).catch(() => setReqs([]));
  }, [open]);
  const set = (k) => (e) => setF((c) => ({ ...c, [k]: e.target.value, ...(k === 'tag_kind' ? { entity_id: '', doc_type: '' } : {}) }));
  const entityOptions = f.tag_kind === 'client' ? clients : f.tag_kind === 'vendor' ? vendors : f.tag_kind === 'employee' ? people : f.tag_kind === 'project' ? projects : [];
  const entityType = f.tag_kind === 'employee' ? 'org_membership' : 'account';
  const types = reqs.filter((r) => r.kind === f.tag_kind);
  const setStep = (i, patch) => setSteps((cur) => cur.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const moveStep = (i, d) => setSteps((cur) => { const next = [...cur]; const j = i + d; if (j < 0 || j >= next.length) return cur; [next[i], next[j]] = [next[j], next[i]]; return next; });
  const removeStep = (i) => setSteps((cur) => (cur.length > 1 ? cur.filter((_, k) => k !== i) : cur));
  const addStep = () => setSteps((cur) => [...cur, { key: Math.max(...cur.map((s) => s.key)) + 1, user_id: '', role: 'sign', fields: [] }]);
  const placerPeople = steps.map((s, i) => ({ ...s, number: i + 1, name: signers.find((x) => x.id === s.user_id)?.name || `Person ${i + 1}` })).filter((s) => s.role === 'sign');
  const boxesOk = placerPeople.every((p) => p.fields.some((x) => x.kind === 'signature'));
  const pickFile = (x) => {
    setFile(x);
    setSteps((cur) => cur.map((s) => ({ ...s, fields: [] }))); // boxes belong to the pages of the previous file
    if (x && !f.title) setF((c) => ({ ...c, title: x.name.replace(/\.pdf$/i, '') }));
  };
  // a saved template fills what stays the same; people who have left the company are skipped
  function applyTemplate(id) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setF((c) => ({ ...c, title: t.title || c.title, tag_kind: t.tag_kind, entity_id: '', doc_type: t.doc_type || '', note: t.note || c.note }));
    const known = t.steps.filter((x) => signers.some((p) => p.id === x.user_id));
    setSteps(known.length ? known.map((x, i) => ({ key: i + 1, user_id: x.user_id, role: x.role, fields: [] })) : [{ key: 1, user_id: '', role: 'sign', fields: [] }]);
  }
  const stepsOk = steps.every((s) => s.user_id) && steps.some((s) => s.role === 'sign') && new Set(steps.map((s) => s.user_id)).size === steps.length;
  const noSignature = steps.filter((s) => s.role === 'sign' && s.user_id && !signers.find((x) => x.id === s.user_id)?.has_signature).map((s) => signers.find((x) => x.id === s.user_id)?.name).filter(Boolean);
  async function submit(e) {
    e.preventDefault();
    if (!file) { pushError('Choose the PDF to be signed', 'Missing file'); return; }
    if (!placing) { setPlacing(true); return; }
    if (!boxesOk) return;
    const body = new FormData();
    body.append('file', file);
    body.append('title', f.title.trim());
    body.append('tag_kind', f.tag_kind);
    if (f.entity_id) { body.append('entity_type', entityType); body.append('entity_id', f.entity_id); }
    if (f.doc_type) body.append('doc_type', f.doc_type);
    body.append('steps', JSON.stringify(steps.map((s) => ({ user_id: s.user_id, role: s.role, ...(s.role === 'sign' ? { fields: s.fields.map(({ kind, page, x, y, width, height }) => ({ kind, page, x, y, width, height })) } : {}) }))));
    if (f.note.trim()) body.append('note', f.note.trim());
    setBusy(true);
    try {
      await apiClient.post('/document-centre/sign-requests', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      pushSuccess(`Sent to ${signers.find((x) => x.id === steps[0].user_id)?.name || 'the first person'}. You are copied on the email.`);
      onCreated();
      onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not send the document'), 'Not sent'); } finally { setBusy(false); }
  }
  return (
    <Drawer
      open={open}
      onClose={onClose}
      size={placing ? '2xl' : 'md'}
      tone="create"
      title={placing ? `Where do they sign? · ${f.title}` : 'Send a document for signature'}
      footer={<>
        {placing && !boxesOk && <span className="mr-auto self-center text-xs text-warning-700">Place a signature box for every signer.</span>}
        <button type="button" className="btn-secondary" onClick={placing ? () => setPlacing(false) : onClose} disabled={busy}>{placing ? 'Back' : 'Cancel'}</button>
        <button type="submit" form="sign-request-form" className="btn-primary" disabled={busy || !f.title.trim() || !stepsOk || !file || (placing && !boxesOk)} data-testid={placing ? 'send-for-signature' : 'to-boxes'}>{placing ? (busy ? 'Sending…' : 'Send for signature') : 'Next: place sign boxes'}</button>
      </>}
    >
      <form id="sign-request-form" onSubmit={submit} data-testid="sign-request-form">
      {placing && file && (
        <Suspense fallback={<p className="py-10 text-center text-sm text-tertiary-500">Opening the document…</p>}>
          <FieldPlacer file={file} people={placerPeople} canStamp={canStamp} onChange={(key, fields) => setSteps((cur) => cur.map((s) => (s.key === key ? { ...s, fields } : s)))} />
        </Suspense>
      )}
      <div className={placing ? 'hidden' : 'space-y-3'}>
        {templates.length > 0 && (
          <label className={label}>Start from a template
            <select className={input} value="" onChange={(e) => applyTemplate(e.target.value)} data-testid="use-sign-template"><option value="">Choose a template…</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <span className="mt-0.5 block text-[11px] text-tertiary-500">Fills in the title, what it is for, the document, the note and who signs. You still choose the PDF.</span>
          </label>
        )}
        <label className={label}>PDF to sign (up to 15 MB)
          <input type="file" accept="application/pdf,.pdf" className={input} data-testid="sign-file" onChange={(e) => pickFile(e.target.files?.[0] || null)} />
          <span className="mt-0.5 block text-[11px] text-tertiary-500">Fill in the document first, then save it as PDF. Only PDF can be signed here.</span>
        </label>
        <label className={label}>Title<input required={!placing} className={input} value={f.title} maxLength={200} onChange={set('title')} placeholder="e.g. Agreement with Alpha Tech" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>What is it for?<select className={input} value={f.tag_kind} onChange={set('tag_kind')} data-testid="sign-tag">{TAGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          {['client', 'vendor', 'employee', 'project'].includes(f.tag_kind) ? (
            <label className={label}>{KIND_LABEL[f.tag_kind]}
              <SearchableSelect className="mt-1" allowClear ariaLabel="Tagged record" value={f.entity_id} onChange={(v) => setF((c) => ({ ...c, entity_id: v }))} placeholder="Choose…" searchPlaceholder="Search…" options={entityOptions} />
            </label>
          ) : <span />}
        </div>
        {types.length > 0 && (
          <label className={label}>Kind of document
            <select className={input} value={f.doc_type} onChange={set('doc_type')}><option value="">Not specified</option>{types.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}</select>
            <span className="mt-0.5 block text-[11px] text-tertiary-500">When you attach the signed copy, it counts as this document being on file.</span>
          </label>
        )}
        <fieldset className="min-w-0 space-y-2" data-testid="sign-order">
          <legend className="text-xs font-medium text-tertiary-600">Who signs it, and in which order</legend>
          <p className="text-[11px] text-tertiary-500">The document goes to the first person; only when they have signed does it go to the next. Someone who &quot;only views&quot; reads it and confirms, so the next person can go ahead.</p>
          {steps.map((s, i) => (
            <div key={s.key} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-tertiary-100 bg-canvas-muted p-2" data-testid="sign-step">
              <span className="w-5 text-center text-xs font-semibold text-tertiary-500">{i + 1}</span>
              <select aria-label={`Person ${i + 1}`} className="min-w-[10rem] flex-1 rounded-xl border border-tertiary-200 bg-white px-2 py-1.5 text-sm" value={s.user_id} onChange={(e) => setStep(i, { user_id: e.target.value })} data-testid={i === 0 ? 'sign-signer' : undefined}>
                <option value="">Choose…</option>
                {signers.filter((x) => x.id === s.user_id || !steps.some((t) => t.user_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{s.role === 'sign' && !x.has_signature ? ' (no signature yet)' : ''}</option>)}
              </select>
              <select aria-label={`What person ${i + 1} does`} className="rounded-xl border border-tertiary-200 bg-white px-2 py-1.5 text-sm" value={s.role} onChange={(e) => setStep(i, { role: e.target.value })}>
                <option value="sign">Signs</option><option value="view">Only views</option>
              </select>
              <span className="inline-flex items-center">
                <button type="button" aria-label="Move up" className="rounded p-1 text-tertiary-500 hover:bg-white disabled:opacity-30" disabled={i === 0} onClick={() => moveStep(i, -1)}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" aria-label="Move down" className="rounded p-1 text-tertiary-500 hover:bg-white disabled:opacity-30" disabled={i === steps.length - 1} onClick={() => moveStep(i, 1)}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" aria-label="Remove this person" className="rounded p-1 text-tertiary-500 hover:bg-white hover:text-danger-600 disabled:opacity-30" disabled={steps.length === 1} onClick={() => removeStep(i)}><X className="h-4 w-4" /></button>
              </span>
            </div>
          ))}
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={addStep} disabled={steps.length >= 10 || steps.length >= signers.length} data-testid="add-sign-step"><Plus className="h-3.5 w-3.5" />Add another person</button>
          {!steps.some((s) => s.role === 'sign') && <p className="text-[11px] text-warning-700">At least one person has to sign.</p>}
          {noSignature.length > 0 && <p className="text-[11px] text-warning-700">{noSignature.join(', ')} {noSignature.length === 1 ? 'has' : 'have'} not added a signature yet. They are asked to add it when they open the document.</p>}
        </fieldset>
        <label className={label}>Note for the people in the order (optional)<textarea rows={2} className={input} maxLength={1000} value={f.note} onChange={set('note')} /></label>
      </div>
      </form>
    </Drawer>
  );
}

export default function SignTab() {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const admin = isAdminUser(user);
  const canSign = true; // whoever a document is sent to signs it, so everyone here keeps their own signature
  const seesStamp = allowed(user, 'documents.view', admin) || allowed(user, 'documents.sign', admin);
  const canUpload = allowed(user, 'documents.upload', admin);
  const canManage = allowed(user, 'documents.manage', admin);
  const [signature, setSignature] = useState(null);
  const [stamp, setStamp] = useState(null);
  const [signers, setSigners] = useState([]);
  const [toSign, setToSign] = useState(null);
  const [mine, setMine] = useState(null);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [attaching, setAttaching] = useState(null); // the signed request whose copy is being attached
  const [studio, setStudio] = useState(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(() => {
    if (canSign) apiClient.get('/document-centre/signatures/me').then(({ data }) => setSignature(data.data)).catch(() => setSignature({ has_signature: false }));
    if (seesStamp) apiClient.get('/document-centre/stamp').then(({ data }) => setStamp(data.data)).catch(() => setStamp({ has_stamp: false }));
    if (canUpload || canManage) apiClient.get('/document-centre/sign-templates').then(({ data }) => setTemplates(data.data || [])).catch(() => setTemplates([]));
    if (canUpload) apiClient.get('/document-centre/signers', { params: { all: 1 } }).then(({ data }) => setSigners(data.data || [])).catch(() => setSigners([]));
    apiClient.get('/document-centre/sign-requests', { params: { scope: 'to_sign', status: 'pending' } }).then(({ data }) => setToSign(data.data || [])).catch(() => setToSign([]));
    apiClient.get('/document-centre/sign-requests', { params: { scope: 'mine', ...(status ? { status } : {}) } }).then(({ data }) => setMine(data.data || [])).catch(() => setMine([]));
  }, [canSign, seesStamp, canUpload, canManage, status]);
  useEffect(() => { load(); }, [load]);
  // the status moves on while the page is open in another tab: read it again on coming back
  useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  // the link in the email opens that document straight away when it is this person's turn
  useEffect(() => {
    const id = params.get('doc');
    // only a document id: `doc` also names the open tab of People > Documents, and removing that sent the page back to "On file"
    if (!isRequestId(id) || !toSign || !signature) return;
    const r = toSign.find((x) => x.id === id);
    if (r && !r.letter_id) setStudio(r);
    setParams(withoutRequestId, { replace: true });
  }, [toSign, signature]); // eslint-disable-line react-hooks/exhaustive-deps

  const dl = (path, name) => downloadAuthenticatedFile(`${API}${path}`, name).catch((e) => pushError(apiErrorMessage(e, 'Could not download'), 'Download failed'));
  // a letter from People > Letters: signed in its own signature block and emailed to the person, in one click
  async function signAndSend(r) {
    if (!await confirmAction(`Sign "${r.title}" with your saved signature and email it to ${r.send_to.join(', ')}?`)) return;
    try {
      const { data } = await apiClient.post(`/document-centre/sign-requests/${r.id}/sign-and-send`);
      pushSuccess(data.data.sent_to?.length ? `Signed and emailed to ${data.data.sent_to.join(', ')}` : 'Signed');
      load();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not sign it'), 'Not signed'); }
  }
  async function cancel(r) {
    if (!await confirmAction(`Cancel the request "${r.title}"? ${r.signer?.name || 'The signer'} will no longer see it.`)) return;
    try { await apiClient.post(`/document-centre/sign-requests/${r.id}/cancel`); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not cancel'), 'Not cancelled'); }
  }

  async function removeRequest(r) {
    const waiting = r.status === 'pending' ? ` It is still waiting for a signature, so ${r.signer?.name || 'the signer'} will be told it is no longer needed.` : '';
    if (!await confirmAction(`Delete "${r.title}"? It disappears from this list; nothing is erased.${waiting}`)) return;
    try { await apiClient.delete(`/document-centre/sign-requests/${r.id}`); pushSuccess('Document deleted'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not delete it'), 'Not deleted'); }
  }

  if (studio) {
    return (
      <Suspense fallback={<p className="py-10 text-center text-sm text-tertiary-500">Opening the signing page…</p>}>
        <SigningStudio request={studio} signature={signature?.image} stamp={stamp?.has_stamp ? stamp.image : null} canStamp={seesStamp} onClose={() => { setStudio(null); load(); }} onDone={load} />
      </Suspense>
    );
  }

  const mustAddSignature = canSign && signature && !signature.has_signature;
  return (
    <div className="space-y-4" data-testid="sign-tab">
      <SignatureCard signature={signature} reload={load} canSign={canSign} />
      {seesStamp && <StampCard stamp={stamp} reload={load} canManage={canManage} />}
      {(canUpload || canManage) && <TemplatesCard templates={templates} signers={signers} canManage={canManage} reload={load} />}

      {toSign && toSign.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4" data-testid="to-sign">
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">Waiting for you ({toSign.length})</h3>
          <ul className="mt-2 divide-y divide-amber-100">
            {toSign.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="to-sign-row">
                <span><span className="font-medium text-tertiary-900">{r.title}</span><span className="block text-xs text-tertiary-500">{[r.entity_name, r.doc_type, `from ${r.requested_by?.name || ''}`, when(r.created_at)].filter(Boolean).join(' · ')}{r.stale ? ' · waiting for a long time' : ''}</span>{r.step_role === 'view' && <span className="mt-0.5 block text-xs font-medium text-primary-700">Your step: read it and confirm, then it goes to the next person</span>}{r.letter_id && <span className="mt-0.5 block text-xs font-medium text-primary-700">Letter: once you sign, it is emailed to {r.send_to.join(', ')}{r.recipient_sign ? ' for their signature' : ''}</span>}</span>
                <span className="flex gap-2">
                  {r.original_available && <button type="button" className="btn-ghost text-xs" onClick={() => dl(`/sign-requests/${r.id}/original`, `${r.title}.pdf`)}>View original</button>}
                  {r.step_role === 'view' ? <button type="button" className="btn-primary inline-flex items-center gap-1.5 text-xs" data-testid="open-to-review" onClick={() => setStudio(r)}><Eye className="h-3.5 w-3.5" />Open to review</button> : r.letter_id ? <button type="button" className="btn-primary inline-flex items-center gap-1.5 text-xs" data-testid="sign-and-send" disabled={mustAddSignature} title={mustAddSignature ? 'Add your signature first' : undefined} onClick={() => signAndSend(r)}><FileSignature className="h-3.5 w-3.5" />Sign &amp; send</button> : (
                  <button type="button" className="btn-primary inline-flex items-center gap-1.5 text-xs" data-testid="open-to-sign" onClick={() => setStudio(r)}><FileSignature className="h-3.5 w-3.5" />Open to sign</button>)}
                </span>
              </li>
            ))}
          </ul>
          {mustAddSignature && <p className="mt-2 text-xs text-warning-700">You have no saved signature yet: add it above, or when you open the document.</p>}
        </section>
      )}

      <section className="space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-heading text-sm font-semibold text-tertiary-900">Documents I sent or am signing</h3>
            <p className="text-xs text-tertiary-500">{canUpload ? 'Upload a PDF, choose who signs it and tag it to a client, vendor or employee. When it is signed, download it or attach it to the record.' : 'Each one with its status; download the signed copy once everyone has signed.'}</p>
          </div>
          <div className="flex items-center gap-2">
            <select className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>{Object.entries(STATUS).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {canUpload && <button type="button" className="btn-primary inline-flex items-center gap-2" data-testid="new-sign-request" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Send for signature</button>}
          </div>
        </div>
        {!mine ? <p className="py-6 text-center text-sm text-tertiary-500">Loading…</p> : mine.length === 0 ? <EmptyState icon={Upload} title="Nothing here yet" description={canUpload ? 'Choose "Send for signature" to upload the first document.' : 'No document has been sent to you.'} /> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-canvas-muted"><tr>{['Document', 'Tagged to', 'Signing order', 'Status', 'Date', ''].map((h) => <th key={h} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-tertiary-500">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-tertiary-100">
                {mine.map((r) => {
                  const [tone, text] = statusOf(r);
                  return (
                    <tr key={r.id} data-testid="sign-row">
                      <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{r.title}</span><span className="block text-xs text-tertiary-500">{size(r.original_size)}{r.original_available ? '' : ' · original removed to save space'}</span></td>
                      <td className="px-3 py-2">{r.entity_name || <span className="text-tertiary-400">—</span>}{r.doc_type && <span className="block text-xs text-tertiary-500">{r.doc_type}</span>}</td>
                      <td className="px-3 py-2"><SignerOrder r={r} /></td>
                      <td className="px-3 py-2"><Pill tone={tone}>{text}</Pill>{r.signer_count > 1 && <span className="mt-1 block text-[11px] text-tertiary-500">{r.signed_count} of {r.signer_count} signed</span>}{r.decline_reason && <span className="block text-[11px] text-tertiary-500">{r.decline_reason}</span>}{r.stale && <span className="block text-[11px] text-warning-700">waiting for more than 2 weeks</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-tertiary-500">{r.status === 'signed' ? when(r.signed_at) : when(r.created_at)}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {r.original_available && <button type="button" className="btn-ghost text-xs" onClick={() => dl(`/sign-requests/${r.id}/original`, `${r.title}.pdf`)}>Original</button>}
                          {r.status === 'pending' && r.steps?.some((x) => x.status === 'done' && x.role === 'sign') && <button type="button" className="btn-ghost text-xs" onClick={() => dl(`/sign-requests/${r.id}/current`, `${r.title}-so-far.pdf`)}>Signed so far</button>}
                          {r.status === 'signed' && <button type="button" className="btn-ghost text-xs" data-testid="download-signed-row" onClick={() => dl(`/sign-requests/${r.id}/signed`, `${r.title}-signed.pdf`)}>Signed PDF</button>}
                          {r.status === 'signed' && !r.attached && canUpload && <button type="button" className="btn-ghost text-xs text-primary-700" data-testid="attach-signed" onClick={() => setAttaching(r)}>{r.entity_id ? `Attach to ${r.entity_name}…` : 'Attach to a record…'}</button>}
                          {r.attached && <span className="px-2 text-[11px] text-green-700">Attached</span>}
                          {r.status === 'pending' && canUpload && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => cancel(r)}>Cancel</button>}
                          {canUpload && <button type="button" aria-label={`Delete ${r.title}`} title="Delete" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" data-testid="sign-delete" onClick={() => removeRequest(r)}><Trash2 className="h-3.5 w-3.5" /></button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AttachDrawer request={attaching} onClose={() => setAttaching(null)} onDone={load} />
      <NewRequestDrawer open={open} signers={signers} templates={templates} canStamp={seesStamp && Boolean(stamp?.has_stamp)} onClose={() => setOpen(false)} onCreated={load} />
    </div>
  );
}
