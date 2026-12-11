import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, Minus, Plus, RefreshCw } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

// Group Dashboard > Map: every office, property, client office, project, mining site, outlet and work site of the group that has a
// latitude / longitude, on an OpenStreetMap map (tiles drawn here, no map library), tagged with its company. Refreshes every minute.

const KINDS = {
  office: ['Offices', '#105AA9'],
  property: ['Properties', '#8B5CF6'],
  client: ['Client offices', '#F59E0B'],
  vendor: ['Vendor offices', '#14B8A6'],
  project: ['Projects', '#10B981'],
  site: ['Mining sites', '#78716C'],
  outlet: ['Outlets', '#EC4899'],
  work_site: ['Work sites', '#0EA5E9'],
};
// one point's kind, for its hover card
const KIND_ONE = { office: 'Office', property: 'Property', client: 'Client office', vendor: 'Vendor office', project: 'Project', site: 'Mining site', outlet: 'Outlet', work_site: 'Work site' };
const TILE = 256;
const MIN_ZOOM = 2;
const MAX_ZOOM = 18;

// Web Mercator: degrees <-> world pixels at a zoom level
const worldX = (lng, z) => ((lng + 180) / 360) * TILE * 2 ** z;
const worldY = (lat, z) => {
  const s = Math.sin((Math.max(Math.min(lat, 85.05), -85.05) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

/** "28.6139, 77.2090", or a Google Maps link with @lat,lng or q=lat,lng -> { lat, lng } (null when it cannot be read). */
export function parseCoordinates(text) {
  const t = String(text || '').trim();
  const m = t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) || t.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) || t.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/** If the map itself fails, only the map box shows the problem - the rest of the page (filters, list of places to place) keeps working. */
class MapBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="flex h-[480px] flex-col items-center justify-center gap-2 rounded-2xl border border-danger-200 bg-danger-50/30 p-6 text-center text-sm text-danger-700" data-testid="map-error">
          <p>The map could not be drawn: {String(this.state.error?.message || this.state.error)}</p>
          <button type="button" className="btn-secondary text-xs" onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function TileMap({ points: rawPoints, onPick, picked }) {
  const points = useMemo(() => (rawPoints || []).filter((p) => finite(p.lat) && finite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180), [rawPoints]);
  const box = useRef(null);
  const [size, setSize] = useState({ w: 800, h: 480 });
  const [view, setView] = useState(null); // { z, cx, cy } - the world pixel at the centre
  const [full, setFull] = useState(false); // expanded to the whole screen
  const [hover, setHover] = useState(null); // { p, x, y }: the point under the mouse, for its description card
  const drag = useRef(null);
  const fingers = useRef(new Map()); // pointers on the map now: two of them make a pinch
  const pinch = useRef(0); // the distance between the two fingers at the last zoom step
  const wheelAcc = useRef(0);
  // the box's real size (it changes when the window does or when the map goes full screen)
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(300, Math.floor(e.contentRect.width));
      const h = Math.max(300, Math.floor(e.contentRect.height));
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // fit every point when the set of points changes
  const key = points.map((p) => `${p.kind}:${p.id}`).join(',');
  useEffect(() => {
    if (!points.length) { setView({ z: 4, cx: worldX(78.9, 4), cy: worldY(22.5, 4) }); return; }
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    let z = 13;
    for (; z > MIN_ZOOM; z -= 1) {
      const w = worldX(Math.max(...lngs), z) - worldX(Math.min(...lngs), z);
      const h = worldY(Math.min(...lats), z) - worldY(Math.max(...lats), z);
      if (w < size.w - 80 && h < size.h - 80) break;
    }
    const midLng = (Math.max(...lngs) + Math.min(...lngs)) / 2;
    setView({ z, cx: worldX(midLng, z), cy: (worldY(Math.max(...lats), z) + worldY(Math.min(...lats), z)) / 2 });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // zoom by `d` levels keeping the world point under (ox, oy) - offsets from the box centre - where it is
  const zoomAt = useCallback((d, ox = 0, oy = 0) => setView((v) => {
    if (!v) return v;
    const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.z + d));
    if (nz === v.z) return v;
    const f = 2 ** (nz - v.z);
    return { z: nz, cx: (v.cx + ox) * f - ox, cy: (v.cy + oy) * f - oy };
  }), []);
  // the mouse wheel zooms the map (not the page); a listener that may cancel the page scroll
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      wheelAcc.current += e.deltaY;
      if (Math.abs(wheelAcc.current) < 60) return; // a trackpad sends many small steps: one zoom level per notch
      const r = el.getBoundingClientRect();
      zoomAt(wheelAcc.current < 0 ? 1 : -1, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
      wheelAcc.current = 0;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);
  // Esc leaves full screen
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  const tiles = [];
  const marks = [];
  if (view) {
    const { z, cx, cy } = view;
    const left = cx - size.w / 2;
    const top = cy - size.h / 2;
    const n = 2 ** z;
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + size.h) / TILE); ty += 1) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size.w) / TILE); tx += 1) {
        const wx = ((tx % n) + n) % n;
        tiles.push(<img key={`${z}-${tx}-${ty}`} alt="" draggable={false} src={`https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`} className="pointer-events-none absolute max-w-none select-none" style={{ left: tx * TILE - left, top: ty * TILE - top, width: TILE, height: TILE }} />);
      }
    }
    for (const p of points) {
      const x = worldX(p.lng, z) - left;
      const y = worldY(p.lat, z) - top;
      if (x < -20 || y < -20 || x > size.w + 20 || y > size.h + 20) continue;
      const on = picked?.kind === p.kind && picked?.id === p.id;
      marks.push(
        <button
          key={`${p.kind}-${p.id}`}
          type="button"
          aria-label={p.name}
          data-testid="map-point"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onPick(p)}
          onMouseEnter={() => setHover({ p, x, y })}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover({ p, x, y })}
          onBlur={() => setHover(null)}
          className={`absolute min-h-0 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow after:absolute after:-inset-3 after:content-[''] ${on ? 'h-5 w-5 ring-2 ring-tertiary-900' : 'h-3.5 w-3.5'}`}
          style={{ left: x, top: y, background: KINDS[p.kind]?.[1] || '#64748B' }}
        />,
      );
    }
  }
  const stop = (e) => e.stopPropagation();
  const spread = () => { const [a, b] = [...fingers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const startDrag = (at) => { drag.current = view ? { x: at.x, y: at.y, cx: view.cx, cy: view.cy } : null; };
  const down = (e) => {
    if (!view) return;
    setHover(null); // the card belongs to where the point was
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (fingers.current.size === 1) { startDrag({ x: e.clientX, y: e.clientY }); return; }
    drag.current = null;
    pinch.current = spread();
  };
  const move = (e) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.current.size > 1) {
      const now = spread();
      const ratio = now / (pinch.current || now);
      if (ratio < 1.6 && ratio > 0.625) return; // one zoom level per clear pinch step
      const [a, b] = [...fingers.current.values()];
      const r = e.currentTarget.getBoundingClientRect();
      zoomAt(ratio > 1 ? 1 : -1, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2);
      pinch.current = now;
      return;
    }
    const d = drag.current;
    if (d) setView((v) => (v ? { ...v, cx: d.cx - (e.clientX - d.x), cy: d.cy - (e.clientY - d.y) } : v));
  };
  const up = (e) => {
    fingers.current.delete(e.pointerId);
    const [left] = [...fingers.current.values()];
    if (left) startDrag(left); // lifting one finger of a pinch carries on as a drag
    else drag.current = null;
  };
  return (
    <div
      ref={box}
      className={`${full ? 'fixed inset-0 z-[70] !m-0 rounded-none' : 'relative h-[60vh] max-h-[480px] min-h-[300px] rounded-2xl sm:h-[480px]'} cursor-grab touch-none overflow-hidden border border-tertiary-100 bg-tertiary-50 active:cursor-grabbing`}
      data-testid="group-map"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); zoomAt(1, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }}
    >
      {tiles}
      {marks}
      {hover && (
        <div
          role="tooltip"
          data-testid="map-point-card"
          className="pointer-events-none absolute z-10 w-64 rounded-xl border border-tertiary-100 bg-white p-3 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(hover.x + 12, 8), size.w - 264), top: hover.y + 140 > size.h ? hover.y - 12 : hover.y + 12, transform: hover.y + 140 > size.h ? 'translateY(-100%)' : undefined }}
        >
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: KINDS[hover.p.kind]?.[1] || '#64748B' }} />
            <span className="font-semibold text-tertiary-900">{hover.p.name}</span>
          </div>
          <p className="mt-0.5 text-tertiary-500">{[KIND_ONE[hover.p.kind], hover.p.company].filter(Boolean).join(' · ')}</p>
          {hover.p.detail ? <p className="mt-1.5 whitespace-pre-line text-tertiary-700">{hover.p.detail}</p> : <p className="mt-1.5 italic text-tertiary-400">No description</p>}
        </div>
      )}
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button type="button" aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen (Esc)' : 'Full screen'} className="rounded-lg bg-white p-1.5 shadow" onPointerDown={stop} onDoubleClick={stop} onClick={() => setFull((f) => !f)} data-testid="map-fullscreen">{full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
        <button type="button" aria-label="Zoom in" className="rounded-lg bg-white p-1.5 shadow" onPointerDown={stop} onDoubleClick={stop} onClick={() => zoomAt(1)}><Plus className="h-4 w-4" /></button>
        <button type="button" aria-label="Zoom out" className="rounded-lg bg-white p-1.5 shadow" onPointerDown={stop} onDoubleClick={stop} onClick={() => zoomAt(-1)}><Minus className="h-4 w-4" /></button>
      </div>
      {full && picked && (
        <div className="absolute bottom-6 left-2 max-w-sm rounded-xl bg-white/95 p-2 text-xs shadow" onPointerDown={stop}>
          <p className="font-semibold text-tertiary-900">{picked.name}</p>
          <p className="text-tertiary-600">{KINDS[picked.kind]?.[0]} · {picked.company}{picked.detail ? ` · ${picked.detail}` : ''}</p>
        </div>
      )}
      <p className="absolute bottom-0 right-0 bg-white/80 px-1.5 text-[11px] text-tertiary-600">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline" onPointerDown={stop}>OpenStreetMap</a> contributors</p>
    </div>
  );
}

