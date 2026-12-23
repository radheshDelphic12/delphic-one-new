import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/authContext.jsx';
import { showChristmas } from './christmas.js';

// The Christmas pieces shared by the dashboard banner and the whole Delphic Global panel (20 to 25 December 2026, christmas.js).
// Decoration only: nothing here can be clicked, and the animations stop for people who ask for less motion (styles/global.css).

/** True while the Christmas look is on for the signed-in person (Delphic Global, inside the dates). Checked every minute, so it ends on its own. */
export function useChristmas() {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  return showChristmas(user, now);
}

const BULB_COLOURS = [['#f87171', 'rgba(248,113,113,0.75)'], ['#fbbf24', 'rgba(251,191,36,0.75)'], ['#4ade80', 'rgba(74,222,128,0.65)'], ['#ffffff', 'rgba(255,255,255,0.65)'], ['#60a5fa', 'rgba(96,165,250,0.75)']];

// One swag of the garland: a drooping pine rope with needles, red berries and a gold bauble where two swags meet. Drawn once as an image
// (nothing is downloaded) and repeated along the top; the lights hang from it and are the only part that moves.
const TILE = 128;
const DEPTH = 14; // how far the rope droops
const ropeAt = (t) => ({ x: TILE * t, y: (1 - t) * (1 - t) * 2 + 2 * (1 - t) * t * (2 + 2 * DEPTH) + t * t * 2 });
function swagImage() {
  const needles = [];
  for (let k = 0; k <= 34; k += 1) {
    const t = k / 34;
    const { x, y } = ropeAt(t);
    const slope = (ropeAt(Math.min(1, t + 0.01)).y - ropeAt(Math.max(0, t - 0.01)).y) / (TILE * 0.02);
    const a = Math.atan(slope);
    for (const side of [-1, 1]) {
      const ang = a + side * 0.9;
      const len = 6.5 + (k % 3);
      needles.push(`<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + Math.cos(ang) * len).toFixed(1)}" y2="${(y + Math.sin(ang) * len + 1).toFixed(1)}" stroke="${k % 2 ? '#15803d' : '#166534'}" stroke-width="2" stroke-linecap="round"/>`);
    }
  }
  const berries = [0.22, 0.28, 0.72, 0.78].map((t, n) => { const { x, y } = ropeAt(t); return `<circle cx="${x.toFixed(1)}" cy="${(y + 1.5 + (n % 2) * 2).toFixed(1)}" r="2.6" fill="#dc2626"/><circle cx="${(x - 0.8).toFixed(1)}" cy="${(y + 0.8 + (n % 2) * 2).toFixed(1)}" r="0.8" fill="#fecaca"/>`; }).join('');
  const rope = `M0,2 Q${TILE / 2},${2 + 2 * DEPTH} ${TILE},2`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${DEPTH + 16}" viewBox="0 0 ${TILE} ${DEPTH + 16}"><path d="${rope}" fill="none" stroke="#14532d" stroke-width="3.2" stroke-linecap="round"/>${needles.join('')}${berries}<circle cx="0" cy="3.5" r="4.4" fill="#f59e0b"/><circle cx="${TILE}" cy="3.5" r="4.4" fill="#f59e0b"/><circle cx="-1" cy="2.4" r="1.2" fill="#fef3c7"/><circle cx="${TILE - 1}" cy="2.4" r="1.2" fill="#fef3c7"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
const SWAG = swagImage();
const TILES = Array.from({ length: 22 }, (_, n) => [0.2, 0.5, 0.8].map((t, k) => {
  const { x, y } = ropeAt(t);
  return { x: x - 4.5, y: y + 4, c: BULB_COLOURS[(n * 3 + k) % BULB_COLOURS.length], dur: 1.8 + ((n + k) % 4) * 0.6, delay: -((n * 3 + k) * 0.37) };
}));

/** The garland along the top edge of the box it is placed in (the dashboard banner), with twinkling lights hanging from it. Decoration only. */
export function Garland() {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex h-[34px] overflow-hidden" aria-hidden="true" data-testid="christmas-garland">
      {TILES.map((bulbs, n) => (
        <div key={n} className="relative h-full shrink-0" style={{ width: TILE, backgroundImage: SWAG, backgroundRepeat: 'no-repeat' }}>
          {bulbs.map((b, k) => <span key={k} className="xmas-bulb" style={{ left: b.x, top: b.y, '--c': b.c[0], '--glow': b.c[1], '--dur': `${b.dur}s`, '--delay': `${b.delay}s` }} />)}
        </div>
      ))}
    </div>
  );
}

/** On every other page only a slim festive line along the very top: it never covers anything the person works with. */
export function FestiveStripe() {
  return <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[3px] xmas-stripe" aria-hidden="true" data-testid="christmas-stripe" />;
}

/** A small Santa hat, drawn here so nothing is downloaded. */
export function SantaHat({ className = '' }) {
  return (
    <svg viewBox="0 0 64 48" className={className} aria-hidden="true">
      <path d="M8 38 C10 14 30 4 46 10 C50 12 52 18 51 24 C50 30 52 34 56 38 Z" fill="#dc2626" />
      <path d="M8 38 C10 14 30 4 46 10 C40 14 34 22 36 38 Z" fill="#b91c1c" opacity="0.55" />
      <rect x="4" y="34" width="56" height="11" rx="5.5" fill="#fff" />
      <circle cx="50" cy="10" r="6" fill="#fff" />
    </svg>
  );
}
