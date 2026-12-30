const crypto = require('crypto');
const env = require('../../config/env');

// Angel One SmartAPI client for the Gulati Market tab: sign in (with the account's time-based code), look a share up in Angel One's
// public scrip list, read live quotes and historical candles. Reads only: no order is ever placed from here. Credentials come from the
// server environment (ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET). Errors are returned as { error } codes.

const ROOT = 'https://apiconnect.angelone.in';
const SCRIP_URL = 'https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json';
const PATHS = {
  login: '/rest/auth/angelbroking/user/v1/loginByPassword',
  quote: '/rest/secure/angelbroking/market/v1/quote/',
  candles: '/rest/secure/angelbroking/historical/v1/getCandleData',
};
const SESSION_MS = 6 * 60 * 60 * 1000;
const SCRIP_MS = 24 * 60 * 60 * 1000;
const QUOTE_MS = 5000;
const INTERVALS = ['ONE_MINUTE', 'THREE_MINUTE', 'FIVE_MINUTE', 'TEN_MINUTE', 'FIFTEEN_MINUTE', 'THIRTY_MINUTE', 'ONE_HOUR', 'ONE_DAY'];

let fetchImpl = (...args) => fetch(...args);
let session = null; // { token, at }
let scrips = null; // { at, bySymbol: Map("NSE:RELIANCE" -> { token, name, trading }) }
let loginInFlight = null;
const quoteCache = new Map(); // "NSE:2885" -> { at, row }

const configured = () => Boolean(env.angelOne.apiKey && env.angelOne.clientCode && env.angelOne.pin && env.angelOne.totpSecret);

// RFC 6238 time-based one-time password (SHA-1, 30 s, 6 digits) from a base32 secret
function base32(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of String(secret).replace(/[\s=-]/g, '').toUpperCase()) {
    const i = alphabet.indexOf(ch);
    if (i < 0) throw new Error('bad_totp_secret');
    bits += i.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret, nowMs = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(nowMs / 30000)));
  const h = crypto.createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const code = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(code % 1e6).padStart(6, '0');
}

