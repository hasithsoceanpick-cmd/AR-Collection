// 078/079: the full Credit Limit Calculator workbook, built in the browser from live app data.
// The layout is the user's own workbook (src/assets/credit-limit-calculator.xlsx, made by make_template_v2.py
// from a workbook the app produced and the user edited). Every sheet, style, formula, chart, note, pick list and
// named range is kept; app-layout.json inside the template says which file is which sheet, the styles of the
// generated rows, and the dynamic-array sheets. The app writes the data rows, the settings, the as-at date and
// the cached results (so the file reads correctly before Excel recalculates; fullCalcOnLoad recalculates on open).
import JSZip from 'jszip';

const STATUS = ['Exceeded', 'Exceeded - no credit allowed', 'About to exceed', 'Within limit'];
const GRADES = ['A', 'B', 'C', 'D', 'New'];
const TYPES = ['Trade', 'Retail', 'One-off (single invoice)', 'No sales'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TYPE_LABEL = { 'One-off': 'One-off (single invoice)' };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => { const x = Math.round(Number(v) * 1e6) / 1e6; return Number.isFinite(x) ? String(x) : '0'; };
const serial = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000); };
const isoOf = (ser) => new Date(Date.UTC(1899, 11, 30) + ser * 86400000).toISOString().slice(0, 10);
const dmy = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const n = (x) => Number(x ?? 0);
const xround = (x) => Math.sign(x) * Math.round(Math.abs(x));   // Excel's TEXT() rounds half away from zero
const t0 = (x) => String(xround(n(x)));
const tc = (x) => { const r = xround(n(x)); return (r < 0 ? '-' : '') + Math.abs(r).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
const sum = (l, f) => l.reduce((a, x) => a + n(f(x)), 0);

// cells
const cN = (ref, s, v) => (v == null || v === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}"><v>${num(v)}</v></c>`);
const cS = (ref, s, t) => (t == null || t === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`);
const cV = (ref, s, v) => (typeof v === 'string' ? `<c r="${ref}" s="${s}" t="str"><v>${esc(v)}</v></c>` : cN(ref, s, v));   // a spilled value
const cF = (ref, s, f, v, extra = '', fAttrs = '') => {
  const str = typeof v === 'string';
  return `<c r="${ref}" s="${s}"${str ? ' t="str"' : ''}${extra}><f${fAttrs}>${esc(f)}</f>${v == null ? '' : `<v>${str ? esc(v) : num(v)}</v>`}</c>`;
};
const row = (r, cells) => `<row r="${r}">${cells.join('')}</row>`;

// put a cached result into an existing formula cell of the template
function setCache(xml, ref, v) {
  const m = xml.match(new RegExp(`<c r="${ref}"([^>]*)>(<f(?:\\s[^>]*?)?(?:/>|>[\\s\\S]*?</f>))</c>`));
  if (!m || v == null) return xml;
  const attrs = m[1].replace(/\s*t="[^"]*"/, '');
  const str = typeof v === 'string';
  return xml.replace(m[0], `<c r="${ref}"${attrs}${str ? ' t="str"' : ''}>${m[2]}<v>${str ? esc(v) : num(v)}</v></c>`);
}
const cellText = (xml, ref) => { const m = xml.match(new RegExp(`<c r="${ref}"[^>]*>([\\s\\S]*?)</c>`)); return m ? (m[1].match(/<t[^>]*>([^<]*)<\/t>/) ?? [])[1] ?? '' : ''; };

// what a customer owed each day, from the same invoices and settlements the workbook holds
function owedByDay(invByCust, setByCust, cust, d0, d1) {
  const delta = new Map(); let opening = 0;
  const add = (d, a) => { if (d < d0) opening += a; else if (d <= d1) delta.set(d, (delta.get(d) ?? 0) + a); };
  for (const i of invByCust.get(cust) ?? []) add(i.d, i.amount);
  for (const s of setByCust.get(cust) ?? []) add(s.d, s.amount);
  const out = new Array(d1 - d0 + 1); let run = opening;
  for (let d = d0; d <= d1; d += 1) { run += delta.get(d) ?? 0; out[d - d0] = Math.round(run * 100) / 100; }
  return out;
}

// the rows of a dynamic-array list: the anchor row with the spilling formulas, the spilled values, then the
// template's empty formatted rows down to where its formatting ended
function spillXml(sp, values, tok) {
  const { anchor, last, cols } = sp;
  const count = values.length; const end = anchor + Math.max(1, count) - 1; const bottom = Math.max(end, last);
  const out = [];
  for (let r = anchor; r <= bottom; r += 1) {
    const k = r - anchor; const vals = values[k];
    out.push(row(r, cols.map((c, j) => {
      const s = r === anchor ? c.s1 : r === bottom ? c.s3 : c.s2;
      const ref = `${c.c}${r}`;
      if (r === anchor && c.f) {
        if (!count) return `<c r="${ref}" s="${s}" t="e" cm="1"><f t="array" ref="${ref}">${esc(tok(c.f))}</f><v>#CALC!</v></c>`;
        return cF(ref, s, tok(c.f), vals[j], ' cm="1"', ` t="array" ref="${c.c}${anchor}:${c.c}${end}"`);
      }
      return vals ? cV(ref, s, vals[j]) : `<c r="${ref}" s="${s}"/>`;
    })));
  }
  return { xml: out.join(''), end, bottom };
}

