const { z } = require('zod');
const prisma = require('../../config/db');
const { writeAudit } = require('./audit');
const calc = require('./stock.calc');

const SIDES = ['buy', 'sell'];
const EXCHANGES = ['NSE', 'BSE', 'NYSE', 'NASDAQ', 'Other'];

const text = (max) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const symbol = z.string().trim().min(1).max(30).transform((s) => s.toUpperCase().replace(/\s+/g, ''));
const money = (max = 1e13) => z.preprocess((v) => (v === '' || v === null || v === undefined ? 0 : v), z.coerce.number().min(0).max(max));

const tradeFields = {
  trade_date: dateStr,
  side: z.enum(SIDES),
  symbol,
  name: text(120),
  exchange: z.enum(EXCHANGES),
  quantity: z.coerce.number().positive().max(1e12),
  price: z.coerce.number().positive().max(1e9),
  charges: money(),
  broker: text(120),
  reference: text(120),
  notes: text(1000),
};
const createTradeSchema = z.object({ ...tradeFields, exchange: tradeFields.exchange.default('NSE'), charges: tradeFields.charges.default(0) });
const updateTradeSchema = z.object(tradeFields).partial();
const listQuerySchema = z.object({ symbol: z.string().trim().max(30).optional(), side: z.enum(SIDES).optional(), from: dateStr.optional(), to: dateStr.optional() });
const rangeSchema = z.object({ from: dateStr.optional(), to: dateStr.optional() });
const priceSchema = z.object({ price: z.coerce.number().positive().max(1e9), as_of: dateStr.optional() });

const toDate = (s) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const todayStr = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined ? null : Number(v));

const tradeOut = (t) => ({
  id: t.id, trade_date: calc.dayOf(t.trade_date), side: t.side, symbol: t.symbol, name: t.name, exchange: t.exchange,
  quantity: num(t.quantity), price: num(t.price), charges: num(t.charges), amount: calc.round2(num(t.quantity) * num(t.price)), broker: t.broker, reference: t.reference, notes: t.notes,
});
const snap = (t) => ({ trade_date: calc.dayOf(t.trade_date), side: t.side, symbol: t.symbol, quantity: num(t.quantity), price: num(t.price), charges: num(t.charges) });

const liveTrades = (orgId, where = {}) => prisma.gxStockTrade.findMany({ where: { org_id: orgId, deleted_at: null, ...where }, orderBy: [{ trade_date: 'asc' }, { created_at: 'asc' }] });

async function pricesFor(orgId) {
  const rows = await prisma.gxStockPrice.findMany({ where: { org_id: orgId } });
  return Object.fromEntries(rows.map((r) => [r.symbol, { price: num(r.price), as_of: calc.dayOf(r.as_of) }]));
}

// The share count on hand must never go below zero on any day, whatever is added, edited or removed.
const oversold = (trades) => {
  const { error } = calc.replay(trades);
  return error ? { error: 'oversold', message: `Not enough ${error.symbol} to sell: ${error.held} held at that point, ${error.wanted} to sell` } : null;
};

