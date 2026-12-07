import { useEffect, useState } from 'react';
import { useAuth } from './authContext.jsx';

/**
 * useState that survives a page refresh: the value is kept in this browser (localStorage), per person and per company, under `name`.
 * Used for report filters, so a refresh (or coming back later) shows the same report with the same filters.
 * Falls back to plain state when the browser does not allow storage (a private window).
 */
export default function useSavedState(name, initial, { perCompany = true } = {}) {
  const { user } = useAuth();
  // Group-level choices (e.g. pinned companies) must not change with the company that happens to be open.
  const key = `saved.${user?.id || 'anon'}.${perCompany ? user?.org_id || 'none' : 'group'}.${name}`;
  const [value, setValue] = useState(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw);
    } catch { /* no storage: start from the default */ }
    return typeof initial === 'function' ? initial() : initial;
  });
  useEffect(() => {
    try {
      const raw = JSON.stringify(value);
      if (window.localStorage.getItem(key) === raw) return;
      window.localStorage.setItem(key, raw);
      window.dispatchEvent(new CustomEvent('saved-state', { detail: key }));
    } catch { /* no storage */ }
  }, [key, value]);
  // the same setting used by another part of the page
  useEffect(() => {
    const follow = (e) => {
      if (e.detail !== key) return;
      try {
        const raw = window.localStorage.getItem(key);
        setValue((cur) => (JSON.stringify(cur) === raw ? cur : JSON.parse(raw)));
      } catch { /* no storage */ }
    };
    window.addEventListener('saved-state', follow);
    return () => window.removeEventListener('saved-state', follow);
  }, [key]);
  return [value, setValue];
}
