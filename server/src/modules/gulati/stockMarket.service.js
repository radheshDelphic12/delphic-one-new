const { z } = require('zod');
const prisma = require('../../config/db');
const { writeAudit } = require('./audit');
const angel = require('./angelOne.service');
const analysis = require('./stockAnalysis.calc');
const stocks = require('./stock.service');

// Gulati > Stocks > Market: shares followed + shares held, with live prices, charts, parameters and a Buy / Hold / Sell signal.
// Market data comes from Angel One (angelOne.service); the signal is rule-based from price and volume (stockAnalysis.calc).

const EXCHANGES = ['NSE', 'BSE'];
const symbol = z.string().trim().min(1).max(30).transform((s) => s.toUpperCase().replace(/\s+/g, ''));
const addWatchSchema = z.object({ symbol, exchange: z.enum(EXCHANGES).default('NSE'), name: z.string().trim().max(120).optional() });
const rangeSchema = z.object({ range: z.enum(['1d', '5d', '1m', '6m', '1y']).default('6m') });

// range -> the candle size and how far back to ask; `keep` trims to the last N trading days / bars
const RANGES = {
  '1d': { interval: 'FIVE_MINUTE', days: 6, lastDay: true },
  '5d': { interval: 'FIFTEEN_MINUTE', days: 9, lastDays: 5 },
  '1m': { interval: 'ONE_DAY', days: 32 },
  '6m': { interval: 'ONE_DAY', days: 186 },
  '1y': { interval: 'ONE_DAY', days: 372 },
};
const DAILY_DAYS = 420; // enough bars for the 200-day average and the 52-week range
const DAILY_TTL = 10 * 60 * 1000;
const dailyCache = new Map(); // "NSE:RELIANCE" -> { at, candles }

// Indian market hours, Monday to Friday 09:15-15:30 (exchange holidays are not known here; the quote's own time shows the last trade)
function marketOpen(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now).reduce((a, x) => { a[x.type] = x.value; return a; }, {});
  const mins = Number(p.hour) * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function status() {
  const configured = angel.configured();
  return { configured, market_open: marketOpen(), source: 'Angel One SmartAPI', delay: configured ? 'live' : null };
}

async function watchlist(orgId) {
  return prisma.gxStockWatch.findMany({ where: { org_id: orgId }, orderBy: { symbol: 'asc' } });
}

async function addWatch(orgId, actorId, input) {
  if (angel.configured()) {
    const ins = await angel.lookup(input.symbol, input.exchange);
    if (!ins) return { error: 'not_listed' };
    input.name = input.name || ins.name;
  }
  const row = await prisma.gxStockWatch.upsert({
    where: { org_id_symbol: { org_id: orgId, symbol: input.symbol } },
    create: { org_id: orgId, symbol: input.symbol, exchange: input.exchange, name: input.name || null, created_by: actorId },
    update: { exchange: input.exchange, ...(input.name ? { name: input.name } : {}) },
  });
  await writeAudit(null, { orgId, actorId, entity: 'stock_watch', entityId: row.id, action: 'create', after: { symbol: row.symbol, exchange: row.exchange } });
  return { watch: row };
}

async function removeWatch(orgId, actorId, sym) {
  const row = await prisma.gxStockWatch.findFirst({ where: { org_id: orgId, symbol: String(sym).toUpperCase() } });
  if (!row) return { error: 'not_found' };
  await prisma.gxStockWatch.delete({ where: { id: row.id } });
  await writeAudit(null, { orgId, actorId, entity: 'stock_watch', entityId: row.id, action: 'delete', before: { symbol: row.symbol } });
  return { removed: true };
}

