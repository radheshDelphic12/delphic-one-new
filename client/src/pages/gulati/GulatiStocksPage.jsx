import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { gulatiApi, gulatiError } from '../../lib/gulati/api.js';
import { useGulati, gxCan } from '../../lib/gulati/useGulati.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import SectionTabs from '../../components/ui/SectionTabs.jsx';
import StockResearch from '../../components/gulati/StockResearch.jsx';
import StockMarket from '../../components/gulati/StockMarket.jsx';
import { Area, DateInput, Empty, Kpi, Money, Num, Section, Select, Text, today, toBody } from '../../components/gulati/ui.jsx';
import { dateLabel } from '../../lib/format.js';
import { confirmAction, promptAction } from '../../lib/confirmAction.js';

const EXCHANGES = ['NSE', 'BSE', 'NYSE', 'NASDAQ', 'Other'].map((x) => ({ value: x, label: x }));
const SIDES = [{ value: 'buy', label: 'Buy' }, { value: 'sell', label: 'Sell' }];
const TABS = [{ key: 'holdings', label: 'Holdings' }, { key: 'trades', label: 'Trades' }, { key: 'realized', label: 'Realized profit' }, { key: 'market', label: 'Market' }, { key: 'research', label: 'Research' }];
const price = (v) => (v == null ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const qty = (v) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 4 });
const tone = (v) => (v == null ? '' : v < 0 ? 'text-red-600' : v > 0 ? 'text-green-700' : '');
const pct = (v) => (v == null ? '' : ` (${v > 0 ? '+' : ''}${v}%)`);

function TradeForm({ initial, symbols, onSubmit, onCancel, saving }) {
  const [v, setV] = useState(() => ({
    trade_date: initial?.trade_date || today(), side: initial?.side || 'buy', symbol: initial?.symbol || '', name: initial?.name || '', exchange: initial?.exchange || 'NSE',
    quantity: initial?.quantity ?? '', price: initial?.price ?? '', charges: initial?.charges || '', broker: initial?.broker || '', reference: initial?.reference || '', notes: initial?.notes || '',
  }));
  const set = (k) => (val) => setV((c) => ({ ...c, [k]: val }));
  const amount = Number(v.quantity) * Number(v.price) || 0;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(toBody(v, { numbers: ['quantity', 'price', 'charges'] })); }} className="space-y-4">
      <Section title="Trade">
        <Select label="Buy or sell" value={v.side} onChange={set('side')} options={SIDES} />
        <DateInput label="Trade date" value={v.trade_date} onChange={set('trade_date')} max={today()} required />
        <Text label="Share symbol" value={v.symbol} onChange={(x) => set('symbol')(x.toUpperCase())} required maxLength={30} list="gx-stock-symbols" placeholder="RELIANCE" autoFocus />
        <datalist id="gx-stock-symbols">{symbols.map((s) => <option key={s} value={s} />)}</datalist>
        <Text label="Company name (optional)" value={v.name} onChange={set('name')} maxLength={120} />
        <Select label="Exchange" value={v.exchange} onChange={set('exchange')} options={EXCHANGES} />
        <Text label="Broker (optional)" value={v.broker} onChange={set('broker')} maxLength={120} />
        <Num label="Quantity" value={v.quantity} onChange={set('quantity')} required min="0" step="any" />
        <Num label="Price per share (₹)" value={v.price} onChange={set('price')} required min="0" step="any" />
        <Num label="Charges (₹)" value={v.charges} onChange={set('charges')} min="0" hint="Brokerage, STT and other taxes and fees of this trade" />
        <Text label="Contract note / reference" value={v.reference} onChange={set('reference')} maxLength={120} />
        <Area label="Notes" className="sm:col-span-2" rows={2} value={v.notes} onChange={set('notes')} maxLength={1000} />
      </Section>
      <div className="rounded-xl bg-primary-50 px-3 py-2 text-sm text-primary-900">
        Trade value <strong className="tabular-nums">₹{amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
        {v.side === 'buy' ? ' · charges are added to the cost of the shares' : ' · charges are taken off the sale proceeds'}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save trade'}</button>
      </div>
    </form>
  );
}

