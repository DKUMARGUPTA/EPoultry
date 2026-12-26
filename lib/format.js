export const inr = (n, digits = 0) =>
  n == null || isNaN(n)
    ? '—'
    : '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });

export const kg = (n, digits = 2) =>
  n == null || isNaN(n) ? '—' : Number(n).toFixed(digits) + ' kg';

export const num = (n, digits = 0) =>
  n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: digits });

export const pct = (n, digits = 1) =>
  n == null || isNaN(n) ? '—' : Number(n).toFixed(digits) + '%';

export function timeAgo(date) {
  if (!date) return '—';
  const s = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d > 1 ? 's' : ''} ago`;
  return new Date(date).toLocaleDateString('en-IN');
}

export function fmtDate(date) {
  return date ? new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

export function flockDayNumber(startDate, ref = new Date()) {
  const diff = Math.floor((new Date(ref).setHours(0, 0, 0, 0) - new Date(startDate).setHours(0, 0, 0, 0)) / 86400000);
  return Math.max(1, diff + 1);
}