const headers = (token) => ({
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'X-UserType': 'USER',
  'X-SourceID': 'WEB',
  'X-ClientLocalIP': '127.0.0.1',
  'X-ClientPublicIP': '127.0.0.1',
  'X-MACAddress': '00:00:00:00:00:00',
  'X-PrivateKey': env.angelOne.apiKey,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function post(path, body, token) {
  let res;
  try {
    res = await fetchImpl(`${ROOT}${path}`, { method: 'POST', headers: headers(token), body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  } catch {
    return { error: 'market_unavailable' };
  }
  if (res.status === 429) return { error: 'rate_limited' };
  let json = null;
  try { json = await res.json(); } catch { return { error: 'market_unavailable' }; }
  if (json && json.status === false) {
    const msg = String(json.message || '');
    if (/exceeding access rate|rate/i.test(msg)) return { error: 'rate_limited' };
    if (/token|session|AG8001|AB8050|Invalid/i.test(`${json.errorcode || ''} ${msg}`) && token) return { error: 'session_expired' };
    return { error: 'market_unavailable', detail: msg.slice(0, 200) };
  }
  if (!res.ok || !json) return { error: 'market_unavailable' };
  return { data: json.data };
}

async function login() {
  if (!configured()) return { error: 'market_not_configured' };
  if (session && Date.now() - session.at < SESSION_MS) return { token: session.token };
  if (!loginInFlight) {
    loginInFlight = (async () => {
      const r = await post(PATHS.login, { clientcode: env.angelOne.clientCode, password: env.angelOne.pin, totp: totp(env.angelOne.totpSecret) });
      if (r.error) return r.error === 'session_expired' ? { error: 'market_unavailable', detail: 'sign-in refused' } : r;
      if (!r.data?.jwtToken) return { error: 'market_unavailable', detail: 'sign-in refused' };
      session = { token: r.data.jwtToken, at: Date.now() };
      return { token: session.token };
    })().finally(() => { loginInFlight = null; });
  }
  return loginInFlight;
}

// A signed-in call; one fresh sign-in when the session has lapsed.
async function secure(path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const l = await login();
    if (l.error) return l;
    const r = await post(path, body, l.token);
    if (r.error === 'session_expired') { session = null; continue; }
    return r;
  }
  return { error: 'market_unavailable' };
}

// NSE (and BSE) cash-market shares from Angel One's public list, refreshed daily.
async function loadScrips() {
  if (scrips && Date.now() - scrips.at < SCRIP_MS) return scrips;
  let list;
  try {
    const res = await fetchImpl(SCRIP_URL, { signal: AbortSignal.timeout(60000) });
    list = await res.json();
  } catch {
    return scrips; // keep the old list if the refresh fails
  }
  const bySymbol = new Map();
  for (const x of list) {
    if ((x.exch_seg === 'NSE' || x.exch_seg === 'BSE') && typeof x.symbol === 'string' && x.symbol.endsWith('-EQ')) {
      bySymbol.set(`${x.exch_seg}:${x.name}`, { token: x.token, name: x.name, trading: x.symbol, exchange: x.exch_seg });
    }
  }
  scrips = { at: Date.now(), bySymbol };
  return scrips;
}

/** The Angel One instrument of a share symbol on NSE or BSE, or null. */
async function lookup(symbol, exchange = 'NSE') {
  const s = await loadScrips();
  if (!s) return null;
  return s.bySymbol.get(`${exchange}:${String(symbol).toUpperCase()}`) || null;
}

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** Live quotes for [{ symbol, exchange }]. Returns { quotes: { "NSE:RELIANCE": {...} }, unknown: [symbols] } or { error }. */
async function quotes(items) {
  if (!configured()) return { error: 'market_not_configured' };
  const out = {};
  const unknown = [];
  const want = []; // { key, token, exchange }
  for (const it of items) {
    const ex = it.exchange === 'BSE' ? 'BSE' : 'NSE';
    const key = `${ex}:${it.symbol}`;
    const ins = await lookup(it.symbol, ex);
    if (!ins) { unknown.push(it.symbol); continue; }
    const cached = quoteCache.get(`${ex}:${ins.token}`);
    if (cached && Date.now() - cached.at < QUOTE_MS) { out[key] = cached.row; continue; }
    want.push({ key, token: ins.token, exchange: ex, name: ins.name });
  }
  for (let i = 0; i < want.length; i += 50) { // 50 shares per request
    const chunk = want.slice(i, i + 50);
    const exchangeTokens = {};
    for (const w of chunk) (exchangeTokens[w.exchange] ||= []).push(w.token);
    const r = await secure(PATHS.quote, { mode: 'FULL', exchangeTokens });
    if (r.error) return r;
    const byToken = new Map((r.data?.fetched || []).map((f) => [`${f.exchange || ''}:${f.symbolToken}`, f]));
    for (const w of chunk) {
      const f = byToken.get(`${w.exchange}:${w.token}`) || (r.data?.fetched || []).find((x) => String(x.symbolToken) === String(w.token));
      if (!f) { unknown.push(w.key.split(':')[1]); continue; }
      const row = {
        ltp: num(f.ltp), open: num(f.open), high: num(f.high), low: num(f.low), prev_close: num(f.close),
        change: num(f.netChange), change_pct: num(f.percentChange), volume: num(f.tradeVolume),
        high_52w: num(f['52WeekHighPrice']), low_52w: num(f['52WeekLowPrice']),
        upper_circuit: num(f.upperCircuit), lower_circuit: num(f.lowerCircuit), avg_price: num(f.avgPrice),
        as_of: f.exchFeedTime || null,
      };
      quoteCache.set(`${w.exchange}:${w.token}`, { at: Date.now(), row });
      out[w.key] = row;
    }
  }
  return { quotes: out, unknown };
}

// "YYYY-MM-DD HH:mm" in Indian time, the way SmartAPI wants candle dates
function istString(d) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).reduce((a, x) => { a[x.type] = x.value; return a; }, {});
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/** Candles of one share, oldest first: [{ t (ISO), o, h, l, c, v }]. interval is one of INTERVALS; days = how far back (calendar days). */
async function candles(symbol, exchange, interval, days) {
  if (!INTERVALS.includes(interval)) return { error: 'bad_range' };
  const ins = await lookup(symbol, exchange === 'BSE' ? 'BSE' : 'NSE');
  if (!ins) return { error: 'unknown_symbol' };
  const now = new Date();
  const r = await secure(PATHS.candles, { exchange: ins.exchange, symboltoken: ins.token, interval, fromdate: istString(new Date(now.getTime() - days * 86400000)), todate: istString(now) });
  if (r.error) return r;
  const rows = (Array.isArray(r.data) ? r.data : []).map((x) => ({ t: x[0], o: num(x[1]), h: num(x[2]), l: num(x[3]), c: num(x[4]), v: num(x[5]) || 0 })).filter((x) => x.c != null);
  return { candles: rows, instrument: { symbol: ins.name, name: ins.name, exchange: ins.exchange } };
}

module.exports = { configured, totp, lookup, quotes, candles, istString, INTERVALS, _setFetch: (f) => { fetchImpl = f; }, _reset: () => { session = null; scrips = null; quoteCache.clear(); } };
