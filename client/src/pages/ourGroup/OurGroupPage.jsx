import { useCallback, useEffect, useState } from 'react';
import { Building2, Download, FileText, Flag, Network, Pencil, Trash2, TrendingUp, Upload } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import { downloadFile } from '../../lib/downloadFile.js';
import Modal from '../../components/ui/Modal.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { orgLogo } from '../../lib/orgLogo.js';
import DashCard, { DashCardHeader } from '../dashboard/DashCard.jsx';
import Milestones from './Milestones.jsx';
import Growth from './Growth.jsx';

// Our Group: the operating companies of the group (name and industry only) for every employee to see, the documents shared group-wide
// and per company, the milestones of the group and each company, and headcount growth. Upload, access and removal appear only where the server says the person manages them.

const ACCESS = [
  { key: 'all', label: 'Everyone' },
  { key: 'some', label: 'Selected people' },
  { key: 'none', label: 'Nobody (hidden)' },
];
const MAX_MB = 40;
const size = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';

// Logos here are often wordmarks, so the tile is wide: a square one shrinks them to a thin line.
function CompanyMark({ company }) {
  const logo = orgLogo(company);
  const [failed, setFailed] = useState(null);
  return (
    <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded-xl bg-[#fff] p-1.5 ring-1 ring-black/5" aria-hidden="true">
      {logo && failed !== logo
        ? <img src={logo} alt="" className="h-full w-full object-contain" onError={() => setFailed(logo)} />
        : <span className="text-lg font-semibold text-primary-700">{company.name.slice(0, 1)}</span>}
    </span>
  );
}

function Description({ company, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = () => { setText(company.description || ''); setError(''); setEditing(true); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiClient.put(`/our-group/companies/${company.id}`, { description: text });
      await onSaved();
      setEditing(false);
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  };
  if (editing) {
    return (
      <form onSubmit={save} className="space-y-2">
        <textarea aria-label={`Description of ${company.name}`} rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={input} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(false)}>Cancel</button>
          <button type="submit" className="btn-primary text-xs" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    );
  }
  if (!company.description && !company.can_manage) return null;
  return (
    <div className="flex items-start justify-between gap-2">
      <p className={`whitespace-pre-line text-sm ${company.description ? 'text-tertiary-700' : 'text-tertiary-400'}`}>{company.description || 'No description yet.'}</p>
      {company.can_manage && (
        <button type="button" className="btn-ghost !px-2 !py-1" title="Edit description" aria-label={`Edit description of ${company.name}`} onClick={open}><Pencil className="h-4 w-4" /></button>
      )}
    </div>
  );
}

function DocumentForm({ target, people, onClose, onSaved }) {
  const doc = target.doc;
  const [title, setTitle] = useState(doc?.title || '');
  const [visibility, setVisibility] = useState(doc?.visibility || 'all');
  const [viewers, setViewers] = useState(doc?.viewer_ids || []);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!doc && !file) return setError('Choose a file.');
    if (file && file.size > MAX_MB * 1024 * 1024) return setError(`The file is larger than ${MAX_MB} MB.`);
    if (visibility === 'some' && viewers.length === 0) return setError('Choose at least one person, or pick another access option.');
    setBusy(true);
    try {
      if (doc) await apiClient.patch(`/our-group/documents/${doc.id}`, { title, visibility, viewer_ids: viewers });
      else {
        const body = new FormData();
        body.append('title', title);
        body.append('visibility', visibility);
        body.append('viewer_ids', JSON.stringify(viewers));
        if (target.company) body.append('company_id', target.company.id);
        body.append('file', file);
        await apiClient.post('/our-group/documents', body);
      }
      onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
    return undefined;
  };

  return (
    <Modal open title={doc ? 'Document access' : `Upload a document: ${target.company ? target.company.name : 'whole group'}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-xs font-medium text-tertiary-600">
          Title
          <input required maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} className={input} />
        </label>
        {!doc && (
          <label className="block text-xs font-medium text-tertiary-600">
            File (PDF, PowerPoint, Word, Excel or image, up to {MAX_MB} MB)
            <input type="file" accept=".pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files[0] || null)} className={input} />
          </label>
        )}
        <label className="block text-xs font-medium text-tertiary-600">
          Who can view
          <select value={visibility} onChange={(e) => setVisibility(e.target.value)} className={input}>
            {ACCESS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </select>
        </label>
        {visibility === 'some' && (
          <MultiSelectDropdown value={viewers} onChange={setViewers} options={people.map((p) => ({ id: p.id, label: p.name, hint: p.companies.join(', ') }))} placeholder="Choose people" searchPlaceholder="Search by name" />
        )}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : doc ? 'Save' : 'Upload'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Documents({ docs, onEdit, onRemove, onError, empty }) {
  if (!docs.length) return <p className="text-sm text-tertiary-500">{empty}</p>;
  return (
    <ul className="divide-y divide-tertiary-100">
      {docs.map((d) => (
        <li key={d.id} className="flex items-center gap-3 py-2">
          <FileText className="h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-tertiary-900">{d.title}</span>
            <span className="block truncate text-xs text-tertiary-500">
              {d.file_name} · {size(d.size_bytes)}{d.can_manage && ` · ${d.visibility === 'some' ? `${d.viewer_ids.length} selected` : ACCESS.find((a) => a.key === d.visibility).label}`}
            </span>
          </span>
          <button type="button" className="btn-ghost !px-2 !py-1" title="Download" aria-label={`Download ${d.title}`} onClick={() => downloadFile(`/our-group/documents/${d.id}/file`, undefined, d.file_name).catch(() => onError('The file could not be downloaded.'))}><Download className="h-4 w-4" /></button>
          {d.can_manage && (
            <>
              <button type="button" className="btn-ghost !px-2 !py-1" title="Change access" aria-label={`Change access of ${d.title}`} onClick={() => onEdit(d)}><Pencil className="h-4 w-4" /></button>
              <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Delete" aria-label={`Delete ${d.title}`} onClick={() => onRemove(d)}><Trash2 className="h-4 w-4" /></button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

const UploadButton = ({ onClick }) => (
  <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={onClick}><Upload className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Upload</button>
);

export default function OurGroupPage() {
  const [data, setData] = useState(null);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      // `v` keeps this address apart from the plain one: for a few hours nginx answered that with a permanent redirect to http://,
      // which browsers remember and then block, so the page kept failing after the server was fixed.
      const res = await apiClient.get('/our-group', { params: { v: 2 } });
      setData(res.data.data);
      if (res.data.data.can_manage_common || res.data.data.companies.some((c) => c.can_manage)) {
        const who = await apiClient.get('/our-group/people');
        setPeople(who.data.data.people);
      }
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const remove = async (d) => {
    if (!(await confirmAction(`Delete "${d.title}"?`))) return;
    try {
      await apiClient.delete(`/our-group/documents/${d.id}`);
      await load();
    } catch (err) {
      setError(message(err));
    }
  };

  if (error && !data) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <Skeleton className="h-64" rounded="xl" />;
  const docsOf = (id) => data.documents.filter((d) => d.company_id === id);
  const edit = (doc) => setForm({ doc, company: data.companies.find((c) => c.id === doc.company_id) || null });
  const list = { onEdit: edit, onRemove: remove, onError: setError };

  return (
    <div className="space-y-6" data-testid="our-group">
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      {data.companies.length > 0 && (
        <section aria-label="Group structure" className="flex flex-col items-center">
          <div className="inline-flex items-center gap-2 rounded-2xl bg-primary-700 px-5 py-3 text-white shadow-sm">
            <Network className="h-5 w-5" aria-hidden="true" />
            <span className="font-heading text-base font-semibold">{data.group_name}</span>
          </div>
          <span className="h-6 w-px bg-tertiary-300" aria-hidden="true" />
          <ul className="grid w-full gap-3 border-t-2 border-tertiary-300 pt-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.companies.map((c) => (
              <li key={c.id}>
                <a href={`#company-${c.id}`} className="flex h-full items-center gap-3 rounded-xl border border-tertiary-100 bg-white p-3 hover:border-primary-300">
                  <CompanyMark company={c} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-tertiary-900">{c.name}</span>
                    <span className="block text-xs text-tertiary-500">{c.industry || 'Industry not set'}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.growth?.group?.length > 0 && data.companies.length > 0 && (
        <DashCard>
          <DashCardHeader icon={TrendingUp} title="Group growth" hint="People across the group, last 12 months" />
          <div className="px-5 py-3"><Growth name={data.group_name} months={data.growth.months} values={data.growth.group} /></div>
        </DashCard>
      )}

      {(data.can_manage_common || data.group_milestones?.length > 0) && (
        <DashCard>
          <DashCardHeader icon={Flag} title="Group milestones" hint="Achieved and projected for the whole group" />
          <div className="px-5 py-3"><Milestones company={null} name={data.group_name} items={data.group_milestones} canManage={data.can_manage_common} onSaved={load} /></div>
        </DashCard>
      )}

      <DashCard>
        <DashCardHeader icon={FileText} title="Group documents" hint="Common presentations and documents">
          {data.can_manage_common && <UploadButton onClick={() => setForm({ company: null })} />}
        </DashCardHeader>
        <div className="px-5 py-3">
          <Documents docs={docsOf(null)} empty="No group documents yet." {...list} />
        </div>
      </DashCard>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {data.companies.map((c) => (
          <DashCard key={c.id} id={`company-${c.id}`}>
            <DashCardHeader icon={Building2} title={c.name} hint={c.tagline || c.industry || 'Company documents'}>
              {c.can_manage && <UploadButton onClick={() => setForm({ company: c })} />}
            </DashCardHeader>
            <div className="space-y-3 px-5 py-3">
              <Description company={c} onSaved={load} />
              {c.headcount && <Growth name={c.name} months={data.growth.months} values={c.headcount} compact />}
              <Milestones company={c} name={c.name} items={c.milestones} canManage={c.can_manage} onSaved={load} />
              <Documents docs={docsOf(c.id)} empty="No documents shared yet." {...list} />
            </div>
          </DashCard>
        ))}
      </div>

      {form && <DocumentForm target={form} people={people} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </div>
  );
}
