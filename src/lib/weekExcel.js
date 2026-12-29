// 076: the My week digest as a board-style Excel workbook — a summary page, then one sheet per list.
import { writeXlsx, boardTable, boardSummary } from './xlsxStyled';
import { groupBroken, invoicesOf } from './brokenPromises';

const n = (x) => Number(x ?? 0);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const day = (x) => (x ? String(x).slice(0, 10) : null);

// opts.blob: return { blob, name } (for the email's attachment) instead of downloading
export async function downloadWeek(w, who, opts = {}) {
  const team = !w.owner;
  const sub = `${team ? 'All customers' : `${who}'s customers and customers with no owner`} · as at Monday ${dmy(w.week_start)} · week ${dmy(w.week_start)} to ${dmy(w.week_end)} · LKR`;
  const title = team ? 'Team week' : `My week — ${who}`;
  const od = w.overdue ?? {};
  const due = w.due_week ?? [];
  const prom = w.promises_week ?? [];
  const broken = w.broken ?? [];
  const lw = w.last_week ?? {};
  const chase = w.chase ?? [];
  const sum = (l, f) => l.reduce((a, r) => a + n(f(r)), 0);
  const owed = (r) => Math.max(0, n(r.amount) - n(r.paid));

  const sheets = [boardSummary({ name: 'Summary', title, sub, cols: [['Description', 'text', 56], ['LKR', 'money', 18], ['', 'pct', 2], ['Basis', 'text', 52]], sections: [
    { title: 'This week', lines: [
      { label: `Overdue to collect (${n(od.invoices)} invoices)`, amount: n(od.amount), basis: `${n(od.customers)} customer(s), overdue in the BC ledger as at Monday` },
      { label: 'Overdue last Monday', amount: n(od.prev_amount), indent: true, basis: 'The same figure a week earlier' },
      { label: 'Change', amount: n(od.amount) - n(od.prev_amount), indent: true, basis: 'Negative = less overdue than last week' },
      { label: `Invoices falling due this week (${due.length})`, amount: sum(due, (r) => r.amount), basis: 'Due date Monday to Sunday' },
      { label: `Promises due this week (${prom.length})`, amount: sum(prom, (r) => r.amount), basis: 'Promised date Monday to Sunday' },
      { label: `Promises broken, still owed (${broken.length} promises, ${groupBroken(broken).length} customers)`, amount: sum(broken, owed), basis: 'Promised date passed, not paid in full as at Monday' },
    ] },
    { title: 'Last week', lines: [
      { label: `Collected ${dmy(lw.from)} – ${dmy(lw.to)} (${n(lw.payments)})`, amount: n(lw.collected), basis: 'Payments posted in BC' },
      { label: `Promises due (${n(lw.promises)})`, amount: n(lw.promised) },
      { label: `Promises kept (${n(lw.kept)})`, amount: n(lw.kept_amount), basis: 'Paid in full by the promised date' },
    ] },
  ] })];

  if (team && (w.by_owner ?? []).length) {
    sheets.push(boardTable({ name: 'By salesperson', title: 'By salesperson', sub,
      cols: [['Salesperson', 'text', 26], ['Overdue', 'money', 16], ['Due this week (no.)', 'int', 12], ['Due this week', 'money', 16],
        ['Promises due (no.)', 'int', 12], ['Promises due', 'money', 16], ['Broken (no.)', 'int', 10], ['Broken, still owed', 'money', 16]],
      rows: w.by_owner.map((r) => [r.name, n(r.overdue), n(r.due_n), n(r.due), n(r.prom_n), n(r.prom), n(r.broken_n), n(r.broken)]) }));
  }
  sheets.push(boardTable({ name: 'Chase first', title: 'Chase first', sub: `${sub} · overdue, no promise and no contact in the last 14 days (top 5)`,
    cols: [['Customer no.', 'text', 14], ['Customer', 'text', 34], ['Overdue', 'money', 16], ['Oldest (days)', 'int', 12], ['Last contact', 'date', 13]],
    rows: chase.map((r) => [r.customer_no, r.name, n(r.amount), n(r.oldest), day(r.last_contact)]) }));
  // 084: one line per customer (days late from the oldest promise), then the promises invoice by invoice
  const byCust = groupBroken(broken);
  sheets.push(boardTable({ name: 'Promises broken', title: 'Promises broken, by customer', sub: `${sub} · days late from the customer's oldest broken promise`,
    cols: [['Customer no.', 'text', 14], ['Customer', 'text', 34], ['Promises', 'int', 10], ['Invoices', 'int', 10], ['Oldest promise', 'date', 14],
      ['Promised', 'money', 16], ['Paid', 'money', 16], ['Still owed', 'money', 16], ['Days late', 'int', 10]],
    rows: byCust.map((g) => [g.customer_no, g.name, g.promises.length, g.invoices, day(g.oldest), g.amount, g.paid, g.owed, g.days_late]) }));
  const invRows = [];
  for (const g of byCust) {
    invRows.push({ group: `${g.name} (${g.customer_no}) · ${g.promises.length} promise(s)` });
    for (const r of g.promises) invRows.push([g.customer_no, invoicesOf(r).join(', '), day(r.promised_on), n(r.amount), n(r.paid), owed(r), n(r.days_late)]);
  }
  sheets.push(boardTable({ name: 'Broken by invoice', title: 'Promises broken, invoice by invoice', sub,
    cols: [['Customer no.', 'text', 14], ['Invoice(s)', 'text', 34], ['Promised on', 'date', 13], ['Promised', 'money', 16], ['Paid', 'money', 16], ['Still owed', 'money', 16], ['Days late', 'int', 10]],
    rows: invRows }));
  sheets.push(boardTable({ name: 'Promises this week', title: 'Promises due this week', sub,
    cols: [['Promised on', 'date', 13], ['Customer no.', 'text', 14], ['Customer', 'text', 34], ['Invoices', 'text', 30], ['Amount', 'money', 16]],
    rows: prom.map((r) => [day(r.promised_on), r.customer_no, r.name, r.invoices ?? '', n(r.amount)]) }));
  sheets.push(boardTable({ name: 'Due this week', title: 'Invoices falling due this week', sub,
    cols: [['Due date', 'date', 13], ['Customer no.', 'text', 14], ['Customer', 'text', 34], ['Invoice', 'text', 16], ['Amount', 'money', 16]],
    rows: due.map((r) => [day(r.due_date), r.customer_no, r.name, r.document_no, n(r.amount)]) }));
  sheets.push(boardTable({ name: 'Overdue', title: 'Overdue by customer', sub,
    cols: [['Customer no.', 'text', 14], ['Customer', 'text', 34], ...(team ? [['Owner', 'text', 20]] : []), ['Invoices', 'int', 10], ['Oldest (days)', 'int', 12], ['Overdue', 'money', 16]],
    rows: (od.list ?? []).map((r) => [r.customer_no, r.name, ...(team ? [r.owner ?? 'Unassigned'] : []), n(r.invoices), n(r.oldest), n(r.amount)]) }));

  const safe = String(who).replace(/[^\w -]/g, '').trim() || 'week';
  const name = `My week ${safe} ${w.week_start}.xlsx`;
  const blob = await writeXlsx(name, sheets, { title, company: 'Oceanpick (Pvt) Ltd', noDownload: !!opts.blob });
  return opts.blob ? { blob, name, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } : null;
}
