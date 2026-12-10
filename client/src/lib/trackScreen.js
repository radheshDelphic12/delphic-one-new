import { useEffect } from 'react';
import apiClient from './apiClient.js';

// Adoption dashboard: tells the server a screen was opened (its path and the tab choice only; the server removes ids and keeps
// nothing else). Failures are ignored on purpose: counting must never disturb a page.

const SEEN = new Map(); // screen -> when it was last sent
const REPEAT_MS = 30 * 1000;

export function trackScreen(screen) {
  if (!screen || screen.startsWith('/login')) return;
  const now = Date.now();
  if (now - (SEEN.get(screen) || 0) < REPEAT_MS) return;
  SEEN.set(screen, now);
  apiClient.post('/adoption/visit', { screen }).catch(() => {});
}

/** For a screen whose tab is not in the address (a report, a sub-tab): counts it as `screen` whenever that value changes. */
export function useTrackScreen(screen) {
  useEffect(() => { trackScreen(screen); }, [screen]);
}
