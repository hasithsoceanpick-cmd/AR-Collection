// Weekly AR review: labels, week helpers and the Excel downloads.
import { writeXlsx, boardTable, boardSummary, COMPANY } from './xlsxStyled';
import { dmy, addDays } from './followup';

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

export const BROKEN_STATUS = { owing: 'Still owing', collected_since: 'Collected since', closed: 'Closed', cancelled: 'Cancelled', kept: 'Kept', in_grace: 'In grace days' };
const invText = (r) => (r.invoices ?? []).map((i) => (typeof i === 'string' ? i : i.doc_no)).join(', ');
const openNow = (r) => (r.invoices ?? []).reduce((a, i) => a + Number(i.remaining_now ?? 0), 0);
const remarks = (r) => [
  r.ended_how === 'revised' ? `Revised to ${r.ended_note}` : r.ended_how ? `${stateLabel(r.ended_how)}: ${r.ended_note ?? ''}` : null,
  (r.revises ?? []).length ? `New date for the promise of ${r.revises.map((x) => `LKR ${Number(x.amount).toLocaleString('en-LK')} by ${dmy(x.promised_on)}`).join('; ')}` : null,
  r.settled ? 'Invoices settled in BC' : null,
].filter(Boolean).join(' · ');

// The weekly summary for the board: summary page, overdue by promise, broken promises, every promise, notes, week by week.
export function downloadWeekly(R, weeks) {
  const t = R.totals; const lw = t.last_week; const ot = R.overdue_totals; const bt = R.broken_totals;
  const asAt = R.live ? `Live figures as at ${dmy(R.as_at)}` : `Review completed by ${R.frozen.by} on ${dmy(R.frozen.at)}; figures as at ${dmy(R.frozen.as_at)}`;
  const sub = `Review week ${weekLong(R.start)} · last week ${weekLong(R.last_start)} · ${asAt}`;
  const title = 'Weekly AR review';
  const pc = (a, b) => pctOf(a, b);
  const sheets = [];
  sheets.push(boardSummary({ name: 'Summary', title, sub, sections: [
    { title: `Overdue and promises, as at ${dmy(R.as_at)}`, lines: [
      { label: 'Total overdue (customers on the AR follow-up list)', amount: ot.overdue, pct: 100, basis: `${ot.invoices} invoices, ${ot.customers} customers` },
      { label: 'of which: promise running', amount: ot.running, pct: pc(ot.running, ot.overdue), basis: 'of total overdue', indent: true },
      { label: 'of which: promised but broken, still owing', amount: ot.broken, pct: pc(ot.broken, ot.overdue), basis: 'of total overdue', indent: true },
      { label: 'of which: no promise', amount: ot.none, pct: pc(ot.none, ot.overdue), basis: `of total overdue; ${ot.customers_none} customers with no promise at all`, indent: true },
    ] },
    { title: `Last week's promises (${weekLabel(R.last_start)})`, lines: [
      { label: "Previous week's promised collection", amount: lw.promised, basis: `${lw.n} promises due last week` },
      { label: 'Actual collection received', amount: lw.collected, pct: lw.pct, basis: 'of promised (achievement)' },
      { label: 'on time', amount: lw.on_time, pct: lw.pct_on_time, basis: 'of promised', indent: true },
      { label: 'late', amount: lw.late, pct: pc(lw.late, lw.promised), basis: 'of promised', indent: true },
      { label: 'Still owing from last week', amount: lw.outstanding, pct: pc(lw.outstanding, lw.promised), basis: 'of promised' },
      { label: 'Moved to a new date, cancelled or closed', amount: lw.moved, pct: pc(lw.moved, lw.promised), basis: 'of promised' },
    ] },
    { title: 'Broken promises, counted at the first promised date', lines: [
      { label: 'Broken promise last week', amount: bt.last_week.broken, pct: bt.last_week.pct, basis: `of LKR ${Number(bt.last_week.promised).toLocaleString('en-LK', { minimumFractionDigits: 2 })} promised for last week` },
      ...(Number(bt.last_week.in_grace) > 0 ? [{ label: 'still within grace days (not counted yet)', amount: bt.last_week.in_grace, basis: 'promised for last week', indent: true }] : []),
      { label: 'Broken promises from weeks before, still owing', amount: bt.before.still_owing, pct: bt.before.pct, basis: `of LKR ${Number(bt.before.promised).toLocaleString('en-LK', { minimumFractionDigits: 2 })} promised before last week` },
      ...bt.weeks.map((w) => ({ label: `Week of ${weekLabel(w.week)}`, amount: w.still_owing, pct: pc(w.still_owing, w.promised), basis: `of LKR ${Number(w.promised).toLocaleString('en-LK', { minimumFractionDigits: 2 })} promised that week`, indent: true })),
      { label: 'Total broken promises', amount: bt.total_broken, pct: pc(bt.total_broken, bt.total_promised), basis: 'of total promised', strong: true },
      { label: 'Total promised (the base)', amount: bt.total_promised, basis: 'last week and every week before, by first promised date' },
    ] },
    { title: `This week (${weekLabel(R.start)})`, lines: [
      { label: 'Carried forward from earlier weeks, owing at the start', amount: t.carried.owing_at_start, basis: `${t.carried.n} promises` },
      { label: 'collected this week', amount: t.carried.collected_week, indent: true },
      { label: 'Previous promises still owing (last week + carried forward)', amount: t.previous_outstanding },
      { label: 'New promises made this week', amount: t.new.promised, basis: `${t.new.n} promises` },
      { label: 'New dates given for earlier promises', amount: t.revisions.promised, basis: `${t.revisions.n} promises` },
      { label: 'Due this week and later (promised before)', amount: Number(t.this_week.outstanding) + Number(t.later.outstanding) },
      { label: 'Total outstanding promises', amount: t.outstanding, strong: true, basis: `collected against promises this week: LKR ${Number(t.collected_week).toLocaleString('en-LK', { minimumFractionDigits: 2 })}` },
    ] },
  ] }));

  // overdue by promise: customer by customer, invoice by invoice
  const byCust = new Map();
  for (const l of R.overdue) { if (!byCust.has(l.customer_no)) byCust.set(l.customer_no, []); byCust.get(l.customer_no).push(l); }
  const ovRows = [];
  for (const [no, ls] of byCust) {
    ovRows.push({ group: `${ls[0].name} · ${no}${ls[0].owner ? ` · ${ls[0].owner}` : ''}` });
    for (const l of ls) ovRows.push([l.document_no, l.document_type, l.posting_date, l.due_date, l.days_late, l.remaining, l.running, l.broken, l.none]);
    if (ls.length > 1) {
      const sm = (k) => ls.reduce((a, x) => a + Number(x[k] ?? 0), 0);
      ovRows.push({ sub: `${ls[0].name}`, values: [null, null, null, null, null, sm('remaining'), sm('running'), sm('broken'), sm('none')] });
    }
  }
  sheets.push(boardTable({ name: 'Overdue by promise', title: 'Overdue by promise', sub,
    cols: [['Invoice', 'text', 16], ['Type', 'text', 11], ['Invoice date', 'date', 12], ['Due', 'date', 12], ['Days late', 'int', 9], ['Overdue', 'money', 16],
      ['Promise running', 'money', 16], ['Broken, still owing', 'money', 16], ['No promise', 'money', 16]],
    rows: ovRows, total: [null, null, null, null, null, ot.overdue, ot.running, ot.broken, ot.none],
    note: 'A promise covers its own overdue invoices first, oldest first, up to what it still owes; a promise with no invoices named covers the customer\'s oldest overdue. Same customers as the AR follow-up Worklist.' }));

  // broken promises by first promised week
  const bRows = [];
  const lines = R.broken.filter((b) => Number(b.broken) >= 0.005 || b.in_grace);
  const byWeek = new Map();
  for (const b of lines) { if (!byWeek.has(b.week)) byWeek.set(b.week, []); byWeek.get(b.week).push(b); }
  for (const [wk, ls] of [...byWeek.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    bRows.push({ group: `${wk === R.last_start ? 'Last week' : 'Week'} ${weekLabel(wk)}` });
    for (const b of ls) bRows.push([b.name, b.customer_no, (b.invoices ?? []).join(', '), b.promised_on, b.amount, b.on_time, b.broken, b.still_owing, BROKEN_STATUS[b.status] ?? b.status, b.promised_now, b.by]);
    const sm = (k) => ls.reduce((a, x) => a + Number(x[k] ?? 0), 0);
    bRows.push({ sub: `Week ${weekLabel(wk)}`, values: [null, null, null, null, sm('amount'), sm('on_time'), sm('broken'), sm('still_owing')] });
  }
  sheets.push(boardTable({ name: 'Broken promises', title: 'Broken promises by first promised week', sub,
    cols: [['Customer', 'text', 28], ['No.', 'text', 10], ['Invoices', 'text', 18], ['First promised', 'date', 12], ['Promised', 'money', 15], ['In by the date', 'money', 15],
      ['Broken at the date', 'money', 15], ['Still owing', 'money', 15], ['Status', 'text', 14], ['Promised now', 'date', 12], ['Made by', 'text', 12]],
    rows: bRows, total: [null, null, null, null, null, null, lines.reduce((a, b) => a + Number(b.broken), 0), lines.reduce((a, b) => a + Number(b.still_owing), 0)],
    note: 'Each promise counts in the week of its first promised date, even when a new date was given later. Broken = promised less what came in by the date plus grace days. Still owing = what of that is still owed now (nothing once collected, closed or cancelled).' }));

  // every promise in the review
  const notesBy = {};
  for (const n of R.notes) (notesBy[n.customer_no] ??= []).push(n);
  const noteText = (no) => (notesBy[no] ?? []).map((n) => `${n.doc_no ? `${n.doc_no}: ` : ''}${n.text} (${n.by}, ${dmy(n.at)}${n.cleared_this_week ? ', cleared' : ''})`).join('\n');
  const order = ['last_week', 'carried', 'new', 'this_week', 'later'];
  const pRows = [];
  for (const k of order) {
    const ls = R.rows.filter((r) => r.category === k).sort((a, b) => a.name.localeCompare(b.name) || a.promised_on.localeCompare(b.promised_on));
    if (!ls.length) continue;
    pRows.push({ group: `${CATEGORY[k]} (${ls.length})` });
    for (const r of ls) pRows.push([r.name, invText(r), weekLabel(r.root_week), r.root_on, r.root_amount, r.promised_on, r.amount, r.collected, r.collected_week,
      r.outstanding, pctOf(r.collected, r.amount), stateLabel(r.state) + (r.revision ? ' (new date)' : ''), r.category === 'carried' ? r.weeks_carried : null,
      [remarks(r), noteText(r.customer_no)].filter(Boolean).join('\n')]);
  }
  sheets.push(boardTable({ name: 'Promises', title: 'Promises in this review', sub,
    cols: [['Customer', 'text', 26], ['Invoices', 'text', 16], ['First promise week', 'text', 13], ['First promised', 'date', 11], ['First amount', 'money', 14],
      ['Promised date', 'date', 11], ['Promised', 'money', 14], ['Collected', 'money', 14], ['This week', 'money', 13], ['Outstanding', 'money', 14],
      ['Achieved %', 'pct', 9], ['Status', 'text', 14], ['Weeks carried', 'int', 8], ['Remarks and notes', 'text', 44]],
    rows: pRows, total: null }));

  sheets.push(boardTable({ name: 'Notes this week', title: 'AR review notes this week', sub,
    cols: [['Customer', 'text', 26], ['Invoice', 'text', 13], ['Note', 'text', 56], ['Written by', 'text', 12], ['Written', 'date', 11], ['Due', 'date', 11],
      ['Cleared', 'date', 11], ['How it was resolved', 'text', 30]],
    rows: R.notes.map((n) => [n.name, n.doc_no ?? 'Customer', n.text, n.by, n.at?.slice(0, 10), n.due_on, n.cleared_at?.slice(0, 10), n.cleared_note]), total: null }));

  if (weeks?.weeks?.length) {
    sheets.push(boardTable({ name: 'Week by week', title: 'Promises week by week (by the week due, to date)', sub,
      cols: [['Week (Tue–Mon)', 'text', 16], ['Promises', 'int', 9], ['Promised', 'money', 15], ['On time', 'money', 15], ['Late', 'money', 15], ['Still owing', 'money', 15],
        ['Achieved %', 'pct', 10], ['On time %', 'pct', 10], ['Review completed', 'text', 26]],
      rows: weeks.weeks.map((w) => [weekLabel(w.start), w.n, w.promised, w.on_time, w.late, w.outstanding, w.start === weeks.this_week ? null : w.pct,
        w.start === weeks.this_week ? null : w.pct_on_time, w.completed ? `${w.completed.by}, ${dmy(w.completed.at)}` : '']) }));
  }
  return writeXlsx(`Weekly AR review ${R.start}.xlsx`, sheets, { title: `${title} ${weekLong(R.start)}`, company: COMPANY });
}

// Every AR note and promise, customer by customer and invoice by invoice (board formatting).
export function downloadNotesBook(B) {
  const sub = `Local customers on AR follow-up · downloaded ${dmy(B.today)} · review weeks run Tuesday to Monday`;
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
  const sorted = [...lines.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.doc ? 1 : 0) - (b.doc ? 1 : 0) || String(a.doc).localeCompare(String(b.doc)));
  const rows = [];
  let cur = null;
  for (const l of sorted) {
    if (l.cust !== cur) { rows.push({ group: `${l.name} · ${l.cust}${l.owner ? ` · ${l.owner}` : ''}` }); cur = l.cust; }
    const i = l.doc ? inv[`${l.cust}|${l.doc}`] : null;
    const p = l.promises.length ? live(l.promises) : null;
    const shared = p && p.invoices.length > 1 ? ` (covers ${p.invoices.join(', ')})` : '';
    rows.push([l.doc ?? 'Customer note', i?.posting_date ?? null, i?.original ?? null, i?.remaining ?? null,
      l.notes.filter((n) => !n.cleared_at).map(noteStr).join('\n'), l.notes.filter((n) => n.cleared_at).map(noteStr).join('\n'),
      p ? weekLabel(p.root_week) : null, p?.root_on ?? null, p?.root_amount ?? null, p?.promised_on ?? null, p ? Number(p.amount) : null,
      p?.chain_collected ?? null, p?.outstanding ?? null, p ? stateLabel(p.state) + shared : (l.notes.some((n) => !n.cleared_at) ? 'Open note' : 'Notes cleared'),
      p ? (p.carried ? `Yes, ${p.weeks_carried} wk` : 'No') : null]);
  }
  const cols = [['Invoice No.', 'text', 14], ['Invoice date', 'date', 11], ['Invoice amount', 'money', 14], ['Open now', 'money', 14], ['AR review notes (open)', 'text', 44],
    ['Notes cleared', 'text', 30], ['First promise week', 'text', 13], ['First promised', 'date', 11], ['First amount', 'money', 13], ['Promised now', 'date', 11],
    ['Promised amount', 'money', 13], ['Collected so far', 'money', 13], ['Outstanding', 'money', 13], ['Follow-up status', 'text', 18], ['Carried forward', 'text', 11]];
  const pcols = [['Customer', 'text', 26], ['Invoice(s)', 'text', 18], ['Made on', 'date', 11], ['By', 'text', 11], ['Promise week', 'text', 13], ['Promised date', 'date', 11],
    ['Amount', 'money', 14], ['Collected', 'money', 14], ['On time', 'money', 13], ['Late', 'money', 13], ['Outstanding', 'money', 14], ['Status', 'text', 14],
    ['First promised', 'date', 11], ['Carried forward', 'text', 11], ['Remarks', 'text', 40]];
  return writeXlsx(`AR review notes by customer ${B.today}.xlsx`, [
    boardTable({ name: 'By customer and invoice', title: 'AR review notes and promises by customer and invoice', sub, cols, rows, total: null }),
    boardTable({ name: 'Promise history', title: 'Promise history', sub, cols: pcols,
      rows: B.promises.map((p) => [p.name, p.invoices.join(', '), p.made_on, p.by, weekLabel(p.week_of), p.promised_on, p.amount, p.collected, p.on_time, p.late,
        p.outstanding, stateLabel(p.state), p.root_on, p.carried ? `Yes, ${p.weeks_carried} wk` : 'No', remarks(p)]), total: null }),
  ], { title: 'AR review notes by customer', company: COMPANY });
}
