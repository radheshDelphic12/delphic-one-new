import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, Check, Loader2, Plus, Search, Trash2, TriangleAlert } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import RichTextEditor from '../../components/ui/RichTextEditor.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

// Group Dashboard > Notebook: a personal multi-page notebook of the group super admin. Pages are listed on the left (search, order), the open page
// is written on the right and saves by itself a moment after you stop typing. Only you can see it.

const BASE = '/super-dashboard/group/notebook';
const AUTOSAVE_MS = 900;
const stamp = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const textOf = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// Pasted text brings inline styles, classes and pictures that the server does not keep: leave them out of what is sent.
function slimHtml(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.body.querySelectorAll('style, script, meta, link, img, svg').forEach((el) => el.remove());
  doc.body.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach((a) => { if (!['href', 'target', 'rel'].includes(a.name)) el.removeAttribute(a.name); });
  });
  return doc.body.innerHTML.replace(/<!--[\s\S]*?-->/g, '');
}

export default function GroupNotebookTab() {
  const { pushError } = useAlerts();
  const [pages, setPages] = useState(null);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(null); // the open page, as last saved: { id, title, body, updated_at }
  const [draft, setDraft] = useState({ title: '', body: '' });
  const [status, setStatus] = useState('idle'); // idle | dirty | saving | saved | error | stale
  const [loadingPage, setLoadingPage] = useState(false);
  const timer = useRef(null);
  const pageRef = useRef(null);
  const draftRef = useRef(draft);
  const dirty = useRef(false);
  const saving = useRef(null); // the save in flight
  pageRef.current = page;
  draftRef.current = draft;

  const loadList = useCallback(async (q) => {
    try {
      const { data } = await apiClient.get(BASE, { params: q ? { q } : {} });
      setPages(data.data.pages);
      setTotal(data.data.total);
      return data.data.pages;
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not load the notebook'));
      setPages([]);
      return [];
    }
  }, [pushError]);

  // save what is typed now; resolves once it is stored (or failed)
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (saving.current) await saving.current;
    const current = pageRef.current;
    if (!dirty.current || !current) return true;
    const d = draftRef.current;
    dirty.current = false;
    setStatus('saving');
    const run = (async () => {
      try {
        const { data } = await apiClient.patch(`${BASE}/${current.id}`, { title: d.title, body: slimHtml(d.body), base_updated_at: current.updated_at });
        const saved = data.data;
        setPage((p) => (p && p.id === saved.id ? { ...p, updated_at: saved.updated_at, title: saved.title } : p));
        setPages((list) => (list ? list.map((x) => (x.id === saved.id ? { ...x, title: saved.title, snippet: textOf(d.body).slice(0, 140), updated_at: saved.updated_at } : x)) : list));
        if (dirty.current) { setStatus('dirty'); } else setStatus('saved');
        return true;
      } catch (err) {
        dirty.current = true;
        if (err.response?.status === 409) { setStatus('stale'); return false; }
        setStatus('error');
        pushError(apiErrorMessage(err, 'Could not save the page'), 'Not saved');
        return false;
      }
    })();
    saving.current = run;
    const result = await run;
    saving.current = null;
    return result;
  }, [pushError]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setStatus('dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { flush(); }, AUTOSAVE_MS);
  }, [flush]);

  useEffect(() => {
    let live = true;
    loadList('').then((list) => { if (live && list.length) openPage(list[0].id, true); });
    return () => { live = false; clearTimeout(timer.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // leaving the tab (or the page) with unsaved text: keep what was typed
  useEffect(() => () => { if (dirty.current) flush(); }, [flush]);

  async function openPage(id, first = false) {
    if (!first && pageRef.current?.id === id) return;
    if (!first && !(await flush())) return;
    setLoadingPage(true);
    try {
      const { data } = await apiClient.get(`${BASE}/${id}`);
      dirty.current = false;
      setPage(data.data);
      setDraft({ title: data.data.title, body: data.data.body });
      setStatus('idle');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not open the page'));
    } finally { setLoadingPage(false); }
  }

  async function addPage() {
    if (!(await flush())) return;
    try {
      const { data } = await apiClient.post(BASE, {});
      const p = data.data;
      setPages((list) => [...(list || []), { id: p.id, title: p.title, snippet: '', position: p.position, updated_at: p.updated_at }]);
      setTotal((n) => n + 1);
      setQuery('');
      dirty.current = false;
      setPage(p);
      setDraft({ title: '', body: '' });
      setStatus('idle');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not add a page'));
    }
  }

  async function removePage() {
    if (!page) return;
    if (!await confirmAction(`Delete the page "${draft.title || 'Untitled page'}"? This cannot be undone.`)) return;
    clearTimeout(timer.current);
    dirty.current = false;
    try {
      await apiClient.delete(`${BASE}/${page.id}`);
      const rest = (pages || []).filter((p) => p.id !== page.id);
      setPages(rest);
      setTotal((n) => Math.max(n - 1, 0));
      setPage(null);
      setStatus('idle');
      if (rest.length) openPage(rest[0].id, true);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not delete the page'));
    }
  }

  async function move(id, by) {
    if (query) return; // the order is changed on the whole list, not on a search result
    const ids = (pages || []).map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setPages((list) => ids.map((x) => list.find((p) => p.id === x)));
    try {
      await apiClient.put(`${BASE}/order`, { ids });
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not change the order'));
      loadList(query);
    }
  }

  async function reloadStale() {
    if (!page) return;
    dirty.current = false;
    await openPage(page.id, true);
    loadList(query);
  }

  useEffect(() => {
    const t = setTimeout(() => { if (pages !== null) loadList(query); }, 250);
    return () => clearTimeout(t);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const input = 'w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

  return (
    <div className="space-y-3" data-testid="group-notebook">
      <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
        <aside className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-tertiary-800">Pages <span className="font-normal text-tertiary-400">({total})</span></h2>
            <button type="button" className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs" onClick={addPage} data-testid="notebook-add-page"><Plus className="h-3.5 w-3.5" aria-hidden="true" />New page</button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
            <input className={`${input} pl-9`} placeholder="Search pages" aria-label="Search pages" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {pages === null ? <Skeleton className="h-40 w-full" /> : pages.length === 0 ? (
            <p className="rounded-xl border border-dashed border-tertiary-200 px-3 py-6 text-center text-xs text-tertiary-500">{query ? 'No page matches your search.' : 'No pages yet. Add the first one.'}</p>
          ) : (
            <ul className="max-h-[60vh] space-y-1 overflow-y-auto pr-1" data-testid="notebook-pages">
              {pages.map((p, i) => (
                <li key={p.id}>
                  <div className={`group flex items-stretch gap-1 rounded-xl border ${page?.id === p.id ? 'border-primary-300 bg-primary-50/60' : 'border-tertiary-100 bg-white hover:bg-tertiary-50/60'}`}>
                    <button type="button" className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => openPage(p.id)} aria-current={page?.id === p.id}>
                      <span className="block truncate text-sm font-medium text-tertiary-900">{page?.id === p.id ? (draft.title || 'Untitled page') : p.title}</span>
                      <span className="block truncate text-xs text-tertiary-500">{(page?.id === p.id ? textOf(draft.body).slice(0, 140) : p.snippet) || 'Empty page'}</span>
                      <span className="block text-[11px] text-tertiary-400">{stamp(p.updated_at)}</span>
                    </button>
                    {!query && (
                      <span className="flex shrink-0 flex-col justify-center pr-1">
                        <button type="button" className="rounded p-0.5 text-tertiary-400 hover:bg-white hover:text-tertiary-800 disabled:opacity-30" aria-label={`Move ${p.title} up`} disabled={i === 0} onClick={() => move(p.id, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                        <button type="button" className="rounded p-0.5 text-tertiary-400 hover:bg-white hover:text-tertiary-800 disabled:opacity-30" aria-label={`Move ${p.title} down`} disabled={i === pages.length - 1} onClick={() => move(p.id, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="min-w-0 space-y-3">
          {loadingPage ? <Skeleton className="h-72 w-full" /> : !page ? (
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-tertiary-200 px-4 py-16 text-center text-sm text-tertiary-500">
              <BookOpen className="h-8 w-8 text-tertiary-300" aria-hidden="true" />
              <p>{pages && pages.length ? 'Pick a page on the left to read or write.' : 'Your notebook is empty. It is private to you.'}</p>
              {pages && pages.length === 0 && !query && <button type="button" className="btn-primary" onClick={addPage}>Add the first page</button>}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <input
                  className={`${input} flex-1 font-heading text-base font-semibold`}
                  value={draft.title}
                  maxLength={150}
                  placeholder="Untitled page"
                  aria-label="Page title"
                  data-testid="notebook-title"
                  onChange={(e) => { setDraft((d) => ({ ...d, title: e.target.value })); schedule(); }}
                />
                <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-tertiary-200 px-3 py-2 text-xs font-medium text-danger-600 hover:bg-danger-50" onClick={removePage}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete</button>
              </div>
              <RichTextEditor
                value={draft.body}
                resetKey={page.id}
                minHeight="22rem"
                placeholder="Write here. It saves by itself."
                onChange={(html) => { setDraft((d) => ({ ...d, body: html })); schedule(); }}
              />
              <p className="flex items-center gap-1.5 text-xs text-tertiary-500" aria-live="polite" data-testid="notebook-status">
                {status === 'saving' && <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />Saving…</>}
                {status === 'dirty' && 'Unsaved changes…'}
                {(status === 'saved' || status === 'idle') && <><Check className="h-3.5 w-3.5 text-green-600" aria-hidden="true" />Saved {stamp(page.updated_at)}</>}
                {status === 'error' && <><TriangleAlert className="h-3.5 w-3.5 text-danger-600" aria-hidden="true" />Not saved. <button type="button" className="font-medium text-primary-700 hover:underline" onClick={flush}>Try again</button></>}
                {status === 'stale' && <><TriangleAlert className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />This page was changed in another tab. <button type="button" className="font-medium text-primary-700 hover:underline" onClick={reloadStale}>Load the latest (your unsaved text is replaced)</button></>}
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
