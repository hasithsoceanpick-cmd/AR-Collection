// The AR follow-up meeting Excel: "Overdue invoices" (with promise date, note and remarks to fill in at the meeting),
// "Customer Balances" and "Customer Ageing", and reading the filled-in "Overdue invoices" sheet back.
import { COMPANY, NAVY, INK, MUTED, RULE, BAND, FMT } from './xlsxStyled';
import { reviewSummary } from './arSummary';

const SHEET = 'Overdue invoices';
const Q = `'${SHEET}'`;
const KEYS = ['This week', 'This Friday', 'Month end', 'Next week'];

const iso = (d) => d.toISOString().slice(0, 10);
const at = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
// The promise key dates for a download on day t: this week and this Friday are the coming Friday (today if it is Friday),
// next week is the Friday after, month end the month's last day.
export function keyDates(t) {
  const d = at(t);
  const fri = new Date(d); fri.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  const next = new Date(fri); next.setUTCDate(fri.getUTCDate() + 7);
  const me = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { 'This week': iso(fri), 'This Friday': iso(fri), 'Month end': iso(me), 'Next week': iso(next) };
}
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
// The date a Note's key word stands for (null when the note isn't a key word).
export function keyOf(note, keys) {
  const n = norm(note);
  if (n === 'month end' || n === 'end of the month' || n === 'end of month') return keys['Month end'];
  if (n === 'next week') return keys['Next week'];
  if (n === 'this week') return keys['This week'];
  if (n === 'this friday') return keys['This Friday'];
  return null;
}
const dateF = (iso8) => { const [y, m, d] = iso8.split('-').map(Number); return `DATE(${y},${m},${d})`; };

// styles
const head = (num) => ({ font: { b: true, sz: 10, color: 'FFFFFF' }, fill: NAVY, align: { h: num ? 'right' : 'left', v: 'center', wrap: true }, border: { bottom: 'thin', top: 'thin' }, borderColor: NAVY });
const cellS = (k, zebra, extra = {}) => ({
  font: { sz: 10, color: INK, ...(extra.font ?? {}) }, fmt: k === 'text' ? undefined : FMT[k],
  align: { h: ['money', 'int', 'pct'].includes(k) ? 'right' : k === 'date' ? 'center' : 'left', v: 'top', wrap: k === 'text' },
  border: extra.border ?? { bottom: 'hair' }, borderColor: RULE, ...(zebra ? { fill: BAND } : {}), ...(extra.fill ? { fill: extra.fill } : {}),
});
const tot = (k) => cellS(k, false, { font: { b: true, color: 'FFFFFF' }, fill: NAVY, border: { top: 'thin', bottom: 'double' } });
const V = (k, v, zebra, extra) => ({ v: v ?? null, t: k === 'date' ? (v ? 'd' : 's') : ['money', 'int', 'pct'].includes(k) ? 'n' : 's', s: cellS(k, zebra, extra) });
const F = (k, f, v, zebra, extra) => ({ f, v: v ?? null, t: k === 'date' && typeof v === 'string' && /^\d{4}-/.test(v) ? 'd' : undefined, s: cellS(k, zebra, extra) });
const title = (v, sz, color, b = true, i = false) => ({ v, s: { font: { b, i, sz, color }, align: { v: 'center' } } });