/**
 * Build the workbook. tpl: the template (ArrayBuffer / Uint8Array). wb: cc_credit_workbook's result.
 * opts.selected: the customer to show on the Calculator. Returns a Uint8Array (opts.type 'blob' for a Blob).
 */
export async function buildCreditWorkbook(tpl, wb, opts = {}) {
  const zip = await JSZip.loadAsync(tpl);
  const layout = JSON.parse(await zip.file('app-layout.json').async('string'));
  zip.remove('app-layout.json');
  const fileOf = (name) => layout.sheets[name];
  const has = (name) => Boolean(layout.sheets[name]);
  const put = async (name, fn) => { const f = fileOf(name); zip.file(f, fn(await zip.file(f).async('string'))); };
  const sty = (sheet, col) => layout.styles[sheet]?.[col] ?? 0;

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
  const SP = {};
  const tok = (s) => s.replace(/@(INV|CUS|ALL|SET|CM|CHD)@/g, (_, k) => String(R[k])).replace(/@SP_([A-Z]+F?)@/g, (m, k) => (SP[k] != null ? String(SP[k]) : m));
  const limitOf = (x) => (x.approved != null ? n(x.approved) : n(x.recommended));
  const label = (x) => `${x.customer_no} | ${x.name}`;
  const typeOf = (x) => TYPE_LABEL[x.type] ?? x.type;
  const unpaidOf = (i) => i.amount - i.paid - i.cm;
  const overdueOf = (x) => Math.round(sum((invBy.get(x.customer_no) ?? []).filter((i) => i.d < d1 - n(x.terms)), unpaidOf) * 100) / 100;
  const salesOf = (x) => sum(x.months ?? [], (v) => v);

  // the highest amount owed on any day (All customers AE/AF), and the selected customer's days
  const peaks = new Map(); let selDays = [];
  for (const x of custs) {
    const days = owedByDay(invBy, setBy, x.customer_no, d0, d1);
    let pk = 0; let at = -1;
    days.forEach((v, i) => { if (v > pk + 0.004) { pk = v; at = i; } });
    peaks.set(x.customer_no, { pk, at: at < 0 ? null : d0 + at });
    if (x.customer_no === selNo) selDays = days;
  }

  // ---- data sheets ------------------------------------------------------------------------------------------------
  const INV = R.INV; const CM = R.CM;
  const invR = (col) => `Invoices!$${col}$2:$${col}$${INV}`;
  let s = (col) => sty('Customers', col);
  let rows = custs.map((x, i) => {
    const r = i + 2;
    return row(r, [cF(`A${r}`, s('A'), `B${r}&" | "&C${r}`, label(x)), cS(`B${r}`, s('B'), x.customer_no), cS(`C${r}`, s('C'), x.name), cS(`D${r}`, s('D'), x.group ?? ''),
      cS(`E${r}`, s('E'), typeOf(x)), cS(`F${r}`, s('F'), x.bc_terms ?? ''), cN(`G${r}`, s('G'), x.terms_src === 'default' ? null : x.terms),
      cF(`H${r}`, s('H'), `SUMIFS(${invR('E')},${invR('B')},B${r},${invR('D')},">="&Calculator!$B$3)+SUMIFS('Credit memos'!$D$2:$D$${CM},'Credit memos'!$A$2:$A$${CM},B${r})`, n(x.sales))]);
  });
  await put('Customers', (x) => tok(x).replace('@@ROWS:Customers@@', rows.join('')));

  s = (col) => sty('Invoices', col);
  let selCount = 0;
  const counter = [];
  rows = invs.map((i, k) => {
    const r = k + 2; const unpaid = Math.round(unpaidOf(i) * 100) / 100;
    if (i.cust === selNo) selCount += 1;
    counter[k] = i.cust === selNo ? selCount : '';
    return row(r, [cN(`A${r}`, s('A'), i.cle), cS(`B${r}`, s('B'), i.cust), cS(`C${r}`, s('C'), i.doc), cN(`D${r}`, s('D'), i.d), cN(`E${r}`, s('E'), i.amount),
      cF(`F${r}`, s('F'), `DATE(YEAR(D${r}),MONTH(D${r}),1)`, serial(`${isoOf(i.d).slice(0, 7)}-01`)), cN(`G${r}`, s('G'), i.paid), cN(`H${r}`, s('H'), i.cm),
      cF(`I${r}`, s('I'), `E${r}-G${r}-H${r}`, unpaid), cN(`J${r}`, s('J'), i.days),
      cF(`K${r}`, s('K'), `IF(G${r}>0,G${r}*J${r},0)`, i.paid > 0 ? i.paid * (i.days ?? 0) : 0),
      cF(`L${r}`, s('L'), `IF(I${r}>1,AsAtDate-D${r},"")`, unpaid > 1 ? d1 - i.d : ''),
      cF(`M${r}`, s('M'), `IF(B${r}=SelCust,COUNTIF(B$2:B${r},SelCust),"")`, counter[k])]);
  });
  await put('Invoices', (x) => tok(x).replace('@@ROWS:Invoices@@', rows.join('')));

  s = (col) => sty('Settlements', col);
  rows = sets.map((t, k) => { const r = k + 2; return row(r, [cS(`A${r}`, s('A'), t.cust), cS(`B${r}`, s('B'), t.inv), cN(`C${r}`, s('C'), t.d), cS(`D${r}`, s('D'), t.by), cN(`E${r}`, s('E'), t.amount)]); });
  await put('Settlements', (x) => tok(x).replace('@@ROWS:Settlements@@', rows.join('')));
  s = (col) => sty('Credit memos', col);
  rows = memos.map((m, k) => { const r = k + 2; return row(r, [cS(`A${r}`, s('A'), m.cust), cS(`B${r}`, s('B'), m.doc), cN(`C${r}`, s('C'), m.d), cN(`D${r}`, s('D'), m.amount),
    cF(`E${r}`, s('E'), `DATE(YEAR(C${r}),MONTH(C${r}),1)`, serial(`${isoOf(m.d).slice(0, 7)}-01`))]); });
  await put('Credit memos', (x) => tok(x).replace('@@ROWS:Credit memos@@', rows.join('')));

  // ---- All customers ---------------------------------------------------------------------------------------------
  s = (col) => sty('All customers', col);
  rows = custs.map((x, i) => {
    const r = i + 9; const k = i + 2; const pk = peaks.get(x.customer_no);
    const ms = (x.months ?? []).map(Number);
    const cells = [cF(`A${r}`, s('A'), `Customers!B${k}`, x.customer_no), cF(`B${r}`, s('B'), `Customers!C${k}`, x.name), cF(`C${r}`, s('C'), `Customers!E${k}`, typeOf(x)),
      cF(`D${r}`, s('D'), `IF(Customers!G${k}<>"",Customers!G${k},DefaultTerms)`, n(x.terms))];
    'EFGHIJKLMNOP'.split('').forEach((col, j) => {
      cells.push(cF(`${col}${r}`, s(col), `SUMIFS(${invR('E')},${invR('B')},$A${r},${invR('F')},Calculator!$A$${70 + j})+SUMIFS('Credit memos'!$D$2:$D$${CM},'Credit memos'!$A$2:$A$${CM},$A${r},'Credit memos'!$E$2:$E$${CM},Calculator!$A$${70 + j})`, ms[j] ?? 0));
    });
    const hasPaid = n(x.paid) > 0;
    cells.push(
      cF(`Q${r}`, s('Q'), `COUNTIF(E${r}:P${r},">0")`, n(x.months_n)),
      cF(`R${r}`, s('R'), `SUMPRODUCT(LARGE(E${r}:P${r},{1,2,3,4,5,6,7,8,9,10,11,12})*({1,2,3,4,5,6,7,8,9,10,11,12}<=NMonths))/NMonths`, n(x.busy)),
      cF(`S${r}`, s('S'), `D${r}+BufferDays`, n(x.days_owe)),
      cF(`T${r}`, s('T'), `MAX(0,R${r}*S${r}/30)`, n(x.base)),
      cF(`U${r}`, s('U'), `SUMIFS(${invR('G')},${invR('B')},A${r},${invR('D')},">="&Calculator!$B$3)`, n(x.paid)),
      cF(`V${r}`, s('V'), `IF(U${r}>0,SUMIFS(${invR('K')},${invR('B')},A${r},${invR('D')},">="&Calculator!$B$3)/U${r},"")`, hasPaid ? n(x.avg_days) : ''),
      cF(`W${r}`, s('W'), `IF(U${r}>0,V${r}-D${r},"")`, hasPaid ? n(x.late) : ''),
      cF(`X${r}`, s('X'), `IF(U${r}<=0,"New",IF(W${r}<=ALate,IF(Q${r}>=MinMonthsA,"A","B"),IF(W${r}<=BLate,"B",IF(W${r}<=CLate,"C","D"))))`, x.grade),
      cF(`Y${r}`, s('Y'), `IF(X${r}="A",MultA,IF(X${r}="B",MultB,IF(X${r}="C",MultC,IF(X${r}="D",MultD,MultNew))))`, n(x.mult)),
      cF(`Z${r}`, s('Z'), `IF(OR(Y${r}<=0,T${r}<=0),0,CEILING(T${r}*Y${r},RoundTo))`, n(x.recommended)),
      cF(`AA${r}`, s('AA'), `IF(COUNTIFS(${invR('B')},A${r},${invR('I')},">1")=0,"",_xlfn.MAXIFS(${invR('L')},${invR('B')},A${r}))`, x.oldest == null ? '' : n(x.oldest)),
      cF(`AB${r}`, s('AB'), `IF(AA${r}="","No",IF(AA${r}>HoldDays,"Yes","No"))`, x.hold ? 'Yes' : 'No'),
      cF(`AC${r}`, s('AC'), `SUMIFS(${invR('I')},${invR('B')},A${r})`, n(x.owed)),
      cF(`AD${r}`, s('AD'), `IF(Z${r}>0,AC${r}-Z${r},"")`, n(x.recommended) > 0 ? n(x.owed) - n(x.recommended) : ''),
      cN(`AE${r}`, s('AE'), pk?.pk ?? 0), cN(`AF${r}`, s('AF'), pk?.at),
      cN(`AG${r}`, s('AG'), x.approved),
      cF(`AH${r}`, s('AH'), `IF(AG${r}<>"",AG${r},Z${r})`, limitOf(x)),
      cF(`AI${r}`, s('AI'), `IF(AG${r}<>"","Approved","Recommended")`, x.approved != null ? 'Approved' : 'Recommended'),
    );
    return row(r, cells);
  });
  await put('All customers', (xml) => {
    let x = tok(xml).replace('@@ROWS:All customers@@', rows.join(''));
    months.forEach((m, j) => { x = x.replace(`@MN${j}@`, `${MON[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`); });
    const trade = custs.filter((y) => y.type === 'Trade');
    x = setCache(x, 'C3', trade.length);
    x = setCache(x, 'C4', sum(trade, (y) => y.recommended));
    x = setCache(x, 'C5', trade.filter((y) => y.hold).length);
    x = setCache(x, 'C6', trade.filter((y) => n(y.recommended) > 0 && n(y.owed) - n(y.recommended) > 0).length);
    return x;
  });

  // ---- the customers who owe (the population of the three summary sheets) --------------------------------------------
  const warn = n(c.warn_pct ?? 0.8);
  const owing = custs.map((x, idx) => ({ x, idx, lim: limitOf(x), owed: n(x.owed) }))
    .filter((y) => y.owed > 1 && !String(y.x.type).startsWith('Intercompany'))
    .map((y) => ({ ...y, used: y.lim > 0 ? y.owed / y.lim : null, terms: n(y.x.terms), overdue: overdueOf(y.x), sales: salesOf(y.x), type: typeOf(y.x),
      status: y.lim <= 0 ? STATUS[1] : y.owed > y.lim ? STATUS[0] : y.owed >= warn * y.lim ? STATUS[2] : STATUS[3],
      from: y.x.approved != null ? 'Approved' : 'Recommended' }));

  // Credit Summary: worst first by % of the limit used
  if (has('Credit Summary')) {
    const sp = layout.spill['Credit Summary'];
    const list = [...owing].sort((a, b) => ((b.used ?? 1e9) - (a.used ?? 1e9)) || (a.idx - b.idx));
    const vals = list.map((y) => [y.x.customer_no, y.x.name, y.type, y.x.grade, y.terms, y.lim, y.owed, y.overdue, y.x.oldest == null ? '' : n(y.x.oldest),
      y.lim > 0 ? y.owed / y.lim : 'n/a', y.lim - y.owed, y.status, y.from]);
    const out = spillXml(sp, vals, tok); SP[sp.key] = out.bottom; SP[`${sp.key}F`] = out.end;
    await put('Credit Summary', (xml) => {
      let x = tok(xml).replace('@WARN@', num(warn)).replace(`@@ROWS:Credit Summary@@`, out.xml);
      // the group rows 8-11, matched by their label (the template's order: no credit allowed first)
      [8, 9, 10, 11].forEach((r) => {
        const st = cellText(x, `A${r}`); const l = list.filter((y) => y.status === st);
        x = setCache(x, `C${r}`, l.length); x = setCache(x, `F${r}`, sum(l, (y) => y.lim));
        x = setCache(x, `G${r}`, sum(l, (y) => y.owed)); x = setCache(x, `H${r}`, sum(l, (y) => y.overdue));
      });
      x = setCache(x, 'C12', list.length); x = setCache(x, 'F12', sum(list, (y) => y.lim));
      x = setCache(x, 'G12', sum(list, (y) => y.owed)); x = setCache(x, 'H12', sum(list, (y) => y.overdue));
      return setCache(x, 'C4', d1);
    });
  }

  // Customers by Grade: grade A first, then by net sales; the template's type pick (C4) is kept
  if (has('Customers by Grade')) {
    const sp = layout.spill['Customers by Grade'];
    const xml0 = await zip.file(fileOf('Customers by Grade')).async('string');
    const pick = cellText(xml0, 'C4') || 'All';
    const list = owing.filter((y) => pick === 'All' || y.type === pick)
      .sort((a, b) => (GRADES.indexOf(a.x.grade) - GRADES.indexOf(b.x.grade)) || (b.sales - a.sales) || (a.idx - b.idx));
    const hasPaid = (y) => n(y.x.paid) > 0;
    const vals = list.map((y) => [y.x.customer_no, y.x.name, y.type, y.x.grade, y.terms, n(y.x.months_n), y.sales, hasPaid(y) ? n(y.x.avg_days) : '',
      hasPaid(y) ? n(y.x.late) : '', y.lim, y.owed, y.owed - y.lim, y.x.oldest == null ? '' : n(y.x.oldest), y.x.hold ? 'Yes' : 'No', y.from]);
    const out = spillXml(sp, vals, tok); SP[sp.key] = out.bottom; SP[`${sp.key}F`] = out.end;
    const means = [`Up to ${num(c.a_late)} days late, with ${num(c.min_months_a)}+ months of purchases`, `Up to ${num(c.b_late)} days late (or A-level payer with less history)`,
      `Up to ${num(c.c_late)} days late`, `More than ${num(c.c_late)} days late`, 'No paid invoices yet'];
    const mults = [c.mult_a, c.mult_b, c.mult_c, c.mult_d, c.mult_new].map(n);
    await put('Customers by Grade', (xml) => {
      let x = tok(xml).replace('@@ROWS:Customers by Grade@@', out.xml);
      GRADES.forEach((g, k) => {
        const l = list.filter((y) => y.x.grade === g); const r = 8 + k;
        x = setCache(x, `B${r}`, means[k]); x = setCache(x, `C${r}`, mults[k]); x = setCache(x, `D${r}`, l.length);
        x = setCache(x, `E${r}`, list.length ? l.length / list.length : 0); x = setCache(x, `F${r}`, sum(l, (y) => y.sales));
        x = setCache(x, `G${r}`, sum(l, (y) => y.lim)); x = setCache(x, `H${r}`, sum(l, (y) => y.owed));
        x = setCache(x, `I${r}`, l.filter((y) => y.owed - y.lim > 0).length); x = setCache(x, `J${r}`, l.filter((y) => y.x.hold).length);
      });
      x = setCache(x, 'D13', list.length); x = setCache(x, 'E13', list.length ? 1 : 0); x = setCache(x, 'F13', sum(list, (y) => y.sales));
      x = setCache(x, 'G13', sum(list, (y) => y.lim)); x = setCache(x, 'H13', sum(list, (y) => y.owed));
      x = setCache(x, 'I13', list.filter((y) => y.owed - y.lim > 0).length); x = setCache(x, 'J13', list.filter((y) => y.x.hold).length);
      x = setCache(x, 'A14', 'Check: all listed customers are counted in the summary.');
      return setCache(x, 'C5', d1);
    });
  }

  // Over Limit: largest amount over first
  if (has('Over Limit')) {
    const sp = layout.spill['Over Limit'];
    const list = owing.filter((y) => y.owed > y.lim).sort((a, b) => ((b.owed - b.lim) - (a.owed - a.lim)) || (a.idx - b.idx));
    const vals = list.map((y) => [y.x.customer_no, y.x.name, y.type, y.x.grade, y.lim, y.owed, y.owed - y.lim, y.lim > 0 ? y.owed / y.lim : 'n/a', y.overdue,
      y.x.oldest == null ? '' : n(y.x.oldest), y.x.hold ? 'Yes' : 'No', y.terms, y.from]);
    const out = spillXml(sp, vals, tok); SP[sp.key] = out.bottom; SP[`${sp.key}F`] = out.end;
    const over = (l) => sum(l, (y) => y.owed - y.lim);
    await put('Over Limit', (xml) => {
      let x = tok(xml).replace('@@ROWS:Over Limit@@', out.xml);
      TYPES.forEach((t, k) => {
        const l = list.filter((y) => y.type === t); const r = 7 + k;
        x = setCache(x, `C${r}`, l.length); x = setCache(x, `E${r}`, sum(l, (y) => y.lim)); x = setCache(x, `F${r}`, sum(l, (y) => y.owed)); x = setCache(x, `G${r}`, over(l));
      });
      x = setCache(x, 'C11', list.length); x = setCache(x, 'E11', sum(list, (y) => y.lim)); x = setCache(x, 'F11', sum(list, (y) => y.owed)); x = setCache(x, 'G11', over(list));
      const tot = over(list);
      GRADES.forEach((g, k) => {
        const l = list.filter((y) => y.x.grade === g); const r = 7 + k;
        x = setCache(x, `J${r}`, l.length); x = setCache(x, `K${r}`, over(l)); x = setCache(x, `L${r}`, tot > 0 ? over(l) / tot : 0);
      });
      x = setCache(x, 'J12', list.length); x = setCache(x, 'K12', tot); x = setCache(x, 'L12', tot > 0 ? 1 : 0);
      x = setCache(x, 'A12', 'Check: matches the list and Credit Summary (Exceeded + Exceeded - no credit allowed).');
      return setCache(x, 'C4', d1);
    });
  }

  // ---- Chart data (the selected customer, day by day) ----------------------------------------------------------
  s = (col) => sty('Chart data', col);
  const selTerms = n(sel?.terms);
  const selInv = invBy.get(selNo) ?? [];
  rows = [];
  for (let d = d0; d <= d1; d += 1) {
    const r = d - d0 + 2;
    const onTerms = sum(selInv.filter((i) => i.d <= d && i.d > d - selTerms), (i) => i.amount);
    rows.push(row(r, [cN(`A${r}`, s('A'), d),
      cF(`B${r}`, s('B'), `SUMIFS(${invR('E')},${invR('B')},SelCust,${invR('D')},"<="&A${r})+SUMIFS(Settlements!$E$2:$E$${R.SET},Settlements!$A$2:$A$${R.SET},SelCust,Settlements!$C$2:$C$${R.SET},"<="&A${r})`, selDays[d - d0] ?? 0),
      cF(`C${r}`, s('C'), `SUMIFS(${invR('E')},${invR('B')},SelCust,${invR('D')},"<="&A${r},${invR('D')},">"&(A${r}-Calculator!$B$39))`, Math.round(onTerms * 100) / 100),
      cF(`D${r}`, s('D'), 'Calculator!$B$36*Calculator!$B$39/30', sel ? n(sel.busy) * selTerms / 30 : 0),
      cF(`E${r}`, s('E'), 'Calculator!$B$54', sel ? n(sel.recommended) : 0)]));
  }
  await put('Chart data', (x) => tok(x).replace('@@ROWS:Chart data@@', rows.join('')));

  // ---- Calculator ----------------------------------------------------------------------------------------------
  await put('Calculator', (xml) => {
    let x = tok(xml).replace('@FROM@', String(d0)).replace('@ASAT@', String(d1)).replace('@SEL@', esc(sel ? label(sel) : ''));
    for (const key of ['months', 'buffer', 'default_terms', 'a_late', 'b_late', 'c_late', 'mult_a', 'mult_b', 'mult_c', 'mult_d', 'mult_new', 'min_months_a', 'hold_days', 'round_to']) {
      x = x.replace(`@S_${key}@`, num(c[key]));
    }
    months.forEach((m, j) => { x = x.replace(`@M${j}@`, String(serial(m))); });
    if (!sel) return x;
    const y = sel; const ms = (y.months ?? []).map(Number); const rec = n(y.recommended); const owed = n(y.owed);
    const pk = peaks.get(selNo); const hasPaid = n(y.paid) > 0;
    const T = typeOf(y);
    const sorted = [...ms].sort((a, b) => b - a);
    const ranks = ms.map((v, j) => ms.filter((w) => w > v).length + 1 + ms.slice(0, j + 1).filter((w) => w === v).length - 1);
    const counted = ms.map((v, j) => (v > 0 && ranks[j] <= n(c.months) ? 'Counted' : ''));
    const cache = {
      B6: y.customer_no, C6: custs.indexOf(y) + 1, B7: y.name, B8: y.group ?? '', B9: T,
      C9: T === 'Retail' ? 'Retail customer: usually COD/BT, so a credit limit is normally not needed. Figures are for reference.'
        : T === 'One-off (single invoice)' ? 'Only one invoice in the year: approve deals one by one rather than setting a standing limit.'
          : T === 'Trade' ? 'Trade customer on credit: this is who credit limits are for.'
            : T === 'No sales' ? 'No invoices in the 12 months: they still owe from older invoices.' : 'Own subsidiary: not credit controlled. Figures are for reference.',
      B12: rec, C12: rec === 0 ? 'Zero = no credit. Do not type 0 in BC: a 0 limit in BC means unlimited. Block the customer instead.' : 'Enter this in Credit Limit (LCY) on the BC customer card.',
      B13: y.grade,
      C13: y.grade === 'New' ? 'No paid invoices in the year yet, so no payment record to grade.'
        : `Pays ${t0(Math.abs(n(y.late)))}${n(y.late) >= 0 ? ' days late' : ' days early'} on average (terms ${n(y.terms)} days, actually ${t0(y.avg_days)} days).`,
      B14: y.grade === 'D' && n(y.mult) <= 0 ? 'No new credit: cash or advance only until they catch up on payments.'
        : y.hold ? `Hold new orders until the invoice(s) unpaid for more than ${n(c.hold_days)} days are collected. Then set the limit at ${tc(rec)}.`
          : rec === 0 ? 'No credit limit: keep on cash / advance terms.' : `Set the credit limit at ${tc(rec)}.`,
      B15: owed, C15: rec <= 0 ? '' : owed > rec ? `Over the limit by ${tc(owed - rec)}: a collection conversation, not a reason to raise the limit.` : `Under the limit by ${tc(rec - owed)}.`,
      A36: `${num(c.months)} busiest months: average net sales per month`, B36: n(y.busy),
      B39: n(y.terms),
      C39: y.terms_src !== 'default' ? `From the Customers sheet (BC code: ${y.bc_terms || 'none'}).` : 'No terms on the Customers sheet, so the default terms are used. Type the real terms there.',
      B40: n(c.buffer), B41: n(y.days_owe), B44: n(y.base), C44: `${tc(y.busy)} × ${n(y.days_owe)} ÷ 30 = ${tc(y.base)}. This is what they would owe on a busy month if they paid on terms.`,
      B46: n(y.paid), B47: hasPaid ? n(y.avg_days) : '', B48: hasPaid ? n(y.late) : '', B49: n(y.months_n), B50: y.grade,
      C50: `A: up to ${num(c.a_late)} days late (with ${num(c.min_months_a)}+ months of history)  |  B: up to ${num(c.b_late)}  |  C: up to ${num(c.c_late)}  |  D: more than ${num(c.c_late)}  |  New: no payments yet`,
      B51: n(y.mult), B53: n(y.base) * n(y.mult), B54: rec, C54: `Rounded up to the nearest ${tc(c.round_to)}.`,
      B56: y.oldest == null ? '' : n(y.oldest), B57: y.hold ? 'Yes' : 'No', C57: `Yes when an invoice has been unpaid for more than ${num(c.hold_days)} days.`,
      B58: owed, B59: pk?.pk ?? 0, C59: pk?.pk > 0 && pk.at != null ? `On ${dmy(isoOf(pk.at))}. Shown as the dark line on the chart.` : '',
      B60: rec <= 0 ? 'n/a' : selDays.filter((v) => v > rec).length,
      B82: sum(ms, (v) => v),
    };
    ms.forEach((v, j) => {
      const r = 70 + j;
      Object.assign(cache, { [`B${r}`]: v, [`C${r}`]: counted[j], [`D${r}`]: ranks[j], [`F${r}`]: sorted[j], [`G${r}`]: counted[j] ? v : 0, [`H${r}`]: counted[j] ? 0 : v });
    });
    for (const [ref, v] of Object.entries(cache)) x = setCache(x, ref, v);
    return x;
  });

  // ---- Customer invoices (the selected customer's invoices, up to 260) --------------------------------------------
  await put('Customer invoices', (xml) => {
    let x = tok(xml);
    const mine = invs.map((i, k) => ({ ...i, row: k + 1 })).filter((i) => i.cust === selNo).slice(0, 260);
    x = setCache(x, 'A1', sel ? label(sel) : '');
    x = setCache(x, 'B5', `${mine.length} invoices`);
    x = setCache(x, 'D5', sum(mine, (i) => i.amount)); x = setCache(x, 'E5', sum(mine, (i) => i.paid));
    x = setCache(x, 'F5', sum(mine, (i) => i.cm)); x = setCache(x, 'G5', sum(mine, unpaidOf));
    for (let k = 0; k < 260; k += 1) {
      const r = 6 + k; const i = mine[k];
      if (!i) { for (const col of 'BCDEFGHIJ') x = setCache(x, `${col}${r}`, ''); continue; }
      const unpaid = Math.round(unpaidOf(i) * 100) / 100;
      Object.entries({ B: i.doc, C: i.d, D: i.amount, E: i.paid, F: i.cm, G: unpaid, H: i.days ?? '', I: unpaid > 1 ? d1 - i.d : '', J: i.row })
        .forEach(([col, v]) => { x = setCache(x, `${col}${r}`, v); });
    }
    return x;
  });

  // ---- names, charts, the source note ------------------------------------------------------------------------------
  for (const name of Object.keys(zip.files)) {
    if (name === 'xl/workbook.xml' || /^xl\/charts\/chart\d+\.xml$/.test(name)) {
      zip.file(name, tok(await zip.file(name).async('string')));
    } else if (/^xl\/comments\d+\.xml$/.test(name)) {
      const t = await zip.file(name).async('string');
      if (t.includes('@SRC_NOTE@')) {
        zip.file(name, t.replace('@SRC_NOTE@', esc(`Source: the BC Detailed Customer Ledger Entries uploaded to the AR Collections app, 12 months ${dmy(wb.from)} to ${dmy(wb.as_at)}, local customers only. Built by the app on ${dmy(wb.today ?? wb.as_at)} with the settings on its Credit limits page. Change any yellow setting here to try other values: it does not change the app.`)));
      }
    }
  }
  return zip.generateAsync({ type: opts.type ?? 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 },
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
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
