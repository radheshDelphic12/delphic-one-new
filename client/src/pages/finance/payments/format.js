export const money = (n, c = 'INR') => `${c === 'INR' ? '₹' : `${c} `}${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const today = () => new Date().toLocaleDateString('en-CA');
export const shortDay = (v) => new Date(String(v).length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const STATUS = {
  pending_approval: ['amber', 'Waiting for approval'], pending_final: ['amber', 'Waiting for management'], approved: ['blue', 'Approved'],
  exported: ['purple', 'In bank file'], paid: ['green', 'Paid'], rejected: ['red', 'Rejected'], cancelled: ['gray', 'Cancelled'],
};
export const OPEN = ['pending_approval', 'pending_final', 'approved', 'exported'];