// invoices: [{ customer_no, name, document_no, posting_date, due_date, days_late, remaining, running, broken, none }]
// marks: { 'customer|doc': { note, remark, promise_on } }
// mode: 'meeting' (062: note, remark and running promise date filled in), 'blank' (the AR review sheet to fill in at the
// meeting: J "Promises", K/L/M empty), 'review' (a completed review: J "Amount" promised, K the promise date, L/M as
// recorded, N the follow-up status; invoices carry promise_on, note, remark and status).
export function meetingSheets({ invoices, marks = {}, t, filterText, mode = 'meeting' }) {
  const keys = keyDates(t);
  const list = [...invoices].sort((a, b) => a.customer_no.localeCompare(b.customer_no, undefined, { numeric: true })
    || String(a.due_date).localeCompare(String(b.due_date)) || a.document_no.localeCompare(b.document_no, undefined, { numeric: true }));
  const first = 7; const last = first + list.length - 1; const end = Math.max(last, first);
  const R = (c) => `${Q}!$${c}$${first}:$${c}$${end}`;

  // ----- sheet 1: Overdue invoices --------------------------------------------------------------------
  const rows = [];
  rows.push({ h: 24, cells: [title(COMPANY, 15, NAVY), ...Array(9).fill(null), { v: 'Promise date key', s: { font: { b: true, sz: 10, color: NAVY } } }] });
  rows.push({ h: 20, cells: [title(SHEET, 12, INK), ...Array(9).fill(null), V('date', keys['This week']), { v: '◄ This week', s: { font: { sz: 9, color: MUTED } } }] });
  rows.push({ h: 16, cells: [title(`As at ${t.split('-').reverse().join('/')} · ${filterText}`, 9, MUTED, false, true), ...Array(9).fill(null), V('date', keys['This Friday']), { v: '◄ This Friday', s: { font: { sz: 9, color: MUTED } } }] });
  rows.push({ cells: [...Array(10).fill(null), V('date', keys['Month end']), { v: '◄ Month end', s: { font: { sz: 9, color: MUTED } } }] });
  rows.push({ cells: [...Array(10).fill(null), V('date', keys['Next week']), { v: '◄ Next week', s: { font: { sz: 9, color: MUTED } } }] });
  const cols = [['Customer', 'text', 30], ['No.', 'text', 11], ['Invoice', 'text', 12], ['Invoice date', 'date', 12], ['Due', 'date', 12], ['Days past due', 'int', 9],
    ['Overdue', 'money', 15], ['Promise running', 'money', 15], ['Broken', 'money', 14],
    [mode === 'blank' ? 'Promises' : mode === 'review' ? 'Amount' : 'No promise', 'money', 15], ['Promise date', 'date', 14], ['Note', 'text', 34], ['Remarks', 'text', 26],
    ...(mode === 'review' ? [['Follow-up status', 'text', 34]] : [])];
  const jOf = (x) => (mode === 'blank' ? null : mode === 'review' ? (x.promise_on ? Number(x.running ?? 0) : null) : x.none);
  rows.push({ h: 30, cells: cols.map(([l, k]) => ({ v: l, s: head(['money', 'int'].includes(k)) })) });
  const firstRow = {}; const lastRow = {};
  list.forEach((x, i) => {
    const r = first + i; const z = i % 2 === 1;
    const m = mode === 'blank' ? {} : mode === 'review' ? x : (marks[`${x.customer_no}|${x.document_no}`] ?? {});
    const note = m.note ?? null;
    const fallback = m.promise_on ? dateF(m.promise_on) : '"No promise"';
    const f = `IF(OR(TRIM(L${r})="Month end",TRIM(L${r})="End of the month"),$K$4,IF(TRIM(L${r})="Next week",$K$5,IF(TRIM(L${r})="This week",$K$2,IF(TRIM(L${r})="This Friday",$K$3,${fallback}))))`;
    const shown = keyOf(note, keys) ?? m.promise_on ?? 'No promise';
    firstRow[x.customer_no] ??= r; lastRow[x.customer_no] = r;
    const kCell = mode === 'review'
      ? (x.promise_on ? V('date', x.promise_on, z, { font: { b: true } }) : V('text', 'No promise', z, { font: { b: true } }))
      : F('date', f, shown, z, { font: { b: true } });
    rows.push({ cells: [V('text', x.name ?? x.customer_no, z), V('text', x.customer_no, z), V('text', x.document_no, z), V('date', x.posting_date, z), V('date', x.due_date, z),
      V('int', x.days_late, z), V('money', x.remaining, z), V('money', x.running, z), V('money', x.broken, z), V('money', jOf(x), z),
      kCell, V('text', note, z), V('text', m.remark ?? null, z), ...(mode === 'review' ? [V('text', x.status ?? null, z)] : [])] });
  });
  const sum = (k) => list.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const tr = end + 1;
  rows.push({ h: 18, cells: [{ v: 'Total', s: tot('text') }, { v: null, s: tot('text') }, { v: `${list.length} invoices`, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') },
    ...['G', 'H', 'I', 'J'].map((c, i) => ({ f: `SUBTOTAL(9,${c}${first}:${c}${end})`,
      v: i < 3 ? sum(['remaining', 'running', 'broken'][i]) : list.reduce((a, x) => a + Number(jOf(x) ?? 0), 0), s: tot('money') })),
    { v: null, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') }, ...(mode === 'review' ? [{ v: null, s: tot('text') }] : [])] });
  const s1 = { name: SHEET, widths: cols.map((c) => c[2]), rows, merges: ['A1:J1', 'A2:J2', 'A3:J3'], freeze: 6, printTitles: 6,
    autoFilter: `A6:${mode === 'review' ? 'N' : 'M'}${end}`, footer: `${COMPANY} · ${SHEET}`,
    cf: [{ sqref: `K${first}:K${end}`, formula: `K${first}="No promise"`, dxf: { color: '9C0006', fill: 'FFC7CE' } }] };
  if (mode === 'review') s1.merges = ['A1:J1', 'A2:J2', 'A3:J3'];

  // customers, largest outstanding first
  const custs = Object.values(list.reduce((m, x) => {
    const c = (m[x.customer_no] ??= { no: x.customer_no, name: x.name ?? x.customer_no, n: 0, out: 0, broken: 0, b: [0, 0, 0, 0, 0, 0] });
    c.n += 1; c.out += Number(x.remaining ?? 0); c.broken += Number(x.broken ?? 0);
    const d = Number(x.days_late ?? 0);
    const bi = d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : d <= 180 ? 3 : d <= 365 ? 4 : 5;
    c.b[bi] += Number(x.remaining ?? 0);
    return m;
  }, {})).sort((a, b) => b.out - a.out || a.name.localeCompare(b.name));
  const total = custs.reduce((a, c) => a + c.out, 0);
  const goto = (c) => `${Q}!A${firstRow[c.no]}:M${lastRow[c.no]}`;
  const link = (z) => ({ v: 'Go to invoices ›', s: cellS('text', z, { font: { u: true, color: '1F4E9D' } }) });
  const band3 = (name, sub, w) => [
    { h: 24, cells: [title(COMPANY, 15, NAVY)] }, { h: 20, cells: [title(name, 12, INK)] }, { h: 16, cells: [title(sub, 9, MUTED, false, true)] }];
  const asAt = `As at ${t.split('-').reverse().join('/')} · ${filterText}`;

  // ----- sheet 2: Customer Balances --------------------------------------------------------------------
  const r2 = [...band3('Outstanding balance by customer (largest to smallest)', asAt), { h: 8, cells: [] }];
  const c2 = [['Rank', 'int', 7], ['Customer', 'text', 34], ['No.', 'text', 11], ['Invoices', 'int', 9], ['Outstanding', 'money', 16], ['Broken promise', 'money', 15], ['% of total', 'pct', 10], ['Invoices', 'text', 16]];
  r2.push({ h: 30, cells: c2.map(([l, k]) => ({ v: l, s: head(['money', 'int', 'pct'].includes(k)) })) });
  const f2 = 6; const l2 = f2 + custs.length - 1; const t2 = Math.max(l2, f2) + 1;
  const links2 = [];
  custs.forEach((c, i) => {
    const r = f2 + i; const z = i % 2 === 1;
    r2.push({ cells: [V('int', i + 1, z), V('text', c.name, z), V('text', c.no, z),
      F('int', `COUNTIFS(${R('B')},C${r})`, c.n, z), F('money', `SUMIFS(${R('G')},${R('B')},C${r})`, c.out, z),
      F('money', `SUMIFS(${R('I')},${R('B')},C${r})`, c.broken, z), F('pct', `IF($E$${t2}=0,0,E${r}/$E$${t2}*100)`, total ? (c.out / total) * 100 : 0, z), link(z)] });
    links2.push({ ref: `H${r}`, location: goto(c), display: 'Go to invoices ›' });
  });
  r2.push({ h: 18, cells: [{ v: null, s: tot('text') }, { v: 'Total', s: tot('text') }, { v: null, s: tot('text') },
    { f: `SUM(D${f2}:D${t2 - 1})`, v: list.length, s: tot('int') }, { f: `SUM(E${f2}:E${t2 - 1})`, v: total, s: tot('money') },
    { f: `SUM(F${f2}:F${t2 - 1})`, v: sum('broken'), s: tot('money') }, { f: `SUM(G${f2}:G${t2 - 1})`, v: total ? 100 : 0, s: tot('pct') }, { v: null, s: tot('text') }] });
  r2.push({ cells: [null, { v: 'Check vs Overdue invoices total', s: { font: { i: true, sz: 9, color: MUTED } } }, null, null,
    { f: `E${t2}-${Q}!G${tr}`, v: 0, s: cellS('money', false, { font: { i: true, sz: 9, color: MUTED }, border: {} }) }] });
  const s2 = { name: 'Customer Balances', widths: c2.map((c) => c[2]), rows: r2, merges: ['A1:H1', 'A2:H2', 'A3:H3'], freeze: 5, printTitles: 5, links: links2,
    footer: `${COMPANY} · Customer Balances` };

  // ----- sheet 3: Customer Ageing -----------------------------------------------------------------------
  const from = [1, 31, 61, 91, 181, 366]; const to = [30, 60, 90, 180, 365, 99999];
  const lab = ['1–30 days', '31–60 days', '61–90 days', '91–180 days', '181–365 days', 'Over 365 days'];
  const r3 = [...band3('Customer ageing analysis – overdue balance by days past due', asAt)];
  const lim = (label, vals) => ({ cells: [null, null, { v: label, s: { font: { b: true, sz: 9, color: MUTED }, align: { h: 'right' } } },
    ...vals.map((v) => ({ v, t: 'n', s: { font: { sz: 9, color: MUTED }, align: { h: 'right' } } }))] });
  r3.push({ h: 6, cells: [] }, lim('From (days)', from), lim('To (days)', to));
  const c3 = [['Rank', 'int', 7], ['Customer', 'text', 32], ['No.', 'text', 11], ...lab.map((l) => [l, 'money', 14]), ['Total outstanding', 'money', 16], ['% of total', 'pct', 10], ['Invoices', 'text', 16]];
  r3.push({ h: 30, cells: c3.map(([l, k]) => ({ v: l, s: head(['money', 'int', 'pct'].includes(k)) })) });
  const f3 = r3.length + 1; const t3 = f3 + custs.length;
  const links3 = [];
  custs.forEach((c, i) => {
    const r = f3 + i; const z = i % 2 === 1;
    r3.push({ cells: [V('int', i + 1, z), V('text', c.name, z), V('text', c.no, z),
      ...['D', 'E', 'F', 'G', 'H', 'I'].map((col, j) => F('money', `SUMIFS(${R('G')},${R('B')},$C${r},${R('F')},">="&${col}$5,${R('F')},"<="&${col}$6)`, c.b[j], z)),
      F('money', `SUM(D${r}:I${r})`, c.out, z), F('pct', `IF($J$${t3}=0,0,J${r}/$J$${t3}*100)`, total ? (c.out / total) * 100 : 0, z), link(z)] });
    links3.push({ ref: `L${r}`, location: goto(c), display: 'Go to invoices ›' });
  });
  const bt = [0, 1, 2, 3, 4, 5].map((j) => custs.reduce((a, c) => a + c.b[j], 0));
  r3.push({ h: 18, cells: [{ v: null, s: tot('text') }, { v: 'Total', s: tot('text') }, { v: null, s: tot('text') },
    ...['D', 'E', 'F', 'G', 'H', 'I', 'J'].map((col, j) => ({ f: `SUM(${col}${f3}:${col}${t3 - 1})`, v: j < 6 ? bt[j] : total, s: tot('money') })),
    { f: `SUM(K${f3}:K${t3 - 1})`, v: total ? 100 : 0, s: tot('pct') }, { v: null, s: tot('text') }] });
  r3.push({ cells: [null, { v: '% of total', s: { font: { b: true, sz: 9, color: MUTED } } }, null,
    ...['D', 'E', 'F', 'G', 'H', 'I', 'J'].map((col, j) => ({ f: `IF($J$${t3}=0,0,${col}${t3}/$J$${t3}*100)`, v: total ? ((j < 6 ? bt[j] : total) / total) * 100 : 0, s: cellS('pct', false, { font: { b: true, sz: 9 } }) }))] });
  r3.push({ cells: [null, { v: 'Check vs Overdue invoices total', s: { font: { i: true, sz: 9, color: MUTED } } }, null, null, null, null, null, null, null,
    { f: `J${t3}-${Q}!G${tr}`, v: 0, s: cellS('money', false, { font: { i: true, sz: 9, color: MUTED }, border: {} }) }] });
  const s3 = { name: 'Customer Ageing', widths: c3.map((c) => c[2]), rows: r3, merges: ['A1:L1', 'A2:L2', 'A3:L3'], freeze: f3 - 1, printTitles: f3 - 1, links: links3,
    footer: `${COMPANY} · Customer Ageing` };
  const out = [s1, s2, s3];
  out.info = { first, end, tr, t2, t3 };
  return out;
}

// ---------- reading the filled-in sheet back ---------------------------------------------------------------
const serialIso = (n) => iso(new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000));
function asDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialIso(v) : null;
  if (v instanceof Date) return iso(new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())));
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);            // dd/mm/yyyy (date first)
  if (m) { const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1]))); return d.getUTCDate() === Number(m[1]) ? iso(d) : null; }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const asAmount = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

