// Small helpers shared by People > Subscriptions (admin) and My subscriptions (everyone).
export const STATUS_LABEL = { active: 'Active', expiring: 'Expiring soon', expired: 'Expired', upcoming: 'Starts later' };
export const STATUS_TONE = { active: 'green', expiring: 'amber', expired: 'red', upcoming: 'blue' };
export const CLAIM_LABEL = { not_needed: 'Company paid', pending: 'Not claimed yet', claimed: 'Claimed', reimbursed: 'Reimbursed' };
export const CLAIM_TONE = { not_needed: 'gray', pending: 'amber', claimed: 'blue', reimbursed: 'green' };
export const REQUEST_TONE = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray' };

export const day = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const money = (n, cur = 'INR') => (n === null || n === undefined ? '' : `${cur === 'INR' ? '₹' : `${cur} `}${Number(n).toLocaleString('en-IN')}`);
export const leftLabel = (s) => (s.days_left === null ? 'No end date' : s.days_left < 0 ? `Ended ${-s.days_left} day${s.days_left === -1 ? '' : 's'} ago` : s.days_left === 0 ? 'Ends today' : `${s.days_left} day${s.days_left === 1 ? '' : 's'} left`);