// Every share to show: the ones held (with quantity and average cost) and the ones followed.
async function instruments(orgId) {
  const [held, watch, trades] = await Promise.all([
    stocks.holdings(orgId),
    watchlist(orgId),
    prisma.gxStockTrade.findMany({ where: { org_id: orgId, deleted_at: null }, select: { symbol: true, exchange: true, name: true }, distinct: ['symbol'] }),
  ]);
  const exchangeOf = new Map(trades.map((t) => [t.symbol, t.exchange]));
  const map = new Map();
  for (const h of held.holdings) map.set(h.symbol, { symbol: h.symbol, name: h.name, exchange: exchangeOf.get(h.symbol) || 'NSE', held: true, quantity: h.quantity, average_cost: h.average_cost, invested: h.invested ?? null });
  for (const w of watch) {
    if (map.has(w.symbol)) map.get(w.symbol).watched = true;
    else map.set(w.symbol, { symbol: w.symbol, name: w.name, exchange: w.exchange, held: false, watched: true });
  }
  // Angel One carries NSE and BSE only
  return [...map.values()].filter((i) => EXCHANGES.includes(i.exchange));
}

async function dailyCandles(sym, exchange) {
  const key = `${exchange}:${sym}`;
  const hit = dailyCache.get(key);
  if (hit && Date.now() - hit.at < DAILY_TTL) return { candles: hit.candles };
  const r = await angel.candles(sym, exchange, 'ONE_DAY', DAILY_DAYS);
  if (r.error) return r;
  dailyCache.set(key, { at: Date.now(), candles: r.candles });
  return { candles: r.candles };
}

const quoteKey = (i) => `${i.exchange}:${i.symbol}`;

// The Market table: one row per share with live price and day change, plus the signal when its candles are already cached.
async function market(orgId) {
  const items = await instruments(orgId);
  if (!angel.configured()) return { status: status(), rows: items.map((i) => ({ ...i, quote: null, signal: null })) };
  const q = await angel.quotes(items);
  if (q.error) return { error: q.error };
  const rows = items.map((i) => {
    const quote = q.quotes[quoteKey(i)] || null;
    const cached = dailyCache.get(quoteKey(i));
    const ind = cached ? analysis.indicators(cached.candles) : null;
    const sig = ind ? analysis.signal(ind, i.held ? { average_cost: i.average_cost } : null) : null;
    const pl = i.held && quote?.ltp != null && i.average_cost > 0 ? Math.round((quote.ltp / i.average_cost - 1) * 10000) / 100 : null;
    return { ...i, quote, signal: sig ? { action: sig.action, label: sig.label, score: sig.score } : null, profit_pct: pl };
  });
  return { status: status(), rows, unknown: q.unknown };
}

// Buy / Hold / Sell for every share (daily candles, cached 10 minutes), strongest first.
async function recommendations(orgId) {
  if (!angel.configured()) return { status: status(), rows: [] };
  const items = await instruments(orgId);
  const q = await angel.quotes(items);
  if (q.error) return { error: q.error };
  const rows = [];
  for (const i of items) {
    const quote = q.quotes[quoteKey(i)] || null;
    const d = await dailyCandles(i.symbol, i.exchange);
    if (d.error === 'rate_limited' || d.error === 'market_not_configured') return { error: d.error };
    const ind = d.candles ? analysis.indicators(d.candles) : null;
    const sig = analysis.signal(ind, i.held ? { average_cost: i.average_cost } : null);
    rows.push({ symbol: i.symbol, name: i.name, exchange: i.exchange, held: i.held, quantity: i.quantity || null, average_cost: i.average_cost || null, price: quote?.ltp ?? ind?.price ?? null, change_pct: quote?.change_pct ?? null, signal: sig, indicators: ind ? { rsi14: ind.rsi14, sma50: ind.sma50, sma200: ind.sma200, return_1m: ind.return_1m, from_52w_high_pct: ind.from_52w_high_pct } : null });
    await new Promise((r) => setTimeout(r, 350)); // stay under the candle rate limit
  }
  const order = { buy: 0, sell: 1, hold: 2, none: 3 };
  rows.sort((a, b) => order[a.signal.action] - order[b.signal.action] || Math.abs(b.signal.score) - Math.abs(a.signal.score));
  return { status: status(), rows, generated_at: new Date().toISOString() };
}