// rows: [{ row, customer_no, name, doc_no, promise_on, note, remark, amount, promise_text }], or throws with what is wrong.
export async function readMeetingFile(file) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === SHEET.toLowerCase()) ?? wb.SheetNames[0];
  const ws = wb.Sheets[name];
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const rg = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
  const hi = grid.findIndex((r, i) => i < 30 && r.some((c) => norm(c) === 'invoice') && r.some((c) => norm(c) === 'customer'));
  if (hi < 0) throw new Error(`No "${SHEET}" sheet with Customer and Invoice headings in this file. Upload the Excel downloaded from the Overdue invoices box.`);
  const h = grid[hi].map(norm);
  const col = (...names) => h.findIndex((x) => names.includes(x));
  const c = { name: col('customer'), no: col('no.', 'no', 'customer no.', 'customer no'), inv: col('invoice', 'invoice no.'), pd: col('promise date', 'promised date'),
    note: col('note', 'notes'), rem: col('remarks', 'remark'), amt: col('promises', 'amount', 'promise amount', 'promised amount') };
  if (c.inv < 0 || (c.pd < 0 && c.note < 0 && c.rem < 0)) throw new Error('The sheet needs Invoice and at least one of Promise date, Note and Remarks.');
  // the key dates in K2:K5 of this file (else worked out from today)
  const keys = { ...keyDates(iso(new Date())) };
  KEYS.forEach((k, i) => { const d = asDate(ws[`K${i + 2}`]?.v); if (d) keys[k] = d; });
  const out = [];
  for (let i = hi + 1; i < grid.length; i += 1) {
    const r = grid[i];
    const inv = r[c.inv] == null ? '' : String(r[c.inv]).trim();
    if (norm(r[c.name]) === 'total' || (!inv && norm(r[c.name]).startsWith('total'))) break;
    if (!inv) continue;
    const note = c.note >= 0 && r[c.note] != null ? String(r[c.note]).trim() : '';
    let promise = null; let raw = null;
    if (c.pd >= 0) {
      const cell = ws[XLSX.utils.encode_cell({ r: i + rg.s.r, c: c.pd + rg.s.c })];
      raw = cell?.v ?? null;
      if (raw == null && cell?.f) raw = undefined;                         // a formula Excel didn't work out
      promise = raw === undefined ? keyOf(note, keys) : asDate(raw);
    } else promise = keyOf(note, keys);
    out.push({ row: i + rg.s.r + 1, name: c.name >= 0 ? (r[c.name] ?? '') : '', customer_no: c.no >= 0 ? String(r[c.no] ?? '').trim() : '',
      doc_no: inv, promise_on: promise, note: note || null, amount: c.amt >= 0 ? asAmount(r[c.amt]) : null, remark: c.rem >= 0 && r[c.rem] != null ? String(r[c.rem]).trim() || null : null,
      promise_text: raw == null ? '' : typeof raw === 'number' ? (promise ?? String(raw)) : String(raw) });
  }
  if (!out.length) throw new Error('No invoice rows found under the headings.');
  return { sheet: name, rows: out };
}

