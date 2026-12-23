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

const BULB_COLOURS = [['#f87171', 'rgba(248,113,113,0.7)'], ['#fbbf24', 'rgba(251,191,36,0.7)'], ['#4ade80', 'rgba(74,222,128,0.6)'], ['#ffffff', 'rgba(255,255,255,0.6)'], ['#60a5fa', 'rgba(96,165,250,0.7)']];
const BULBS = Array.from({ length: 34 }, (_, i) => ({ left: `${1.5 + i * 2.95}%`, top: i % 2 ? 8 : 2, c: BULB_COLOURS[i % BULB_COLOURS.length], dur: 1.8 + (i % 4) * 0.6, delay: -(i * 0.37) }));

/** A string of twinkling lights along the top edge of its box (`fixed`: of the whole screen). */
export function LightString({ fixed = false }) {
  return (
    <div className={`pointer-events-none ${fixed ? 'fixed' : 'absolute'} inset-x-0 top-0 ${fixed ? 'z-30 h-4' : 'h-5'}`} aria-hidden="true" data-testid="christmas-lights">
      <div className="absolute inset-x-3 top-[2px] h-px bg-black/15 dark:bg-white/20" />
      {BULBS.map((b, i) => <span key={i} className="xmas-bulb" style={{ left: b.left, top: b.top, '--c': b.c[0], '--glow': b.c[1], '--dur': `${b.dur}s`, '--delay': `${b.delay}s` }} />)}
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
