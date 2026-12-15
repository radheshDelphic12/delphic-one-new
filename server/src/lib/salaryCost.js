// What a salary costs the company: the net payable to the employee plus the TDS held back from it, because that TDS is paid to the
// government out of the company's money. Profit figures use this; the payslip and the bank payment stay at `net`. Works on live lines and
// on locked snapshots (both carry the month's adjustments). Every other deduction stays deducted.
const salaryCost = (line) => Math.round((Number(line?.net || 0) + Number(line?.adjustments?.tds || 0) + Number.EPSILON) * 100) / 100;

module.exports = { salaryCost };
