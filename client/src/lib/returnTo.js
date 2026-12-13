// Where to go after signing in. A link from an email ("Please sign: ...") opens a page that needs a login; without this the person landed on
// the home page after signing in and never reached the document. The path is kept per tab for 30 minutes and only ever a path of this app.
const KEY = 'return_to';
const MAX_AGE_MS = 30 * 60 * 1000;

function store() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** A path inside this app (never another site, never the login page itself). */
export function safeReturnPath(path) {
  if (typeof path !== 'string' || path.length > 500) return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  if (path === '/login' || path.startsWith('/login?') || path.startsWith('/login/')) return null;
  return path;
}

// Set when the person signs out on purpose: the page they were on must not be offered to whoever signs in next.
let signedOutOnPurpose = false;

export function signedOutByUser() {
  forgetReturnTo();
  signedOutOnPurpose = true;
}

export function signedInAgain() {
  signedOutOnPurpose = false;
}

export function rememberReturnTo(path) {
  const safe = safeReturnPath(path);
  const s = store();
  if (!safe || !s || signedOutOnPurpose) return;
  try { s.setItem(KEY, JSON.stringify({ path: safe, at: Date.now() })); } catch { /* storage full or blocked: the person simply lands on the home page */ }
}

/** The remembered path, or null when there is none or it is older than 30 minutes. Does not remove it. */
export function peekReturnTo() {
  const s = store();
  if (!s) return null;
  try {
    const saved = JSON.parse(s.getItem(KEY) || 'null');
    if (!saved || Date.now() - Number(saved.at) > MAX_AGE_MS) return null;
    return safeReturnPath(saved.path);
  } catch {
    return null;
  }
}

export function forgetReturnTo() {
  try { store()?.removeItem(KEY); } catch { /* nothing to remove */ }
}
