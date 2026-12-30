// Gulati > Stocks > Market: the numbers worked out from a share's daily candles, and the Buy / Hold / Sell signal built from them.
// Pure functions (no network, no database). A candle is { t, o, h, l, c, v }, oldest first. The signal is rule-based from price and
// volume only: it says what the indicators show, with the reasons, and is not investment advice.

const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const last = (a) => (a.length ? a[a.length - 1] : null);

function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

// Wilder's RSI
function rsi(closes, n = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) gain += d; else loss -= d; }
  gain /= n; loss /= n;
  const at = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  out[n] = at();
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = at();
  }
  return out;
}

function macd(closes, fast = 12, slow = 26, signal = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] != null && s[i] != null ? f[i] - s[i] : null));
  const firstIdx = line.findIndex((v) => v != null);
  const sig = new Array(closes.length).fill(null);
  if (firstIdx >= 0) { const e = ema(line.slice(firstIdx), signal); e.forEach((v, i) => { sig[firstIdx + i] = v; }); }
  const hist = line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null));
  return { line, signal: sig, hist };
}

function bollinger(closes, n = 20, mult = 2) {
  const mid = sma(closes, n);
  return mid.map((m, i) => {
    if (m == null) return { mid: null, upper: null, lower: null };
    const w = closes.slice(i - n + 1, i + 1);
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    return { mid: m, upper: m + mult * sd, lower: m - mult * sd };
  });
}

function atr(candles, n = 14) {
  if (candles.length <= n) return null;
  const tr = candles.map((c, i) => (i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c))));
  let a = tr.slice(1, n + 1).reduce((x, y) => x + y, 0) / n;
  for (let i = n + 1; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}

const ret = (closes, bars) => (closes.length > bars ? ((last(closes) / closes[closes.length - 1 - bars]) - 1) * 100 : null);

function volatility(closes) {
  if (closes.length < 21) return null;
  const r = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const tail = r.slice(-252);
  const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
  const sd = Math.sqrt(tail.reduce((a, b) => a + (b - mean) ** 2, 0) / (tail.length - 1));
  return sd * Math.sqrt(252) * 100;
}

function maxDrawdown(closes) {
  let peak = -Infinity;
  let worst = 0;
  for (const c of closes.slice(-252)) { peak = Math.max(peak, c); worst = Math.min(worst, (c / peak - 1) * 100); }
  return worst;
}

/** All the parameters of one share from its daily candles. Returns null when there are too few candles to say anything. */
function indicators(candles) {
  if (!candles || candles.length < 30) return null;
  const closes = candles.map((c) => c.c);
  const price = last(closes);
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const s200 = sma(closes, 200);
  const e12 = ema(closes, 12);
  const e26 = ema(closes, 26);
  const r = rsi(closes, 14);
  const m = macd(closes);
  const b = bollinger(closes);
  const year = candles.slice(-252);
  const hi52 = Math.max(...year.map((c) => c.h));
  const lo52 = Math.min(...year.map((c) => c.l));
  const a = atr(candles);
  const vols = candles.slice(-20).map((c) => c.v);
  const avgVol = vols.reduce((x, y) => x + y, 0) / vols.length;
  const recent = candles.slice(-20);
  const bb = last(b);
  const macdCross = (() => { // a MACD / signal crossing in the last 3 bars: +1 up, -1 down, 0 none
    const n = m.hist.length;
    for (let i = n - 1; i >= Math.max(1, n - 3); i--) {
      if (m.hist[i] != null && m.hist[i - 1] != null) { if (m.hist[i - 1] <= 0 && m.hist[i] > 0) return 1; if (m.hist[i - 1] >= 0 && m.hist[i] < 0) return -1; }
    }
    return 0;
  })();
  return {
    price: round(price),
    sma20: round(last(s20)), sma50: round(last(s50)), sma200: round(last(s200)),
    ema12: round(last(e12)), ema26: round(last(e26)),
    rsi14: round(last(r), 1),
    macd: round(last(m.line), 3), macd_signal: round(last(m.signal), 3), macd_hist: round(last(m.hist), 3), macd_cross: macdCross,
    bb_upper: round(bb.upper), bb_mid: round(bb.mid), bb_lower: round(bb.lower),
    bb_position: bb.upper != null && bb.upper !== bb.lower ? round(((price - bb.lower) / (bb.upper - bb.lower)) * 100, 0) : null,
    atr14: round(a), atr_pct: a ? round((a / price) * 100) : null,
    high_52w: round(hi52), low_52w: round(lo52),
    from_52w_high_pct: round((price / hi52 - 1) * 100),
    from_52w_low_pct: round((price / lo52 - 1) * 100),
    range_position_52w: hi52 !== lo52 ? round(((price - lo52) / (hi52 - lo52)) * 100, 0) : null,
    support_20d: round(Math.min(...recent.map((c) => c.l))),
    resistance_20d: round(Math.max(...recent.map((c) => c.h))),
    return_1w: round(ret(closes, 5)), return_1m: round(ret(closes, 21)), return_3m: round(ret(closes, 63)),
    return_6m: round(ret(closes, 126)), return_1y: round(ret(closes, 252)),
    volatility_annual: round(volatility(closes)),
    max_drawdown_1y: round(maxDrawdown(closes)),
    avg_volume_20d: Math.round(avgVol),
    volume_ratio: avgVol ? round(last(candles).v / avgVol) : null,
    candles_used: candles.length,
  };
}

