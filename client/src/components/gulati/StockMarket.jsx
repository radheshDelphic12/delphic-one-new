import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from 'recharts';
import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { gulatiApi, gulatiError } from '../../lib/gulati/api.js';
import { confirmAction } from '../../lib/confirmAction.js';

// Gulati > Stock trading > Market: live prices (Angel One), the shares held and followed, a price chart with volume and RSI, every
// parameter, and a Buy / Hold / Sell signal worked out from price and volume with its reasons. The signal is an indicator reading,
// not investment advice, and the page says so.

const rupee = (v, d = 2) => (v == null ? '—' : `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const n2 = (v, d = 2) => (v == null ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: d }));
const pct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%`);
const tone = (v) => (v == null ? 'text-tertiary-600' : v < 0 ? 'text-red-600' : v > 0 ? 'text-green-700' : 'text-tertiary-600');
const SIGNAL_STYLE = {
  buy: 'bg-green-50 text-green-800 ring-green-200',
  sell: 'bg-red-50 text-red-700 ring-red-200',
  hold: 'bg-amber-50 text-amber-800 ring-amber-200',
  none: 'bg-tertiary-50 text-tertiary-600 ring-tertiary-200',
};
const RANGES = [['1d', '1 day'], ['5d', '5 days'], ['1m', '1 month'], ['6m', '6 months'], ['1y', '1 year']];
const input = 'rounded-xl border border-tertiary-200 px-3 py-2 text-sm';

