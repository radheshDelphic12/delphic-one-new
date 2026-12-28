import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/authContext.jsx';
import { showChristmas } from './christmas.js';
import { showNewYear } from './newyear.js';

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

/** True while the New Year look is on (Delphic Global, 26 December to 1 January, newyear.js). */
export function useNewYear() {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  return showNewYear(user, now);
}

/** True while either festive look is on: used for the slim gold line on every other page. */
export function useFestive() {
  const christmas = useChristmas();
  const newYear = useNewYear();
  return christmas || newYear;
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

// ---- the New Year night scene: fireworks that really launch and burst, a glowing 2027 and a city skyline ------------------------------
// bursts: [left %, top %, rise px, colour, delay s]; every burst is a rocket that climbs, then 22 sparks that fly out and fall
const BURSTS = [[58, 30, 130, '#fde68a', 0], [70, 18, 150, '#ffffff', -1.7], [82, 34, 120, '#93c5fd', -3.4], [92, 20, 140, '#fbbf24', -0.9], [64, 46, 100, '#fda4af', -4.4], [77, 12, 160, '#bfdbfe', -2.6]];
const SPARKS = Array.from({ length: 22 }, (_, k) => {
  const outer = k < 14;
  const a = ((outer ? k / 14 : (k - 14) / 8) + (outer ? 0 : 0.06)) * Math.PI * 2;
  const r = outer ? 62 : 34;
  return { dx: Math.round(Math.cos(a) * r), dy: Math.round(Math.sin(a) * r), size: outer ? 3 : 2 };
});
// skyline blocks: [x, width, height]
const SKYLINE = [[610, 40, 70], [655, 30, 110], [690, 46, 84], [742, 34, 132], [782, 50, 92], [838, 30, 120], [874, 44, 76], [924, 36, 104], [966, 52, 88], [1024, 32, 126], [1062, 46, 80], [1114, 36, 112], [1156, 44, 70]];
// four-point sparkles in the sky: [left %, top %, size px, delay s]
const GLINTS = [[6, 14, 14, 0], [18, 70, 10, -1.2], [33, 20, 12, -2.1], [47, 78, 9, -0.6], [55, 12, 15, -1.8], [88, 60, 11, -2.7], [96, 38, 13, -0.3]];
// confetti ribbons: left %, size, fall time, delay, drift, colour
const RIBBONS = Array.from({ length: 34 }, (_, i) => ({ left: `${(i * 29 + 5) % 97}%`, size: 4 + (i % 4) * 1.5, dur: 7 + (i % 6) * 1.3, delay: -((i * 1.9) % 10), drift: (i % 2 ? 1 : -1) * (12 + (i % 5) * 8), color: ['#fde68a', '#fbbf24', '#ffffff', '#bfdbfe', '#fda4af', '#fef3c7'][i % 6] }));

function Firework({ left, top, rise, color, delay }) {
  return (
    <div className="ny-fw" style={{ left: `${left}%`, top: `${top}%`, '--rise': `${rise}px`, '--c': color, '--delay': `${delay}s` }}>
      <span className="ny-rocket" />
      {SPARKS.map((s, k) => <span key={k} className="ny-spark" style={{ '--dx': `${s.dx}px`, '--dy': `${s.dy}px`, width: s.size, height: s.size }} />)}
    </div>
  );
}

/** A midnight sky with fireworks and a city skyline, behind the banner text. */
export function NewYearScene() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true" data-testid="newyear-scene">
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-amber-400/25 via-indigo-400/10 to-transparent" />
      {GLINTS.map(([l, t, s, d], i) => (
        <svg key={i} viewBox="0 0 24 24" className="ny-glint absolute" style={{ left: `${l}%`, top: `${t}%`, width: s, height: s, '--delay': `${d}s` }}><path d="M12 0 L14 10 L24 12 L14 14 L12 24 L10 14 L0 12 L10 10 Z" fill="#fef3c7" /></svg>
      ))}
      <div className="absolute inset-0 hidden lg:block">{BURSTS.map(([l, t, r, c, d], i) => <Firework key={i} left={l} top={t} rise={r} color={c} delay={d} />)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMaxYMax slice" className="absolute inset-0 h-full w-full">
        <g className="hidden lg:inline" transform="translate(1000 280) scale(0.8) translate(-1000 -280)">
          {SKYLINE.map(([x, w, h], i) => <rect key={i} x={x} y={280 - h} width={w} height={h} fill="#060a22" />)}
          {SKYLINE.map(([x, w, h], i) => [0, 1, 2, 3].map((r) => <rect key={`${i}-${r}`} x={x + w * 0.25} y={280 - h + 12 + r * 20} width={w * 0.5} height="6" fill="#fde68a" className={(i + r) % 4 === 0 ? 'xmas-lit' : ''} style={{ '--delay': `${-(i + r) * 0.7}s`, '--dur': '3.2s' }} fillOpacity={(i + r) % 3 === 0 ? 0.15 : 0.8} />))}
        </g>
        <path d="M0,266 C300,256 520,278 800,264 S1080,258 1200,268 L1200,280 L0,280 Z" fill="#fbbf24" fillOpacity="0.22" />
      </svg>
    </div>
  );
}

/** The year in the greeting: 2026, then a 7 drops in, knocks the 6 away and takes its place (2027); it loops. Same size as the text around it. */
export function AnimatedYear() {
  return (
    <span className="ny-yr" aria-label="2027">
      <span className="ny-d" aria-hidden="true">202</span>
      <span className="ny-slot" aria-hidden="true"><span className="ny-ring" /><span className="ny-d ny-six">6</span><span className="ny-d ny-seven">7</span></span>
    </span>
  );
}

/** Confetti ribbons falling through the New Year banner. */
export function Confetti() {
  return RIBBONS.map((f, i) => <span key={i} className="ny-confetti" style={{ left: f.left, width: f.size * 1.7, height: f.size * 0.8, background: f.color, '--dur': `${f.dur}s`, '--delay': `${f.delay}s`, '--drift': `${f.drift}px` }} aria-hidden="true" />);
}

/** A small party hat, drawn here so nothing is downloaded. */
export function PartyHat({ className = '' }) {
  return (
    <svg viewBox="0 0 64 56" className={className} aria-hidden="true">
      <path d="M32 4 L50 50 L14 50 Z" fill="#7c3aed" />
      <path d="M32 4 L42 28 L20 28 Z" fill="#fbbf24" />
      <path d="M26 50 L32 4 L14 50 Z" fill="#5b21b6" opacity="0.5" />
      <rect x="10" y="48" width="44" height="7" rx="3.5" fill="#fbbf24" />
      <circle cx="32" cy="5" r="5" fill="#f9a8d4" />
    </svg>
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
