// Pure fund arithmetic for the funds Acconcy manages (no database here).
//   committed   = what the investors promised            called      = what has been asked for and paid in
//   uncalled    = committed - called                     invested    = cost of the fund's investments in companies
//   received    = cash back from those investments       distributed = cash paid out to the investors
//   cash        = called - invested + received - distributed (money the fund holds now)
//   NAV         = current value of what it still holds + cash
//   DPI = distributed / called, RVPI = NAV / called, TVPI = DPI + RVPI (per rupee paid in)
const { round2, num } = require('./deal.calc');

const ratio = (a, b) => (b > 0 ? Math.round((a / b) * 100) / 100 : null);

/**
 * Split `amount` across rows in proportion to `weightOf(row)`, in rupees and paise, the rounding left on the largest share so the
 * parts add up exactly. Rows with no weight get nothing.
 */
function splitProRata(amount, rows, weightOf) {
  const weights = rows.map((r) => Math.max(0, num(weightOf(r))));
  const total = weights.reduce((a, w) => a + w, 0);
  if (!(total > 0)) return rows.map(() => 0);
  const parts = weights.map((w) => round2((amount * w) / total));
  const diff = round2(amount - parts.reduce((a, p) => a + p, 0));
  if (diff !== 0) {
    const biggest = weights.indexOf(Math.max(...weights));
    parts[biggest] = round2(parts[biggest] + diff);
  }
  return parts;
}

/**
 * One fund's figures and each investor's share.
 * @param {{ investors: Array<{id, commitment}>, transactions: Array<{investor_id, kind, amount}>, holdings: Array<object>, fund?: object }} input
 *   holdings: investment.calc holding() results of the fund's investments
 */
function fundMetrics({ investors = [], transactions = [], holdings = [], fund = {} }) {
  const by = (kind, investorId) => round2(transactions.filter((t) => t.kind === kind && (!investorId || t.investor_id === investorId)).reduce((a, t) => a + num(t.amount), 0));
  const committed = round2(investors.reduce((a, i) => a + num(i.commitment), 0));
  const called = by('call');
  const distributed = by('distribution');
  const invested = round2(holdings.reduce((a, h) => a + num(h.amount), 0));
  const currentValue = round2(holdings.reduce((a, h) => a + num(h.current_value), 0));
  const received = round2(holdings.reduce((a, h) => a + num(h.amount_received), 0));
  const gainLoss = round2(holdings.reduce((a, h) => a + num(h.gain_loss), 0));
  const cash = round2(called - invested + received - distributed);
  const nav = round2(currentValue + cash);
  const dpi = ratio(distributed, called);
  const rvpi = ratio(nav, called);
  const feePct = fund.management_fee_pct != null ? num(fund.management_fee_pct) : null;
  const perInvestor = investors.map((i) => {
    const c = by('call', i.id);
    const d = by('distribution', i.id);
    const navShare = called > 0 ? round2((nav * c) / called) : 0;
    return {
      investor_id: i.id,
      commitment: round2(num(i.commitment)),
      share_pct: committed > 0 ? Math.round((num(i.commitment) / committed) * 10000) / 100 : null,
      called: c,
      uncalled: round2(num(i.commitment) - c),
      distributed: d,
      nav: navShare,
      tvpi: c > 0 ? Math.round(((d + navShare) / c) * 100) / 100 : null,
    };
  });
  return {
    committed,
    called,
    uncalled: round2(committed - called),
    called_pct: committed > 0 ? Math.round((called / committed) * 1000) / 10 : null,
    invested,
    current_value: currentValue,
    received,
    gain_loss: gainLoss,
    distributed,
    cash,
    nav,
    dpi,
    rvpi,
    tvpi: dpi != null && rvpi != null ? Math.round((dpi + rvpi) * 100) / 100 : null,
    target_size: fund.target_size != null ? round2(num(fund.target_size)) : null,
    raised_pct: fund.target_size && num(fund.target_size) > 0 ? Math.round((committed / num(fund.target_size)) * 1000) / 10 : null,
    yearly_management_fee: feePct != null ? round2((committed * feePct) / 100) : null,
    investors: perInvestor,
  };
}

module.exports = { splitProRata, fundMetrics };
