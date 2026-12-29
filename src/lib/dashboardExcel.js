// The dashboard as a board-ready Excel workbook: a summary page, then one sheet per dashboard figure.
import { writeXlsx, boardTable, boardSummary, COMPANY } from './xlsxStyled';
import { driverSummary, DRIVER_PARTS } from '../components/DashDrivers';
import { onWayGroups, itemRef, itemStatus } from '../components/DashOnWay';
import { ref } from './format';
import { KIND_LABEL } from './workflow';
import { creditTotals } from '../components/DashCredit';
import { gradeTotals, gradeMeans } from './creditSummary';

const n = (x) => Number(x ?? 0);
const pct = (a, b) => (b > 0 ? (100 * a) / b : null);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const day = (x) => (x ? String(x).slice(0, 10) : null);
const band = (p) => (p == null ? '' : p <= 15 ? 'Good' : p <= 30 ? 'Watch' : 'Behind');

// d: cc_dashboard, ar: cc_ar_worklist, more: cc_dashboard_more, ratio: cc_dashboard_ratio, drivers: collections with drivers,
// onWay: cc_dashboard_on_way, uploads: cc_bc_upload_dates, credit: { data: cc_credit_limits, all: summarise() }
export async function downloadDashboard({ d, ar, more, ratio, drivers, onWay, uploads, credit }) {
  const now = new Date();
  const stamp = `${dmy(new Date(now.getTime() + 5.5 * 3600e3).toISOString())} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const sub = `As at ${stamp} · amounts in LKR`;
  const sheets = [];

  // receivables (the Net receivable tile)
  const rows = ar?.rows ?? [];
  const sum = (k) => rows.reduce((a, r) => a + n(r[k]), 0);
  const overdue = sum('overdue'); const net = sum('net'); const onWayAmt = sum('on_way');
  const other = Math.max(0, overdue - net - onWayAmt);
  const unid = n(more?.unidentified?.amount);
  const netRecv = Math.max(0, overdue - unid);
  const chase = net - Math.min(unid, net);

  // this week and the 13 weeks
  const avg = n(d?.average);
  const tw = d?.this_week ?? {};
  const weeks = d?.by_week ?? [];

  // promises: last 4 weeks
  const pw = more?.promises ?? [];
  const pTot = pw.reduce((a, w) => ({ amount: a.amount + n(w.amount), hit: a.hit + n(w.hit_amount), today: a.today + n(w.today_amount ?? w.hit_amount),
    n: a.n + n(w.n), hitN: a.hitN + n(w.hit_n), todayN: a.todayN + n(w.today_n ?? w.hit_n) }), { amount: 0, hit: 0, today: 0, n: 0, hitN: 0, todayN: 0 });

  // ratio: the current week
  const rw = ratio?.weeks ?? [];
  const rNow = rw[rw.length - 1];

  // drivers
  const { drivers: drv, tot: dTot } = driverSummary(drivers ?? []);

  // credit limits (the Credit summary groups, worst first)
  const cr = credit?.all ? creditTotals(credit.all) : null;
  const crAsAt = credit?.data?.as_at;
  const gr = credit?.all ? gradeTotals(credit.all) : null;
  const gCfg = credit?.data?.settings ?? {};

  // money on its way
  const customers = new Set(rows.map((r) => r.customer_no));
  const groups = onWayGroups(onWay ?? [], customers);

  sheets.push(boardSummary({ name: 'Summary', title: 'Collections dashboard', sub, sections: [
    { title: 'Receivables (overdue on AR follow-up)', lines: [
      { label: `Overdue (${rows.length} customer${rows.length === 1 ? '' : 's'})`, amount: overdue, pct: 100, basis: 'Overdue in the BC customer ledger, AR follow-up customers' },
      { label: 'Money on its way', amount: onWayAmt, pct: pct(onWayAmt, overdue), indent: true, basis: 'In the app, not in the BC ledger upload yet (see the Money on its way sheet)' },
      { label: 'Credits and disputes', amount: other, pct: pct(other, overdue), indent: true, basis: 'Unapplied credits and disputed invoices' },
      { label: 'Still to chase', amount: chase, pct: pct(chase, overdue), indent: true, basis: 'Overdue with nothing on its way' },
      { label: 'Received, not identified', amount: unid, pct: pct(unid, overdue), basis: `${n(more?.unidentified?.n)} bank credit(s) not matched to a customer${more?.unidentified?.oldest ? `, oldest ${dmy(more.unidentified.oldest)}` : ''}` },
      { label: 'Net receivable', amount: netRecv, pct: pct(netRecv, overdue), strong: true, basis: 'Overdue less received but not identified' },
    ] },
    { title: `Collections this week (${dmy(tw.from)} – ${dmy(tw.to)})`, lines: [
      { label: 'Collected so far', amount: n(tw.total), pct: pct(n(tw.total), avg), basis: '% = of the weekly average' },
      { label: 'Identified', amount: n(tw.total) - n(tw.unidentified), indent: true },
      { label: 'Not identified yet', amount: n(tw.unidentified), indent: true },
      { label: 'Weekly average', amount: avg, strong: true, basis: `Last 13 full weeks, ${dmy(d?.from)} – ${dmy(d?.to)}` },
    ] },
    { title: 'Promises to pay (last 4 weeks)', lines: [
      { label: 'Promised', amount: pTot.amount, basis: `${pTot.n} promise(s)` },
      { label: 'Kept on time', amount: pTot.hit, pct: pct(pTot.hit, pTot.amount), indent: true, basis: `${pTot.hitN} promise(s), paid in full on or before the promised date` },
      { label: 'Paid by today', amount: pTot.today, pct: pct(pTot.today, pTot.amount), indent: true, basis: `${pTot.todayN} promise(s), paid in full by today` },
    ] },
    ...(rNow ? [{ title: 'Net receivable as % of monthly sales (this week)', lines: [
      { label: 'Net receivable', amount: n(rNow.net ?? rNow.overdue) },
      { label: 'Average monthly sales', amount: n(rNow.monthly), basis: `Local sales ${dmy(rNow.sales_from)} – ${dmy(rNow.sales_to)} ÷ 3` },
      { label: `Net receivable ÷ monthly sales (${band(rNow.pct == null ? null : Number(rNow.pct))})`, pct: rNow.pct == null ? null : Number(rNow.pct), strong: true,
        basis: rNow.pct == null ? '' : `≈ ${Math.round((Number(rNow.pct) * 30) / 100)} days of sales overdue and unpaid. Good ≤ 15%, Watch 15–30%, Behind > 30%` },
    ] }] : []),
    ...(cr ? [{ title: `Credit limits (customers who owe, against their credit limit, as at ${dmy(crAsAt)})`, lines: [
      ...cr.g.map((x) => ({ label: `${x.label} (${x.n} customer${x.n === 1 ? '' : 's'})`, amount: x.owed, pct: x.lim > 0 ? pct(x.owed, x.lim) : null, indent: true,
        basis: `Owed; % = of their credit limits, LKR ${Math.round(x.lim).toLocaleString('en-US')}. Overdue LKR ${Math.round(x.overdue).toLocaleString('en-US')}` })),
      { label: `Owed above the credit limits (${cr.overN} of ${cr.total} customers)`, amount: cr.overBy, strong: true, basis: 'Exceeded - no credit allowed and Exceeded: what they owe above their limits (see the Credit limits sheet)' },
    ] }] : []),
    // 087: the same customers by payment grade
    ...(gr ? [{ title: `Customer grades (customers who owe, by how they pay, as at ${dmy(crAsAt)})`, lines: [
      ...gr.map((x) => ({ label: `Grade ${x.g}: ${gradeMeans(x.g, gCfg)} (${x.n} customer${x.n === 1 ? '' : 's'})`, amount: x.owed, pct: pct(x.n, cr.total), indent: true,
        basis: `Owed; % = of the ${cr.total} customers who owe. ${x.overN} over their limit${x.overN ? ` by LKR ${Math.round(x.overBy).toLocaleString('en-US')}` : ''}` })),
      { label: `All customers who owe (${cr.total})`, amount: gr.reduce((a, x) => a + x.owed, 0), pct: cr.total ? 100 : null, strong: true,
        basis: 'Grade = average days to pay against their terms over the last 12 months (Credit limits settings). Each customer\'s grade is on the Credit limits sheet' },
    ] }] : []),
    { title: 'Driver collections (cheques still with the drivers)', lines: [
      ...DRIVER_PARTS.map(([st, l]) => ({ label: l, amount: dTot[st].amount, pct: pct(dTot[st].amount, dTot.total), indent: true, basis: `${dTot[st].n} cheque collection(s)` })),
      { label: 'Total with the drivers', amount: dTot.total, pct: 100, strong: true, basis: `${dTot.n} cheque collection(s), ${drv.length} driver(s)` },
    ] },
  ] }));

  sheets.push(boardTable({ name: 'Weekly collections', title: 'Collections by week', sub: `${sub} · Monday–Sunday weeks; the weekly average is LKR ${avg.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    cols: [['Week from', 'date', 12], ['Week to', 'date', 12], ['Collected', 'money', 16], ['Identified', 'money', 16], ['Not identified yet', 'money', 16], ['% of average', 'pct', 12]],
    rows: [...weeks, { ...tw, current: true }].map((w) => [day(w.from), day(w.to), n(w.total), n(w.total) - n(w.unidentified), n(w.unidentified), pct(n(w.total), avg)]),
    note: 'The last row is this week so far. Collections are every bank credit on the statements, identified or not, plus cash finance received; internal transfers, "Other" and money from customers hidden from AR follow-up are left out.' }));

  if (rw.length) {
    sheets.push(boardTable({ name: 'Net receivable %', title: 'Net receivable as % of average monthly sales', sub,
      cols: [['Week from', 'date', 12], ['Overdue', 'money', 15], ['Not identified', 'money', 15], ['Net receivable', 'money', 15], ['Sales from', 'date', 12], ['Sales to', 'date', 12],
        ['Sales (13 weeks)', 'money', 16], ['Monthly sales', 'money', 15], ['%', 'pct', 9], ['Days', 'int', 7], ['Reading', 'text', 10]],
      rows: rw.map((w) => { const p = w.pct == null ? null : Number(w.pct);
        return [day(w.from), n(w.overdue), n(w.unidentified), n(w.net ?? w.overdue), day(w.sales_from), day(w.sales_to), n(w.sales), n(w.monthly), p, p == null ? null : Math.round((p * 30) / 100), band(p)]; }),
      total: null, note: '% = net receivable ÷ (local sales in the 13 weeks before the week ÷ 3). Days ≈ % × 30 ÷ 100. Good ≤ 15%, Watch 15–30%, Behind > 30%.' }));
  }

  if (pw.length) {
    sheets.push(boardTable({ name: 'Promises', title: 'Promises to pay by week', sub,
      cols: [['Week from', 'date', 12], ['Week to', 'date', 12], ['Promises', 'int', 10], ['Promised', 'money', 16], ['Kept on time', 'money', 16], ['Kept on time %', 'pct', 12], ['Paid by today', 'money', 16], ['Paid by today %', 'pct', 12]],
      rows: pw.map((w) => [day(w.from), day(w.to), n(w.n), n(w.amount), n(w.hit_amount), pct(n(w.hit_amount), n(w.amount)), n(w.today_amount ?? w.hit_amount), pct(n(w.today_amount ?? w.hit_amount), n(w.amount))]),
      total: [null, null, pTot.n, pTot.amount, pTot.hit, pct(pTot.hit, pTot.amount), pTot.today, pct(pTot.today, pTot.amount)],
      note: 'Every promise counts in the week of its promised date. Kept on time = paid in full on or before the promised date; paid by today = paid in full by today, however late. Customers hidden from AR follow-up are left out.' }));
  }

  // credit limits: each group, then its customers (worst first, as on Credit limits → Credit summary)
  if (cr) {
    const cRows = [];
    for (const x of cr.g) {
      const list = credit.all.filter((y) => y.status === x.k);
      if (!list.length) continue;
      cRows.push({ group: `${x.label} · ${x.n} customer${x.n === 1 ? '' : 's'}` });
      for (const y of list) {
        cRows.push([y.r.customer_no, y.r.name, y.r.type ?? '', y.r.grade ?? '', y.lim, y.from === 'Approved' ? 'Approved' : 'Recommended', y.owed, y.overdue,
          y.used == null ? null : 100 * y.used, y.lim - y.owed]);
      }
      cRows.push({ sub: `${x.label} total`, values: [null, null, null, null, x.lim, null, x.owed, x.overdue, x.lim > 0 ? pct(x.owed, x.lim) : null, x.lim - x.owed] });
    }
    const all = credit.all; const tl = all.reduce((a, y) => a + y.lim, 0); const to = all.reduce((a, y) => a + y.owed, 0);
    sheets.push(boardTable({ name: 'Credit limits', title: 'Credit limits: customers who owe, against their credit limit', sub: `${sub} · ledger as at ${dmy(crAsAt)}`,
      cols: [['Customer no.', 'text', 11], ['Customer', 'text', 32], ['Type', 'text', 10], ['Grade', 'text', 7], ['Credit limit', 'money', 14], ['Limit from', 'text', 12],
        ['Owed', 'money', 15], ['Overdue', 'money', 15], ['% of limit used', 'pct', 11], ['Headroom / (over)', 'money', 15]],
      rows: cRows, total: [null, null, null, null, tl, null, to, all.reduce((a, y) => a + y.overdue, 0), tl > 0 ? pct(to, tl) : null, tl - to],
      note: 'Credit limit = the limit approved in the app, otherwise the recommended one. Exceeded - no credit allowed = a limit of 0 and something owed. '
        + `About to exceed = owing ${Math.round(n(credit.data?.settings?.warn_pct ?? 0.8) * 100)}% of the limit or more. The same as Credit limits → Credit summary.` }));
  }

  // drivers: by driver, then every receipt
  const dRows = [];
  for (const x of drv) {
    dRows.push({ group: `${x.name} · ${x.n} collection${x.n === 1 ? '' : 's'}` });
    for (const c of x.items.slice().sort((a, b) => String(a.collection_date ?? a.created_at).localeCompare(String(b.collection_date ?? b.created_at)))) {
      const amt = n(c.collected_amount ?? c.expected_amount);
      dRows.push([ref(c.id), c.customer_name, c.customer_no ?? '', c.invoice_refs ?? '', day(c.collection_date), DRIVER_PARTS.find(([s]) => s === c.status)?.[1] ?? c.status,
        c.status === 'assigned' ? amt : null, c.status === 'collected' ? amt : null, c.status === 'received' ? amt : null, amt]);
    }
    dRows.push({ sub: `${x.name} total`, values: [null, null, null, null, null, null, x.assigned.amount, x.collected.amount, x.received.amount, x.total] });
  }
  sheets.push(boardTable({ name: 'Driver collections', title: 'Driver collections: cheques still with the drivers', sub,
    cols: [['Ref', 'text', 11], ['Customer', 'text', 30], ['Customer no.', 'text', 11], ['Invoices', 'text', 22], ['Collection date', 'date', 12], ['Status', 'text', 18],
      ['To collect', 'money', 14], ['Collected, to hand in', 'money', 14], ['To deposit', 'money', 14], ['Total', 'money', 15]],
    rows: dRows, total: [null, null, null, null, null, null, dTot.assigned.amount, dTot.collected.amount, dTot.received.amount, dTot.total] }));

  // money on its way
  const wRows = [];
  for (const g of groups) {
    wRows.push({ group: `${g.label} · ${g.list.length}` });
    for (const w of g.list) wRows.push([itemRef(w), day(w.at), w.customer_name, w.customer_no, w.src === 'payhere' ? 'PayHere' : KIND_LABEL[w.kind] ?? w.kind, itemStatus(w), w.driver ?? '', (w.docs ?? []).join(', '), n(w.amount)]);
    wRows.push({ sub: 'Subtotal', values: [null, null, null, null, null, null, null, null, g.amount] });
  }
  sheets.push(boardTable({ name: 'Money on its way', title: 'Money on its way: item by item', sub,
    cols: [['Ref', 'text', 13], ['Date', 'date', 11], ['Customer', 'text', 30], ['Customer no.', 'text', 11], ['Type', 'text', 10], ['Status', 'text', 16], ['Driver', 'text', 14], ['BC document', 'text', 16], ['LKR', 'money', 15]],
    rows: wRows, total: [null, null, null, null, null, null, null, null, groups.reduce((a, g) => a + g.amount, 0)],
    note: 'Recorded in the app but not in the BC customer ledger upload yet, for the customers on AR follow-up\'s overdue list (as the dashboard tile).' }));

  if (uploads?.length) {
    const team = { sales: 'Customers page (Sales)', finance: 'Business Central tab (Finance)', cards: 'PayHere and merchant (Finance)' };
    sheets.push(boardTable({ name: 'Upload dates', title: 'Latest uploads', sub,
      cols: [['Uploaded on', 'text', 30], ['File', 'text', 40], ['Last uploaded', 'text', 18], ['By', 'text', 16], ['From', 'text', 40], ['Rows', 'int', 9]],
      rows: uploads.map((u) => [team[u.team] ?? u.team, u.label, u.done_at ? `${dmy(u.done_at)} ${new Date(u.done_at).toTimeString().slice(0, 5)}` : 'Not uploaded yet', u.by ?? '', u.file ?? '', u.rows ? Number(u.rows) : null]),
      total: null }));
  }

  return writeXlsx(`Collections dashboard ${dmy(new Date(now.getTime() + 5.5 * 3600e3).toISOString()).replace(/\//g, '-')}.xlsx`, sheets, { title: 'Collections dashboard', company: COMPANY });
}

