# Gulati > Stock trading > Market (live prices, charts, signals)

Added 2026-12-30. Tab **Market** next to Holdings / Trades / Realized profit / Research on `/gulati/stocks`.

## What it does
- Live price and day change for every share held (from trades) and every share followed (watchlist, "Follow" box).
- Click a share: price chart (1 day, 5 days, 1 month, 6 months, 1 year) with 20/50/200-day averages, volume and RSI.
- Parameters: trend (averages, EMA), momentum (RSI, MACD), range (52-week high/low, support, resistance, Bollinger), risk (volatility, ATR, worst fall), returns (1w to 1y), volume.
- Buy / Hold / Sell signal with the reasons (points per rule) and a stop-loss and target (2 and 3 times the usual daily range). Buy at score +3 or more, Sell at -3 or less, Strong at 5. Rules are in `server/src/modules/gulati/stockAnalysis.calc.js`. It reads price and volume only and says it is not investment advice.
- "Update holdings prices" writes today's live price into each held share's Latest price (the Holdings tab).
- Company ratios (P/E, ROE, debt...) are on the Research tab (TradingView financials); the Market detail has a button that opens it for that share.

## Data source and setup (Angel One SmartAPI, read only)
Server environment (never in code), all four are needed:

| Variable | What |
|---|---|
| `ANGEL_API_KEY` | SmartAPI app "API key" (Angel One developer portal, My Apps) |
| `ANGEL_CLIENT_CODE` | Angel One client id, e.g. P12345 |
| `ANGEL_PIN` | the account's trading PIN |
| `ANGEL_TOTP_SECRET` | the secret text shown when TOTP is enabled (base32), not the 6-digit code |

Unset: the Market tab shows "Live market data is not connected yet"; everything else on the page works as before.
No order is ever placed; the code only reads quotes and candles.

## Notes
- Quotes are cached 5 s, daily candles 10 min (signals refresh every 10 min on the page; prices every 10 s while the market is open, 60 s otherwise).
- Market hours shown are Mon-Fri 09:15-15:30 IST; exchange holidays are not known (the quote time shows the last trade).
- NSE and BSE cash shares only (symbol as on the exchange, e.g. RELIANCE, TCS). Other exchanges' trades are skipped here.
- Watchlist table `gx_stock_watch` (migration 20261231910000, additive). Routes: `/api/v1/gulati/stocks/market`, `/market/recommendations`, `/market/:symbol?range=`, `/market/refresh-prices`, `/watch`.
- Tests: `server/tests/stock-analysis-calc.test.js` (maths), `server/tests/gulati-stock-market.test.js` (API with a fake Angel One). Not yet run against the real Angel One API (no credentials at the time).
