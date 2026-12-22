import { lazy } from 'react';

const RELOAD_KEY = 'delphic:chunk-reload';
// A reload for a missing chunk is allowed again once this long has passed since the last one. That stops a reload loop
// (the file is still missing right after reloading) but still recovers from every later deployment in the same tab.
const RELOAD_GAP_MS = 60 * 1000;

/** True when the error is a page file that could not be loaded (a new build replaced the old hashed chunks, or the network dropped). */
export function isChunkLoadError(error) {
  const text = String(error?.message || error || '');
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|ChunkLoadError|Unable to preload CSS/i.test(text);
}

/**
 * Reloads the tab once to pick up the fresh build. Returns false (and does nothing) when it already reloaded within the last minute,
 * so the caller shows the error instead of looping.
 */
export function reloadForNewBuild() {
  try {
    if (typeof window === 'undefined') return false;
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    if (last && Date.now() - last < RELOAD_GAP_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false; // storage unavailable: fall through to the error screen
  }
}

/**
 * React.lazy for route pages, hardened for deployments:
 *  - retries the import once (flaky network),
 *  - if the file is gone (a new build replaced the old hashed chunks) it reloads the tab so the user lands on the fresh build
 *    instead of an error screen. At most one reload a minute, so a file that is really missing does not loop.
 */
export function lazyPage(importer) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      try {
        return await importer();
      } catch (error) {
        if (reloadForNewBuild()) return new Promise(() => {}); // page is reloading; never resolve
        throw error || firstError;
      }
    }
  });
}

/** Kept for callers: the reload guard now expires by itself, so there is nothing to clear. */
export function clearChunkReloadFlag() {
  try { window.sessionStorage.removeItem(RELOAD_KEY); } catch { /* ignore */ }
}
