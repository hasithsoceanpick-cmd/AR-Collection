// The AR follow-up meeting Excel: "Overdue invoices" (with promise date, note and remarks to fill in at the meeting),
// "Customer Balances" and "Customer Ageing", and reading the filled-in "Overdue invoices" sheet back.
import { COMPANY, NAVY, INK, MUTED, RULE, BAND, FMT } from './xlsxStyled';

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
export function meetingSheets({ invoices, marks = {}, t, filterText }) {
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
    ['Overdue', 'money', 15], ['Promise running', 'money', 15], ['Broken', 'money', 14], ['No promise', 'money', 15], ['Promise date', 'date', 14], ['Note', 'text', 34], ['Remarks', 'text', 26]];
  rows.push({ h: 30, cells: cols.map(([l, k]) => ({ v: l, s: head(['money', 'int'].includes(k)) })) });
  const firstRow = {}; const lastRow = {};
  list.forEach((x, i) => {
    const r = first + i; const z = i % 2 === 1;
    const m = marks[`${x.customer_no}|${x.document_no}`] ?? {};
    const note = m.note ?? null;
    const fallback = m.promise_on ? dateF(m.promise_on) : '"No promise"';
    const f = `IF(OR(TRIM(L${r})="Month end",TRIM(L${r})="End of the month"),$K$4,IF(TRIM(L${r})="Next week",$K$5,IF(TRIM(L${r})="This week",$K$2,IF(TRIM(L${r})="This Friday",$K$3,${fallback}))))`;
    const shown = keyOf(note, keys) ?? m.promise_on ?? 'No promise';
    firstRow[x.customer_no] ??= r; lastRow[x.customer_no] = r;
    rows.push({ cells: [V('text', x.name ?? x.customer_no, z), V('text', x.customer_no, z), V('text', x.document_no, z), V('date', x.posting_date, z), V('date', x.due_date, z),
      V('int', x.days_late, z), V('money', x.remaining, z), V('money', x.running, z), V('money', x.broken, z), V('money', x.none, z),
      F('date', f, shown, z, { font: { b: true } }), V('text', note, z), V('text', m.remark ?? null, z)] });
  });
  const sum = (k) => list.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const tr = end + 1;
  rows.push({ h: 18, cells: [{ v: 'Total', s: tot('text') }, { v: null, s: tot('text') }, { v: `${list.length} invoices`, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') },
    ...['G', 'H', 'I', 'J'].map((c, i) => ({ f: `SUBTOTAL(9,${c}${first}:${c}${end})`, v: sum(['remaining', 'running', 'broken', 'none'][i]), s: tot('money') })),
    { v: null, s: tot('text') }, { v: null, s: tot('text') }, { v: null, s: tot('text') }] });
  const s1 = { name: SHEET, widths: cols.map((c) => c[2]), rows, merges: ['A1:J1', 'A2:J2', 'A3:J3'], freeze: 6, printTitles: 6,
    autoFilter: `A6:M${end}`, footer: `${COMPANY} · ${SHEET}`,
    cf: [{ sqref: `K${first}:K${end}`, formula: `K${first}="No promise"`, dxf: { color: '9C0006', fill: 'FFC7CE' } }] };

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
  return [s1, s2, s3];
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

// rows: [{ row, customer_no, name, doc_no, promise_on, note, remark, promise_text }], or throws with what is wrong.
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
    note: col('note', 'notes'), rem: col('remarks', 'remark') };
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
      doc_no: inv, promise_on: promise, note: note || null, remark: c.rem >= 0 && r[c.rem] != null ? String(r[c.rem]).trim() || null : null,
      promise_text: raw == null ? '' : typeof raw === 'number' ? (promise ?? String(raw)) : String(raw) });
  }
  if (!out.length) throw new Error('No invoice rows found under the headings.');
  return { sheet: name, rows: out };
}