// One share: chart candles for the range, every parameter, the signal and the position.
async function detail(orgId, sym, query) {
  if (!angel.configured()) return { error: 'market_not_configured' };
  const items = await instruments(orgId);
  const found = items.find((i) => i.symbol === sym);
  const exchange = found?.exchange || 'NSE';
  const cfg = RANGES[query.range];
  const [chart, daily, q] = await Promise.all([angel.candles(sym, exchange, cfg.interval, cfg.days), dailyCandles(sym, exchange), angel.quotes([{ symbol: sym, exchange }])]);
  for (const r of [chart, daily, q]) if (r.error) return { error: r.error === 'unknown_symbol' ? 'not_listed' : r.error };
  let candles = chart.candles;
  if (cfg.lastDay || cfg.lastDays) {
    const days = [...new Set(candles.map((c) => c.t.slice(0, 10)))];
    const keep = new Set(days.slice(-(cfg.lastDay ? 1 : cfg.lastDays)));
    candles = candles.filter((c) => keep.has(c.t.slice(0, 10)));
  }
  const ind = analysis.indicators(daily.candles);
  const position = found?.held ? { quantity: found.quantity, average_cost: found.average_cost } : null;
  const sig = analysis.signal(ind, position);
  const quote = q.quotes[`${exchange}:${sym}`] || null;
  let positionView = null;
  if (position && quote?.ltp != null) {
    const value = position.quantity * quote.ltp;
    positionView = { ...position, market_value: Math.round(value * 100) / 100, profit: Math.round((quote.ltp - position.average_cost) * position.quantity * 100) / 100, profit_pct: position.average_cost > 0 ? Math.round((quote.ltp / position.average_cost - 1) * 10000) / 100 : null };
  }
  // the lines drawn on the daily charts (computed over the full daily history, then cut to the visible bars)
  const closes = daily.candles.map((c) => c.c);
  const sma = (n) => analysis.sma(closes, n);
  const overlay = { sma20: sma(20), sma50: sma(50), sma200: sma(200), rsi: analysis.rsi(closes, 14) };
  const dayKey = new Map(daily.candles.map((c, i) => [c.t.slice(0, 10), i]));
  const series = candles.map((c) => {
    const i = cfg.interval === 'ONE_DAY' ? dayKey.get(c.t.slice(0, 10)) : undefined;
    return { ...c, sma20: i != null ? analysis.round(overlay.sma20[i]) : null, sma50: i != null ? analysis.round(overlay.sma50[i]) : null, sma200: i != null ? analysis.round(overlay.sma200[i]) : null, rsi: i != null ? analysis.round(overlay.rsi[i], 1) : null };
  });
  return { symbol: sym, name: chart.instrument?.name || found?.name || sym, exchange, range: query.range, interval: cfg.interval, quote, candles: series, indicators: ind, signal: sig, position: positionView, status: status() };
}

// Writes each held share's live price into the typed-in "latest price" the Holdings tab values the portfolio with.
async function refreshPrices(orgId, actorId) {
  if (!angel.configured()) return { error: 'market_not_configured' };
  const held = (await instruments(orgId)).filter((i) => i.held);
  if (!held.length) return { updated: [] };
  const q = await angel.quotes(held);
  if (q.error) return { error: q.error };
  const today = new Date().toISOString().slice(0, 10);
  const updated = [];
  for (const i of held) {
    const ltp = q.quotes[quoteKey(i)]?.ltp;
    if (ltp > 0) { await stocks.setPrice(orgId, actorId, i.symbol, { price: ltp, as_of: today }); updated.push({ symbol: i.symbol, price: ltp }); }
  }
  return { updated };
}

module.exports = { addWatchSchema, rangeSchema, status, watchlist, addWatch, removeWatch, market, recommendations, detail, refreshPrices, marketOpen };
