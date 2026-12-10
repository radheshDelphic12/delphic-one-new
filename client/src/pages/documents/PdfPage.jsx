import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MAX_WIDTH = 760;

// pdf.js is large: it is loaded only when a document is opened.
async function loadPdfjs() {
  const mod = await import('pdfjs-dist/build/pdf.js');
  const lib = mod.default && mod.default.getDocument ? mod.default : mod;
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.js?url')).default;
  lib.GlobalWorkerOptions.workerSrc = worker;
  return lib;
}

/** Open a PDF. `read` returns the file (a Blob); it is read again when `key` changes. */
export function usePdf(read, key) {
  const [state, setState] = useState({ pdf: null, loading: true, error: '' });
  useEffect(() => {
    let cancelled = false;
    setState({ pdf: null, loading: true, error: '' });
    (async () => {
      try {
        const [lib, blob] = await Promise.all([loadPdfjs(), read()]);
        const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
        if (!cancelled) setState({ pdf, loading: false, error: '' });
      } catch (err) {
        if (!cancelled) setState({ pdf: null, loading: false, error: err?.message || 'The document could not be opened' });
      }
    })();
    return () => { cancelled = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export function PageNav({ pageNo, pages, onChange, hint }) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-tertiary-600">
      <div className="inline-flex items-center gap-1">
        <button type="button" aria-label="Previous page" className="rounded-lg border border-tertiary-200 p-1 disabled:opacity-40" disabled={pageNo <= 1} onClick={() => onChange(pageNo - 1)}><ChevronLeft className="h-4 w-4" /></button>
        <span data-testid="page-indicator">Page {pageNo} of {pages || '…'}</span>
        <button type="button" aria-label="Next page" className="rounded-lg border border-tertiary-200 p-1 disabled:opacity-40" disabled={pageNo >= pages} onClick={() => onChange(pageNo + 1)}><ChevronRight className="h-4 w-4" /></button>
      </div>
      {hint && <span>{hint}</span>}
    </div>
  );
}

/** One page of the PDF, as wide as the space allows. `children` lie on top of it and place themselves in percentages of the page. */
export default function PdfPage({ pdf, pageNo, onSize, children }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => setWidth(Math.min(el.clientWidth - 18, MAX_WIDTH));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || width <= 0) return undefined;
    let cancelled = false;
    let task = null;
    (async () => {
      const page = await pdf.getPage(pageNo);
      const scale = width / page.getViewport({ scale: 1 }).width;
      const vp = page.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${vp.width}px`;
      canvas.style.height = `${vp.height}px`;
      setSize({ w: vp.width, h: vp.height });
      onSize?.({ w: vp.width, h: vp.height });
      task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: [dpr, 0, 0, dpr, 0, 0] });
      try { await task.promise; } catch { /* a newer render replaced this one */ }
    })();
    return () => { cancelled = true; task?.cancel?.(); };
  }, [pdf, pageNo, width]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={wrapRef} className="min-w-0 overflow-auto rounded-xl border border-tertiary-200 bg-tertiary-100 p-2">
      <div className="relative mx-auto" style={{ width: size.w || undefined, height: size.h || undefined }}>
        <canvas ref={canvasRef} className="block bg-white shadow" data-testid="pdf-page" />
        {children}
      </div>
    </div>
  );
}
