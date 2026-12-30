import test from 'node:test';
import assert from 'node:assert/strict';

// A tiny browser stand-in: sessionStorage and a counted location.reload.
const store = new Map();
let reloads = 0;
globalThis.window = {
  sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  location: { reload: () => { reloads += 1; } },
};

const { isChunkLoadError, reloadForNewBuild, loadPage } = await import('./lazyPage.js');

test('the errors of a page file from an older build are recognised; other errors are not', () => {
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://one.delphic.in/assets/NotificationsPage-CTHXxSAo.js')), true);
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new Error('Unable to preload CSS for /assets/x.css')), true);
  assert.equal(isChunkLoadError(new Error('Cannot read properties of undefined')), false);
});

test('reloads once, not again within a minute (no loop), and again after a later deployment', () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    assert.equal(reloadForNewBuild(), true);
    assert.equal(reloads, 1);
    now += 5_000;
    assert.equal(reloadForNewBuild(), false); // the file is still missing right after the reload: show the error, do not loop
    assert.equal(reloads, 1);
    now += 2 * 60 * 60 * 1000; // a later deployment in the same tab
    assert.equal(reloadForNewBuild(), true);
    assert.equal(reloads, 2);
  } finally {
    Date.now = realNow;
  }
});

test('a page import that resolves to nothing (Vite after preventDefault on preloadError) never resolves, so React cannot crash on undefined.default', async () => {
  const pending = Symbol('pending');
  const outcome = await Promise.race([loadPage(async () => undefined), new Promise((r) => setTimeout(() => r(pending), 50))]);
  assert.equal(outcome, pending);
  const mod = { default: () => null };
  assert.equal(await loadPage(async () => mod), mod); // a normal page still loads
});