/** Gulati > Stock trading: share buys and sells with holdings (weighted average cost), realized and unrealized profit. */
export default function GulatiStocksPage() {
  const { me, loading } = useGulati();
  const { pushError, pushSuccess } = useAlerts();
  const [tab, setTab] = useState('holdings');
  const [researchFor, setResearchFor] = useState(null);
  const [range, setRange] = useState({ from: '', to: '' });
  const [summary, setSummary] = useState(null);
  const [holdings, setHoldings] = useState(null);
  const [trades, setTrades] = useState({ data: [], symbols: [] });
  const [filters, setFilters] = useState({ symbol: '', side: '' });
  const [drawer, setDrawer] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const rangeQuery = Object.fromEntries(Object.entries(range).filter(([, x]) => x));
      const tradeQuery = Object.fromEntries(Object.entries(filters).filter(([, x]) => x));
      const [s, h, t] = await Promise.all([gulatiApi.stockSummary(rangeQuery), gulatiApi.stockHoldings(), gulatiApi.stockTrades(tradeQuery)]);
      setSummary(s);
      setHoldings(h);
      setTrades(t);
    } catch (e) {
      pushError(gulatiError(e, 'Could not load stock trading'), 'Load failed');
    }
  }, [range, filters, pushError]);
  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="py-10 text-center text-sm text-tertiary-500">Loading...</div>;
  if (!gxCan(me, 'stocks')) return <Navigate to="/gulati" replace />;

  async function save(body) {
    setSaving(true);
    try {
      if (drawer.trade) await gulatiApi.updateStockTrade(drawer.trade.id, body);
      else await gulatiApi.createStockTrade(body);
      pushSuccess('Trade saved');
      setDrawer(null);
      load();
    } catch (e) {
      pushError(gulatiError(e, 'Could not save the trade'), 'Could not save');
    } finally {
      setSaving(false);
    }
  }
  async function remove(t) {
    if (!(await confirmAction(`Remove this ${t.side} of ${qty(t.quantity)} ${t.symbol}?`))) return;
    try {
      await gulatiApi.deleteStockTrade(t.id);
      pushSuccess('Trade removed');
      load();
    } catch (e) {
      pushError(gulatiError(e, 'Could not remove the trade'), 'Could not remove');
    }
  }
  async function updatePrice(h) {
    const entered = await promptAction(`Latest price of ${h.symbol} per share (₹)`, h.price ?? '');
    if (entered === null) return;
    const value = Number(entered);
    if (!(value > 0)) { pushError('Enter a price above zero', 'Invalid price'); return; }
    try {
      await gulatiApi.setStockPrice(h.symbol, { price: value, as_of: today() });
      pushSuccess(`${h.symbol} price updated`);
      load();
    } catch (e) {
      pushError(gulatiError(e, 'Could not update the price'), 'Could not save');
    }
  }

  const symbols = trades.symbols || [];
  const rows = holdings?.holdings || [];
  const t = holdings?.totals;
  const totalPnl = summary?.total_pnl;

  const holdingColumns = [
    { key: 'symbol', header: 'Share', render: (r) => <span><span className="font-medium text-tertiary-900">{r.symbol}</span>{r.name && <span className="block text-xs text-tertiary-500">{r.name}</span>}</span> },
    { key: 'qty', header: 'Quantity', render: (r) => <span className="tabular-nums">{qty(r.quantity)}</span> },
    { key: 'avg', header: 'Average cost', render: (r) => <span className="tabular-nums">{price(r.average_cost)}</span> },
    { key: 'invested', header: 'Invested', render: (r) => <Money v={r.invested} /> },
    { key: 'ltp', header: 'Latest price', render: (r) => (r.price == null ? <span className="text-xs text-amber-700">No price yet</span> : <span className="tabular-nums">{price(r.price)}<span className="block text-xs text-tertiary-500">{dateLabel(r.price_as_of)}</span></span>) },
    { key: 'mv', header: 'Market value', render: (r) => (r.market_value == null ? '—' : <Money v={r.market_value} />) },
    { key: 'un', header: 'Unrealized profit', render: (r) => (r.unrealized == null ? '—' : <span className={`tabular-nums ${tone(r.unrealized)}`}><Money v={r.unrealized} signed />{pct(r.unrealized_pct)}</span>) },
    { key: 'act', header: '', render: (r) => <button type="button" className="rounded-lg px-2 py-1 text-xs font-medium text-primary-700 hover:bg-primary-50" onClick={() => updatePrice(r)}>Update price</button> },
  ];
  const tradeColumns = [
    { key: 'date', header: 'Date', render: (r) => dateLabel(r.trade_date) },
    { key: 'side', header: 'Side', render: (r) => <Pill tone={r.side === 'buy' ? 'blue' : 'purple'}>{r.side === 'buy' ? 'Buy' : 'Sell'}</Pill> },
    { key: 'symbol', header: 'Share', render: (r) => <span><span className="font-medium text-tertiary-900">{r.symbol}</span><span className="block text-xs text-tertiary-500">{[r.exchange, r.broker].filter(Boolean).join(' · ')}</span></span> },
    { key: 'qty', header: 'Quantity', render: (r) => <span className="tabular-nums">{qty(r.quantity)}</span> },
    { key: 'price', header: 'Price', render: (r) => <span className="tabular-nums">{price(r.price)}</span> },
    { key: 'amount', header: 'Value', render: (r) => <Money v={r.amount} /> },
    { key: 'charges', header: 'Charges', render: (r) => <span className="tabular-nums">{r.charges ? price(r.charges) : '—'}</span> },
    { key: 'ref', header: 'Reference', render: (r) => r.reference || '—' },
    { key: 'act', header: '', render: (r) => (
      <span className="inline-flex gap-1">
        <button type="button" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" aria-label="Edit trade" onClick={() => setDrawer({ trade: r })}><Pencil className="h-4 w-4" /></button>
        <button type="button" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" aria-label="Remove trade" onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></button>
      </span>
    ) },
  ];
  const realizedColumns = [
    { key: 'date', header: 'Sold on', render: (r) => dateLabel(r.trade_date) },
    { key: 'symbol', header: 'Share', render: (r) => <span className="font-medium text-tertiary-900">{r.symbol}</span> },
    { key: 'qty', header: 'Quantity', render: (r) => <span className="tabular-nums">{qty(r.quantity)}</span> },
    { key: 'price', header: 'Sell price', render: (r) => <span className="tabular-nums">{price(r.price)}</span> },
    { key: 'avg', header: 'Average cost', render: (r) => <span className="tabular-nums">{price(r.average_cost)}</span> },
    { key: 'cost', header: 'Cost of shares sold', render: (r) => <Money v={r.cost_of_sold} /> },
    { key: 'proceeds', header: 'Proceeds (after charges)', render: (r) => <Money v={r.proceeds} /> },
    { key: 'profit', header: 'Profit', render: (r) => <span className={`tabular-nums font-medium ${tone(r.profit)}`}><Money v={r.profit} signed />{pct(r.profit_pct)}</span> },
  ];

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Invested (held)" value={<Money v={t?.invested} />} hint={`${rows.length} share${rows.length === 1 ? '' : 's'} held`} />
        <Kpi label="Market value" value={<Money v={t?.market_value} />} hint={t?.unpriced ? `${t.unpriced} without a price` : 'at the latest prices entered'} />
        <Kpi label="Unrealized profit" value={<Money v={t?.unrealized} signed />} tone={tone(t?.unrealized)} hint="not income until sold" />
        <Kpi label="Realized profit" value={<Money v={summary?.realized_profit} signed />} tone={tone(summary?.realized_profit)} hint={`${summary?.realized_trades ?? 0} sells · ${summary?.winning ?? 0} won · ${summary?.losing ?? 0} lost`} />
        <Kpi label="Total profit" value={<Money v={totalPnl} signed />} tone={tone(totalPnl)} hint="realized + unrealized" />
        <Kpi label="Charges paid" value={<Money v={summary?.charges} />} hint="brokerage, taxes and fees" />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <SectionTabs tabs={TABS} value={tab} onChange={setTab} className="min-w-0" />
        <div className="ml-auto flex flex-wrap items-end gap-2">
          <DateInput label="Realized from" value={range.from} onChange={(x) => setRange((c) => ({ ...c, from: x }))} />
          <DateInput label="to" value={range.to} onChange={(x) => setRange((c) => ({ ...c, to: x }))} />
          {(range.from || range.to) && <button type="button" className="btn-secondary" onClick={() => setRange({ from: '', to: '' })}>All dates</button>}
          <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setDrawer({})}><Plus className="h-4 w-4" />Add trade</button>
        </div>
      </div>

      {tab === 'holdings' && (rows.length === 0 && holdings
        ? <Empty>No shares held. Add a buy trade to start; prices are typed in with Update price, so market value and unrealized profit follow your latest entry.</Empty>
        : <DataTable columns={holdingColumns} rows={rows} loading={!holdings} emptyLabel="No shares held" maxHeight="60vh" />)}

      {tab === 'market' && <StockMarket onResearch={(symbol) => { setResearchFor({ symbol, exchange: 'NSE' }); setTab('research'); }} />}

      {tab === 'research' && <StockResearch initial={researchFor} holdings={rows.map((r) => ({ symbol: r.symbol, exchange: trades.data.find((x) => x.symbol === r.symbol)?.exchange }))} />}

      {tab === 'trades' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Select label="Share" value={filters.symbol} onChange={(x) => setFilters((c) => ({ ...c, symbol: x }))} options={symbols.map((s) => ({ value: s, label: s }))} blank="All shares" />
            <Select label="Side" value={filters.side} onChange={(x) => setFilters((c) => ({ ...c, side: x }))} options={SIDES} blank="Buy and sell" />
          </div>
          <DataTable columns={tradeColumns} rows={trades.data} emptyLabel="No trades yet. Add the first one." maxHeight="60vh" />
        </div>
      )}

      {tab === 'realized' && (
        <DataTable columns={realizedColumns} rows={summary?.realized || []} loading={!summary} emptyLabel={range.from || range.to ? 'No shares were sold in these dates' : 'Nothing sold yet'} maxHeight="60vh" />
      )}

      <p className="text-xs text-tertiary-500">Cost is the weighted average of every buy (with its charges). A sell books profit against that average; a later buy never changes profit already booked. This module is a trading book of its own: it does not post to the deal ledger or the company P&amp;L.</p>

      <Drawer open={Boolean(drawer)} onClose={() => setDrawer(null)} size="lg" tone={drawer?.trade ? 'edit' : 'create'} title={drawer?.trade ? 'Edit trade' : 'Add trade'}>
        {drawer && <TradeForm initial={drawer.trade} symbols={symbols} saving={saving} onSubmit={save} onCancel={() => setDrawer(null)} />}
      </Drawer>
    </div>
  );
}
