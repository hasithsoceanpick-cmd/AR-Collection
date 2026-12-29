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

// Payment grades (from the credit limits calculation: average days to pay against terms), best first, and what each
// means with the settings in use. Shared by Credit limits → By grade and the dashboard's Customer grades tile (087).
export const GRADE_ORDER = ['A', 'B', 'C', 'D', 'New'];
export function gradeMeans(g, c) {
  return g === 'A' ? `Up to ${c.a_late} days late, with ${c.min_months_a}+ months of purchases` : g === 'B' ? `Up to ${c.b_late} days late (or an A-level payer with less history)`
    : g === 'C' ? `Up to ${c.c_late} days late` : g === 'D' ? `More than ${c.c_late} days late` : 'No paid invoices yet';
}
// the grades with their totals (customers who owe, as summarise() gives them), in GRADE_ORDER; over = above their limit
export function gradeTotals(all) {
  return GRADE_ORDER.map((g) => {
    const l = all.filter((x) => (x.r.grade ?? 'New') === g);
    const over = l.filter((x) => x.status === 'nocredit' || x.status === 'exceeded');
    return { g, n: l.length, owed: l.reduce((a, x) => a + x.owed, 0), overdue: l.reduce((a, x) => a + x.overdue, 0),
      overN: over.length, overBy: over.reduce((a, x) => a + (x.owed - x.lim), 0) };
  });
}
