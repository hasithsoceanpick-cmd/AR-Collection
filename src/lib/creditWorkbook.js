// 078: the full Credit Limit Calculator workbook, built in the browser from live app data.
// The layout is the user's own workbook (src/assets/credit-limit-calculator.xlsx, made by w78/make_template.py):
// every style, formula, chart, comment, pick list and named range is kept; the app writes the data rows, the
// settings and the as-at date, and the cached results so the file reads correctly even before Excel recalculates
// (Excel recalculates everything when it opens: fullCalcOnLoad).
import JSZip from 'jszip';

const SHEET = { summary: 1, calc: 2, custInv: 3, all: 4, customers: 6, invoices: 7, settlements: 8, memos: 9, chart: 10 };
const STATUS = ['Exceeded', 'Exceeded - no credit allowed', 'About to exceed', 'Within limit'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TYPE_LABEL = { 'One-off': 'One-off (single invoice)' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => { const x = Math.round(Number(v) * 1e6) / 1e6; return Number.isFinite(x) ? String(x) : '0'; };
const serial = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000); };
const isoOf = (ser) => new Date(Date.UTC(1899, 11, 30) + ser * 86400000).toISOString().slice(0, 10);
const dmy = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const n = (x) => Number(x ?? 0);
// Excel's TEXT(x,"#,##0") and TEXT(x,"0"): round half away from zero
const xround = (x) => Math.sign(x) * Math.round(Math.abs(x));
const t0 = (x) => String(xround(n(x)));
const tc = (x) => { const r = xround(n(x)); return (r < 0 ? '-' : '') + Math.abs(r).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); };

