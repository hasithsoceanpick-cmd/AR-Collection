import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { dmy, dmyTime } from '../lib/followup';
import { PALETTE } from '../lib/analysis';
import { Lines } from '../components/Charts';
import { STATUS, summarise, limitOf } from '../lib/creditSummary';

// 077: Credit limits — Finance Admins only. The calculator from "Credit Limit Calculator.xlsx", worked out on the
// app's BC customer ledger: a recommended limit for every local customer, the workings for one, and approval.
// An approved limit shows on the customer's page to everyone who can open it. BC stays the source of truth.

const n = (x) => Number(x ?? 0);
const k0 = (v) => (v == null ? '—' : Math.round(n(v)).toLocaleString('en-LK'));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monLabel = (iso) => { const [y, m] = iso.split('-'); return `${MON[Number(m) - 1]} ${y.slice(2)}`; };
const addDays = (iso, d) => { const [y, m, dd] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + d)).toISOString().slice(0, 10); };

export const SETTINGS = [
  ['months', 'Busiest months counted', 'Average of this many highest months in the 12. More months = a lower, steadier figure.', 1],
  ['buffer', 'Buffer days added to the terms', 'Room for collection runs, cheque clearing and the next order.', 1],
  ['default_terms', 'Default terms (days) when a customer has none', 'Used when there are no terms in the app or in BC.', 1],
  ['a_late', 'Grade A: paid up to this many days late', 'Needs enough months of history too (below).', 1],
  ['b_late', 'Grade B: paid up to this many days late', '', 1],
  ['c_late', 'Grade C: paid up to this many days late', 'Later than this = grade D.', 1],
  ['mult_a', 'Grade A multiplier', 'Extra room for good payers.', 0.05],
  ['mult_b', 'Grade B multiplier', '', 0.05],
  ['mult_c', 'Grade C multiplier', 'Less room for slow payers.', 0.05],
  ['mult_d', 'Grade D multiplier', '0 = no new credit.', 0.05],
  ['mult_new', 'Multiplier with no paid invoices yet', 'New customers with no payment record.', 0.05],
  ['min_months_a', 'Months with purchases needed for grade A', 'Less history = grade B at best.', 1],
  ['hold_days', 'Hold if an invoice is unpaid for more than (days)', '', 1],
  ['round_to', 'Round the limit up to the nearest', '', 1000],
  ['warn_pct', 'Summary: "About to exceed" at (% of the limit)', 'Owed at or above this share of the limit.', 5, 100],
];
const scaled = (k, v) => { const e = SETTINGS.find(([x]) => x === k); const f = e?.[4] ?? 1; return v == null || v === '' ? '' : Math.round(Number(v) * f * 1e6) / 1e6; };
const TYPES = [['Trade', 'Trade'], ['Retail', 'Retail'], ['One-off', 'One-off'], ['No sales', 'No sales'], ['', 'All']];
const SHOW = [['', 'Everyone'], ['review', 'To approve'], ['approved', 'Approved'], ['hold', 'On hold'], ['over', 'Over the limit'], ['bc', 'Differs from BC']];
const state = (r) => (r.approved == null ? 'none' : Math.abs(n(r.approved) - n(r.recommended)) < 0.5 ? 'same' : 'differs');
const isOver = (r) => limitOf(r) > 0 && n(r.owed) > limitOf(r) + 0.005;
const bcDiffers = (r) => r.approved != null && Math.abs(n(r.bc_limit) - n(r.approved)) >= 0.5;
const termsText = (r, d) => (r.terms_src === 'app' ? `From the app's credit terms${d?.app_terms ? ` (${d.app_terms})` : ''}`
  : r.terms_src === 'bc' ? `From the BC payment terms code${d?.bc_terms ? ` (${d.bc_terms})` : ''}` : 'Default: no terms in the app or in BC');

function gradeNote(r, cfg) {
  if (r.grade === 'New') return 'No paid invoices in the 12 months yet, so no payment record to grade.';
  const late = n(r.late);
  return `Pays ${Math.abs(Math.round(late))} days ${late >= 0 ? 'late' : 'early'} on average (terms ${r.terms} days, actually ${Math.round(n(r.avg_days))} days).`
    + (r.grade === 'B' && late <= n(cfg.a_late) ? ` Grade B, not A: ${r.months_n} months with purchases (A needs ${cfg.min_months_a}).` : '');
}
function whatToDo(r, cfg) {
  if (r.grade === 'D' && n(r.mult) <= 0) return 'No new credit: cash or advance only until they catch up on payments.';
  if (r.hold) return `Hold new orders until the invoice(s) unpaid for more than ${cfg.hold_days} days are collected. Then set the limit at ${k0(r.recommended)}.`;
  if (n(r.recommended) === 0) return 'No credit limit: keep on cash / advance terms.';
  return `Set the credit limit at ${k0(r.recommended)}.`;
}
const typeNote = (t) => (t === 'Retail' ? 'Retail customer: usually COD or bank transfer, so a credit limit is normally not needed. Figures are for reference.'
  : t === 'One-off' ? 'Only one invoice in the 12 months: approve deals one by one rather than setting a standing limit.'
    : t === 'No sales' ? 'No invoices in the 12 months.' : null);

function Grade({ g }) {
  return <span className={`cl-grade g-${String(g).toLowerCase()}`} title={g === 'New' ? 'No payment record yet' : `Grade ${g}`}>{g}</span>;
}

