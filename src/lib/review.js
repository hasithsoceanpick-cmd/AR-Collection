// Weekly AR review: labels, week helpers and the Excel downloads.
import { book } from './analysis';
import { dmy, addDays, methodLabel } from './followup';

export const STATE = {
  open: { label: 'Not due yet', tone: 'muted' },
  due: { label: 'Due, in grace days', tone: 'warn' },
  collected: { label: 'Collected', tone: 'ok' },
  collected_late: { label: 'Collected late', tone: 'warn' },
  part: { label: 'Part collected', tone: 'warn' },
  not_collected: { label: 'Not collected', tone: 'bad' },
  revised: { label: 'Revised', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  closed: { label: 'Closed', tone: 'muted' },
};
export const stateLabel = (s) => STATE[s]?.label ?? s;
export const CATEGORY = {
  last_week: "Due last week",
  carried: 'Carried forward',
  new: 'New this week',
  this_week: 'Due this week',
  later: 'Due later',
};
export const CLOSABLE = ['part', 'not_collected'];

// Review weeks run Tuesday to Monday.
export function weekStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();          // 0 Sun … 6 Sat; Tuesday = 2
  return addDays(iso, -((dow + 5) % 7));
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
export const weekLabel = (start) => `${short(start)} – ${short(addDays(start, 6))}`;
export const weekLong = (start) => `Tue ${dmy(start)} to Mon ${dmy(addDays(start, 6))}`;
export const pctOf = (a, b) => (Number(b) > 0 ? Math.round((1000 * Number(a)) / Number(b)) / 10 : null);

const invText = (r) => (r.invoices ?? []).map((i) => (typeof i === 'string' ? i : i.doc_no)).join(', ');
const openNow = (r) => (r.invoices ?? []).reduce((a, i) => a + Number(i.remaining_now ?? 0), 0);
const remarks = (r) => [
  r.ended_how === 'revised' ? `Revised to ${r.ended_note}` : r.ended_how ? `${stateLabel(r.ended_how)}: ${r.ended_note ?? ''}` : null,
  (r.revises ?? []).length ? `New date for the promise of ${r.revises.map((x) => `LKR ${Number(x.amount).toLocaleString('en-LK')} by ${dmy(x.promised_on)}`).join('; ')}` : null,
  r.settled ? 'Invoices settled in BC' : null,
].filter(Boolean).join(' · ');

// The weekly summary: the comparison, every promise customer by customer, the week's notes, and week by week.
export function downloadWeekly(R, weeks) {
  const t = R.totals;
  const head = [`Weekly AR review: ${weekLong(R.start)}`,
    `${R.live ? `Live figures as at ${dmy(R.as_at)}` : `Completed by ${R.frozen.by} on ${dmy(R.frozen.at)}, figures as at ${dmy(R.frozen.as_at)}`}. Last week: ${weekLong(R.last_start)}. Downloaded ${dmy(new Date().toISOString().slice(0, 10))}.`];
  const lw = t.last_week;
  const summary = [
    ["Previous week's promised collection", lw.promised, lw.n],
    ['Actual collection received against it', lw.collected, null],
    ['  of which on time', lw.on_time, null],
    ['  of which late', lw.late, null],
    ['Previous week: still owing', lw.outstanding, lw.not_n],
    ['Previous week: moved to a new date, cancelled or closed', lw.moved, null],
    ['Promise achievement (collected ÷ promised), %', lw.pct, null],
    ['Promise achievement on time, %', lw.pct_on_time, null],
    ['Carried forward from earlier weeks: owing at the start of the week', t.carried.owing_at_start, t.carried.n],
    ['Carried forward: collected this week', t.carried.collected_week, null],
    ['Carried forward: still owing', t.carried.outstanding, null],
    ['Previous promises still owing (last week + carried forward)', t.previous_outstanding, null],
    ['New promises made this week', t.new.promised, t.new.n],
    ['New dates given this week for earlier promises', t.revisions.promised, t.revisions.n],
    ['Due this week (promised before)', t.this_week.outstanding, t.this_week.n],
    ['Due later (promised before)', t.later.outstanding, t.later.n],
    ['Total outstanding promises', t.outstanding, null],
    ['Collected this week against promises', t.collected_week, null],
  ];
  const notesBy = {};
  for (const n of R.notes) (notesBy[n.customer_no] ??= []).push(n);
  const noteText = (no) => (notesBy[no] ?? []).map((n) => `${n.doc_no ? `${n.doc_no}: ` : ''}${n.text} (${n.by}, ${dmy(n.at)}${n.cleared_this_week ? `, cleared${n.cleared_note ? `: ${n.cleared_note}` : ''}` : ''})`).join('\n');
  const order = ['last_week', 'carried', 'new', 'this_week', 'later'];
  const rows = [...R.rows].sort((a, b) => a.name.localeCompare(b.name) || order.indexOf(a.category) - order.indexOf(b.category) || a.promised_on.localeCompare(b.promised_on));
  const sheets = [
    { name: 'Summary', title: head, cols: [['Description', 'text', 62], ['Amount (LKR)', 'money', 18], ['Promises', 'int', 10]],
      rows: summary.map(([a, b, c]) => [a, b, c]) },
    { name: 'Customers', title: head,
      cols: [['Customer No.', 'text', 12], ['Customer', 'text', 30], ['Owner', 'text', 14], ['Group', 'text', 18], ['Invoice(s)', 'text', 22],
        ['Invoices open now', 'money', 15], ['Original promise week', 'text', 16], ['Original promised date', 'date', 12], ['Original amount', 'money', 15],
        ['Promised date', 'date', 12], ['Promised amount', 'money', 15], ['Made on', 'date', 11], ['By', 'text', 12],
        ['Collected', 'money', 15], ['Collected this week', 'money', 15], ['On time', 'money', 14], ['Late', 'money', 14],
        ['Owing at the start of the week', 'money', 16], ['Outstanding', 'money', 15], ['Achievement %', 'pct', 11], ['Status', 'text', 16],
        ['Weeks carried', 'int', 9], ['Remarks', 'text', 44], ['Notes and follow-up this week', 'text', 60]],
      rows: rows.map((r) => [r.customer_no, r.name, r.owner, CATEGORY[r.category] + (r.revision ? ' (new date)' : ''), invText(r), openNow(r),
        weekLabel(r.root_week), r.root_on, r.root_amount, r.promised_on, r.amount, r.made_on, r.by,
        r.collected, r.collected_week, r.on_time, r.late, r.category === 'carried' ? r.outstanding_start : null, r.outstanding,
        pctOf(r.collected, r.amount), stateLabel(r.state), r.category === 'carried' ? r.weeks_carried : null, remarks(r), noteText(r.customer_no)]) },
    { name: 'Notes this week', title: head,
      cols: [['Customer No.', 'text', 12], ['Customer', 'text', 30], ['Invoice', 'text', 14], ['Note', 'text', 60], ['Written by', 'text', 14], ['Written', 'date', 11],
        ['Due', 'date', 11], ['Cleared', 'date', 11], ['Cleared by', 'text', 14], ['How it was resolved', 'text', 40], ['This week', 'text', 18]],
      rows: R.notes.map((n) => [n.customer_no, n.name, n.doc_no ?? 'Customer note', n.text, n.by, n.at?.slice(0, 10), n.due_on, n.cleared_at?.slice(0, 10), n.cleared_by,
        n.cleared_note, [n.written_this_week && (n.edited ? 'edited' : 'written'), n.cleared_this_week && 'cleared'].filter(Boolean).join(', ')]) },
  ];
  if (weeks?.weeks?.length) {
    sheets.push({ name: 'Week by week', title: [`Promises by the week they were due (to date)`, head[1]],
      cols: [['Week', 'text', 16], ['From', 'date', 11], ['To', 'date', 11], ['Promises', 'int', 9], ['Promised', 'money', 15], ['Collected', 'money', 15],
        ['On time', 'money', 15], ['Late', 'money', 15], ['Still owing', 'money', 15], ['Moved / closed', 'money', 15], ['Achievement %', 'pct', 11],
        ['On time %', 'pct', 10], ['Review completed', 'text', 24]],
      rows: weeks.weeks.map((w) => [weekLabel(w.start), w.start, w.end, w.n, w.promised, w.collected, w.on_time, w.late, w.outstanding, w.moved, w.pct,
        w.pct_on_time, w.completed ? `${w.completed.by}, ${dmy(w.completed.at)}` : '']) });
  }
  return book(`Weekly AR review ${R.start}.xlsx`, sheets);
}

// Every AR note and promise, customer by customer and invoice by invoice.
export function downloadNotesBook(B) {
  const head = [`AR review notes and promises by customer and invoice`, `Local customers. Downloaded ${dmy(B.today)}. Review weeks run Tuesday to Monday.`];
  const inv = Object.fromEntries(B.invoices.map((i) => [`${i.customer_no}|${i.doc_no}`, i]));
  const noteStr = (n) => `${n.text} (${n.by}, ${dmy(n.at)}${n.due_on ? `, due ${dmy(n.due_on)}` : ''}${n.cleared_at ? ', cleared' : ''})`;
  const lines = new Map();
  const line = (cust, name, owner, doc) => {
    const k = `${cust}|${doc ?? ''}`;
    if (!lines.has(k)) lines.set(k, { cust, name, owner, doc, notes: [], promises: [] });
    return lines.get(k);
  };
  for (const n of B.notes) line(n.customer_no, n.name, n.owner, n.doc_no).notes.push(n);
  for (const p of B.promises) {
    if (p.invoices.length) p.invoices.forEach((d) => line(p.customer_no, p.name, p.owner, d).promises.push(p));
    else line(p.customer_no, p.name, p.owner, null).promises.push(p);
  }
  const live = (ps) => ps.filter((p) => !p.ended_how).sort((a, b) => b.id - a.id)[0] ?? [...ps].sort((a, b) => b.id - a.id)[0];
  const rows = [...lines.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.doc ? 1 : 0) - (b.doc ? 1 : 0) || String(a.doc).localeCompare(String(b.doc))).map((l) => {
    const i = l.doc ? inv[`${l.cust}|${l.doc}`] : null;
    const p = l.promises.length ? live(l.promises) : null;
    const shared = p && p.invoices.length > 1 ? ` (promise covers ${p.invoices.join(', ')})` : '';
    return [l.cust, l.name, l.owner, l.doc ?? 'Customer (no invoice)', i?.posting_date ?? null, i?.original ?? null, i?.remaining ?? null,
      l.notes.filter((n) => !n.cleared_at).map(noteStr).join('\n'), l.notes.filter((n) => n.cleared_at).map(noteStr).join('\n'),
      p ? weekLabel(p.root_week) : null, p?.root_on ?? null, p?.root_amount ?? null, p?.promised_on ?? null, p ? Number(p.amount) : null,
      p?.chain_collected ?? null, p?.outstanding ?? null, p ? stateLabel(p.state) + shared : (l.notes.some((n) => !n.cleared_at) ? 'Open note' : 'Notes cleared'),
      p ? (p.carried ? `Yes, ${p.weeks_carried} week${p.weeks_carried === 1 ? '' : 's'}` : 'No') : null, l.promises.length];
  });
  const cols = [['Customer No.', 'text', 12], ['Customer', 'text', 30], ['Owner', 'text', 14], ['Invoice No.', 'text', 16], ['Invoice date', 'date', 11],
    ['Invoice amount', 'money', 15], ['Open now', 'money', 15], ['AR review notes (open)', 'text', 60], ['Notes cleared', 'text', 40],
    ['Original promise week', 'text', 16], ['Original promised date', 'date', 12], ['Original promised amount', 'money', 15],
    ['Promised date now', 'date', 12], ['Promised amount now', 'money', 15], ['Collected so far', 'money', 15], ['Outstanding', 'money', 15],
    ['Follow-up status', 'text', 22], ['Carried forward', 'text', 14], ['Promises on it', 'int', 9]];
  const pcols = [['Customer No.', 'text', 12], ['Customer', 'text', 30], ['Owner', 'text', 14], ['Invoice(s)', 'text', 24], ['Made on', 'date', 11], ['By', 'text', 12],
    ['Promise week', 'text', 16], ['Promised date', 'date', 12], ['Amount', 'money', 15], ['Method', 'text', 14], ['Collected', 'money', 15], ['On time', 'money', 14],
    ['Late', 'money', 14], ['Outstanding', 'money', 15], ['Status', 'text', 16], ['Original promise week', 'text', 16], ['Original date', 'date', 12],
    ['Original amount', 'money', 15], ['Carried forward', 'text', 14], ['Remarks', 'text', 50]];
  return book(`AR review notes by customer ${B.today}.xlsx`, [
    { name: 'By customer and invoice', title: head, cols, rows },
    { name: 'Promise history', title: head, cols: pcols,
      rows: B.promises.map((p) => [p.customer_no, p.name, p.owner, p.invoices.join(', '), p.made_on, p.by, weekLabel(p.week_of), p.promised_on, p.amount,
        p.method ? methodLabel(p.method) : '', p.collected, p.on_time, p.late, p.outstanding, stateLabel(p.state), weekLabel(p.root_week), p.root_on, p.root_amount,
        p.carried ? `Yes, ${p.weeks_carried} week${p.weeks_carried === 1 ? '' : 's'}` : 'No', remarks(p)]) },
  ]);
}
