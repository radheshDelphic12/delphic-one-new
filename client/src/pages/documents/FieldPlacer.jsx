import { useRef, useState } from 'react';
import { PenLine, Stamp, X } from 'lucide-react';
import PdfPage, { PageNav, usePdf } from './PdfPage.jsx';

// one colour per person, so the boxes on the page can be told apart
const COLOURS = ['border-blue-500 bg-blue-100/70 text-blue-900', 'border-emerald-500 bg-emerald-100/70 text-emerald-900', 'border-amber-500 bg-amber-100/70 text-amber-900', 'border-fuchsia-500 bg-fuchsia-100/70 text-fuchsia-900', 'border-cyan-600 bg-cyan-100/70 text-cyan-900'];
export const colourOf = (i) => COLOURS[i % COLOURS.length];
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(hi, lo));
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * The sender marks on the PDF where each signer signs (and where the company stamp goes). `people` are the signers in order
 * ({ key, number, name, fields }); `onChange(key, fields)` stores the boxes of one of them.
 */
export default function FieldPlacer({ file, people, onChange, canStamp }) {
  const { pdf, loading, error } = usePdf(async () => file, `${file.name}-${file.size}-${file.lastModified}`);
  const [pageNo, setPageNo] = useState(1);
  const [active, setActive] = useState(people[0]?.key);
  const page = useRef({ w: 1, h: 1.414 });
  const overlayRef = useRef(null);
  const drag = useRef(null);
  const current = people.find((p) => p.key === active) || people[0];

  function add(person, kind, cx = 0.7, cy = 0.85) {
    if (!person) return;
    const width = kind === 'stamp' ? 0.16 : 0.22;
    const height = kind === 'stamp' ? (width * page.current.w) / page.current.h : 0.06;
    // two boxes added by the button do not sit exactly on top of each other
    const taken = people.flatMap((p) => p.fields).filter((f) => f.page === pageNo).length;
    const x = clamp(cx - width / 2, 0, 1 - width);
    const y = clamp(cy - height / 2 - (cy === 0.85 ? taken * 0.075 : 0), 0, 1 - height);
    onChange(person.key, [...person.fields, { id: newId(), kind, page: pageNo, x, y, width, height }]);
  }
  const patch = (key, id, change) => onChange(key, people.find((p) => p.key === key).fields.map((f) => (f.id === id ? { ...f, ...change } : f)));
  const remove = (key, id) => onChange(key, people.find((p) => p.key === key).fields.filter((f) => f.id !== id));

  function start(e, person, field, mode) {
    e.preventDefault();
    e.stopPropagation();
    setActive(person.key);
    const r = overlayRef.current.getBoundingClientRect();
    drag.current = { key: person.key, field, mode, dx: e.clientX - r.left - field.x * r.width, dy: e.clientY - r.top - field.y * r.height };
    overlayRef.current.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    const d = drag.current;
    if (!d) return;
    const r = overlayRef.current.getBoundingClientRect();
    if (d.mode === 'move') {
      patch(d.key, d.field.id, { x: clamp((e.clientX - r.left - d.dx) / r.width, 0, 1 - d.field.width), y: clamp((e.clientY - r.top - d.dy) / r.height, 0, 1 - d.field.height) });
    } else {
      patch(d.key, d.field.id, { width: clamp((e.clientX - r.left) / r.width - d.field.x, 0.08, Math.min(0.9, 1 - d.field.x)), height: clamp((e.clientY - r.top) / r.height - d.field.y, 0.025, Math.min(0.6, 1 - d.field.y)) });
    }
  }
  const end = () => { drag.current = null; };

  return (
    <div className="grid gap-3 lg:grid-cols-[15rem_1fr]" data-testid="field-placer">
      <aside className="space-y-2">
        <p className="text-xs text-tertiary-600">Choose a person, then click on the page where they sign. Drag a box to move it; drag its corner to resize.</p>
        {people.map((p) => (
          <div key={p.key} className={`rounded-xl border p-2 ${p.key === current?.key ? 'border-primary-500 bg-primary-50' : 'border-tertiary-100 bg-white'}`} data-testid="placer-person">
            <button type="button" className="flex w-full items-center gap-2 text-left text-sm font-medium text-tertiary-900" onClick={() => setActive(p.key)} aria-pressed={p.key === current?.key}>
              <span className={`h-3 w-3 shrink-0 rounded-sm border ${colourOf(p.number - 1)}`} />
              <span className="min-w-0 flex-1 truncate">{p.number}. {p.name}</span>
            </button>
            <p className={`mt-1 text-[11px] ${p.fields.some((f) => f.kind === 'signature') ? 'text-green-700' : 'text-warning-700'}`}>
              {p.fields.some((f) => f.kind === 'signature') ? `${p.fields.length} box${p.fields.length === 1 ? '' : 'es'} placed` : 'Needs a signature box'}
            </p>
            <div className="mt-1 flex flex-wrap gap-1">
              <button type="button" className="btn-secondary inline-flex items-center gap-1 text-xs" disabled={!pdf} onClick={() => { setActive(p.key); add(p, 'signature'); }} data-testid="add-sign-box"><PenLine className="h-3.5 w-3.5" />Sign box</button>
              {canStamp && <button type="button" className="btn-secondary inline-flex items-center gap-1 text-xs" disabled={!pdf} onClick={() => { setActive(p.key); add(p, 'stamp'); }} data-testid="add-stamp-box"><Stamp className="h-3.5 w-3.5" />Stamp box</button>}
            </div>
          </div>
        ))}
      </aside>
      <div className="min-w-0">
        <PageNav pageNo={pageNo} pages={pdf?.numPages || 0} onChange={setPageNo} />
        {error && <p className="rounded-xl border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-600">This PDF could not be opened. It may be password protected or damaged.</p>}
        {loading && <p className="py-6 text-center text-sm text-tertiary-500">Opening the document…</p>}
        {!error && (
          <PdfPage pdf={pdf} pageNo={pageNo} onSize={(s) => { page.current = s; }}>
            {pdf && (
              <div
                ref={overlayRef}
                className="absolute inset-0 cursor-copy touch-none"
                data-testid="placer-overlay"
                onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); add(current, 'signature', (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
              >
                {people.flatMap((p) => p.fields.filter((f) => f.page === pageNo).map((f) => (
                  <div
                    key={f.id}
                    data-testid="placed-box"
                    onPointerDown={(e) => start(e, p, f, 'move')}
                    className={`absolute flex cursor-move select-none items-center justify-center overflow-visible rounded border-2 text-center text-[11px] font-semibold leading-tight ${colourOf(p.number - 1)}`}
                    style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.width * 100}%`, height: `${f.height * 100}%` }}
                  >
                    <span className="truncate px-1">{f.kind === 'stamp' ? 'Stamp' : 'Sign'}: {p.name}</span>
                    <button type="button" aria-label={`Remove this ${f.kind} box`} className="absolute -right-2 -top-2 rounded-full border border-tertiary-300 bg-white p-0.5 text-tertiary-600 hover:text-danger-600" onPointerDown={(e) => e.stopPropagation()} onClick={() => remove(p.key, f.id)}><X className="h-3 w-3" /></button>
                    <span aria-hidden className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-primary-600 bg-white" onPointerDown={(e) => start(e, p, f, 'size')} />
                  </div>
                )))}
              </div>
            )}
          </PdfPage>
        )}
      </div>
    </div>
  );
}