// ---------------------------------------------------------------------------------------------------------------
export default function CreditLimits() {
  const [params, setParams] = useSearchParams();
  const sel = params.get('c');
  const asAt = params.get('asAt') ?? '';
  const view = ['summary', 'grade', 'over'].includes(params.get('v')) ? params.get('v') : 'list';
  const tParam = params.get('t');
  const type = tParam == null ? 'Trade' : tParam === 'all' ? '' : tParam;
  const set = (patch) => setParams((p) => { const x = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) { if (v != null && v !== '') x.set(k, v); else x.delete(k); } return x; }, { replace: !('c' in patch) });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [trying, setTrying] = useState(null);       // what-if settings, not saved
  const [q, setQ] = useState('');
  const [show, setShow] = useState('');
  const [grade, setGrade] = useState('');
  const [sort, setSort] = useState(['name', 1]);
  const [picked, setPicked] = useState(new Set());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const dlRef = useRef(null);

  const load = useCallback(async () => {
    setError('');
    try { setData(await rpc('cc_credit_limits', { p_as_at: asAt || null, p_settings: trying })); }
    catch (e) { setError(e.message.includes('cc_credit_limits') ? 'Credit limits show once the 077 update has been run in the database.' : e.message); }
  }, [asAt, trying]);
  useEffect(() => { load(); }, [load]);

  const rows = data?.rows ?? [];
  const typed = useMemo(() => rows.filter((r) => !type || r.type === type), [rows, type]);
  const counts = useMemo(() => Object.fromEntries(TYPES.map(([k]) => [k, rows.filter((r) => !k || r.type === k).length])), [rows]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = typed.filter((r) => (!s || `${r.name} ${r.customer_no}`.toLowerCase().includes(s))
      && (!grade || r.grade === grade)
      && (!show || (show === 'review' ? state(r) !== 'same' : show === 'approved' ? r.approved != null : show === 'hold' ? r.hold : show === 'over' ? isOver(r) : bcDiffers(r))));
    const [key, dir] = sort;
    const val = (r) => (key === 'name' ? (r.name.startsWith('(') ? `~${r.customer_no}` : r.name.toLowerCase()) : key === 'grade' ? ['A', 'B', 'C', 'D', 'New'].indexOf(r.grade) : key === 'approved' ? (r.approved == null ? -1 : n(r.approved)) : n(r[key]));
    return [...out].sort((a, b) => (val(a) < val(b) ? -dir : val(a) > val(b) ? dir : 0));
  }, [typed, q, grade, show, sort]);
  const by = (key) => setSort(([k, d]) => [key, k === key ? -d : (key === 'name' ? 1 : -1)]);
  const arrow = (key) => (sort[0] === key ? (sort[1] > 0 ? ' ▲' : ' ▼') : '');

  if (sel && data) {
    return <Workings no={sel} asAt={asAt} trying={trying} cfg={data.settings} list={shown}
      onBack={() => set({ c: null })} onPick={(c) => set({ c })} onSaved={load} />;
  }
  if (error) return <section className="wide"><h1>Credit limits</h1><p className="error">{error}</p></section>;
  if (!data) return <section className="wide"><h1>Credit limits</h1><p className="muted">Working out the limits…</p></section>;

  const cfg = data.settings;
  const sum = (l, f) => l.reduce((a, r) => a + n(f(r)), 0);
  const approved = typed.filter((r) => r.approved != null);
  const short = data.ledger_from && data.ledger_from > data.from;

  async function approve() {
    const list = shown.filter((r) => picked.has(r.customer_no));
    if (!list.length) return;
    setBusy('approve'); setMsg('');
    try {
      const k = await rpc('cc_credit_limit_set_many', { p_rows: list.map((r) => ({ customer_no: r.customer_no, amount: r.recommended, recommended: r.recommended, grade: r.grade })), p_note: note || null });
      setMsg(`Approved ${k} limit${k === 1 ? '' : 's'} at the recommended figure.`); setPicked(new Set()); setNote(''); await load();
    } catch (e) { setMsg(e.message); }
    setBusy('');
  }
  async function download(kind) {
    dlRef.current.open = false; setBusy(kind);
    try {
      const x = await import('../lib/creditExcel');
      if (kind === 'wb') {
        const wb = await rpc('cc_credit_workbook', { p_as_at: asAt || null, p_settings: trying });
        const { downloadCreditWorkbook } = await import('../lib/creditWorkbook');
        await downloadCreditWorkbook(wb, {});
      } else if (kind === 'bc') await x.downloadForBc(rows, data); else await x.downloadAll(shown, data, type);
    } catch (e) { setMsg(`Couldn't make the Excel file: ${e.message}`); }
    setBusy('');
  }
  const allPicked = shown.length > 0 && shown.every((r) => picked.has(r.customer_no));

  return (
    <section className="wide credit-limits">
      <div className="page-head">
        <h1>Credit limits</h1>
        <div className="row">
          <label className="field inline"><span className="flabel">As at</span>
            <input type="date" value={asAt || data.as_at} max={data.today} onChange={(e) => set({ asAt: e.target.value === data.ledger_to ? '' : e.target.value })} /></label>
          <details className="db-dl" ref={dlRef}>
            <summary className="btn">{busy === 'bc' || busy === 'all' || busy === 'wb' ? 'Making the file…' : 'Download'}</summary>
            <div className="db-dl-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => download('wb')}><strong>Full calculator workbook</strong><span>Credit Summary, Calculator, every customer and the ledger behind it: live, and it still calculates in Excel</span></button>
              <button type="button" role="menuitem" onClick={() => download('bc')}><strong>Approved limits for BC</strong><span>Customer No., Name, Credit Limit (LCY) and what to do in BC</span></button>
              <button type="button" role="menuitem" onClick={() => download('all')}><strong>This list with the workings</strong><span>Every column and the 12 months of sales, as filtered</span></button>
            </div>
          </details>
        </div>
      </div>
      <p className="lede">A recommended limit for every local customer, worked out from the BC customer ledger for the 12 months
        {' '}{dmy(data.from)} to {dmy(data.as_at)}. Approve a limit to show it on the customer&apos;s page. Then enter it in Credit Limit (LCY) on the BC customer card: BC stays the source of truth.</p>
      {short && <p className="warn-text small">The uploaded ledger starts on {dmy(data.ledger_from)}, so the first months are missing: sales and days to pay cover less than 12 months.</p>}

      <div className="tabs cl-views" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-selected={view === 'list'} className={`tab${view === 'list' ? ' on' : ''}`} onClick={() => set({ v: null, g: null, s: null })}>Customers and limits</button>
        {[['summary', 'Credit summary'], ['grade', 'By grade'], ['over', 'Over limit']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} className={`tab${view === k ? ' on' : ''}`} onClick={() => set({ v: k, g: null, s: null })}>{l}</button>
        ))}
      </div>

      <Settings cfg={cfg} saved={data.saved} savedBy={data.saved_by} savedAt={data.saved_at} trying={trying} setTrying={setTrying} onSaved={() => { setTrying(null); load(); }} />

      {view === 'summary' ? <Summary rows={rows} cfg={cfg} asAt={data.as_at} onOpen={(c) => set({ c })}
        only={STATUS.some(([k]) => k === params.get('g')) ? params.get('g') : ''} setOnly={(g) => set({ g })}
        sort={SUMMARY_SORTS[params.get('s')] ? params.get('s') : ''} setSort={(x) => set({ s: x || null })} />
        : view === 'grade' ? <ByGrade rows={rows} cfg={cfg} asAt={data.as_at} onOpen={(c) => set({ c })} />
          : view === 'over' ? <OverLimit rows={rows} cfg={cfg} asAt={data.as_at} onOpen={(c) => set({ c })} /> : <>
      <div className="kpis cl-kpis">
        <div><small>{type || 'All'} customers</small><span>{typed.length}</span><small>{typed.filter((r) => r.grade === 'New').length} new, no payment record</small></div>
        <div><small>Total recommended</small><span>{k0(sum(typed, (r) => r.recommended))}</span><small>LKR at these settings</small></div>
        <div><small>Approved</small><span>{approved.length}</span><small>{approved.length ? `LKR ${k0(sum(approved, (r) => r.approved))}` : 'none yet'}</small></div>
        <div className={typed.some((r) => state(r) !== 'same') ? 'cl-k-warn' : ''}><small>To approve</small><span>{typed.filter((r) => state(r) !== 'same').length}</span><small>none yet, or differs from the recommendation</small></div>
        <div className={typed.some((r) => r.hold) ? 'cl-k-bad' : ''}><small>On hold</small><span>{typed.filter((r) => r.hold).length}</span><small>an invoice unpaid over {cfg.hold_days} days</small></div>
        <div><small>Over the limit</small><span>{typed.filter(isOver).length}</span><small>owed on {dmy(data.as_at)} vs the limit</small></div>
      </div>

      <div className="filters">
        <input className="search" type="search" placeholder="Search name or number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <div className="tabs" role="tablist" aria-label="Type of customer">
          {TYPES.filter(([k]) => k !== 'No sales' || counts[k] > 0).map(([k, l]) => <button key={l} type="button" role="tab" aria-selected={type === k} className={`tab${type === k ? ' on' : ''}`} onClick={() => set({ t: k === '' ? 'all' : k === 'Trade' ? null : k })}>{l} ({counts[k]})</button>)}
        </div>
        <select value={grade} onChange={(e) => setGrade(e.target.value)} aria-label="Grade">
          <option value="">Every grade</option>{['A', 'B', 'C', 'D', 'New'].map((g) => <option key={g} value={g}>{g === 'New' ? 'New' : `Grade ${g}`}</option>)}
        </select>
        <select value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show">
          {SHOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>

      {picked.size > 0 && (
        <div className="cl-bulk">
          <strong>{picked.size} selected</strong>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for all (optional), e.g. agreed with the FC" maxLength={200} aria-label="Note" />
          <button type="button" className="btn primary small" disabled={busy === 'approve'} onClick={approve}>{busy === 'approve' ? 'Approving…' : 'Approve the recommended limits'}</button>
          <button type="button" className="link small" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      {msg && <p className="notice small" role="status">{msg}</p>}

      {shown.length === 0 ? <div className="empty"><p>No customer matches.</p></div> : (
        <div className="table-wrap">
          <table className="table cl-table">
            <thead><tr>
              <th className="cl-pick"><input type="checkbox" aria-label="Select all shown" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map((r) => r.customer_no)))} /></th>
              <th><button type="button" className="th-sort" onClick={() => by('name')}>Customer{arrow('name')}</button></th>
              <th className="num">Terms</th>
              <th className="num"><button type="button" className="th-sort" onClick={() => by('busy')}>Busiest-months average{arrow('busy')}</button></th>
              <th className="num"><button type="button" className="th-sort" onClick={() => by('avg_days')}>Days to pay{arrow('avg_days')}</button></th>
              <th><button type="button" className="th-sort" onClick={() => by('grade')}>Grade{arrow('grade')}</button></th>
              <th className="num"><button type="button" className="th-sort" onClick={() => by('recommended')}>Recommended{arrow('recommended')}</button></th>
              <th className="num"><button type="button" className="th-sort" onClick={() => by('owed')}>Owed {dmy(data.as_at).slice(0, 5)}{arrow('owed')}</button></th>
              <th className="num"><button type="button" className="th-sort" onClick={() => by('approved')}>Approved{arrow('approved')}</button></th>
            </tr></thead>
            <tbody>{shown.map((r) => {
              const st = state(r);
              return (
                <tr key={r.customer_no} className="click" onClick={() => set({ c: r.customer_no })}>
                  <td className="cl-pick" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(r.customer_no)}
                      onChange={() => setPicked((p) => { const x = new Set(p); if (x.has(r.customer_no)) x.delete(r.customer_no); else x.add(r.customer_no); return x; })} /></td>
                  <td><button type="button" className="link cl-name" onClick={(e) => { e.stopPropagation(); set({ c: r.customer_no }); }}>{r.name}</button>
                    <div className="muted small">{r.customer_no}{type ? '' : ` · ${r.type}`}{r.not_in_ar ? ' · not in AR follow-up' : ''}</div></td>
                  <td className="num">{r.terms}<div className="muted small">{r.terms_src === 'app' ? 'app' : r.terms_src === 'bc' ? 'BC' : 'default'}</div></td>
                  <td className="num">{k0(r.busy)}</td>
                  <td className="num">{r.avg_days == null ? <span className="muted">–</span> : <>{Math.round(n(r.avg_days))}<div className={`small ${n(r.late) > n(cfg.c_late) ? 'late' : 'muted'}`}>{n(r.late) >= 0 ? `${Math.round(n(r.late))} late` : `${Math.abs(Math.round(n(r.late)))} early`}</div></>}</td>
                  <td><Grade g={r.grade} />{r.hold && <span className="pill bad cl-hold">Hold</span>}</td>
                  <td className="num strong">{n(r.recommended) === 0 ? <span className="muted">No credit</span> : k0(r.recommended)}</td>
                  <td className={`num${isOver(r) ? ' late' : ''}`}>{n(r.owed) < 0.5 ? '–' : k0(r.owed)}</td>
                  <td className="num">{r.approved == null ? <span className="muted">–</span> : <span className={st === 'differs' ? 'cl-differs' : ''}>{n(r.approved) === 0 ? 'No credit' : k0(r.approved)}</span>}
                    {bcDiffers(r) && <div className="small warn-text">BC: {r.bc_limit == null ? 'none' : k0(r.bc_limit)}</div>}</td>
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td /><td>Total ({shown.length})</td><td /><td className="num">{k0(sum(shown, (r) => r.busy))}</td><td /><td />
              <td className="num">{k0(sum(shown, (r) => r.recommended))}</td><td className="num">{k0(sum(shown, (r) => r.owed))}</td>
              <td className="num">{k0(sum(shown.filter((r) => r.approved != null), (r) => r.approved))}</td></tr></tfoot>
          </table>
        </div>
      )}
      </>}
      <HowItWorks cfg={cfg} />
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The Credit Summary, as in the workbook: customers with an unpaid balance against their credit limit
// (the limit approved in the app, otherwise the recommended one), worst first.
export { STATUS, summarise };
// the group shown (?g=) and the sort (?s=) come from the address, so a figure on the dashboard can open the
// customers it is made of, biggest first
export const SUMMARY_SORTS = {
  owed: ['owed', (x) => x.owed], lim: ['credit limit', (x) => x.lim], overdue: ['overdue', (x) => x.overdue],
  over: ['amount over the limit', (x) => x.owed - x.lim], room: ['room left', (x) => x.lim - x.owed],
};
function Summary({ rows, cfg, asAt, onOpen, only, setOnly, sort, setSort }) {
  const [q, setQ] = useState('');
  const warn = Number(cfg.warn_pct ?? 0.8);
  const all = useMemo(() => summarise(rows, warn), [rows, warn]);
  const s = q.trim().toLowerCase();
  const by = SUMMARY_SORTS[sort];
  const list = all.filter((x) => (!only || x.status === only) && (!s || `${x.r.name} ${x.r.customer_no}`.toLowerCase().includes(s)))
    .sort(by ? (a, b) => (by[1](b) - by[1](a)) || (a.i - b.i) : () => 0);
  const tot = (l, k) => l.reduce((a, x) => a + n(x[k]), 0);
  const col = (k) => (sort === k || (k === 'room' && sort === 'over') ? ' cs-sorted' : '');
  const th = (k, label) => (
    <button type="button" className="th-sort" onClick={() => setSort(sort === k ? '' : k)} aria-pressed={sort === k}>{label}{sort === k ? ' ▼' : ''}</button>
  );
  return (
    <div className="cl-summary">
      <p className="muted small">Customers with an unpaid balance on {dmy(asAt)}, against their credit limit: the limit approved here, otherwise the recommended one.
        {' '}&ldquo;About to exceed&rdquo; = owed at {Math.round(warn * 100)}% of the limit or more. Click a group to see only those customers.</p>
      <div className="table-wrap flat cs-cats-wrap"><table className="table cs-cats">
        <thead><tr><th>Category</th><th className="num">Customers</th><th className="num">Credit limit</th><th className="num">Owed</th><th className="num">Overdue</th></tr></thead>
        <tbody>{STATUS.map(([k, l]) => {
          const g = all.filter((x) => x.status === k);
          return (
            <tr key={k} className={`cs-${k}${only === k ? ' on' : ''}`}>
              <td><button type="button" className="link cs-cat" aria-pressed={only === k} onClick={() => setOnly(only === k ? '' : k)}><span className={`cs-pill cs-${k}`}>{l}</span></button></td>
              <td className="num">{g.length}</td><td className="num">{k0(tot(g, 'lim'))}</td><td className="num">{k0(tot(g, 'owed'))}</td><td className="num">{k0(tot(g, 'overdue'))}</td>
            </tr>
          );
        })}</tbody>
        <tfoot><tr><td>Total</td><td className="num">{all.length}</td><td className="num">{k0(tot(all, 'lim'))}</td><td className="num">{k0(tot(all, 'owed'))}</td><td className="num">{k0(tot(all, 'overdue'))}</td></tr></tfoot>
      </table></div>

      <div className="filters">
        <input className="search" type="search" placeholder="Search name or number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the summary" />
        {only && <button type="button" className="link small" onClick={() => setOnly('')}>Show every group</button>}
        <span className="muted small">{list.length} of {all.length} customers</span>
        {by && <span className="small cs-sortnote">Sorted by {by[0]}, biggest first. <button type="button" className="link small" onClick={() => setSort('')}>Sort by % of limit used</button></span>}
      </div>
      {list.length === 0 ? <div className="empty"><p>No customer matches.</p></div> : (
        <div className="table-wrap"><table className="table cl-table cs-table">
          <thead><tr><th>Customer</th><th>Grade</th><th className="num">Terms</th><th className={`num${col('lim')}`}>{th('lim', 'Credit limit')}</th><th className={`num${col('owed')}`}>{th('owed', 'Owed')}</th>
            <th className={`num${col('overdue')}`}>{th('overdue', 'Overdue (past terms)')}</th><th className="num">Oldest unpaid</th><th className="num">% of limit used</th>
            <th className={`num${col('room')}`}><button type="button" className="th-sort" onClick={() => setSort(sort === 'room' ? 'over' : sort === 'over' ? '' : 'room')}
              aria-pressed={sort === 'room' || sort === 'over'}>Headroom / (over){sort === 'room' ? ' ▼' : sort === 'over' ? ' ▲' : ''}</button></th><th>Status</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.r.customer_no} className="click" onClick={() => onOpen(x.r.customer_no)}>
              <td><button type="button" className="link cl-name" onClick={(e) => { e.stopPropagation(); onOpen(x.r.customer_no); }}>{x.r.name}</button>
                <div className="muted small">{x.r.customer_no} · {x.r.type}</div></td>
              <td><Grade g={x.r.grade} /></td>
              <td className="num">{x.r.terms}</td>
              <td className={`num${col('lim')}`}>{x.lim > 0 ? k0(x.lim) : <span className="muted">No credit</span>}<div className="muted small">{x.from === 'Approved' ? 'approved' : 'recommended'}</div></td>
              <td className={`num strong${col('owed')}`}>{k0(x.owed)}</td>
              <td className={`num${x.overdue > 0.5 ? ' late' : ''}${col('overdue')}`}>{x.overdue > 0.5 ? k0(x.overdue) : '–'}</td>
              <td className={`num${n(x.r.oldest) > n(cfg.hold_days) ? ' late' : ''}`}>{x.r.oldest == null ? '–' : `${x.r.oldest} days`}</td>
              <td className="num">{x.used == null ? 'n/a' : `${Math.round(x.used * 100)}%`}</td>
              <td className={`num${x.lim - x.owed < 0 ? ' late' : ''}${col('room')}`}>{x.lim - x.owed < 0 ? `(${k0(x.owed - x.lim)})` : k0(x.lim - x.owed)}</td>
              <td><span className={`cs-pill cs-${x.status}`}>{STATUS.find(([k]) => k === x.status)[1]}</span></td>
            </tr>
          ))}</tbody>
          <tfoot><tr><td>Total ({list.length})</td><td /><td /><td className={`num${col('lim')}`}>{k0(tot(list, 'lim'))}</td><td className={`num${col('owed')}`}>{k0(tot(list, 'owed'))}</td>
            <td className={`num${col('overdue')}`}>{k0(tot(list, 'overdue'))}</td><td /><td />
            <td className={`num${col('room')}`}>{tot(list, 'lim') - tot(list, 'owed') < 0 ? `(${k0(tot(list, 'owed') - tot(list, 'lim'))})` : k0(tot(list, 'lim') - tot(list, 'owed'))}</td><td /></tr></tfoot>
        </table></div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
function Settings({ cfg, saved, savedBy, savedAt, trying, setTrying, onSaved }) {
  const [open, setOpen] = useState(false);
  const toForm = (x) => Object.fromEntries(SETTINGS.map(([k]) => [k, scaled(k, x[k])]));
  const [form, setForm] = useState(() => toForm(cfg));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setForm(toForm(cfg)); }, [cfg]);   // eslint-disable-line react-hooks/exhaustive-deps
  const changed = SETTINGS.some(([k]) => String(form[k]) !== String(scaled(k, cfg[k])));
  const differsFromSaved = SETTINGS.some(([k]) => String(cfg[k]) !== String(saved[k]));
  const asNumbers = () => Object.fromEntries(SETTINGS.map(([k, , , , f]) => [k, form[k] === '' ? null : Number(form[k]) / (f ?? 1)]));
  async function save(body) {
    setBusy(true); setErr('');
    try { await rpc('cc_credit_settings_set', { p_settings: body }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <details className="cl-settings" open={open || Boolean(trying)} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><strong>Settings</strong> <span className="muted small">{SETTINGS.slice(0, 3).map(([k, l]) => `${l.split(' ').slice(0, 2).join(' ').toLowerCase()} ${cfg[k]}`).join(' · ')} · A/B/C up to {cfg.a_late}/{cfg.b_late}/{cfg.c_late} days late · hold over {cfg.hold_days} days · about to exceed at {Math.round(Number(cfg.warn_pct ?? 0.8) * 100)}%</span></summary>
      {trying && <p className="cl-trying">Trying these settings: nothing is saved. Save them for everyone, or go back to the saved ones.</p>}
      <form className="cl-set-grid" onSubmit={(e) => { e.preventDefault(); setTrying(asNumbers()); }}>
        {SETTINGS.map(([k, l, hint, step]) => (
          <label key={k} className="field"><span className="flabel">{l}</span>
            <input type="number" step={step} value={form[k] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} required />
            {hint && <span className="hint">{hint}</span>}</label>
        ))}
        <div className="cl-set-actions">
          {err && <p className="error small">{err}</p>}
          <button type="submit" className="btn small" disabled={!changed || busy}>Try these settings</button>
          {(trying || differsFromSaved) && <button type="button" className="btn primary small" disabled={busy || changed} onClick={() => save(asNumbers())}>Save for everyone</button>}
          {trying && <button type="button" className="link small" onClick={() => { setTrying(null); setErr(''); }}>Back to the saved settings</button>}
          {!trying && savedAt && <button type="button" className="link small" disabled={busy} onClick={() => save(null)}>Back to the workbook&apos;s defaults</button>}
          <span className="muted small">{savedAt ? `Saved by ${savedBy ?? '—'} on ${dmyTime(savedAt)}` : 'The workbook\'s default settings'}</span>
        </div>
      </form>
    </details>
  );
}

function HowItWorks({ cfg }) {
  return (
    <details className="cl-how">
      <summary><strong>How the limit is worked out</strong></summary>
      <p>A credit limit is the most a customer may owe at any one time, counting every unpaid invoice. It is not a monthly target or a cap on one order.</p>
      <ol>
        <li><strong>A customer who pays on time still owes money.</strong> They keep buying while earlier invoices wait to be paid, so the normal balance is monthly sales × the days they take to pay ÷ 30.</li>
        <li><strong>Buffer days</strong> ({cfg.buffer}) give room for collection runs, cheque clearing and the next order.</li>
        <li><strong>The busiest months.</strong> Hotels buy more in season: the average of the {cfg.months} busiest months covers the season without letting one odd month set the limit. Net sales = invoices less credit memos.</li>
        <li><strong>How they actually pay.</strong> Days from each invoice date to the date the payment was applied in BC, with bigger invoices counting more (credit memos are not payments). Good payers (A) get ×{cfg.mult_a}, B ×{cfg.mult_b}, slow payers (C) ×{cfg.mult_c}, very slow payers (D) ×{cfg.mult_d}{n(cfg.mult_d) <= 0 ? ': no new credit' : ''}. Slow payers always owe more, so basing limits on what they owe today would reward slow paying.</li>
        <li><strong>Round up</strong> to the nearest {k0(cfg.round_to)}, then check against what really happened: the chart on each customer shows what they owed every day against the limit. Often over the limit is a collection issue, not a reason to raise it.</li>
      </ol>
      <p>Terms come from the app&apos;s credit terms, else the BC payment terms code, else {cfg.default_terms} days. A customer is on hold when an invoice has been unpaid for more than {cfg.hold_days} days.</p>
      <p><strong>In BC:</strong> enter the limit in Credit Limit (LCY) on the customer card and set Credit Warnings to Both Warnings in Sales &amp; Receivables Setup. BC warns, it does not block. A limit of 0 in BC means unlimited: for no credit (grade D or on hold), block the customer instead of typing 0.</p>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------------------------
function Workings({ no, asAt, trying, cfg, list, onBack, onPick, onSaved }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [wbBusy, setWbBusy] = useState(false);
  const [typeBusy, setTypeBusy] = useState(false);
  async function setType(t) {
    setTypeBusy(true); setMsg('');
    try { await rpc('cc_credit_type_set', { p_customer_no: no, p_type: t || null }); await load(); onSaved(); }
    catch (e) { setMsg(e.message.includes('cc_credit_type_set') ? 'Changing the type needs the 079 update in the database.' : e.message); }
    setTypeBusy(false);
  }
  async function downloadWb() {
    setWbBusy(true); setMsg('');
    try {
      const wb = await rpc('cc_credit_workbook', { p_as_at: asAt || null, p_settings: trying });
      const { downloadCreditWorkbook } = await import('../lib/creditWorkbook');
      await downloadCreditWorkbook(wb, { selected: no });
    } catch (e) { setMsg(`Couldn't make the workbook: ${e.message}`); }
    setWbBusy(false);
  }
  const load = useCallback(async () => {
    setError('');
    try {
      const x = await rpc('cc_credit_customer', { p_customer_no: no, p_as_at: asAt || null, p_settings: trying });
      setD(x); setAmount(String(x.row.recommended ?? '')); setNote('');
    } catch (e) { setError(e.message); }
  }, [no, asAt, trying]);
  useEffect(() => { setD(null); setMsg(''); load(); window.scrollTo(0, 0); }, [load]);

  const idx = list.findIndex((r) => r.customer_no === no);
  const nav = (
    <div className="row cl-nav">
      <button type="button" className="link" onClick={onBack}>← All customers</button>
      {idx >= 0 && <span className="muted small">{idx + 1} of {list.length}</span>}
      {idx > 0 && <button type="button" className="link small" onClick={() => onPick(list[idx - 1].customer_no)}>Previous</button>}
      {idx >= 0 && idx < list.length - 1 && <button type="button" className="link small" onClick={() => onPick(list[idx + 1].customer_no)}>Next</button>}
    </div>
  );
  if (error) return <section className="wide">{nav}<p className="error">{error}</p></section>;
  if (!d) return <section className="wide">{nav}<p className="muted">Loading the workings…</p></section>;
  const r = d.row; const c = d.settings;
  const limit = r.approved != null ? n(r.approved) : n(r.recommended);

  // what they owed each day → one point a week (the highest that week), with the on-terms level and the limit
  const owed = d.days.owed.map(Number); const onTerms = d.days.on_terms.map(Number);
  const last = owed.length - 1;
  const ends = []; for (let i = last; i >= 0; i -= 7) ends.unshift(i);
  const labels = ends.map((i) => { const x = addDays(d.days.from, i); return `${x.slice(8, 10)}/${x.slice(5, 7)}`; });
  const titles = ends.map((i) => `Week to ${dmy(addDays(d.days.from, i))}`);
  const weekMax = ends.map((e, j) => Math.max(...owed.slice(j === 0 ? Math.max(0, e - 6) : ends[j - 1] + 1, e + 1)));
  const peak = owed.length ? Math.max(...owed) : 0; const peakDay = owed.indexOf(peak);
  const daysOver = limit > 0 ? owed.filter((v) => v > limit + 0.005).length : null;

  async function approve(e) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      await rpc('cc_credit_limit_set', { p_customer_no: no, p_amount: Number(amount), p_note: note || null, p_recommended: r.recommended, p_grade: r.grade });
      setMsg('Approved. It now shows on the customer\'s page.'); await load(); onSaved();
    } catch (x) { setMsg(x.message); }
    setBusy(false);
  }
  async function remove() {
    setBusy(true); setMsg('');
    try { await rpc('cc_credit_limit_set', { p_customer_no: no, p_amount: null, p_note: note || 'Removed' }); setMsg('Limit removed.'); await load(); onSaved(); }
    catch (x) { setMsg(x.message); }
    setBusy(false);
  }
  const months = (r.months ?? []).map(Number);
  const counted = new Set([...months.map((v, i) => [v, i])].sort((a, b) => b[0] - a[0]).slice(0, c.months).filter(([v]) => v > 0).map(([, i]) => i));
  const monthKeys = Array.from({ length: months.length }, (_, i) => { const [y, m] = d.from.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 10); });
  const tNote = typeNote(r.type);

  return (
    <section className="wide credit-limits cl-work">
      {nav}
      <div className="page-head">
        <div>
          <h1>{r.name}</h1>
          <p className="muted">{[r.customer_no, r.group, r.not_in_ar ? 'not in AR follow-up' : null].filter(Boolean).join(' · ')} · 12 months {dmy(d.from)} to {dmy(d.as_at)}</p>
          <label className="cl-type small">Type{' '}
            <select value={r.type_set ? r.type : ''} disabled={typeBusy} onChange={(e) => setType(e.target.value)} aria-label="Customer type">
              <option value="">{r.type_auto} (from the invoices)</option>
              {['Trade', 'Retail', 'One-off'].filter((t) => t !== r.type_auto).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            {r.type_set && <span className="muted"> set by Finance</span>}
          </label>
        </div>
        <div className="row">
          <button type="button" className="btn" disabled={wbBusy} onClick={downloadWb}>{wbBusy ? 'Making the file…' : 'Workbook for this customer'}</button>
          <Link className="btn" to={`/customer/${encodeURIComponent(no)}`}>Customer page</Link>
        </div>
      </div>
      {trying && <p className="cl-trying">Worked out with the settings you are trying (not saved).</p>}

      <div className="kpis cl-result">
        <div className="cl-rec"><small>Recommended credit limit</small><span>{n(r.recommended) === 0 ? 'No credit' : k0(r.recommended)}</span>
          <small>{n(r.recommended) === 0 ? 'Do not type 0 in BC (0 = unlimited): block the customer instead.' : 'Enter in Credit Limit (LCY) on the BC customer card.'}</small></div>
        <div><small>Grade</small><span><Grade g={r.grade} /></span><small>{gradeNote(r, c)}</small></div>
        <div className={isOver(r) ? 'cl-k-bad' : ''}><small>Owed on {dmy(d.as_at)}</small><span>{k0(r.owed)}</span>
          <small>{limit > 0 ? (n(r.owed) > limit ? `Over the limit by ${k0(n(r.owed) - limit)}: a collection conversation, not a reason to raise it.` : `${k0(limit - n(r.owed))} left under the limit.`) : 'Unpaid invoices'}</small></div>
        <div><small>Approved in the app</small><span>{r.approved == null ? '—' : n(r.approved) === 0 ? 'No credit' : k0(r.approved)}</span>
          <small>{r.approved == null ? 'Not approved yet' : `${r.approved_by ?? '—'} · ${dmy(r.approved_at)}`}{r.bc_limit != null || r.approved != null ? ` · BC: ${r.bc_limit == null ? 'none' : k0(r.bc_limit)}` : ''}</small></div>
      </div>
      <p className={`cl-todo${r.grade === 'D' || r.hold ? ' bad' : ''}`}><strong>What to do:</strong> {whatToDo(r, c)}</p>
      {tNote && <p className="hint">{tNote}</p>}

      <form className="cl-approve" onSubmit={approve}>
        <label className="field"><span className="flabel">Approve a limit (LKR)</span>
          <input type="number" min="0" step="1000" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
        <label className="field cl-note"><span className="flabel">Note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. agreed with the FC; lower until they catch up" /></label>
        <div className="row">
          <button className="btn primary" type="submit" disabled={busy || amount === ''}>{busy ? 'Saving…' : Number(amount) === n(r.recommended) ? 'Approve the recommended limit' : 'Approve this limit'}</button>
          {Number(amount) !== n(r.recommended) && <button type="button" className="link small" onClick={() => setAmount(String(r.recommended))}>Use the recommended {k0(r.recommended)}</button>}
          {r.approved != null && <button type="button" className="link small terms-remove" disabled={busy} onClick={remove}>Remove the approved limit</button>}
        </div>
        <p className="hint">0 = no credit (cash or advance only). The approved limit shows on the customer&apos;s page to Sales, Finance and management.</p>
        {msg && <p className="notice small" role="status">{msg}</p>}
      </form>

      <div className="cl-grid">
        <div className="facts cl-steps">
          <h2>How the limit is worked out</h2>
          <table className="table cl-steps-t"><tbody>
            <tr className="cl-step"><th colSpan={2}>1 · How much they buy</th></tr>
            <tr><td>{c.months} busiest months: average net sales a month</td><td className="num">{k0(r.busy)}</td></tr>
            <tr className="cl-step"><th colSpan={2}>2 · How many days of purchases they may owe</th></tr>
            <tr><td>Terms (days)<div className="muted small">{termsText(r, d)}</div></td><td className="num">{r.terms}</td></tr>
            <tr><td>+ Buffer days</td><td className="num">{c.buffer}</td></tr>
            <tr><td>= Days they may owe</td><td className="num strong">{r.days_owe}</td></tr>
            <tr className="cl-step"><th colSpan={2}>3 · Base limit</th></tr>
            <tr><td>{k0(r.busy)} × {r.days_owe} ÷ 30</td><td className="num strong">{k0(r.base)}</td></tr>
            <tr className="cl-step"><th colSpan={2}>4 · How they actually pay</th></tr>
            <tr><td>Invoice amount paid in the 12 months</td><td className="num">{k0(r.paid)}</td></tr>
            <tr><td>Average days to pay (bigger invoices count more)</td><td className="num">{r.avg_days == null ? '–' : n(r.avg_days).toFixed(1)}</td></tr>
            <tr><td>Days late compared with terms<div className="muted small">Negative = pays early</div></td><td className="num">{r.late == null ? '–' : n(r.late).toFixed(1)}</td></tr>
            <tr><td>Months with purchases (of 12)</td><td className="num">{r.months_n}</td></tr>
            <tr><td>Grade · multiplier</td><td className="num"><Grade g={r.grade} /> × {n(r.mult)}</td></tr>
            <tr className="cl-step"><th colSpan={2}>5 · Credit limit</th></tr>
            <tr><td>Base × multiplier</td><td className="num">{k0(n(r.base) * n(r.mult))}</td></tr>
            <tr><td>Rounded up to the nearest {k0(c.round_to)} = recommended</td><td className="num strong">{k0(r.recommended)}</td></tr>
            <tr className="cl-step"><th colSpan={2}>6 · Checks against what really happened</th></tr>
            <tr><td>Oldest unpaid invoice on {dmy(d.as_at)}</td><td className="num">{r.oldest == null ? 'nothing unpaid' : `${r.oldest} days`}</td></tr>
            <tr><td>On hold? (unpaid over {c.hold_days} days)</td><td className={`num${r.hold ? ' late' : ''}`}>{r.hold ? 'Yes' : 'No'}</td></tr>
            <tr><td>Owed on {dmy(d.as_at)} (unpaid invoices)</td><td className="num">{k0(r.owed)}</td></tr>
            <tr><td>Of which overdue (past {r.terms} days terms)</td><td className={`num${n(r.overdue) > 0.5 ? ' late' : ''}`}>{k0(r.overdue)}</td></tr>
            <tr><td>Highest owed on any day{peak > 0 ? <div className="muted small">on {dmy(addDays(d.days.from, peakDay))}</div> : null}</td><td className="num">{k0(peak)}</td></tr>
            <tr><td>Days they owed more than {limit > 0 ? k0(limit) : 'the limit'}<div className="muted small">How often BC would have warned. Many days = slower than terms.</div></td><td className="num">{daysOver == null ? 'n/a' : daysOver}</td></tr>
          </tbody></table>
        </div>
        <div className="facts">
          <Lines title="What they owed, week by week (LKR)" labels={labels} titles={titles} maxTicks={12} height={240}
            fmt={(v) => (v == null ? '—' : `LKR ${k0(v)}`)}
            series={[
              { name: 'Owed (highest in the week)', color: PALETTE[0], values: weekMax },
              { name: `Owed if paid exactly on terms (${r.terms} days)`, color: PALETTE[1], values: ends.map((i) => onTerms[i]) },
              ...(limit > 0 ? [{ name: r.approved != null ? 'Approved limit' : 'Recommended limit', color: PALETTE[2], values: ends.map(() => limit) }] : []),
            ]}
            note="From the BC ledger: invoices less what was applied to them, by the date it was applied. Payments not yet applied to an invoice are not deducted." />
          <h2>Net sales by month</h2>
          <div className="table-wrap flat"><table className="table cl-months">
            <thead><tr><th>Month</th><th className="num">Net sales</th><th>Counted</th></tr></thead>
            <tbody>{months.map((v, i) => <tr key={monthKeys[i]} className={counted.has(i) ? 'cl-counted' : ''}><td>{monLabel(monthKeys[i])}</td><td className="num">{v === 0 ? '–' : k0(v)}</td><td>{counted.has(i) ? `Busiest ${[...counted].sort((a, b) => months[b] - months[a]).indexOf(i) + 1}` : ''}</td></tr>)}</tbody>
            <tfoot><tr><td>Total</td><td className="num">{k0(months.reduce((a, v) => a + v, 0))}</td><td /></tr></tfoot>
          </table></div>
        </div>
      </div>

      <div className="facts">
        <h2>Invoices ({d.invoices.length})</h2>
        <p className="muted small">Raised in the 12 months, plus any older invoice still unpaid on {dmy(d.as_at)}.</p>
        {d.invoices.length === 0 ? <p className="muted">No invoices.</p> : (
          <div className="table-wrap flat"><table className="table">
            <thead><tr><th>Invoice</th><th>Date</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Credit memos</th><th className="num">Unpaid</th><th className="num">Days to pay</th><th className="num">Days unpaid</th></tr></thead>
            <tbody>{d.invoices.map((i) => (
              <tr key={`${i.doc}-${i.date}`}><td>{i.doc}</td><td>{dmy(i.date)}</td><td className="num">{lkr(i.amount)}</td><td className="num">{n(i.paid) ? lkr(i.paid) : '–'}</td>
                <td className="num">{n(i.cm) ? lkr(i.cm) : '–'}</td><td className={`num${n(i.unpaid) > 1 ? ' strong' : ''}`}>{n(i.unpaid) > 0.005 ? lkr(i.unpaid) : '–'}</td>
                <td className="num">{i.days == null ? '–' : Math.round(n(i.days))}</td><td className={`num${n(i.age) > n(c.hold_days) ? ' late' : ''}`}>{i.age ?? '–'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {d.history.length > 0 && (
        <div className="facts">
          <h2>Approval history</h2>
          <ul className="cl-hist">{d.history.map((h) => (
            <li key={h.at}><span className="muted small">{dmyTime(h.at)} · {h.by ?? '—'}</span> {h.new == null ? 'Removed the limit' : `${h.old == null ? 'Approved' : `Changed from ${k0(h.old)} to`} ${n(h.new) === 0 ? 'no credit' : k0(h.new)}`}
              {h.recommended != null && h.new != null ? <span className="muted small"> (recommended {k0(h.recommended)}{h.grade ? `, grade ${h.grade}` : ''})</span> : null}{h.note ? ` · ${h.note}` : ''}</li>
          ))}</ul>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// By grade and Over limit, as in the workbook: the same customers as the Credit summary (an unpaid balance).
const TYPE_PICK = ['All', 'Trade', 'Retail', 'One-off', 'No sales'];
const GRADE_ORDER = ['A', 'B', 'C', 'D', 'New'];
const sales12 = (r) => (r.months ?? []).reduce((a, v) => a + n(v), 0);
function gradeMeans(g, c) {
  return g === 'A' ? `Up to ${c.a_late} days late, with ${c.min_months_a}+ months of purchases` : g === 'B' ? `Up to ${c.b_late} days late (or an A-level payer with less history)`
    : g === 'C' ? `Up to ${c.c_late} days late` : g === 'D' ? `More than ${c.c_late} days late` : 'No paid invoices yet';
}
const multOf = (g, c) => n(c[{ A: 'mult_a', B: 'mult_b', C: 'mult_c', D: 'mult_d', New: 'mult_new' }[g]]);
const minus = (v) => (v < 0 ? `(${k0(-v)})` : k0(v));

function ByGrade({ rows, cfg, asAt, onOpen }) {
  const [pick, setPick] = useState('All');
  const all = useMemo(() => summarise(rows, Number(cfg.warn_pct ?? 0.8)), [rows, cfg.warn_pct]);
  const list = all.filter((x) => pick === 'All' || x.r.type === pick).map((x) => ({ ...x, sales: sales12(x.r) }))
    .sort((a, b) => (GRADE_ORDER.indexOf(a.r.grade) - GRADE_ORDER.indexOf(b.r.grade)) || (b.sales - a.sales));
  const tot = (l, f) => l.reduce((a, x) => a + n(f(x)), 0);
  return (
    <div className="cl-summary">
      <div className="filters">
        <label className="small">Customer type <select value={pick} onChange={(e) => setPick(e.target.value)}>{TYPE_PICK.map((t) => <option key={t}>{t}</option>)}</select></label>
        <span className="muted small">Customers with an unpaid balance on {dmy(asAt)}, by payment grade. Credit limit = approved here, otherwise recommended.</span>
      </div>
      <div className="table-wrap flat"><table className="table cs-cats cg-table">
        <thead><tr><th>Grade</th><th>What it means</th><th className="num">Multiplier</th><th className="num">Customers</th><th className="num">% of customers</th>
          <th className="num">Net sales (12 months)</th><th className="num">Credit limit</th><th className="num">Owed</th><th className="num">Over limit</th><th className="num">On hold</th></tr></thead>
        <tbody>{GRADE_ORDER.map((g) => {
          const l = list.filter((x) => x.r.grade === g);
          return (<tr key={g}><td><Grade g={g} /></td><td className="small">{gradeMeans(g, cfg)}</td><td className="num">×{multOf(g, cfg)}</td><td className="num">{l.length}</td>
            <td className="num">{list.length ? `${Math.round((100 * l.length) / list.length)}%` : '–'}</td><td className="num">{k0(tot(l, (x) => x.sales))}</td>
            <td className="num">{k0(tot(l, (x) => x.lim))}</td><td className="num">{k0(tot(l, (x) => x.owed))}</td>
            <td className="num">{l.filter((x) => x.owed > x.lim).length}</td><td className="num">{l.filter((x) => x.r.hold).length}</td></tr>);
        })}</tbody>
        <tfoot><tr><td>Total</td><td /><td /><td className="num">{list.length}</td><td className="num">{list.length ? '100%' : '–'}</td><td className="num">{k0(tot(list, (x) => x.sales))}</td>
          <td className="num">{k0(tot(list, (x) => x.lim))}</td><td className="num">{k0(tot(list, (x) => x.owed))}</td>
          <td className="num">{list.filter((x) => x.owed > x.lim).length}</td><td className="num">{list.filter((x) => x.r.hold).length}</td></tr></tfoot>
      </table></div>
      {list.length === 0 ? <div className="empty"><p>No customer matches.</p></div> : (
        <div className="table-wrap"><table className="table cl-table cs-table">
          <thead><tr><th>Customer</th><th>Grade</th><th className="num">Terms</th><th className="num">Months bought</th><th className="num">Net sales</th><th className="num">Days to pay</th>
            <th className="num">Credit limit</th><th className="num">Owed</th><th className="num">Over / (under)</th><th className="num">Oldest unpaid</th><th>On hold</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.r.customer_no} className="click" onClick={() => onOpen(x.r.customer_no)}>
              <td><button type="button" className="link cl-name" onClick={(e) => { e.stopPropagation(); onOpen(x.r.customer_no); }}>{x.r.name}</button>
                <div className="muted small">{x.r.customer_no} · {x.r.type}</div></td>
              <td><Grade g={x.r.grade} /></td><td className="num">{x.r.terms}</td><td className="num">{x.r.months_n}</td><td className="num">{k0(x.sales)}</td>
              <td className="num">{x.r.avg_days == null ? '–' : <>{Math.round(n(x.r.avg_days))}<div className={`small ${n(x.r.late) > n(cfg.c_late) ? 'late' : 'muted'}`}>{n(x.r.late) >= 0 ? `${Math.round(n(x.r.late))} late` : `${Math.abs(Math.round(n(x.r.late)))} early`}</div></>}</td>
              <td className="num">{x.lim > 0 ? k0(x.lim) : <span className="muted">No credit</span>}<div className="muted small">{x.from === 'Approved' ? 'approved' : 'recommended'}</div></td>
              <td className="num strong">{k0(x.owed)}</td><td className={`num${x.owed > x.lim ? ' late' : ''}`}>{minus(x.owed - x.lim)}</td>
              <td className={`num${n(x.r.oldest) > n(cfg.hold_days) ? ' late' : ''}`}>{x.r.oldest == null ? '–' : `${x.r.oldest} days`}</td>
              <td>{x.r.hold ? <span className="pill bad">Hold</span> : <span className="muted">No</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

function OverLimit({ rows, cfg, asAt, onOpen }) {
  const all = useMemo(() => summarise(rows, Number(cfg.warn_pct ?? 0.8)), [rows, cfg.warn_pct]);
  const list = all.filter((x) => x.owed > x.lim).map((x) => ({ ...x, over: x.owed - x.lim })).sort((a, b) => b.over - a.over);
  const tot = (l, f) => l.reduce((a, x) => a + n(f(x)), 0);
  const totOver = tot(list, (x) => x.over);
  return (
    <div className="cl-summary">
      <p className="muted small">Customers owing more than their credit limit on {dmy(asAt)} (approved here, otherwise recommended), largest amount over first. These are the Exceeded groups of the Credit summary.</p>
      <div className="ol-tables">
        <div className="table-wrap flat"><table className="table cs-cats">
          <thead><tr><th>Customer type</th><th className="num">Customers</th><th className="num">Credit limit</th><th className="num">Owed</th><th className="num">Over by</th></tr></thead>
          <tbody>{['Trade', 'Retail', 'One-off', 'No sales'].map((t) => { const l = list.filter((x) => x.r.type === t); return (
            <tr key={t}><td>{t}</td><td className="num">{l.length}</td><td className="num">{k0(tot(l, (x) => x.lim))}</td><td className="num">{k0(tot(l, (x) => x.owed))}</td><td className="num">{k0(tot(l, (x) => x.over))}</td></tr>); })}</tbody>
          <tfoot><tr><td>Total</td><td className="num">{list.length}</td><td className="num">{k0(tot(list, (x) => x.lim))}</td><td className="num">{k0(tot(list, (x) => x.owed))}</td><td className="num">{k0(totOver)}</td></tr></tfoot>
        </table></div>
        <div className="table-wrap flat"><table className="table cs-cats">
          <thead><tr><th>Grade</th><th className="num">Customers</th><th className="num">Over by</th><th className="num">% of total over</th></tr></thead>
          <tbody>{GRADE_ORDER.map((g) => { const l = list.filter((x) => x.r.grade === g); const o = tot(l, (x) => x.over); return (
            <tr key={g}><td><Grade g={g} /></td><td className="num">{l.length}</td><td className="num">{k0(o)}</td><td className="num">{totOver > 0 ? `${Math.round((100 * o) / totOver)}%` : '–'}</td></tr>); })}</tbody>
          <tfoot><tr><td>Total</td><td className="num">{list.length}</td><td className="num">{k0(totOver)}</td><td className="num">{totOver > 0 ? '100%' : '–'}</td></tr></tfoot>
        </table></div>
      </div>
      {list.length === 0 ? <div className="empty"><p>No customer is over their limit.</p></div> : (
        <div className="table-wrap"><table className="table cl-table cs-table">
          <thead><tr><th>Customer</th><th>Grade</th><th className="num">Credit limit</th><th className="num">Owed</th><th className="num">Over by</th><th className="num">% of limit used</th>
            <th className="num">Overdue (past terms)</th><th className="num">Oldest unpaid</th><th>On hold</th><th className="num">Terms</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.r.customer_no} className="click" onClick={() => onOpen(x.r.customer_no)}>
              <td><button type="button" className="link cl-name" onClick={(e) => { e.stopPropagation(); onOpen(x.r.customer_no); }}>{x.r.name}</button>
                <div className="muted small">{x.r.customer_no} · {x.r.type}</div></td>
              <td><Grade g={x.r.grade} /></td>
              <td className="num">{x.lim > 0 ? k0(x.lim) : <span className="muted">No credit</span>}<div className="muted small">{x.from === 'Approved' ? 'approved' : 'recommended'}</div></td>
              <td className="num strong">{k0(x.owed)}</td><td className="num late">{k0(x.over)}</td><td className="num">{x.used == null ? 'n/a' : `${Math.round(x.used * 100)}%`}</td>
              <td className={`num${x.overdue > 0.5 ? ' late' : ''}`}>{x.overdue > 0.5 ? k0(x.overdue) : '–'}</td>
              <td className={`num${n(x.r.oldest) > n(cfg.hold_days) ? ' late' : ''}`}>{x.r.oldest == null ? '–' : `${x.r.oldest} days`}</td>
              <td>{x.r.hold ? <span className="pill bad">Hold</span> : <span className="muted">No</span>}</td><td className="num">{x.r.terms}</td>
            </tr>
          ))}</tbody>
          <tfoot><tr><td>Total ({list.length})</td><td /><td className="num">{k0(tot(list, (x) => x.lim))}</td><td className="num">{k0(tot(list, (x) => x.owed))}</td><td className="num">{k0(totOver)}</td><td /><td className="num">{k0(tot(list, (x) => x.overdue))}</td><td /><td /><td /></tr></tfoot>
        </table></div>
      )}
    </div>
  );
}
