import { useEffect, useState } from 'react';
import apiClient from './apiClient.js';
import { SKILLS_CATALOG } from './skillsCatalog.js';

/**
 * The standard tech-stack names. The list (names, categories, other spellings) lives on the server, so the dropdowns, the saved data and the
 * requirement matching all use one set; the short list in skillsCatalog.js is only the fallback while it loads or if it cannot be reached.
 */
const FALLBACK = SKILLS_CATALOG.map(({ label, category }) => ({ label, category, aliases: [] }));
let cache = null;
let loading = null;
const listeners = new Set();

function load() {
  if (!loading) {
    loading = apiClient.get('/match-suggestions/skills')
      .then(({ data }) => { cache = data.data; listeners.forEach((fn) => fn(cache)); })
      .catch(() => { loading = null; });
  }
  return loading;
}

export function useSkillCatalog() {
  const [list, setList] = useState(cache || FALLBACK);
  useEffect(() => {
    if (cache) { setList(cache); return undefined; }
    listeners.add(setList);
    load();
    return () => { listeners.delete(setList); };
  }, []);
  return list;
}

/** "Node.js", "Node JS" and "nodejs" share one key; "C#", "C++" and ".NET" keep what makes them different (same rule as the server). */
export const skillKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9+#]/g, '');

/** A name we do not know is tidied ("machine vision" -> "Machine Vision"), not invented; one typed with care (iOS, GraphQL) is kept. */
function tidy(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (t !== t.toLowerCase() && t !== t.toUpperCase()) return t;
  if (t === t.toUpperCase() && t.length <= 5) return t;
  return t.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (m, sep, ch) => `${sep}${ch.toUpperCase()}`);
}

/** What was typed -> its standard name when we have one ({ label, known: true }), else a tidied version ({ known: false }). */
export function canonicalSkill(text, list) {
  const key = skillKey(text);
  if (!key) return { label: '', known: false };
  for (const entry of list) {
    if (skillKey(entry.label) === key || (entry.aliases || []).some((alias) => skillKey(alias) === key)) return { label: entry.label, known: true };
  }
  return { label: tidy(text), known: false };
}