/**
 * Buy / Hold / Sell from the indicators, with the reasons. Each rule adds or takes away points; the total decides.
 * `position` (optional) = { average_cost } when the company already holds the share, which only adds a note.
 */
function signal(ind, position = null) {
  if (!ind) return { action: 'none', label: 'Not enough data', score: 0, reasons: [], note: 'At least 30 daily candles are needed.' };
  const reasons = [];
  let score = 0;
  const add = (pts, text) => { score += pts; reasons.push({ points: pts, text }); };

  if (ind.sma50 != null) ind.price > ind.sma50 ? add(1, 'Price is above its 50-day average (uptrend)') : add(-1, 'Price is below its 50-day average (downtrend)');
  if (ind.sma20 != null && ind.sma50 != null) ind.sma20 > ind.sma50 ? add(1, 'The 20-day average is above the 50-day average') : add(-1, 'The 20-day average is below the 50-day average');
  if (ind.sma200 != null) ind.price > ind.sma200 ? add(1, 'Price is above its 200-day average (long-term uptrend)') : add(-1, 'Price is below its 200-day average (long-term downtrend)');
  if (ind.rsi14 != null) {
    if (ind.rsi14 < 30) add(2, `RSI is ${ind.rsi14}: oversold, a bounce is more likely`);
    else if (ind.rsi14 < 40) add(1, `RSI is ${ind.rsi14}: weak but not stretched`);
    else if (ind.rsi14 > 70) add(-2, `RSI is ${ind.rsi14}: overbought, a pull-back is more likely`);
    else if (ind.rsi14 > 60) add(-0.5, `RSI is ${ind.rsi14}: getting stretched`);
  }
  if (ind.macd_hist != null) ind.macd_hist > 0 ? add(1, 'MACD is above its signal line (momentum up)') : add(-1, 'MACD is below its signal line (momentum down)');
  if (ind.macd_cross === 1) add(1, 'MACD crossed up in the last 3 days');
  if (ind.macd_cross === -1) add(-1, 'MACD crossed down in the last 3 days');
  if (ind.bb_position != null) {
    if (ind.bb_position < 5) add(1, 'Price is at the lower Bollinger band (stretched down)');
    else if (ind.bb_position > 95) add(-1, 'Price is at the upper Bollinger band (stretched up)');
  }
  if (ind.volume_ratio != null && ind.volume_ratio > 1.8 && ind.return_1w != null) {
    ind.return_1w > 0 ? add(0.5, `Volume is ${ind.volume_ratio}x its average on a rising week`) : add(-0.5, `Volume is ${ind.volume_ratio}x its average on a falling week`);
  }

  let action = 'hold';
  if (score >= 3) action = 'buy';
  else if (score <= -3) action = 'sell';
  const strong = Math.abs(score) >= 5;
  const label = action === 'buy' ? (strong ? 'Strong buy' : 'Buy') : action === 'sell' ? (strong ? 'Strong sell' : 'Sell') : 'Hold';
  // levels (buy / sell only) from the share's own daily range: a stop 2 ATR below, a target 3 ATR above (buy), mirrored for a sell
  let levels = null;
  if (ind.atr14 != null && action !== 'hold') {
    levels = action === 'sell'
      ? { stop_loss: round(ind.price + 2 * ind.atr14), target: round(ind.price - 3 * ind.atr14) }
      : { stop_loss: round(ind.price - 2 * ind.atr14), target: round(ind.price + 3 * ind.atr14) };
  }
  let note = null;
  if (position && position.average_cost > 0) {
    const pl = (ind.price / position.average_cost - 1) * 100;
    note = `Held at an average cost of ₹${round(position.average_cost)}, now ${pl >= 0 ? 'up' : 'down'} ${Math.abs(round(pl))}%.`;
  }
  return { action, label, score: round(score, 1), strong, reasons, levels, note };
}

module.exports = { sma, ema, rsi, macd, bollinger, atr, indicators, signal, round };
