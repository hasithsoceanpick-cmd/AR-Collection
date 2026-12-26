// The Credit summary groups, shared by the Credit limits page and the dashboard: customers with an unpaid balance
// against their credit limit (the limit approved in the app, otherwise the recommended one). Worst group first.
const n = (x) => Number(x ?? 0);
export const limitOf = (r) => (r.approved != null ? n(r.approved) : n(r.recommended));
export const STATUS = [
  ['nocredit', 'Exceeded - no credit allowed'], ['exceeded', 'Exceeded'], ['about', 'About to exceed'], ['within', 'Within limit'],
];
export function summarise(rows, warn) {
  return rows.filter((r) => n(r.owed) > 1).map((r, i) => {
    const lim = limitOf(r); const owed = n(r.owed);
    const status = lim <= 0 ? 'nocredit' : owed > lim + 0.005 ? 'exceeded' : owed >= warn * lim ? 'about' : 'within';
    return { r, i, lim, owed, overdue: n(r.overdue), used: lim > 0 ? owed / lim : null, status, from: r.approved != null ? 'Approved' : 'Recommended' };
  }).sort((a, b) => ((b.used ?? 1e9) - (a.used ?? 1e9)) || (a.i - b.i));
}
// the groups with their totals, in STATUS order
export function groups(all) {
  const sum = (l, k) => l.reduce((a, x) => a + n(x[k]), 0);
  return STATUS.map(([k, label]) => {
    const l = all.filter((x) => x.status === k);
    return { k, label, n: l.length, lim: sum(l, 'lim'), owed: sum(l, 'owed'), overdue: sum(l, 'overdue'),
      over: l.reduce((a, x) => a + Math.max(0, x.owed - x.lim), 0) };
  });
}
