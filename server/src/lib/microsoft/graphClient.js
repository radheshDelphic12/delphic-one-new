const env = require('../../config/env');

// Microsoft Graph, app-only (client credentials), for the calendar / Teams features. One token cache and one request helper.
// The mail sender (lib/email/graphMail.js) keeps its own copy of this; the credentials are the same app (MS_GRAPH_*).

const ROOT = 'https://graph.microsoft.com/v1.0';
let fetchImpl = (...args) => fetch(...args);
let token = null; // { value, expiresAt }

const configured = () => Boolean(env.msGraph.tenantId && env.msGraph.clientId && env.msGraph.clientSecret);

async function accessToken(force = false) {
  if (!force && token && token.expiresAt - 60000 > Date.now()) return token.value;
  const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(env.msGraph.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.msGraph.clientId, client_secret: env.msGraph.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.access_token) throw new Error(`Microsoft sign-in failed (${res.status})`);
  token = { value: json.access_token, expiresAt: Date.now() + (Number(json.expires_in) || 3000) * 1000 };
  return token.value;
}

/** A Graph call. Returns { data } (204 gives data = null) or { error: 'graph_failed', status, detail }. Never throws. */
async function request(method, path, body) {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetchImpl(`${ROOT}${path}`, {
        method,
        headers: { Authorization: `Bearer ${await accessToken(attempt > 0)}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 401 && attempt === 0) continue; // the token may have been revoked: sign in once more
      if (res.status === 204) return { data: null };
      const json = await res.json().catch(() => null);
      if (!res.ok) return { error: 'graph_failed', status: res.status, detail: String(json?.error?.message || json?.error?.code || '').slice(0, 300) };
      return { data: json };
    }
    return { error: 'graph_failed', status: 401, detail: 'not authorised' };
  } catch (err) {
    return { error: 'graph_failed', status: 0, detail: String(err.message || err).slice(0, 300) };
  }
}

module.exports = { configured, request, _setFetch: (f) => { fetchImpl = f; }, _reset: () => { token = null; } };
