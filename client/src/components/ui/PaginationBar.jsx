import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZES = [25, 50, 100];

/** The rows of one page, and the page clamped into range (a filter that leaves fewer rows must not strand the reader on page 9). */
export function pageSlice(rows, page, pageSize) {
  const total = rows?.length || 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return { rows: (rows || []).slice((current - 1) * pageSize, current * pageSize), page: current, pages, total, from: total ? (current - 1) * pageSize + 1 : 0, to: Math.min(current * pageSize, total) };
}

/** Page numbers to show: the first, the last, and two either side of the current one, with gaps as null. */
function pageList(current, pages) {
  const keep = new Set([1, pages, current - 2, current - 1, current, current + 1, current + 2].filter((n) => n >= 1 && n <= pages));
  const out = [];
  [...keep].sort((a, b) => a - b).forEach((n, i, all) => { if (i && n - all[i - 1] > 1) out.push(null); out.push(n); });
  return out;
}

/**
 * Footer of a long list: "Showing 1-25 of 143", previous / next, page numbers and rows per page.
 * Props: page (as returned by pageSlice), pageSize, onPage(n), onPageSize(n).
 */
export default function PaginationBar({ page, pageSize, onPage, onPageSize, label = 'rows' }) {
  if (!page || page.total === 0) return null;
  const btn = 'inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs';
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 text-sm text-tertiary-600" data-testid="pagination">
      <span data-testid="pagination-summary">Showing {page.from}-{page.to} of {page.total} {label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs">Rows per page
          <select className="rounded-lg border border-tertiary-200 px-2 py-1 text-xs" aria-label="Rows per page" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        {page.pages > 1 && (
          <div className="flex items-center gap-1">
            <button type="button" className={`${btn} border-tertiary-200 bg-white disabled:opacity-40`} aria-label="Previous page" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}><ChevronLeft className="h-4 w-4" /></button>
            {pageList(page.page, page.pages).map((n, i) => (n === null
              ? <span key={`gap-${i}`} className="px-1 text-tertiary-400">…</span>
              : <button key={n} type="button" aria-current={n === page.page ? 'page' : undefined} aria-label={`Page ${n}`} className={`${btn} ${n === page.page ? 'border-primary-600 bg-primary-600 font-semibold text-white' : 'border-tertiary-200 bg-white hover:bg-primary-50'}`} onClick={() => onPage(n)}>{n}</button>))}
            <button type="button" className={`${btn} border-tertiary-200 bg-white disabled:opacity-40`} aria-label="Next page" disabled={page.page >= page.pages} onClick={() => onPage(page.page + 1)}><ChevronRight className="h-4 w-4" /></button>
          </div>
        )}
      </div>
    </nav>
  );
}