// ---------- the completed weekly review: Summary + the three sheets --------------------------------------------
const BLUE = '1F4E78'; const LIGHT = 'DDEBF7';
const PCT = '0.0%;(0.0%);"–"';
// rows: the review's overdue invoices; marks: { 'customer|doc': { promise_on, note, remark } }; asAt: 'yyyy-mm-dd'
export function reviewSheets({ rows, marks, asAt, subtitle }) {
  const S = reviewSummary(rows, marks, asAt);
  const three = meetingSheets({ invoices: S.list, t: asAt, filterText: subtitle, mode: 'review' });
  const { first, end, tr, t2 } = three.info;
  const OI = (c) => `${Q}!$${c}$${first}:$${c}$${end}`;
  const CB = "'Customer Balances'"; const CA = "'Customer Ageing'";
  const M = S.metrics;
  const sec = (label) => ({ h: 20, cells: [null, ...[label, '', '', '', '', ''].map((v, i) => ({ v: i ? null : v, s: { font: { b: true, sz: 10, color: 'FFFFFF' }, fill: BLUE, align: { v: 'center' } } }))] });
  const th = (labels) => ({ h: 18, cells: [null, ...labels.map((l, i) => ({ v: l, s: { font: { b: true, sz: 10, color: BLUE }, fill: LIGHT, align: { h: i ? 'right' : 'left', v: 'center', wrap: true }, border: { bottom: 'thin' }, borderColor: 'B4C6E7' } }))] });
  const lab = (v, b = false) => ({ v, s: { font: { b, sz: 10, color: INK }, border: { bottom: 'hair' }, borderColor: RULE } });
  const num = (f, v, fmt, b = false) => ({ f, v, s: { font: { b, sz: 10, color: INK }, fmt, align: { h: 'right' }, border: { bottom: 'hair' }, borderColor: RULE } });
  const out = [];
  out.push({ h: 22, cells: [null, { v: COMPANY, s: { font: { b: true, sz: 14, color: BLUE } } }] });
  out.push({ h: 18, cells: [null, { v: 'Accounts receivable – overdue invoices summary', s: { font: { b: true, sz: 11, color: INK } } }] });
  out.push({ h: 16, cells: [null, { v: `As at ${asAt.split('-').reverse().join('/')} · ${subtitle}`, s: { font: { i: true, sz: 9, color: MUTED } } }] });
  out.push({ cells: [] });
  out.push(sec('1. KEY METRICS'));
  const metric = (label, f, v, fmt = FMT.money, b = false) => out.push({ cells: [null, lab(label, b), num(f, v, fmt, b)] });
  metric('Total overdue balance (LKR)', `SUM(${OI('G')})`, M.total, FMT.money, true);                                  // 6
  metric('Number of overdue invoices', `COUNTA(${OI('C')})`, M.invoices, FMT.int);                                     // 7
  metric('Number of customers with overdue balances', `IFERROR(SUMPRODUCT(1/COUNTIF(${OI('B')},${OI('B')})),0)`, M.customers, FMT.int); // 8
  metric('Average overdue per customer (LKR)', 'IFERROR(C6/C8,0)', M.avg);                                             // 9
  metric('Weighted average days past due', `IFERROR(SUMPRODUCT(${OI('F')},${OI('G')})/C6,0)`, M.days, '#,##0');        // 10
  metric('Overdue more than 90 days (LKR)', `SUMIFS(${OI('G')},${OI('F')},">90")`, M.over90);                          // 11
  metric('% of balance overdue more than 90 days', 'IFERROR(C11/C6,0)', M.over90_pct, PCT);                          // 12
  metric('Broken promises (LKR)', `SUM(${OI('I')})`, M.broken);                                                        // 13
  metric('Total promised to pay (LKR)', `SUM(${OI('J')})`, M.promised, FMT.money, true);                               // 14
  metric('% of overdue balance with a payment promise', 'IFERROR(C14/C6,0)', M.promised_pct, PCT);                   // 15
  metric('Invoices with a payment promise', `COUNT(${OI('K')})`, M.promised_n, FMT.int);                               // 16
  metric('   – Promised this week (incl. this Friday)', `SUMIFS(${OI('J')},${OI('K')},"<="&${Q}!$K$3)`, M.p_week);        // 17
  metric('   – Promised next week', `SUMIFS(${OI('J')},${OI('K')},">"&${Q}!$K$3,${OI('K')},"<="&${Q}!$K$5)`, M.p_next);   // 18
  metric('   – Promised by month end', `SUMIFS(${OI('J')},${OI('K')},">"&${Q}!$K$5,${OI('K')},"<="&${Q}!$K$4)`, M.p_month); // 19
  metric('No payment promise yet (LKR)', 'C6-C14-C13', M.none, FMT.money, true);                                    // 20
  metric('Top 10 customers – share of total overdue', `IFERROR(SUM(${CB}!$E$6:$E$15)/C6,0)`, M.top10_pct, PCT);      // 21
  metric('Check vs Customer Balances (should be –)', `C6-${CB}!$E$${t2}`, 0);                                        // 22
  out.push({ cells: [] });
  out.push(sec('2. AGEING PROFILE (DAYS PAST DUE)'));                                                                  // 24
  out.push(th(['Ageing bucket', 'From (days)', 'To (days)', 'Overdue (LKR)', '% of total', 'Invoices']));             // 25
  const AC = ['D', 'E', 'F', 'G', 'H', 'I'];
  S.ageing.forEach((a, i) => {
    const r = 26 + i;
    out.push({ cells: [null, { f: `${CA}!${AC[i]}7`, v: a.label, s: lab(null).s }, num(`${CA}!${AC[i]}5`, a.from, FMT.int), num(`${CA}!${AC[i]}6`, a.to, FMT.int),
      num(`SUMIFS(${OI('G')},${OI('F')},">="&C${r},${OI('F')},"<="&D${r})`, a.amt, FMT.money), num(`IFERROR(E${r}/$E$32,0)`, a.pct, PCT),
      num(`COUNTIFS(${OI('F')},">="&C${r},${OI('F')},"<="&D${r})`, a.n, FMT.int)] });
  });
  const tot = (b, cells) => ({ cells: [null, lab(b, true), ...cells] });
  out.push(tot('Total', [lab(null), lab(null), num('SUM(E26:E31)', M.total, FMT.money, true), num('SUM(F26:F31)', M.total ? 1 : 0, PCT, true), num('SUM(G26:G31)', M.invoices, FMT.int, true)])); // 32
  out.push({ cells: [null, { f: 'IF(ROUND(E32-C6,2)=0,"✔ Ageing total agrees to total overdue","⚠ Ageing total differs from total overdue by "&TEXT(E32-C6,"#,##0.00"))',
    v: '✔ Ageing total agrees to total overdue', s: { font: { i: true, sz: 9, color: '2E7D32' } } }] });           // 33
  out.push({ cells: [] });
  out.push(sec('3. COLLECTION FOLLOW-UP STATUS (PROMISE DATE, THEN NOTE)'));                                          // 35
  out.push(th(['Status', 'Based on', '', 'Overdue (LKR)', '% of total', 'Invoices']));                                  // 36
  const merges = ['C36:D36'];
  S.status.forEach((st, i) => {
    const r = 37 + i;
    merges.push(`C${r}:D${r}`);
    out.push({ cells: [null, lab(st.label), { v: st.rule, s: { font: { sz: 9, color: '1F4E9D' }, border: { bottom: 'hair' }, borderColor: RULE } }, lab(null),
      num(`SUMIFS(${OI('G')},${OI('N')},B${r})`, st.amt, FMT.money), num(`IFERROR(E${r}/$E$47,0)`, st.pct, PCT), num(`COUNTIFS(${OI('N')},B${r})`, st.n, FMT.int)] });
  });
  out.push(tot('Total', [lab(null), lab(null), num('SUM(E37:E46)', M.total, FMT.money, true), num('SUM(F37:F46)', M.total ? 1 : 0, PCT, true), num('SUM(G37:G46)', M.invoices, FMT.int, true)])); // 47
  out.push({ cells: [null, { v: 'Each invoice is counted once, in the first status that fits: promised by its promise date (Overdue invoices column K), otherwise by the words of its note (column L). The status of each invoice is in column N.',
    s: { font: { i: true, sz: 9, color: MUTED }, align: { wrap: true, v: 'top' } } }] });                              // 48
  merges.push('B48:G48');
  out.push({ cells: [] });
  out.push(sec('4. TOP 10 CUSTOMERS BY OVERDUE BALANCE'));                                                             // 50
  out.push(th(['Customer', 'Customer no.', 'Invoices', 'Overdue (LKR)', '% of total', 'Over 90 days (LKR)']));        // 51
  for (let i = 0; i < 10; i += 1) {
    const r = 52 + i; const c = S.top[i];
    if (!c) { out.push({ cells: [] }); continue; }
    out.push({ cells: [null, { f: `${CB}!B${6 + i}`, v: c.name, s: lab(null).s }, { f: `${CB}!C${6 + i}`, v: c.customer_no, s: lab(null).s },
      num(`${CB}!D${6 + i}`, c.n, FMT.int), num(`${CB}!E${6 + i}`, c.amt, FMT.money), num(`IFERROR(E${r}/$C$6,0)`, c.pct, PCT),
      num(`SUMIFS(${OI('G')},${OI('B')},C${r},${OI('F')},">90")`, c.over90, FMT.money)] });
  }
  const tt = S.top.reduce((a, c) => ({ n: a.n + c.n, amt: a.amt + c.amt, o: a.o + c.over90 }), { n: 0, amt: 0, o: 0 });
  out.push(tot('Top 10 total', [lab(null), num('SUM(D52:D61)', tt.n, FMT.int, true), num('SUM(E52:E61)', tt.amt, FMT.money, true),
    num('SUM(F52:F61)', M.total ? tt.amt / M.total : 0, PCT, true), num('SUM(G52:G61)', tt.o, FMT.money, true)]));      // 62
  out.push({ cells: [] });
  out.push({ cells: [null, { v: 'Source: all figures link live to the Overdue invoices, Customer Balances and Customer Ageing sheets.', s: { font: { i: true, sz: 9, color: MUTED } } }] }); // 64
  const summary = {
    name: 'Summary', widths: [2.2, 42.6, 17.6, 14, 17, 11, 14, 3.7], rows: out, merges, freeze: 3, printTitles: 3, landscape: false,
    footer: `${COMPANY} · AR review summary`,
    charts: [
      { title: 'Overdue balance by ageing bucket (LKR)', dir: 'col', cat: "Summary!$B$26:$B$31", val: "Summary!$E$26:$E$31",
        cats: S.ageing.map((a) => a.label), vals: S.ageing.map((a) => a.amt), from: [8, 4], to: [16, 33], color: BLUE },
      { title: 'Overdue balance by follow-up status (LKR)', dir: 'bar', cat: "Summary!$B$37:$B$46", val: "Summary!$E$37:$E$46",
        cats: S.status.map((s) => s.label), vals: S.status.map((s) => s.amt), from: [8, 34], to: [16, 62], color: BLUE },
    ],
  };
  return [summary, ...three];
}
