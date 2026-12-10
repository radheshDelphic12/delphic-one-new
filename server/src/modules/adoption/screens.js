const { FEATURES } = require('./registry');

// A screen is stored as the app's path with ids removed, plus the few query values that choose a tab:
//   /requirements/:id    /finance?section=vendor-invoices    /reports?report=closure-rate
// Nothing else from the address (search text, filters, tokens) is ever kept.

const KEEP = ['section', 'tab', 'report', 'capacity', 'view']; // fixed order, so the same tab always gives the same text
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_VALUE = /^[a-z0-9_-]{1,40}$/i;

function normaliseScreen(raw) {
  if (typeof raw !== 'string') return null;
  const [pathPart, queryPart = ''] = raw.slice(0, 300).split('?');
  if (!pathPart.startsWith('/')) return null;
  const segments = pathPart.split('/').map((seg) => (UUID.test(seg) ? ':id' : /^\d+$/.test(seg) ? ':n' : seg.toLowerCase()));
  let path = segments.join('/').replace(/\/+$/, '') || '/';
  // a public link carries a secret in the path: never keep it
  if (/^\/(lead-form|assessment|ai-interview|letter-sign|vendor-portal|guest-access|guest-project)\b/.test(path)) return null;
  const params = new URLSearchParams(queryPart);
  const kept = KEEP.filter((k) => params.get(k) && SAFE_VALUE.test(params.get(k))).map((k) => `${k}=${params.get(k).toLowerCase()}`);
  const out = kept.length ? `${path}?${kept.join('&')}` : path;
  return out.length <= 120 ? out : null;
}

// screen text -> the feature keys it opens
const INDEX = new Map();
for (const f of FEATURES) {
  for (const s of f.screens) {
    if (!INDEX.has(s)) INDEX.set(s, []);
    INDEX.get(s).push(f.key);
  }
}

/** The features a stored screen belongs to. A screen with an extra `view=` choice falls back to the same screen without it. */
function featuresForScreen(screen) {
  if (INDEX.has(screen)) return INDEX.get(screen);
  const without = screen.replace(/&view=[a-z0-9_-]+/i, '').replace(/&capacity=[a-z0-9_-]+/i, '');
  return INDEX.get(without) || [];
}

module.exports = { normaliseScreen, featuresForScreen, KEEP };
