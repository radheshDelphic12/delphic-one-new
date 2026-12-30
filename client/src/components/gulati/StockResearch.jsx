import { useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';

// Gulati > Stock trading > Research: price chart, buy / sell technical rating and the company's ratios for one share, shown with
// TradingView's free embeds (inside their own frames, so no outside script runs in the portal). Those embeds carry BSE listings at
// end-of-day prices only (NSE is not offered in them), so the page says so and links to the live NSE chart.

const EMBED = 'https://www.tradingview-widget.com/embed-widget/';
const US = ['NYSE', 'NASDAQ'];
const clean = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9&_.-]/g, '').slice(0, 30);

function Widget({ name, config, height, title }) {
  const src = `${EMBED}${name}/?locale=en#${encodeURIComponent(JSON.stringify({ ...config, width: '100%', height: '100%' }))}`;
  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card">
      <h3 className="mb-2 font-heading text-sm font-semibold text-tertiary-900">{title}</h3>
      {/* keyed on the address: changing only the part after # would not reload the frame */}
      <iframe key={src} src={src} title={title} loading="lazy" className="w-full border-0" style={{ height }} sandbox="allow-scripts allow-same-origin allow-popups" referrerPolicy="no-referrer" />
    </section>
  );
}

/** `holdings` = [{ symbol, exchange }] of the shares held or traded, offered as one-click choices. */
export default function StockResearch({ holdings = [], initial = null }) {
  const [picked, setPicked] = useState(initial);
  const [typed, setTyped] = useState('');
  const current = picked || holdings[0] || { symbol: 'RELIANCE', exchange: 'NSE' };
  const market = US.includes(current.exchange) ? current.exchange : 'BSE';
  const symbol = `${market}:${current.symbol}`;
  const live = `${market === 'BSE' ? 'NSE' : market}:${current.symbol}`;

  function search(e) {
    e.preventDefault();
    const s = clean(typed);
    if (s) { setPicked({ symbol: s, exchange: 'NSE' }); setTyped(''); }
  }

  return (
    <div className="space-y-4" data-testid="stock-research">
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={search} className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Share symbol, e.g. TCS" aria-label="Look up a share" className="w-56 rounded-xl border py-2 pl-9 pr-3 text-sm uppercase placeholder:normal-case" />
        </form>
        {holdings.slice(0, 12).map((h) => (
          <button key={h.symbol} type="button" onClick={() => setPicked(h)} aria-pressed={current.symbol === h.symbol} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${current.symbol === h.symbol ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-200 bg-white text-tertiary-700 hover:bg-primary-50'}`}>{h.symbol}</button>
        ))}
        <a href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(live)}`} target="_blank" rel="noopener noreferrer" className="btn-secondary ml-auto inline-flex items-center gap-1.5 text-xs">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />Live {live.split(':')[0]} chart on TradingView
        </a>
      </div>

      <p className="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-800">
        Data by TradingView{market === 'BSE' ? ', from the BSE listing at end-of-day prices (not live)' : ''}. The Buy / Sell rating is worked out automatically from price indicators. It is not advice from Gulati Industries; check before you trade. If a share does not load, its BSE symbol may differ from the one typed.
      </p>

      <Widget name="advanced-chart" title={`${current.symbol}: price chart`} height={480} config={{ symbol, interval: 'D', theme: 'light', allow_symbol_change: false }} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Widget name="technical-analysis" title="Buy / sell rating (technical indicators)" height={520} config={{ symbol, interval: '1D', colorTheme: 'light', showIntervalTabs: true }} />
        <Widget name="financials" title="Parameters and ratios" height={520} config={{ symbol, colorTheme: 'light', displayMode: 'regular' }} />
      </div>
    </div>
  );
}