// cells
const cN = (ref, s, v) => (v == null || v === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}"><v>${num(v)}</v></c>`);
const cS = (ref, s, t) => (t == null || t === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`);
// a formula with its cached result: a number, a string, or '' (an empty string result)
const cF = (ref, s, f, v, extra = '') => {
  const str = typeof v === 'string';
  return `<c r="${ref}" s="${s}"${str ? ' t="str"' : ''}${extra}><f>${esc(f)}</f>${v == null ? '' : `<v>${str ? esc(v) : num(v)}</v>`}</c>`;
};
const row = (r, cells, attrs = '') => `<row r="${r}"${attrs}>${cells.join('')}</row>`;

// put a cached result into an existing formula cell of the template
function setCache(xml, ref, v) {
  const re = new RegExp(`<c r="${ref}"([^>]*)>(<f(?:\\s[^>]*?)?(?:/>|>[\\s\\S]*?</f>))</c>`);
  const m = xml.match(re);
  if (!m || v == null) return xml;
  const attrs = m[1].replace(/\s*t="[^"]*"/, '');
  const str = typeof v === 'string';
  return xml.replace(m[0], `<c r="${ref}"${attrs}${str ? ' t="str"' : ''}>${m[2]}<v>${str ? esc(v) : num(v)}</v></c>`);
}

// what each customer owed each day of the 12 months, from the same invoices and settlements the workbook holds
function owedByDay(invByCust, setByCust, cust, d0, d1) {
  const delta = new Map(); let opening = 0;
  const add = (d, a) => { if (d < d0) opening += a; else if (d <= d1) delta.set(d, (delta.get(d) ?? 0) + a); };
  for (const i of invByCust.get(cust) ?? []) add(i.d, i.amount);
  for (const s of setByCust.get(cust) ?? []) add(s.d, s.amount);
  const out = new Array(d1 - d0 + 1); let run = opening;
  for (let d = d0; d <= d1; d += 1) { run += delta.get(d) ?? 0; out[d - d0] = Math.round(run * 100) / 100; }
  return out;
}

/**
 * Build the workbook. tpl: the template (ArrayBuffer / Uint8Array). wb: cc_credit_workbook's result.
 * opts.selected: the customer to show on the Calculator. Returns a Uint8Array (opts.type 'blob' for a Blob).
 */
export async function buildCreditWorkbook(tpl, wb, opts = {}) {
  const zip = await JSZip.loadAsync(tpl);
  const read = (i) => zip.file(`xl/worksheets/sheet${i}.xml`).async('string');
  const c = wb.settings;
  const custs = wb.customers ?? [];
  const months = wb.months ?? [];
  const d0 = serial(wb.from); const d1 = serial(wb.as_at);
  const invs = (wb.invoices ?? []).map(([cle, cust, doc, date, amount, paid, cm, days]) => ({ cle, cust, doc, d: serial(date), amount: n(amount), paid: n(paid), cm: n(cm), days: days == null ? null : n(days) }));
  const sets = (wb.settlements ?? []).map(([cust, inv, date, by, amount]) => ({ cust, inv, d: serial(date), by, amount: n(amount) }));
  const memos = (wb.credit_memos ?? []).map(([cust, doc, date, amount]) => ({ cust, doc, d: serial(date), amount: n(amount) }));
  const group = (l) => { const m = new Map(); for (const x of l) { if (!m.has(x.cust)) m.set(x.cust, []); m.get(x.cust).push(x); } return m; };
  const invBy = group(invs); const setBy = group(sets);
  const sel = custs.find((x) => x.customer_no === opts.selected) ?? custs[0];
  const selNo = sel?.customer_no ?? '';
  const R = { INV: Math.max(2, invs.length + 1), CUS: Math.max(2, custs.length + 1), ALL: Math.max(9, custs.length + 8), SET: Math.max(2, sets.length + 1),
    CM: Math.max(2, memos.length + 1), CHD: d1 - d0 + 2 };
  const limitOf = (x) => (x.approved != null ? n(x.approved) : n(x.recommended));
  const label = (x) => `${x.customer_no} | ${x.name}`;
  const typeOf = (x) => TYPE_LABEL[x.type] ?? x.type;
  const tok = (s) => s.replace(/@(INV|CUS|ALL|SET|CM|CHD)@/g, (_, k) => String(R[k]));

  // peaks: the highest amount owed on any day (All customers AE/AF), and the selected customer's days
  const peaks = new Map(); let selDays = [];
  for (const x of custs) {
    const days = owedByDay(invBy, setBy, x.customer_no, d0, d1);
    let pk = 0; let at = -1;
    days.forEach((v, i) => { if (v > pk + 0.004) { pk = v; at = i; } });
    peaks.set(x.customer_no, { pk, at: at < 0 ? null : d0 + at });
    if (x.customer_no === selNo) selDays = days;
  }

  // ---- Customers ----------------------------------------------------------------------------------------------
  const INV = R.INV; const CM = R.CM;
  let rows = custs.map((x, i) => {
    const r = i + 2;
    return row(r, [cF(`A${r}`, 39, `B${r}&" | "&C${r}`, label(x)), cS(`B${r}`, 39, x.customer_no), cS(`C${r}`, 39, x.name), cS(`D${r}`, 39, x.group ?? ''),
      cS(`E${r}`, 39, typeOf(x)), cS(`F${r}`, 39, x.bc_terms ?? ''), cN(`G${r}`, 50, x.terms_src === 'default' ? null : x.terms),
      cF(`H${r}`, 31, `SUMIFS(Invoices!$E$2:$E$${INV},Invoices!$B$2:$B$${INV},B${r},Invoices!$D$2:$D$${INV},">="&Calculator!$B$3)+SUMIFS('Credit memos'!$D$2:$D$${CM},'Credit memos'!$A$2:$A$${CM},B${r})`, n(x.sales))]);
  });
  await put(zip, SHEET.customers, (x) => tok(x).replace('@@CUSROWS@@', rows.join('')));

  // ---- Invoices -----------------------------------------------------------------------------------------------
  const counters = new Map(); let selCount = 0;
  rows = invs.map((i, k) => {
    const r = k + 2; const unpaid = Math.round((i.amount - i.paid - i.cm) * 100) / 100;
    if (i.cust === selNo) selCount += 1;
    counters.set(k, i.cust === selNo ? selCount : '');
    const month = serial(`${isoOf(i.d).slice(0, 7)}-01`);
    return row(r, [cN(`A${r}`, 39, i.cle), cS(`B${r}`, 39, i.cust), cS(`C${r}`, 39, i.doc), cN(`D${r}`, 40, i.d), cN(`E${r}`, 31, i.amount),
      cF(`F${r}`, 51, `DATE(YEAR(D${r}),MONTH(D${r}),1)`, month), cN(`G${r}`, 31, i.paid), cN(`H${r}`, 31, i.cm), cF(`I${r}`, 31, `E${r}-G${r}-H${r}`, unpaid),
      cN(`J${r}`, 46, i.days), cF(`K${r}`, 31, `IF(G${r}>0,G${r}*J${r},0)`, i.paid > 0 ? i.paid * (i.days ?? 0) : 0),
      cF(`L${r}`, 52, `IF(I${r}>1,AsAtDate-D${r},"")`, unpaid > 1 ? d1 - i.d : ''),
      cF(`M${r}`, 39, `IF(B${r}=SelCust,COUNTIF(B$2:B${r},SelCust),"")`, counters.get(k))]);
  });
  await put(zip, SHEET.invoices, (x) => tok(x).replace('@@INVROWS@@', rows.join('')));

  // ---- Settlements, Credit memos ---------------------------------------------------------------------------------
  rows = sets.map((s, k) => { const r = k + 2; return row(r, [cS(`A${r}`, 39, s.cust), cS(`B${r}`, 39, s.inv), cN(`C${r}`, 40, s.d), cS(`D${r}`, 39, s.by), cN(`E${r}`, 31, s.amount)]); });
  await put(zip, SHEET.settlements, (x) => tok(x).replace('@@SETROWS@@', rows.join('')));
  rows = memos.map((m, k) => { const r = k + 2; return row(r, [cS(`A${r}`, 39, m.cust), cS(`B${r}`, 39, m.doc), cN(`C${r}`, 40, m.d), cN(`D${r}`, 31, m.amount),
    cF(`E${r}`, 51, `DATE(YEAR(C${r}),MONTH(C${r}),1)`, serial(`${isoOf(m.d).slice(0, 7)}-01`))]); });
  await put(zip, SHEET.memos, (x) => tok(x).replace('@@CMROWS@@', rows.join('')));

  // ---- All customers --------------------------------------------------------------------------------------------
  const ALL = R.ALL;
  const invR = (col) => `Invoices!$${col}$2:$${col}$${INV}`;
  rows = custs.map((x, i) => {
    const r = i + 9; const k = i + 2; const pk = peaks.get(x.customer_no);
    const ms = (x.months ?? []).map(Number);
    const cells = [cF(`A${r}`, 45, `Customers!B${k}`, x.customer_no), cF(`B${r}`, 45, `Customers!C${k}`, x.name), cF(`C${r}`, 45, `Customers!E${k}`, typeOf(x)),
      cF(`D${r}`, 41, `IF(Customers!G${k}<>"",Customers!G${k},DefaultTerms)`, n(x.terms))];
    'EFGHIJKLMNOP'.split('').forEach((col, j) => {
      cells.push(cF(`${col}${r}`, 31, `SUMIFS(${invR('E')},${invR('B')},$A${r},${invR('F')},Calculator!$A$${70 + j})+SUMIFS('Credit memos'!$D$2:$D$${CM},'Credit memos'!$A$2:$A$${CM},$A${r},'Credit memos'!$E$2:$E$${CM},Calculator!$A$${70 + j})`, ms[j] ?? 0));
    });
    const paid = n(x.paid); const hasPaid = paid > 0;
    cells.push(
      cF(`Q${r}`, 41, `COUNTIF(E${r}:P${r},">0")`, n(x.months_n)),
      cF(`R${r}`, 31, `SUMPRODUCT(LARGE(E${r}:P${r},{1,2,3,4,5,6,7,8,9,10,11,12})*({1,2,3,4,5,6,7,8,9,10,11,12}<=NMonths))/NMonths`, n(x.busy)),
      cF(`S${r}`, 41, `D${r}+BufferDays`, n(x.days_owe)),
      cF(`T${r}`, 31, `MAX(0,R${r}*S${r}/30)`, n(x.base)),
      cF(`U${r}`, 31, `SUMIFS(${invR('G')},${invR('B')},A${r},${invR('D')},">="&Calculator!$B$3)`, paid),
      cF(`V${r}`, 46, `IF(U${r}>0,SUMIFS(${invR('K')},${invR('B')},A${r},${invR('D')},">="&Calculator!$B$3)/U${r},"")`, hasPaid ? n(x.avg_days) : ''),
      cF(`W${r}`, 46, `IF(U${r}>0,V${r}-D${r},"")`, hasPaid ? n(x.late) : ''),
      cF(`X${r}`, 39, `IF(U${r}<=0,"New",IF(W${r}<=ALate,IF(Q${r}>=MinMonthsA,"A","B"),IF(W${r}<=BLate,"B",IF(W${r}<=CLate,"C","D"))))`, x.grade),
      cF(`Y${r}`, 47, `IF(X${r}="A",MultA,IF(X${r}="B",MultB,IF(X${r}="C",MultC,IF(X${r}="D",MultD,MultNew))))`, n(x.mult)),
      cF(`Z${r}`, 43, `IF(OR(Y${r}<=0,T${r}<=0),0,CEILING(T${r}*Y${r},RoundTo))`, n(x.recommended)),
      cF(`AA${r}`, 41, `IF(COUNTIFS(${invR('B')},A${r},${invR('I')},">1")=0,"",_xlfn.MAXIFS(${invR('L')},${invR('B')},A${r}))`, x.oldest == null ? '' : n(x.oldest)),
      cF(`AB${r}`, 39, `IF(AA${r}="","No",IF(AA${r}>HoldDays,"Yes","No"))`, x.hold ? 'Yes' : 'No'),
      cF(`AC${r}`, 31, `SUMIFS(${invR('I')},${invR('B')},A${r})`, n(x.owed)),
      cF(`AD${r}`, 31, `IF(Z${r}>0,AC${r}-Z${r},"")`, n(x.recommended) > 0 ? n(x.owed) - n(x.recommended) : ''),
      cN(`AE${r}`, 31, pk?.pk ?? 0), cN(`AF${r}`, 40, pk?.at),
      cN(`AG${r}`, 43, x.approved),
      cF(`AH${r}`, 43, `IF(AG${r}<>"",AG${r},Z${r})`, limitOf(x)),
      cF(`AI${r}`, 39, `IF(AG${r}<>"","Approved","Recommended")`, x.approved != null ? 'Approved' : 'Recommended'),
    );
    return row(r, cells);
  });
  await put(zip, SHEET.all, (xml) => {
    let x = tok(xml).replace('@@ALLROWS@@', rows.join(''));
    months.forEach((m, j) => { x = x.replace(`@MN${j}@`, `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`); });
    const trade = custs.filter((y) => y.type === 'Trade');
    x = setCache(x, 'C3', trade.length);
    x = setCache(x, 'C4', trade.reduce((a, y) => a + n(y.recommended), 0));
    x = setCache(x, 'C5', trade.filter((y) => y.hold).length);
    x = setCache(x, 'C6', trade.filter((y) => n(y.recommended) > 0 && n(y.owed) - n(y.recommended) > 0).length);
    return x;
  });

  // ---- Credit Summary ---------------------------------------------------------------------------------------------
  const warn = n(c.warn_pct ?? 0.8);
  const unpaidOf = (i) => i.amount - i.paid - i.cm;
  const list = custs.map((x, idx) => ({ x, idx, lim: limitOf(x), owed: n(x.owed) }))
    .filter((y) => y.owed > 1 && !String(y.x.type).startsWith('Intercompany'))
    .map((y) => ({ ...y, used: y.lim > 0 ? y.owed / y.lim : 1e9 }))
    .sort((a, b) => (b.used - a.used) || (a.idx - b.idx))
    .map((y) => {
      const terms = n(y.x.terms);
      const overdue = (invBy.get(y.x.customer_no) ?? []).filter((i) => i.d < d1 - terms).reduce((a, i) => a + unpaidOf(i), 0);
      const status = y.lim <= 0 ? STATUS[1] : y.owed > y.lim ? STATUS[0] : y.owed >= warn * y.lim ? STATUS[2] : STATUS[3];
      return { ...y, terms, overdue: Math.round(overdue * 100) / 100, status };
    });
  const CSR = 14 + Math.max(1, list.length); const CSE = Math.max(CSR, 15 + custs.length);
  const ac = (col) => `'All customers'!$${col}$9:$${col}$${ALL}`;
  const look = (col) => `_xlfn.XLOOKUP(_xlfn.ANCHORARRAY($A$15),${ac('A')},${ac(col)})`;
  const csCols = [
    ['A', 60, `_xlfn.LET(_xlpm.id,${ac('A')},_xlpm.typ,${ac('C')},_xlpm.lim,${ac('AH')},_xlpm.owed,${ac('AC')},_xlpm.keep,(_xlpm.owed>1)*(LEFT(_xlpm.typ,12)<>"Intercompany"),_xlpm.used,IF(_xlpm.lim>0,_xlpm.owed/_xlpm.lim,1000000000),_xlfn.SORTBY(_xlfn._xlws.FILTER(_xlpm.id,_xlpm.keep),_xlfn._xlws.FILTER(_xlpm.used,_xlpm.keep),-1))`, (y) => y.x.customer_no],
    ['B', 60, look('B'), (y) => y.x.name],
    ['C', 60, look('C'), (y) => typeOf(y.x)],
    ['D', 78, look('X'), (y) => y.x.grade],
    ['E', 66, look('D'), (y) => y.terms],
    ['F', 67, look('AH'), (y) => y.lim],
    ['G', 67, look('AC'), (y) => y.owed],
    ['H', 67, `SUMIFS(${invR('I')},${invR('B')},_xlfn.ANCHORARRAY($A$15),${invR('D')},"<"&(AsAtDate-_xlfn.ANCHORARRAY($E$15)))`, (y) => y.overdue],
    ['I', 66, look('AA'), (y) => (y.x.oldest == null ? '' : n(y.x.oldest))],
    ['J', 77, 'IF(_xlfn.ANCHORARRAY($F$15)>0,_xlfn.ANCHORARRAY($G$15)/_xlfn.ANCHORARRAY($F$15),"n/a")', (y) => (y.lim > 0 ? y.owed / y.lim : 'n/a')],
    ['K', 67, '_xlfn.ANCHORARRAY($F$15)-_xlfn.ANCHORARRAY($G$15)', (y) => y.lim - y.owed],
    ['L', 60, 'IF(_xlfn.ANCHORARRAY($F$15)<=0,$A$9,IF(_xlfn.ANCHORARRAY($G$15)>_xlfn.ANCHORARRAY($F$15),$A$8,IF(_xlfn.ANCHORARRAY($G$15)>=$C$5*_xlfn.ANCHORARRAY($F$15),$A$10,$A$11)))', (y) => y.status],
    ['M', 60, look('AI'), (y) => (y.x.approved != null ? 'Approved' : 'Recommended')],
  ];
  const csRows = [];
  if (!list.length) {
    csRows.push(row(15, csCols.map(([col, s, f]) => `<c r="${col}15" s="${s}" t="e" cm="1"><f t="array" ref="${col}15">${esc(f)}</f><v>#CALC!</v></c>`)));
  } else {
    list.forEach((y, k) => {
      const r = 15 + k;
      csRows.push(row(r, csCols.map(([col, s, f, val]) => {
        const v = val(y);
        if (k === 0) return cF(`${col}15`, s, f, v, ' cm="1"').replace('<f>', `<f t="array" ref="${col}15:${col}${CSR}">`);
        return typeof v === 'string' ? (v === '' ? `<c r="${col}${r}" s="${s}" t="str"><v></v></c>` : `<c r="${col}${r}" s="${s}" t="str"><v>${esc(v)}</v></c>`) : cN(`${col}${r}`, s, v);
      })));
    });
  }
  await put(zip, SHEET.summary, (xml) => {
    let x = xml.replace(/@CSE@/g, String(CSE)).replace('@WARN@', num(warn)).replace('@@CSROWS@@', csRows.join(''));
    STATUS.forEach((st, k) => {
      const l = list.filter((y) => y.status === st); const r = 8 + k;
      x = setCache(x, `C${r}`, l.length);
      x = setCache(x, `F${r}`, l.reduce((a, y) => a + y.lim, 0));
      x = setCache(x, `G${r}`, l.reduce((a, y) => a + y.owed, 0));
      x = setCache(x, `H${r}`, l.reduce((a, y) => a + y.overdue, 0));
    });
    x = setCache(x, 'C12', list.length);
    x = setCache(x, 'F12', list.reduce((a, y) => a + y.lim, 0));
    x = setCache(x, 'G12', list.reduce((a, y) => a + y.owed, 0));
    x = setCache(x, 'H12', list.reduce((a, y) => a + y.overdue, 0));
    x = setCache(x, 'C4', d1);
    return x;
  });

  // ---- Chart data (the selected customer, day by day) ----------------------------------------------------------
  const selTerms = n(sel?.terms);
  const selInv = invBy.get(selNo) ?? [];
  rows = [];
  for (let d = d0; d <= d1; d += 1) {
    const r = d - d0 + 2;
    const onTerms = selInv.filter((i) => i.d <= d && i.d > d - selTerms).reduce((a, i) => a + i.amount, 0);
    rows.push(row(r, [cN(`A${r}`, 40, d),
      cF(`B${r}`, 31, `SUMIFS(${invR('E')},${invR('B')},SelCust,${invR('D')},"<="&A${r})+SUMIFS(Settlements!$E$2:$E$${R.SET},Settlements!$A$2:$A$${R.SET},SelCust,Settlements!$C$2:$C$${R.SET},"<="&A${r})`, selDays[d - d0] ?? 0),
      cF(`C${r}`, 31, `SUMIFS(${invR('E')},${invR('B')},SelCust,${invR('D')},"<="&A${r},${invR('D')},">"&(A${r}-Calculator!$B$39))`, Math.round(onTerms * 100) / 100),
      cF(`D${r}`, 53, 'Calculator!$B$36*Calculator!$B$39/30', sel ? n(sel.busy) * selTerms / 30 : 0),
      cF(`E${r}`, 53, 'Calculator!$B$54', sel ? n(sel.recommended) : 0)]));
  }
  await put(zip, SHEET.chart, (x) => tok(x).replace('@@CHDROWS@@', rows.join('')));

  // ---- Calculator ----------------------------------------------------------------------------------------------
  await put(zip, SHEET.calc, (xml) => {
    let x = tok(xml).replace('@FROM@', String(d0)).replace('@ASAT@', String(d1)).replace('@SEL@', esc(sel ? label(sel) : ''));
    for (const key of ['months', 'buffer', 'default_terms', 'a_late', 'b_late', 'c_late', 'mult_a', 'mult_b', 'mult_c', 'mult_d', 'mult_new', 'min_months_a', 'hold_days', 'round_to']) {
      x = x.replace(`@S_${key}@`, num(c[key]));
    }
    months.forEach((m, j) => { x = x.replace(`@M${j}@`, String(serial(m))); });
    if (!sel) return x;
    const s = sel; const ms = (s.months ?? []).map(Number); const rec = n(s.recommended); const owed = n(s.owed);
    const pk = peaks.get(selNo); const hasPaid = n(s.paid) > 0;
    const idx = custs.indexOf(s) + 1;
    const T = typeOf(s);
    const sorted = [...ms].sort((a, b) => b - a);
    const ranks = ms.map((v, j) => ms.filter((w) => w > v).length + 1 + ms.slice(0, j + 1).filter((w) => w === v).length - 1);
    const counted = ms.map((v, j) => (v > 0 && ranks[j] <= n(c.months) ? 'Counted' : ''));
    const cache = {
      B6: s.customer_no, C6: idx, B7: s.name, B8: s.group ?? '', B9: T,
      C9: T === 'Retail' ? 'Retail customer: usually COD/BT, so a credit limit is normally not needed. Figures are for reference.'
        : T === 'One-off (single invoice)' ? 'Only one invoice in the year: approve deals one by one rather than setting a standing limit.'
          : T === 'Trade' ? 'Trade customer on credit: this is who credit limits are for.'
            : T === 'No sales' ? 'No invoices in the 12 months: they still owe from older invoices.' : 'Own subsidiary: not credit controlled. Figures are for reference.',
      B12: rec, C12: rec === 0 ? 'Zero = no credit. Do not type 0 in BC: a 0 limit in BC means unlimited. Block the customer instead.' : 'Enter this in Credit Limit (LCY) on the BC customer card.',
      B13: s.grade,
      C13: s.grade === 'New' ? 'No paid invoices in the year yet, so no payment record to grade.'
        : `Pays ${t0(Math.abs(n(s.late)))}${n(s.late) >= 0 ? ' days late' : ' days early'} on average (terms ${n(s.terms)} days, actually ${t0(s.avg_days)} days).`,
      B14: s.grade === 'D' ? 'No new credit: cash or advance only until they catch up on payments.'
        : s.hold ? `Hold new orders until the invoice(s) unpaid for more than ${n(c.hold_days)} days are collected. Then set the limit at ${tc(rec)}.`
          : rec === 0 ? 'No credit limit: keep on cash / advance terms.' : `Set the credit limit at ${tc(rec)}.`,
      B15: owed, C15: rec <= 0 ? '' : owed > rec ? `Over the limit by ${tc(owed - rec)}: a collection conversation, not a reason to raise the limit.` : `Under the limit by ${tc(rec - owed)}.`,
      A36: `${num(c.months)} busiest months: average net sales per month`, B36: n(s.busy),
      B39: n(s.terms),
      C39: s.terms_src !== 'default' ? `From the Customers sheet (BC code: ${s.bc_terms || 'none'}).` : 'No terms on the Customers sheet, so the default terms are used. Type the real terms there.',
      B40: n(c.buffer), B41: n(s.days_owe), B44: n(s.base), C44: `${tc(s.busy)} × ${n(s.days_owe)} ÷ 30 = ${tc(s.base)}. This is what they would owe on a busy month if they paid on terms.`,
      B46: n(s.paid), B47: hasPaid ? n(s.avg_days) : '', B48: hasPaid ? n(s.late) : '', B49: n(s.months_n), B50: s.grade,
      C50: `A: up to ${num(c.a_late)} days late (with ${num(c.min_months_a)}+ months of history)  |  B: up to ${num(c.b_late)}  |  C: up to ${num(c.c_late)}  |  D: more than ${num(c.c_late)}  |  New: no payments yet`,
      B51: n(s.mult), B53: n(s.base) * n(s.mult), B54: rec, C54: `Rounded up to the nearest ${tc(c.round_to)}.`,
      B56: s.oldest == null ? '' : n(s.oldest), B57: s.hold ? 'Yes' : 'No', C57: `Yes when an invoice has been unpaid for more than ${num(c.hold_days)} days.`,
      B58: owed, B59: pk?.pk ?? 0, C59: pk?.pk > 0 && pk.at != null ? `On ${dmy(isoOf(pk.at))}. Shown as the dark line on the chart.` : '',
      B60: rec <= 0 ? 'n/a' : selDays.filter((v) => v > rec).length,
      B82: ms.reduce((a, v) => a + v, 0),
    };
    ms.forEach((v, j) => {
      const r = 70 + j;
      Object.assign(cache, { [`B${r}`]: v, [`C${r}`]: counted[j], [`D${r}`]: ranks[j], [`F${r}`]: sorted[j], [`G${r}`]: counted[j] ? v : 0, [`H${r}`]: counted[j] ? 0 : v });
    });
    for (const [ref, v] of Object.entries(cache)) x = setCache(x, ref, v);
    return x;
  });

  // ---- Customer invoices (the selected customer's invoices, up to 260) --------------------------------------------
  await put(zip, SHEET.custInv, (xml) => {
    let x = tok(xml);
    const mine = invs.map((i, k) => ({ ...i, row: k + 1 })).filter((i) => i.cust === selNo).slice(0, 260);
    x = setCache(x, 'A1', sel ? label(sel) : '');
    x = setCache(x, 'B5', `${mine.length} invoices`);
    x = setCache(x, 'D5', mine.reduce((a, i) => a + i.amount, 0));
    x = setCache(x, 'E5', mine.reduce((a, i) => a + i.paid, 0));
    x = setCache(x, 'F5', mine.reduce((a, i) => a + i.cm, 0));
    x = setCache(x, 'G5', mine.reduce((a, i) => a + unpaidOf(i), 0));
    for (let k = 0; k < 260; k += 1) {
      const r = 6 + k; const i = mine[k];
      if (!i) { for (const col of 'BCDEFGHIJ') x = setCache(x, `${col}${r}`, ''); continue; }
      const unpaid = Math.round(unpaidOf(i) * 100) / 100;
      Object.entries({ B: i.doc, C: i.d, D: i.amount, E: i.paid, F: i.cm, G: unpaid, H: i.days ?? '', I: unpaid > 1 ? d1 - i.d : '', J: i.row })
        .forEach(([col, v]) => { x = setCache(x, `${col}${r}`, v); });
    }
    return x;
  });

  // ---- names, chart, the source note -----------------------------------------------------------------------------
  const wbx = await zip.file('xl/workbook.xml').async('string');
  zip.file('xl/workbook.xml', tok(wbx));
  const ch = await zip.file('xl/charts/chart2.xml').async('string');
  zip.file('xl/charts/chart2.xml', tok(ch));
  const note = await zip.file('xl/comments1.xml').async('string');
  zip.file('xl/comments1.xml', note.replace('@SRC_NOTE@', esc(`Source: the BC Detailed Customer Ledger Entries uploaded to the AR Collections app, 12 months ${dmy(wb.from)} to ${dmy(wb.as_at)}, local customers only. Built by the app on ${dmy(wb.today ?? wb.as_at)} with the settings on its Credit limits page. Change any yellow setting here to try other values: it does not change the app.`)));
  return zip.generateAsync({ type: opts.type ?? 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 },
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

async function put(zip, i, fn) {
  const name = `xl/worksheets/sheet${i}.xml`;
  zip.file(name, fn(await zip.file(name).async('string')));
}

// In the app: fetch the template, build, download.
export async function downloadCreditWorkbook(wb, opts = {}) {
  const { default: url } = await import('../assets/credit-limit-calculator.xlsx?url');
  const res = await fetch(url);
  if (!res.ok) throw new Error('The workbook layout could not be loaded');
  const blob = await buildCreditWorkbook(await res.arrayBuffer(), wb, { ...opts, type: 'blob' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Credit Limit Calculator ${wb.as_at}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
