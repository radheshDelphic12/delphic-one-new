import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/authContext.jsx';
import { showChristmas } from './christmas.js';

// The Christmas pieces of the Delphic Global panel (20 to 25 December 2026, christmas.js): a quiet winter night scene inside the dashboard
// banner, a slim gold line along the top of every other page and a Santa hat on the logo. Decoration only: nothing here is clickable and
// nothing covers the work; the movement stops for people who ask for less motion (styles/global.css).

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

/** On every other page only a slim gold line along the very top: it never covers anything the person works with. */
export function FestiveStripe() {
  return <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[3px] xmas-stripe" aria-hidden="true" data-testid="christmas-stripe" />;
}

// ---- the winter night scene of the banner ------------------------------------------------------------------------------------------
const W = 1200;
const H = 280;

/** A pine tree: three tiers with a snow cap on each and a small trunk. Returns the shapes of one tree. */
function pine({ cx, base, h, w, fill, cap, key }) {
  const tiers = [0, 1, 2].map((i) => {
    const top = base - h + i * h * 0.27;
    const bottom = top + h * 0.47;
    const half = (w / 2) * (0.55 + i * 0.25);
    const snowY = top + (bottom - top) * 0.34;
    const snowHalf = half * 0.34;
    return (
      <g key={i}>
        <polygon points={`${cx},${top} ${cx + half},${bottom} ${cx - half},${bottom}`} fill={fill} />
        <polygon points={`${cx},${top} ${cx + snowHalf},${snowY} ${cx + snowHalf * 0.35},${snowY - 3} ${cx},${snowY + 3} ${cx - snowHalf * 0.35},${snowY - 3} ${cx - snowHalf},${snowY}`} fill={cap} />
      </g>
    );
  });
  return <g key={key}><rect x={cx - w * 0.06} y={base - h * 0.08} width={w * 0.12} height={h * 0.1} fill={fill} />{tiers}</g>;
}

// back row (lighter, further away) and front row (deeper), left to right
const BACK = [[660, 262, 120, 62], [760, 262, 150, 76], [870, 262, 110, 56], [1010, 262, 140, 70], [1100, 262, 120, 62]];
const FRONT = [[700, 280, 170, 88], [810, 280, 215, 108, 'tall'], [925, 280, 150, 76], [1045, 280, 190, 96], [1150, 280, 140, 72]];
// warm lights on the two tallest trees: [x, y]
const LIGHTS = [[797, 120], [826, 134], [782, 160], [838, 168], [768, 190], [850, 200], [1040, 138], [1063, 152], [1026, 176], [1070, 184], [1012, 208], [1082, 214]];

/** Hills of snow, trees, a bright star and trees lit with warm lights, behind the banner text. */
export function WinterScene() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true" data-testid="christmas-scene">
      <div className="absolute inset-0 bg-gradient-to-t from-indigo-950/40 via-transparent to-transparent" />
      {/* soft golden bokeh lights, drifting slowly */}
      {[['8%', '22%', 38, 0], ['27%', '70%', 26, -3], ['46%', '16%', 30, -5], ['63%', '56%', 44, -2], ['78%', '12%', 28, -6], ['91%', '48%', 34, -4]].map(([l, t, s, d], i) => (
        <span key={i} className="xmas-bokeh" style={{ left: l, top: t, width: s, height: s, '--delay': `${d}s`, '--dur': `${9 + i}s` }} />
      ))}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMaxYMax slice" className="absolute inset-0 h-full w-full">
        <defs>
          <radialGradient id="xmas-star-glow"><stop offset="0%" stopColor="#fde68a" stopOpacity="0.95" /><stop offset="45%" stopColor="#fbbf24" stopOpacity="0.28" /><stop offset="100%" stopColor="#fbbf24" stopOpacity="0" /></radialGradient>
        </defs>
        {/* the trees are drawn tall and scaled down about the bottom edge, so the star at the top is never cut off by a short banner */}
        <g className="hidden lg:inline" transform="translate(1000 280) scale(0.76) translate(-1000 -280)">
          {BACK.map(([cx, base, h, w], i) => pine({ cx, base, h, w, fill: '#1e56a0', cap: '#cfe3fb', key: `b${i}` }))}
        </g>
        <path d="M0,226 C220,200 400,238 620,218 S1000,198 1200,222 L1200,280 L0,280 Z" fill="#fff" fillOpacity="0.1" />
        <g className="hidden lg:inline" transform="translate(1000 280) scale(0.76) translate(-1000 -280)">
          {FRONT.map(([cx, base, h, w], i) => pine({ cx, base, h, w, fill: '#0b2f66', cap: '#f1f7ff', key: `f${i}` }))}
          {LIGHTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill={i % 3 === 0 ? '#fca5a5' : '#fde68a'} className="xmas-lit" style={{ '--delay': `${-i * 0.45}s`, '--dur': `${2 + (i % 3) * 0.7}s` }} />)}
          <circle cx="810" cy="62" r="46" fill="url(#xmas-star-glow)" className="xmas-lit" style={{ '--dur': '3.4s' }} />
          <path d="M810,44 L815,57 L829,58 L818,67 L822,81 L810,73 L798,81 L802,67 L791,58 L805,57 Z" fill="#fde68a" stroke="#fbbf24" strokeWidth="1" />
        </g>
        <path d="M0,250 C260,232 460,262 720,246 S1060,234 1200,250 L1200,280 L0,280 Z" fill="#fff" fillOpacity="0.2" />
        <path d="M0,266 C300,254 520,278 800,262 S1080,258 1200,268 L1200,280 L0,280 Z" fill="#fff" fillOpacity="0.32" />
      </svg>
    </div>
  );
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
