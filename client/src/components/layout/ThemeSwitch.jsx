import { useEffect, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';

const KEY = 'delphic.theme';
const OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function readChoice() {
  try {
    const v = window.localStorage.getItem(KEY);
    return OPTIONS.some((o) => o.value === v) ? v : 'light';
  } catch {
    return 'light';
  }
}

const systemQuery = () => window.matchMedia?.('(prefers-color-scheme: dark)');

/**
 * Header button for the Light / Dark / System theme (Delphic Global). Mounting it applies the saved choice to <html>, so drawers and
 * modals follow; leaving the workspace or signing out unmounts it and the app is light again.
 */
export default function ThemeSwitch() {
  const [choice, setChoice] = useState(readChoice);
  const [systemDark, setSystemDark] = useState(() => Boolean(systemQuery()?.matches));
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const dark = choice === 'dark' || (choice === 'system' && systemDark);

  useEffect(() => {
    const q = systemQuery();
    if (!q?.addEventListener) return undefined;
    const onChange = (e) => setSystemDark(e.matches);
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!dark) return undefined;
    document.documentElement.classList.add('app-dark');
    return () => document.documentElement.classList.remove('app-dark');
  }, [dark]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  function pick(value) {
    setChoice(value);
    setOpen(false);
    try { window.localStorage.setItem(KEY, value); } catch { /* private window: the choice lasts until reload */ }
  }

  const Icon = dark ? Moon : Sun;
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="rounded-lg p-2 text-tertiary-600 transition-colors hover:bg-tertiary-50 hover:text-tertiary-900" aria-haspopup="menu" aria-expanded={open} aria-label="Theme" title="Theme" onClick={() => setOpen((v) => !v)} data-testid="theme-switch">
        <Icon className="h-5 w-5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-1 w-36 rounded-xl border border-tertiary-200 bg-white p-1 shadow-card">
          {OPTIONS.map(({ value, label, icon: OptionIcon }) => (
            <button key={value} type="button" role="menuitemradio" aria-checked={choice === value} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-tertiary-700 hover:bg-tertiary-50" onClick={() => pick(value)} data-testid={`theme-${value}`}>
              <OptionIcon className="h-4 w-4" />
              <span className="flex-1 text-left">{label}</span>
              {choice === value && <Check className="h-3.5 w-3.5 text-primary-600" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
