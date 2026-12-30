// Gulati > Stocks > Market: indicators and the Buy / Hold / Sell signal. Pure maths, no database.
const calc = require('../src/modules/gulati/stockAnalysis.calc');

const series = (fn, n = 260) => Array.from({ length: n }, (_, i) => { const c = fn(i); return { t: i, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 }; });

describe('stock analysis', () => {
  test('sma, ema and rsi on known numbers', () => {
    expect(calc.sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(calc.ema([1, 2, 3, 4, 5], 3)[2]).toBe(2);
    expect(calc.rsi(Array.from({ length: 30 }, (_, i) => 100 + i), 14).at(-1)).toBe(100);
    expect(calc.rsi(Array.from({ length: 30 }, (_, i) => 100 - i), 14).at(-1)).toBe(0);
    const flat = calc.rsi(Array.from({ length: 30 }, (_, i) => 100 + (i % 2)), 14).at(-1);
    expect(flat).toBeGreaterThan(40);
    expect(flat).toBeLessThan(60);
  });

  test('too few candles gives no indicators and no signal', () => {
    expect(calc.indicators(series((i) => 100 + i, 20))).toBeNull();
    expect(calc.signal(null).action).toBe('none');
  });

  test('a climb, a pull-back in an uptrend and a fall read as hold, buy and sell, with reasons and levels', () => {
    const up = calc.indicators(series((i) => 100 + i * 0.5));
    expect(up.price).toBe(229.5);
    expect(up.sma20).toBeGreaterThan(up.sma50);
    expect(up.sma50).toBeGreaterThan(up.sma200);
    expect(up.from_52w_high_pct).toBeCloseTo(-0.99, 2); // the day's high is 1% above the close
    expect(up.return_1y).toBeGreaterThan(0);
    // a climb that never pauses is overbought (RSI 100), so it is a hold, not a buy
    expect(calc.signal(up).reasons.some((r) => /overbought/.test(r.text))).toBe(true);
    expect(calc.signal(up).action).toBe('hold');

    // an uptrend with a week-long pull-back is the buy
    const dip = calc.indicators(series((i) => (i < 253 ? 100 + i * 0.5 : 100 + 252 * 0.5 - (i - 252) * 1.0)));
    const buy = calc.signal(dip, { average_cost: 200 });
    expect(buy.action).toBe('buy');
    expect(buy.reasons.length).toBeGreaterThan(3);
    expect(buy.levels.stop_loss).toBeLessThan(dip.price);
    expect(buy.levels.target).toBeGreaterThan(dip.price);
    expect(buy.note).toMatch(/Held at an average cost of .200/);

    const down = calc.indicators(series((i) => 300 - i * 0.5 + (i % 5 === 0 ? 1.5 : 0)));
    const sell = calc.signal(down);
    expect(sell.score).toBeLessThan(buy.score);
    expect(sell.action).toBe('sell');
    expect(sell.levels.target).toBeLessThan(down.price);
    expect(sell.levels.stop_loss).toBeGreaterThan(down.price);

    // a hold carries no stop or target
    expect(calc.signal(up).levels).toBeNull();
  });

  test('a crash is flagged oversold and below its averages', () => {
    const crash = calc.indicators(series((i) => (i < 240 ? 200 : 200 - (i - 239) * 8)));
    expect(crash.rsi14).toBeLessThan(30);
    const s = calc.signal(crash);
    expect(s.reasons.some((r) => /oversold/.test(r.text))).toBe(true);
    expect(s.reasons.some((r) => /below its 50-day/.test(r.text))).toBe(true);
  });
});