async function list(orgId, q) {
  const rows = await liveTrades(orgId, {
    ...(q.symbol ? { symbol: q.symbol.toUpperCase().replace(/\s+/g, '') } : {}),
    ...(q.side ? { side: q.side } : {}),
    ...(q.from || q.to ? { trade_date: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {}),
  });
  const data = rows.map(tradeOut).reverse();
  const symbols = [...new Set((await liveTrades(orgId)).map((t) => t.symbol))].sort();
  return { data, symbols };
}

async function create(orgId, actorId, input) {
  if (input.trade_date > todayStr()) return { error: 'future_date' };
  const all = await liveTrades(orgId, { symbol: input.symbol });
  const draft = { id: 'new', trade_date: toDate(input.trade_date), side: input.side, symbol: input.symbol, quantity: input.quantity, price: input.price, charges: input.charges, created_at: new Date() };
  const bad = oversold([...all, draft]);
  if (bad) return bad;
  const row = await prisma.gxStockTrade.create({ data: { ...input, trade_date: toDate(input.trade_date), org_id: orgId, created_by: actorId } });
  await writeAudit(null, { orgId, actorId, entity: 'stock_trade', entityId: row.id, action: 'create', after: snap(row) });
  return { trade: tradeOut(row) };
}

async function update(orgId, actorId, id, input) {
  const before = await prisma.gxStockTrade.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  if (input.trade_date && input.trade_date > todayStr()) return { error: 'future_date' };
  const merged = { ...before, ...input, trade_date: input.trade_date ? toDate(input.trade_date) : before.trade_date };
  const symbols = [...new Set([before.symbol, merged.symbol])];
  const others = (await liveTrades(orgId, { symbol: { in: symbols } })).filter((t) => t.id !== id);
  const bad = oversold([...others, merged]);
  if (bad) return bad;
  const row = await prisma.gxStockTrade.update({ where: { id }, data: { ...input, ...(input.trade_date ? { trade_date: toDate(input.trade_date) } : {}) } });
  await writeAudit(null, { orgId, actorId, entity: 'stock_trade', entityId: id, action: 'update', before: snap(before), after: snap(row) });
  return { trade: tradeOut(row) };
}

async function remove(orgId, actorId, id) {
  const before = await prisma.gxStockTrade.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  const others = (await liveTrades(orgId, { symbol: before.symbol })).filter((t) => t.id !== id);
  const bad = oversold(others);
  if (bad) return { error: 'oversold_if_removed', message: `${bad.message}. Remove or change the later sells first` };
  await prisma.gxStockTrade.update({ where: { id }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'stock_trade', entityId: id, action: 'delete', before: snap(before) });
  return { ok: true };
}

async function holdings(orgId) {
  const [trades, prices] = await Promise.all([liveTrades(orgId), pricesFor(orgId)]);
  const { holdings: held } = calc.replay(trades);
  const names = new Map(trades.filter((t) => t.name).map((t) => [t.symbol, t.name]));
  const valued = calc.valueHoldings(held, prices);
  return { holdings: valued.rows.map((r) => ({ ...r, name: names.get(r.symbol) || null })), totals: valued.totals };
}

// Realized profit in a date range (by the date of the sell) plus the current holdings position.
async function summary(orgId, range) {
  const [trades, prices] = await Promise.all([liveTrades(orgId), pricesFor(orgId)]);
  const { holdings: held, realized, per_symbol: perSymbol } = calc.replay(trades);
  const inRange = realized.filter((r) => (!range.from || r.trade_date >= range.from) && (!range.to || r.trade_date <= range.to));
  const valued = calc.valueHoldings(held, prices);
  const tradesInRange = trades.filter((t) => { const d = calc.dayOf(t.trade_date); return (!range.from || d >= range.from) && (!range.to || d <= range.to); });
  return {
    from: range.from || null,
    to: range.to || null,
    realized_profit: calc.round2(inRange.reduce((a, r) => a + r.profit, 0)),
    realized_trades: inRange.length,
    winning: inRange.filter((r) => r.profit > 0).length,
    losing: inRange.filter((r) => r.profit < 0).length,
    charges: calc.round2(tradesInRange.reduce((a, t) => a + num(t.charges), 0)),
    bought_value: calc.round2(tradesInRange.filter((t) => t.side === 'buy').reduce((a, t) => a + num(t.quantity) * num(t.price), 0)),
    sold_value: calc.round2(tradesInRange.filter((t) => t.side === 'sell').reduce((a, t) => a + num(t.quantity) * num(t.price), 0)),
    ...valued.totals,
    holdings_count: held.length,
    total_pnl: calc.round2(inRange.reduce((a, r) => a + r.profit, 0) + valued.totals.unrealized),
    realized: inRange.reverse(),
    by_symbol: perSymbol.filter((s) => s.realized !== 0 || held.some((h) => h.symbol === s.symbol)).sort((a, b) => a.symbol.localeCompare(b.symbol)),
  };
}

async function setPrice(orgId, actorId, sym, input) {
  const symbolKey = sym.toUpperCase().replace(/\s+/g, '');
  const known = await prisma.gxStockTrade.count({ where: { org_id: orgId, symbol: symbolKey, deleted_at: null } });
  if (!known) return { error: 'unknown_symbol' };
  const asOf = input.as_of || todayStr();
  if (asOf > todayStr()) return { error: 'future_date' };
  const row = await prisma.gxStockPrice.upsert({
    where: { org_id_symbol: { org_id: orgId, symbol: symbolKey } },
    create: { org_id: orgId, symbol: symbolKey, price: input.price, as_of: toDate(asOf), updated_by: actorId },
    update: { price: input.price, as_of: toDate(asOf), updated_by: actorId },
  });
  await writeAudit(null, { orgId, actorId, entity: 'stock_price', entityId: row.id, action: 'update', after: { symbol: symbolKey, price: input.price, as_of: asOf } });
  return { price: { symbol: row.symbol, price: num(row.price), as_of: calc.dayOf(row.as_of) } };
}

module.exports = { SIDES, EXCHANGES, createTradeSchema, updateTradeSchema, listQuerySchema, rangeSchema, priceSchema, list, create, update, remove, holdings, summary, setPrice };
