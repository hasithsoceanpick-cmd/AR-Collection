// 077: Credit limits as board-style Excel workbooks — the approved limits to enter in BC, and the calculator list.
import { writeXlsx, boardTable } from './xlsxStyled';

const n = (x) => Number(x ?? 0);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function bcAction(r) {
  const a = n(r.approved);
  if (a === 0) return 'Block the customer (0 in BC means unlimited)';
  if (r.bc_limit != null && Math.abs(n(r.bc_limit) - a) < 0.5) return 'Already in BC';
  return r.bc_limit == null ? 'Enter in Credit Limit (LCY)' : `Change Credit Limit (LCY) from ${n(r.bc_limit).toLocaleString('en-LK')}`;
}

// The approved limits: one row per customer, for entering in BC (Customer card → Credit Limit (LCY)).
export async function downloadForBc(rows, data) {
  const list = rows.filter((r) => r.approved != null).sort((a, b) => a.customer_no.localeCompare(b.customer_no));
  const sub = `Approved in the app · calculator as at ${dmy(data.as_at)} · LKR`;
  const sheets = [boardTable({ name: 'For BC', title: 'Credit limits to enter in Business Central', sub,
    cols: [['No.', 'text', 12], ['Name', 'text', 36], ['Credit Limit (LCY)', 'money', 18], ['What to do in BC', 'text', 40], ['BC now', 'money', 16],
      ['Grade', 'text', 8], ['Recommended', 'money', 16], ['Approved by', 'text', 16], ['Approved on', 'date', 13], ['Note', 'text', 30]],
    rows: list.map((r) => [r.customer_no, r.name, n(r.approved), bcAction(r), r.bc_limit == null ? null : n(r.bc_limit), r.approved_grade ?? r.grade,
      r.approved_rec == null ? null : n(r.approved_rec), r.approved_by ?? '', r.approved_at ? String(r.approved_at).slice(0, 10) : null, r.approved_note ?? '']),
    note: 'In BC: Customer card → Credit Limit (LCY). Set Credit Warnings to Both Warnings in Sales & Receivables Setup. A limit of 0 in BC means unlimited, so for no credit block the customer instead of typing 0.' })];
  await writeXlsx(`Credit limits for BC ${data.as_at}.xlsx`, sheets, { title: 'Credit limits for BC', company: 'Oceanpick (Pvt) Ltd' });
}

// The calculator list as filtered on screen, with the workings and the 12 months of net sales.
export async function downloadAll(rows, data, type) {
  const c = data.settings;
  const months = (data.months ?? []).map((iso) => { const [y, m] = iso.split('-'); return `${MON[Number(m) - 1]} ${y}`; });
  const sub = `${type || 'All'} customers · 12 months ${dmy(data.from)} to ${dmy(data.as_at)} · ${c.months} busiest months, ${c.buffer} buffer days, `
    + `A/B/C up to ${c.a_late}/${c.b_late}/${c.c_late} days late (×${c.mult_a}/${c.mult_b}/${c.mult_c}, D ×${c.mult_d}), rounded up to ${n(c.round_to).toLocaleString('en-LK')}, hold over ${c.hold_days} days · LKR`;
  const sheets = [boardTable({ name: 'Credit limits', title: 'Credit limit calculator', sub,
    cols: [['No.', 'text', 11], ['Name', 'text', 32], ['Type', 'text', 9], ['Terms days', 'int', 8], ['Terms from', 'text', 9],
      ...months.map((m) => [m, 'money', 12]),
      ['Months with purchases', 'int', 10], ['Busiest-months average', 'money', 14], ['Days they may owe', 'int', 9], ['Base limit', 'money', 14],
      ['Paid in the 12 months', 'money', 14], ['Average days to pay', 'int', 9], ['Days late', 'int', 8], ['Grade', 'text', 7], ['Multiplier', 'text', 8],
      ['Recommended limit', 'money', 14], ['Owed on the as-at date', 'money', 14], ['Oldest unpaid (days)', 'int', 9], ['On hold', 'text', 8],
      ['Approved limit', 'money', 14], ['BC limit', 'money', 14]],
    rows: rows.map((r) => [r.customer_no, r.name, r.type, n(r.terms), r.terms_src === 'app' ? 'App' : r.terms_src === 'bc' ? 'BC' : 'Default',
      ...(r.months ?? []).map(Number),
      n(r.months_n), n(r.busy), n(r.days_owe), n(r.base), n(r.paid), r.avg_days == null ? null : Math.round(n(r.avg_days)), r.late == null ? null : Math.round(n(r.late)),
      r.grade, `×${n(r.mult)}`, n(r.recommended), n(r.owed), r.oldest == null ? null : n(r.oldest), r.hold ? 'Yes' : '',
      r.approved == null ? null : n(r.approved), r.bc_limit == null ? null : n(r.bc_limit)]),
    note: 'Base limit = busiest-months average × (terms + buffer days) ÷ 30. Grade from the average days to pay vs terms, weighted by amount (credit memos left out). Limit = base × multiplier, rounded up; 0 = no credit. From the BC Detailed Customer Ledger Entries uploaded to the app.' })];
  await writeXlsx(`Credit limit calculator ${data.as_at}.xlsx`, sheets, { title: 'Credit limit calculator', company: 'Oceanpick (Pvt) Ltd' });
}