export default function GroupMapTab() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [company, setCompany] = useState('');
  const [kinds, setKinds] = useState(() => Object.keys(KINDS));
  const [picked, setPicked] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [showMissing, setShowMissing] = useState(false);
  const load = useCallback(() => apiClient.get('/group-map').then(({ data: res }) => setData(res.data)).catch((err) => { setData((d) => d || { companies: [], points: [], missing: [] }); pushError(apiErrorMessage(err, 'Could not load the map'), 'Something went wrong'); }), [pushError]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000); // near real time: the map follows new and moved places every minute
    return () => clearInterval(t);
  }, [load]);
  const shown = useMemo(() => (data?.points || []).filter((p) => kinds.includes(p.kind) && (!company || p.org_id === company)), [data, kinds, company]);
  const missing = (data?.missing || []).filter((m) => !company || (data.companies || []).find((c) => c.id === company)?.name === m.company);
  async function save(kind, id, text) {
    const c = text === '' ? { lat: null, lng: null } : parseCoordinates(text);
    if (!c) { pushError('Type "latitude, longitude" (for example 28.6139, 77.2090) or paste a Google Maps link', 'Not saved'); return; }
    try {
      await apiClient.put('/group-map/coordinates', { kind, id, latitude: c.lat, longitude: c.lng });
      pushSuccess(c.lat === null ? 'Removed from the map' : 'Placed on the map');
      setDrafts((d) => ({ ...d, [`${kind}:${id}`]: undefined }));
      setPicked(null);
      load();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); }
  }
  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, (data.points || []).filter((p) => p.kind === k && (!company || p.org_id === company)).length]));
  return (
    <div className="space-y-3" data-testid="group-map-tab">
      <div className="flex flex-wrap items-center gap-2">
        <select value={company} onChange={(e) => setCompany(e.target.value)} className="rounded-xl border border-tertiary-200 px-3 py-2 text-sm" aria-label="Company" data-testid="map-company">
          <option value="">All companies</option>
          {(data.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {Object.entries(KINDS).map(([k, [label, color]]) => (
          <label key={k} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${kinds.includes(k) ? 'border-tertiary-300 bg-white' : 'border-tertiary-100 text-tertiary-400'}`}>
            <input type="checkbox" className="hidden" checked={kinds.includes(k)} onChange={() => setKinds((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]))} />
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />{label} ({counts[k]})
          </label>
        ))}
        <button type="button" className="ml-auto inline-flex items-center gap-1 rounded-xl border border-tertiary-200 px-3 py-1.5 text-xs text-tertiary-700" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Refresh</button>
      </div>
      <MapBoundary><TileMap points={shown} picked={picked} onPick={setPicked} /></MapBoundary>
      <p className="text-xs text-tertiary-500">Drag to move; pinch with two fingers, scroll the mouse wheel, double-click or use + / - to zoom; the square button opens the map full screen (Esc to close). Updated {data.generated_at ? new Date(data.generated_at).toLocaleTimeString() : '-'}; refreshes every minute. Offices without their own point use their check-in area.</p>
      {picked && (
        <div className="rounded-2xl border border-tertiary-100 bg-white p-3 text-sm shadow-card" data-testid="map-picked">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-tertiary-900"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: KINDS[picked.kind]?.[1] }} />{picked.name}</p>
              <p className="text-xs text-tertiary-600">{KINDS[picked.kind]?.[0]} · {picked.company}{picked.detail ? ` · ${picked.detail}` : ''}</p>
              <p className="text-xs tabular-nums text-tertiary-500">{Number(picked.lat).toFixed(5)}, {Number(picked.lng).toFixed(5)} · <a className="text-primary-700 underline" href={`https://www.google.com/maps?q=${picked.lat},${picked.lng}`} target="_blank" rel="noreferrer">Open in Google Maps</a></p>
            </div>
            {picked.editable && !picked.from_fence && (
              <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); save(picked.kind, picked.id, drafts[`${picked.kind}:${picked.id}`] ?? `${picked.lat}, ${picked.lng}`); }}>
                <input className="w-56 rounded-xl border border-tertiary-200 px-2 py-1 text-xs" aria-label="Coordinates" value={drafts[`${picked.kind}:${picked.id}`] ?? `${picked.lat}, ${picked.lng}`} onChange={(e) => setDrafts((d) => ({ ...d, [`${picked.kind}:${picked.id}`]: e.target.value }))} />
                <button type="submit" className="btn-primary px-2.5 py-1 text-xs">Move</button>
                <button type="button" className="rounded-lg px-2 py-1 text-xs text-danger-600 hover:bg-danger-50" onClick={() => save(picked.kind, picked.id, '')}>Remove</button>
              </form>
            )}
          </div>
        </div>
      )}
      <div className="rounded-2xl border border-tertiary-100 bg-white p-3">
        <button type="button" className="text-sm font-semibold text-tertiary-900" aria-expanded={showMissing} onClick={() => setShowMissing((v) => !v)} data-testid="map-missing-toggle">
          Not on the map yet: {missing.length} {showMissing ? '▾' : '▸'}
        </button>
        <p className="text-xs text-tertiary-500">Offices, properties, active clients and projects without a point. Type &quot;latitude, longitude&quot; or paste a Google Maps link.</p>
        {showMissing && (
          <ul className="mt-2 max-h-96 divide-y divide-tertiary-100 overflow-y-auto">
            {missing.map((m) => {
              const k = `${m.kind}:${m.id}`;
              return (
                <li key={k} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm" data-testid="map-missing-row">
                  <span><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: KINDS[m.kind]?.[1] }} />{m.name} <span className="text-xs text-tertiary-500">· {KINDS[m.kind]?.[0]} · {m.company}{m.detail ? ` · ${m.detail}` : ''}</span></span>
                  <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); save(m.kind, m.id, drafts[k] || ''); }}>
                    <input className="w-56 rounded-xl border border-tertiary-200 px-2 py-1 text-xs" placeholder="28.6139, 77.2090" aria-label={`Coordinates of ${m.name}`} value={drafts[k] || ''} onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))} />
                    <button type="submit" className="btn-secondary px-2.5 py-1 text-xs" disabled={!drafts[k]}>Place</button>
                  </form>
                </li>
              );
            })}
            {missing.length === 0 && <li className="py-2 text-xs text-success-700">Everything is on the map.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