function SignalBadge({ signal }) {
  if (!signal) return <span className="text-xs text-tertiary-400">—</span>;
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${SIGNAL_STYLE[signal.action] || SIGNAL_STYLE.none}`}>{signal.label}</span>;
}

function useInterval(fn, ms, on = true) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

// What each parameter means, in plain words (shown as a tooltip)
const PARAMS = [
  ['Trend', [
    ['20-day average', 'sma20', rupee, 'Average closing price of the last 20 days'],
    ['50-day average', 'sma50', rupee, 'Price above it = medium-term uptrend'],
    ['200-day average', 'sma200', rupee, 'Price above it = long-term uptrend'],
    ['12-day EMA', 'ema12', rupee, 'Faster average that reacts sooner to price'],
    ['26-day EMA', 'ema26', rupee, 'Slower average of the same kind'],
  ]],
  ['Momentum', [
    ['RSI (14)', 'rsi14', (v) => n2(v, 1), 'Below 30 = oversold, above 70 = overbought'],
    ['MACD', 'macd', (v) => n2(v, 3), 'Fast EMA minus slow EMA'],
    ['MACD signal', 'macd_signal', (v) => n2(v, 3), 'Smoothed MACD; MACD above it = momentum up'],
    ['MACD histogram', 'macd_hist', (v) => n2(v, 3), 'MACD minus its signal line'],
  ]],
  ['Range and levels', [
    ['52-week high', 'high_52w', rupee, 'Highest price in the last year'],
    ['52-week low', 'low_52w', rupee, 'Lowest price in the last year'],
    ['From 52-week high', 'from_52w_high_pct', pct, 'How far below the yearly high'],
    ['From 52-week low', 'from_52w_low_pct', pct, 'How far above the yearly low'],
    ['Position in 52-week range', 'range_position_52w', (v) => (v == null ? '—' : `${v}%`), '0% = at the low, 100% = at the high'],
    ['Support (20 days)', 'support_20d', rupee, 'Lowest price of the last 20 days'],
    ['Resistance (20 days)', 'resistance_20d', rupee, 'Highest price of the last 20 days'],
    ['Bollinger upper', 'bb_upper', rupee, 'Upper band: price stretched upward'],
    ['Bollinger lower', 'bb_lower', rupee, 'Lower band: price stretched downward'],
  ]],
  ['Risk', [
    ['Volatility (yearly)', 'volatility_annual', (v) => (v == null ? '—' : `${n2(v, 1)}%`), 'How much the price swings, annualised'],
    ['Average daily range (ATR 14)', 'atr14', rupee, 'Typical day-to-day price move'],
    ['ATR as % of price', 'atr_pct', (v) => (v == null ? '—' : `${n2(v)}%`), 'Daily range relative to the price'],
    ['Worst fall in a year', 'max_drawdown_1y', pct, 'Largest peak-to-trough fall in the last year'],
  ]],
  ['Returns', [
    ['1 week', 'return_1w', pct], ['1 month', 'return_1m', pct], ['3 months', 'return_3m', pct], ['6 months', 'return_6m', pct], ['1 year', 'return_1y', pct],
  ]],
  ['Volume', [
    ['Average volume (20 days)', 'avg_volume_20d', (v) => n2(v, 0), 'Shares traded per day, on average'],
    ['Today vs average', 'volume_ratio', (v) => (v == null ? '—' : `${n2(v)}x`), 'Above 1.8x = unusually busy'],
  ]],
];

function Chart({ data, intraday }) {
  const label = (t) => (intraday ? String(t).slice(11, 16) : new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }));
  const lo = Math.min(...data.map((d) => d.l ?? d.c));
  const hi = Math.max(...data.map((d) => d.h ?? d.c));
  const pad = (hi - lo) * 0.05 || 1;
  const up = data.length > 1 && data[data.length - 1].c >= data[0].c;
  return (
    <div className="space-y-1">
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs><linearGradient id="px" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={up ? '#16a34a' : '#dc2626'} stopOpacity={0.25} /><stop offset="100%" stopColor={up ? '#16a34a' : '#dc2626'} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
            <XAxis dataKey="t" tickFormatter={label} tick={{ fontSize: 11 }} minTickGap={40} />
            <YAxis domain={[lo - pad, hi + pad]} tickFormatter={(v) => Number(v).toFixed(0)} tick={{ fontSize: 11 }} width={52} orientation="right" />
            <Tooltip labelFormatter={(t) => (intraday ? String(t).replace('T', ' ').slice(0, 16) : new Date(t).toLocaleDateString('en-IN'))} formatter={(v, name) => [rupee(v), name]} />
            <Area type="monotone" dataKey="c" name="Price" stroke={up ? '#16a34a' : '#dc2626'} strokeWidth={2} fill="url(#px)" dot={false} isAnimationActive={false} />
            {!intraday && <Line type="monotone" dataKey="sma20" name="20-day avg" stroke="#2563eb" strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />}
            {!intraday && <Line type="monotone" dataKey="sma50" name="50-day avg" stroke="#f59e0b" strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />}
            {!intraday && <Line type="monotone" dataKey="sma200" name="200-day avg" stroke="#7c3aed" strokeWidth={1.2} dot={false} connectNulls isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="h-20">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
            <XAxis dataKey="t" hide />
            <YAxis tick={{ fontSize: 10 }} width={52} orientation="right" tickFormatter={(v) => (v >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : v)} />
            <Tooltip labelFormatter={() => 'Volume'} formatter={(v) => [n2(v, 0), 'Shares traded']} />
            <Bar dataKey="v" fill="#94a3b8" isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {!intraday && (
        <div className="h-24">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
              <XAxis dataKey="t" hide />
              <YAxis domain={[0, 100]} ticks={[30, 70]} tick={{ fontSize: 10 }} width={52} orientation="right" />
              <ReferenceLine y={70} stroke="#dc2626" strokeDasharray="3 3" />
              <ReferenceLine y={30} stroke="#16a34a" strokeDasharray="3 3" />
              <Tooltip labelFormatter={() => 'RSI (14)'} formatter={(v) => [v, 'RSI']} />
              <Line type="monotone" dataKey="rsi" stroke="#0f766e" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function Detail({ symbol, onClose, onResearch, marketOpen }) {
  const { pushError } = useAlerts();
  const [range, setRange] = useState('6m');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (quiet) => {
    if (!quiet) setLoading(true);
    try { setData(await gulatiApi.stockDetail(symbol, range)); } catch (e) { pushError(gulatiError(e, 'Could not load this share'), 'Load failed'); } finally { setLoading(false); }
  }, [symbol, range, pushError]);
  useEffect(() => { setData(null); load(false); }, [load]);
  useInterval(() => load(true), 30000, marketOpen);

  const sig = data?.signal;
  const q = data?.quote;
  return (
    <section className="space-y-4 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="stock-detail">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-lg font-semibold text-tertiary-900">{data?.name || symbol} <span className="text-sm font-normal text-tertiary-500">{data?.exchange}:{symbol}</span></h3>
          {q && <p className="mt-0.5 text-sm"><span className="text-2xl font-semibold tabular-nums text-tertiary-900">{rupee(q.ltp)}</span> <span className={`tabular-nums ${tone(q.change)}`}>{n2(q.change)} ({pct(q.change_pct)})</span> <span className="ml-2 text-xs text-tertiary-500">O {n2(q.open)} · H {n2(q.high)} · L {n2(q.low)} · prev {n2(q.prev_close)}</span></p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-xl border border-tertiary-200 text-xs" role="group" aria-label="Chart range">
            {RANGES.map(([k, l]) => <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)} className={`px-3 py-1.5 ${range === k ? 'bg-primary-600 font-semibold text-white' : 'bg-white text-tertiary-600 hover:bg-primary-50'}`}>{l}</button>)}
          </div>
          <button type="button" className="btn-secondary text-xs" onClick={() => onResearch(symbol)}>Company ratios (P/E, ROE...)</button>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
      </div>

      {loading && !data ? <div className="py-16 text-center text-sm text-tertiary-500">Loading chart...</div> : !data ? null : (
        <>
          {data.candles.length ? <Chart data={data.candles} intraday={data.interval !== 'ONE_DAY'} /> : <p className="py-10 text-center text-sm text-tertiary-500">No candles for this range (the market may be closed).</p>}
          {sig && (
            <div className="rounded-xl border border-tertiary-100 bg-canvas-muted p-3" data-testid="stock-signal">
              <div className="flex flex-wrap items-center gap-3">
                <SignalBadge signal={sig} />
                <span className="text-sm text-tertiary-700">Score <strong className="tabular-nums">{sig.score}</strong> (Buy at +3 or more, Sell at -3 or less)</span>
                {sig.levels && <span className="text-sm text-tertiary-700">Stop-loss <strong className="tabular-nums">{rupee(sig.levels.stop_loss)}</strong> · Target <strong className="tabular-nums">{rupee(sig.levels.target)}</strong></span>}
              </div>
              {sig.note && <p className="mt-2 text-sm text-tertiary-700">{sig.note}</p>}
              <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {sig.reasons.map((r, i) => <li key={i} className="flex gap-2"><span className={`w-9 shrink-0 text-right font-semibold tabular-nums ${r.points > 0 ? 'text-green-700' : 'text-red-600'}`}>{r.points > 0 ? '+' : ''}{r.points}</span><span className="text-tertiary-700">{r.text}</span></li>)}
              </ul>
              <p className="mt-2 text-xs text-tertiary-500">Worked out from price and volume only (averages, RSI, MACD, Bollinger bands, volume). It reads the indicators and is not investment advice; company results and news are not in it. Stop-loss and target are 2 and 3 times the usual daily range from the current price.</p>
            </div>
          )}
          {data.position && (
            <div className="grid gap-3 rounded-xl border border-tertiary-100 p-3 text-sm sm:grid-cols-4">
              <div><div className="text-xs text-tertiary-500">Held</div><div className="font-semibold tabular-nums">{n2(data.position.quantity, 4)} shares</div></div>
              <div><div className="text-xs text-tertiary-500">Average cost</div><div className="font-semibold tabular-nums">{rupee(data.position.average_cost)}</div></div>
              <div><div className="text-xs text-tertiary-500">Market value</div><div className="font-semibold tabular-nums">{rupee(data.position.market_value)}</div></div>
              <div><div className="text-xs text-tertiary-500">Profit now</div><div className={`font-semibold tabular-nums ${tone(data.position.profit)}`}>{rupee(data.position.profit)} ({pct(data.position.profit_pct)})</div></div>
            </div>
          )}
          {data.indicators ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {PARAMS.map(([group, items]) => (
                <div key={group} className="rounded-xl border border-tertiary-100 p-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">{group}</h4>
                  <dl className="space-y-1.5 text-sm">
                    {items.map(([label, key, fmt, hint]) => (
                      <div key={key} className="flex justify-between gap-3" title={hint}>
                        <dt className="text-tertiary-600">{label}</dt>
                        <dd className={`font-medium tabular-nums ${key.startsWith('return') || key.startsWith('from_') ? tone(data.indicators[key]) : 'text-tertiary-900'}`}>{fmt(data.indicators[key])}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-tertiary-500">Not enough price history yet for the parameters (30 trading days are needed).</p>}
        </>
      )}
    </section>
  );
}

/** `onResearch(symbol)` opens the Research tab (company ratios) for that share. */
export default function StockMarket({ onResearch }) {
  const { pushError, pushSuccess } = useAlerts();
  const [market, setMarket] = useState(null);
  const [recs, setRecs] = useState(null);
  const [recsLoading, setRecsLoading] = useState(false);
  const [picked, setPicked] = useState(null);
  const [form, setForm] = useState({ symbol: '', exchange: 'NSE' });
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const open = Boolean(market?.status?.market_open);
  const configured = market?.status?.configured;

  const loadMarket = useCallback(async (quiet) => {
    try { setMarket(await gulatiApi.stockMarket()); setUpdatedAt(new Date()); } catch (e) { if (!quiet) pushError(gulatiError(e, 'Could not load market prices'), 'Load failed'); }
  }, [pushError]);
  const loadRecs = useCallback(async () => {
    setRecsLoading(true);
    try { setRecs(await gulatiApi.stockRecommendations()); } catch (e) { pushError(gulatiError(e, 'Could not work out the signals'), 'Load failed'); } finally { setRecsLoading(false); }
  }, [pushError]);
  useEffect(() => { loadMarket(false); }, [loadMarket]);
  useEffect(() => { if (configured) loadRecs(); }, [configured, loadRecs]);
  useInterval(() => loadMarket(true), open ? 10000 : 60000, Boolean(configured));
  useInterval(loadRecs, 10 * 60 * 1000, Boolean(configured));

  const signals = useMemo(() => new Map((recs?.rows || []).map((r) => [r.symbol, r])), [recs]);
  const rows = useMemo(() => (market?.rows || []).map((r) => ({ ...r, rec: signals.get(r.symbol) })).filter((r) => !filter || (r.rec?.signal.action === filter)), [market, signals, filter]);
  const counts = useMemo(() => { const c = { buy: 0, hold: 0, sell: 0 }; (recs?.rows || []).forEach((r) => { if (c[r.signal.action] != null) c[r.signal.action] += 1; }); return c; }, [recs]);

  async function add(e) {
    e.preventDefault();
    if (!form.symbol.trim()) return;
    setAdding(true);
    try { await gulatiApi.stockWatchAdd({ symbol: form.symbol, exchange: form.exchange }); setForm({ ...form, symbol: '' }); await loadMarket(true); loadRecs(); pushSuccess('Share added to the list'); } catch (err) { pushError(gulatiError(err, 'Could not add the share'), 'Could not add'); } finally { setAdding(false); }
  }
  async function remove(r) {
    if (!(await confirmAction(`Stop following ${r.symbol}?`, { confirmLabel: 'Remove' }))) return;
    try { await gulatiApi.stockWatchRemove(r.symbol); if (picked === r.symbol) setPicked(null); await loadMarket(true); } catch (err) { pushError(gulatiError(err, 'Could not remove'), 'Could not remove'); }
  }
  async function refreshPrices() {
    try { const r = await gulatiApi.stockRefreshPrices(); pushSuccess(r.updated.length ? `Latest price updated for ${r.updated.length} held share${r.updated.length === 1 ? '' : 's'}` : 'No held shares to update'); } catch (err) { pushError(gulatiError(err, 'Could not update prices'), 'Update failed'); }
  }

  if (!market) return <div className="py-10 text-center text-sm text-tertiary-500">Loading...</div>;
  return (
    <div className="space-y-4" data-testid="stock-market">
      {!configured && (
        <div className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800" data-testid="market-not-connected">
          <strong>Live market data is not connected yet.</strong> Prices, charts and signals start as soon as the Angel One API details are added to the server. Until then you can still follow shares below and use the Research tab.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${open ? 'bg-green-50 text-green-800 ring-green-200' : 'bg-tertiary-50 text-tertiary-600 ring-tertiary-200'}`}><span className={`h-2 w-2 rounded-full ${open ? 'bg-green-500' : 'bg-tertiary-400'}`} />{open ? 'Market open' : 'Market closed'}</span>
        {updatedAt && configured && <span className="text-xs text-tertiary-500">Updated {updatedAt.toLocaleTimeString('en-IN')}{open ? ' · refreshes every 10 s' : ''}</span>}
        <form onSubmit={add} className="ml-auto flex flex-wrap items-center gap-2">
          <input className={`${input} w-40`} placeholder="Share, e.g. TCS" aria-label="Share symbol to follow" value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
          <select className={input} aria-label="Exchange" value={form.exchange} onChange={(e) => setForm({ ...form, exchange: e.target.value })}><option>NSE</option><option>BSE</option></select>
          <button type="submit" className="btn-secondary inline-flex items-center gap-1.5" disabled={adding}><Plus className="h-4 w-4" />Follow</button>
          {configured && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={refreshPrices} title="Write today's live price into the Latest price of each held share"><RefreshCw className="h-4 w-4" />Update holdings prices</button>}
        </form>
      </div>

      {configured && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="signal-summary">
          <span className="text-tertiary-500">Signals:</span>
          {[['buy', 'Buy'], ['hold', 'Hold'], ['sell', 'Sell']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(filter === k ? '' : k)} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${SIGNAL_STYLE[k]} ${filter === k ? 'outline outline-2 outline-primary-500' : ''}`}>{l} {recs ? counts[k] : '…'}</button>
          ))}
          {recsLoading && <span className="text-xs text-tertiary-500">working out signals…</span>}
          {filter && <button type="button" className="text-xs text-primary-700 hover:underline" onClick={() => setFilter('')}>Show all</button>}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="min-w-full text-sm" data-testid="market-table">
          <thead className="bg-canvas-muted text-xs text-tertiary-500">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Share</th><th className="px-3 py-2 text-right font-medium">Price</th><th className="px-3 py-2 text-right font-medium">Day change</th>
              <th className="px-3 py-2 text-left font-medium">Signal</th><th className="px-3 py-2 text-right font-medium">RSI</th><th className="px-3 py-2 text-right font-medium">1 month</th><th className="px-3 py-2 text-right font-medium">From 52w high</th>
              <th className="px-3 py-2 text-right font-medium">Held</th><th className="px-3 py-2 text-right font-medium">Profit on cost</th><th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={10} className="px-3 py-8 text-center text-tertiary-500">{filter ? 'No shares with that signal.' : 'No shares yet. Follow a share above, or add a buy trade.'}</td></tr>}
            {rows.map((r) => (
              <tr key={r.symbol} className={`cursor-pointer border-t border-tertiary-100 hover:bg-primary-50/40 ${picked === r.symbol ? 'bg-primary-50/60' : ''}`} onClick={() => configured && setPicked(r.symbol)} data-testid="market-row">
                <td className="px-3 py-2 font-medium">{r.symbol}<span className="block text-[11px] font-normal text-tertiary-500">{[r.name, r.exchange].filter(Boolean).join(' · ')}</span></td>
                <td className="px-3 py-2 text-right tabular-nums">{rupee(r.quote?.ltp)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${tone(r.quote?.change_pct)}`}>{r.quote ? `${n2(r.quote.change)} (${pct(r.quote.change_pct)})` : '—'}</td>
                <td className="px-3 py-2">{r.rec ? <SignalBadge signal={r.rec.signal} /> : r.signal ? <SignalBadge signal={r.signal} /> : <span className="text-xs text-tertiary-400">{configured ? '…' : '—'}</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{n2(r.rec?.indicators?.rsi14, 1)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${tone(r.rec?.indicators?.return_1m)}`}>{pct(r.rec?.indicators?.return_1m)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${tone(r.rec?.indicators?.from_52w_high_pct)}`}>{pct(r.rec?.indicators?.from_52w_high_pct)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.held ? n2(r.quantity, 4) : <span className="text-tertiary-400">following</span>}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${tone(r.profit_pct)}`}>{r.held ? pct(r.profit_pct) : '—'}</td>
                <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>{r.watched && !r.held && <button type="button" className="btn-ghost" aria-label={`Stop following ${r.symbol}`} onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {market.unknown?.length > 0 && <p className="text-xs text-amber-700">No Angel One price for: {market.unknown.join(', ')} (check the symbol and exchange).</p>}

      {picked && configured && <Detail symbol={picked} marketOpen={open} onClose={() => setPicked(null)} onResearch={onResearch} />}
      {!picked && configured && rows.length > 0 && <p className="text-center text-xs text-tertiary-500">Click a share to see its chart, parameters and the reasons behind its signal.</p>}
    </div>
  );
}
