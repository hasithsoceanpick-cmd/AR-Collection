// The AR review summary: worked out once from the review's overdue invoices and their marks (promise date, note,
// remark), for the Weekly review page and the review Excel's Summary sheet, so both always show the same figures.
import { keyDates } from './arMeeting';

export const BUCKETS = [[1, 30, '1–30 days'], [31, 60, '31–60 days'], [61, 90, '61–90 days'], [91, 180, '91–180 days'], [181, 365, '181–365 days'], [366, 99999, 'Over 365 days']];

const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const N = (v) => Number(v ?? 0);
const dmy = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

// The follow-up status rows, in order: an invoice goes in the first that fits.
// Promised ones by their promise date; the others by the words of the invoice's note (as in the review template).
export function statusRows(asAt) {
  const k = keyDates(asAt);
  const fri = k['This Friday']; const next = k['Next week']; const me = k['Month end'];
  const later = me > next ? me : next;
  return [
    { key: 'p_week', label: 'Promised – this week (incl. this Friday)', rule: `Promise date to ${dmy(fri)}`, test: (p) => p && p <= fri },
    { key: 'p_next', label: 'Promised – next week', rule: `Promise date to ${dmy(next)}`, test: (p) => p && p > fri && p <= next },
    { key: 'p_month', label: 'Promised – month end', rule: `Promise date to ${dmy(me)}`, test: (p) => p && p > next && p <= me },
    { key: 'p_later', label: 'Promised – later', rule: `Promise date after ${dmy(later)}`, test: (p) => p && p > later },
    { key: 'nisha', label: 'Pending confirmation with Nisha', rule: 'Note mentions "Nisha"', note: (n) => n.includes('nisha') },
    { key: 'collect', label: 'To collect / to deposit', rule: 'Note "To collect" / "To deposit"', note: (n) => n.startsWith('to collect') || n.startsWith('to deposit') },
    { key: 'notprom', label: 'Not promised', rule: 'Note "Not promised"', note: (n) => n.startsWith('not promis') },
    { key: 'bad', label: 'Bad debts', rule: 'Note starts "Bad"', note: (n) => n.startsWith('bad') },
    { key: 'export', label: 'Export customers', rule: 'Note "Export"', note: (n) => n.startsWith('export') },
    { key: 'other', label: 'Other (settled, set-off, card, to check, etc.)', rule: 'Everything else', other: true },
  ];
}
export function statusOf(rows, promiseOn, note) {
  const n = norm(note);
  return rows.find((r) => (r.test ? r.test(promiseOn) : r.note ? !promiseOn && r.note(n) : r.other)) ?? rows[rows.length - 1];
}

// rows: the review's overdue invoices; marks: { 'customer|doc': { promise_on, note, remark } }
export function reviewSummary(rows, marks, asAt) {
  const list = rows.map((x) => {
    const m = marks?.[`${x.customer_no}|${x.document_no}`] ?? {};
    return { ...x, promise_on: m.promise_on ?? null, note: m.note ?? null, remark: m.remark ?? null };
  });
  const total = list.reduce((a, x) => a + N(x.remaining), 0);
  const pct = (v) => (total ? v / total : 0);
  const custs = Object.values(list.reduce((m, x) => {
    const c = (m[x.customer_no] ??= { customer_no: x.customer_no, name: x.name ?? x.customer_no, n: 0, amt: 0, over90: 0 });
    c.n += 1; c.amt += N(x.remaining); if (N(x.days_late) > 90) c.over90 += N(x.remaining);
    return m;
  }, {})).sort((a, b) => b.amt - a.amt || a.name.localeCompare(b.name));
  const k = keyDates(asAt);
  const fri = k['This Friday']; const next = k['Next week']; const me = k['Month end'];
  const promised = list.filter((x) => x.promise_on);
  const sumRun = (f) => promised.filter(f).reduce((a, x) => a + N(x.running), 0);
  const over90 = list.filter((x) => N(x.days_late) > 90).reduce((a, x) => a + N(x.remaining), 0);
  const running = list.reduce((a, x) => a + N(x.running), 0);
  const broken = list.reduce((a, x) => a + N(x.broken), 0);
  const top = custs.slice(0, 10);
  const metrics = {
    total, invoices: list.length, customers: custs.length, avg: custs.length ? total / custs.length : 0,
    days: total ? list.reduce((a, x) => a + N(x.days_late) * N(x.remaining), 0) / total : 0,
    over90, over90_pct: pct(over90), broken,
    promised: running, promised_pct: pct(running), promised_n: promised.length,
    p_week: sumRun((x) => x.promise_on <= fri), p_next: sumRun((x) => x.promise_on > fri && x.promise_on <= next),
    p_month: sumRun((x) => x.promise_on > next && x.promise_on <= me),
    none: total - running - broken, top10_pct: pct(top.reduce((a, c) => a + c.amt, 0)),
  };
  const ageing = BUCKETS.map(([from, to, label]) => {
    const l = list.filter((x) => N(x.days_late) >= from && N(x.days_late) <= to);
    const amt = l.reduce((a, x) => a + N(x.remaining), 0);
    return { label, from, to, amt, pct: pct(amt), n: l.length };
  });
  const srows = statusRows(asAt);
  const status = srows.map((s) => ({ ...s, amt: 0, n: 0 }));
  list.forEach((x) => { const s = status.find((z) => z.key === statusOf(srows, x.promise_on, x.note).key); x.status = s.label; s.amt += N(x.remaining); s.n += 1; });
  status.forEach((s) => { s.pct = pct(s.amt); });
  return { list, metrics, ageing, status, top: top.map((c) => ({ ...c, pct: pct(c.amt) })), keys: k };
}
