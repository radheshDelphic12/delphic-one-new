// Pure stock-trading maths (no database), so the service, the screens and the tests agree.
//
//   Method: weighted average cost, per share symbol.
//   buy   : cost added = quantity x price + charges; average cost = total cost / quantity held
//   sell  : cost of shares sold = quantity x average cost (average cost does not change on a sell)
//           realized profit     = quantity x price - charges - cost of shares sold
//   unrealized profit = market value - cost of shares still held        (market value = quantity x latest price)
//
// Trades are replayed in date order (same day: the order they were entered). Selling more than is held on that day is invalid.
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const EPS = 1e-9;

const dayOf = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
const byOrder = (a, b) => (dayOf(a.trade_date) < dayOf(b.trade_date) ? -1 : dayOf(a.trade_date) > dayOf(b.trade_date) ? 1 : new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id)));

/**
 * Args: trades - rows with { id, trade_date, side, symbol, quantity, price, charges, created_at } (any order, any symbols).
 * Returns: { holdings, realized, error } where holdings = per symbol still held, realized = one row per sell, and error is
 * { trade_id, symbol, held, wanted } for the first sell that is larger than the shares held at that time (else null).
 */
function replay(trades) {
  const book = new Map();
  const realized = [];
  let error = null;
  for (const t of [...trades].sort(byOrder)) {
    const qty = Number(t.quantity);
    const price = Number(t.price);
    const charges = Number(t.charges || 0);
    const pos = book.get(t.symbol) || { symbol: t.symbol, quantity: 0, cost: 0, bought_qty: 0, bought_value: 0, sold_qty: 0, sold_value: 0, charges: 0, realized: 0 };
    pos.charges += charges;
    if (t.side === 'buy') {
      pos.quantity += qty;
      pos.cost += qty * price + charges;
      pos.bought_qty += qty;
      pos.bought_value += qty * price;
    } else {
      if (qty > pos.quantity + EPS) {
        error = error || { trade_id: t.id, symbol: t.symbol, held: round4(pos.quantity), wanted: qty };
      } else {
        const avg = pos.quantity > 0 ? pos.cost / pos.quantity : 0;
        const costOfSold = qty * avg;
        const proceeds = qty * price - charges;
        const profit = proceeds - costOfSold;
        pos.quantity -= qty;
        pos.cost -= costOfSold;
        if (pos.quantity < EPS) { pos.quantity = 0; pos.cost = 0; }
        pos.sold_qty += qty;
        pos.sold_value += qty * price;
        pos.realized += profit;
        realized.push({ trade_id: t.id, trade_date: dayOf(t.trade_date), symbol: t.symbol, quantity: qty, price, charges: round2(charges), average_cost: round4(avg), cost_of_sold: round2(costOfSold), proceeds: round2(proceeds), profit: round2(profit), profit_pct: costOfSold > 0 ? round2((profit / costOfSold) * 100) : null });
      }
    }
    book.set(t.symbol, pos);
  }
  const holdings = [...book.values()]
    .filter((p) => p.quantity > EPS)
    .map((p) => ({ symbol: p.symbol, quantity: round4(p.quantity), average_cost: round4(p.cost / p.quantity), invested: round2(p.cost) }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const perSymbol = [...book.values()].map((p) => ({ symbol: p.symbol, realized: round2(p.realized), charges: round2(p.charges), bought_value: round2(p.bought_value), sold_value: round2(p.sold_value) }));
  return { holdings, realized, per_symbol: perSymbol, error };
}

/** Adds market value and unrealized profit to the holdings, from { SYMBOL: { price, as_of } }. A share with no price has none of the three. */
function valueHoldings(holdings, prices) {
  const rows = holdings.map((h) => {
    const p = prices[h.symbol];
    if (!p) return { ...h, price: null, price_as_of: null, market_value: null, unrealized: null, unrealized_pct: null };
    const mv = h.quantity * Number(p.price);
    const un = mv - h.invested;
    return { ...h, price: Number(p.price), price_as_of: p.as_of, market_value: round2(mv), unrealized: round2(un), unrealized_pct: h.invested > 0 ? round2((un / h.invested) * 100) : null };
  });
  const priced = rows.filter((r) => r.market_value !== null);
  return {
    rows,
    totals: {
      invested: round2(rows.reduce((a, r) => a + r.invested, 0)),
      invested_priced: round2(priced.reduce((a, r) => a + r.invested, 0)),
      market_value: round2(priced.reduce((a, r) => a + r.market_value, 0)),
      unrealized: round2(priced.reduce((a, r) => a + r.unrealized, 0)),
      unpriced: rows.length - priced.length,
    },
  };
}

module.exports = { round2, replay, valueHoldings, dayOf };
