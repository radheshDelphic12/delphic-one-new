# Gulati: stock (share) trading module

Built 2026-12-21 on `super_admin_branch`, local, not pushed. Migration `20261231640000_gulati_stock_trading` (additive: `gx_stock_trades`, `gx_stock_prices`).

## What it does
Gulati > **Stock trading** (admin and finance roles, capability `stocks`). A trading book for shares:
- **Trades**: buy / sell with date, share symbol, exchange, quantity, price, charges (brokerage, STT, taxes), broker, contract-note reference. Edit and delete are allowed as long as the book stays valid (no sell larger than the shares held on that day, including later edits and deletes). Future dates are refused.
- **Holdings**: per share, quantity, **weighted average cost** (buy charges are part of the cost), invested.
- **Prices**: typed in per share (Update price); there is no market feed. Market value and unrealized profit use the latest price entered; a share without a price is shown as "No price yet" and left out of the market-value totals.
- **Realized profit**: one row per sell = quantity x sell price - sell charges - quantity x average cost at that time. Filter by sell date.
- **Totals**: invested, market value, unrealized, realized, total profit, charges paid.

Holdings and profit are never stored: they are replayed from the trades every time (`server/src/modules/gulati/stock.calc.js`), so an edit or a delete cannot leave them out of step.

## Research tab (2026-12-29)
Price chart, Buy / Sell technical rating and company ratios for any share, through TradingView's free embeds in frames (`client/src/components/gulati/StockResearch.jsx`). The embeds only carry **BSE at end-of-day** (no NSE, no live prices); a link opens the live NSE chart on tradingview.com. The rating is TradingView's automatic reading of price indicators, not advice. Live prices inside the portal (and filling "Latest price" by itself) need a broker or market-data API account: not built.

## Decisions to confirm with the owner
- Assumed "stock trading" = buying and selling **listed shares**. If it meant commodity / inventory stock, this module is the wrong one.
- Average-cost method (not FIFO). Tax-lot (FIFO / short vs long term capital gains) is not built.
- The module is a book of its own: it does **not** post to the deal ledger or the company P&L / month close. Say if realized profit and charges should flow into Gulati Finance.
- Managers and staff do not see it (admin and finance only).

## API (/api/v1/gulati)
`GET /stocks/summary?from&to`, `GET /stocks/holdings`, `GET|POST /stocks/trades`, `PATCH|DELETE /stocks/trades/:id`, `PUT /stocks/prices/:symbol`. Tests: `server/tests/gulati-stock-trading.test.js`.
