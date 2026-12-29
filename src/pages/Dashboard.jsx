import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc, db, COLLECTION_SELECT } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import DashDrivers from '../components/DashDrivers';
import DashOnWay from '../components/DashOnWay';
import DashCredit from '../components/DashCredit';
import DashGrades from '../components/DashGrades';
import DashDrill, { arFigures } from '../components/DashDrill';
import { summarise } from '../lib/creditSummary';
import { lkr, fmtDay } from '../lib/format';
import { BASIS, BasisSwitch, usePromiseBasis } from '../components/PromiseBasis';

// Finance, Management and Sales (086; Finance Admins only before), the whole company's figures: the net receivable (overdue less money not identified yet), this week's collections against the average of the last 13 full Monday–Sunday weeks
// (rolling forward every Monday), and each of those weeks, split identified / not identified yet.
const n = (x) => Number(x ?? 0);
const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : null);
const range = (a, b) => `${fmtDay(a)} – ${fmtDay(b)}`;
// 2,100,360.92 → 2.1M; 418,540.70 → 419K
export const short = (x) => {
  const v = n(x); const a = Math.abs(v);
  if (a >= 999950) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1000) return `${Math.round(v / 1000)}K`;
  return a >= 0.5 ? String(Math.round(v)) : '0';
};
// Collected splits into identified (cash received from handovers counts as identified) and not identified yet.
const PARTS = [['identified', 'Identified', 'id'], ['unidentified', 'Not identified yet', 'unid']];
const split = (w) => ({ ...w, total: n(w.total), unidentified: n(w.unidentified), identified: n(w.total) - n(w.unidentified) });
const SHOW_KEY = 'cc.dash.weeks';
const UPLOADS_KEY = 'cc.dash.uploads';

// 21/12/2026 15:30 (date first, month then year)
const dmyTime = (x) => {
  const t = new Date(x); const p = (v) => String(v).padStart(2, '0');
  return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}`;
};
const ago = (x) => {
  const a = new Date(x); const b = new Date(); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
  const days = Math.round((b - a) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

// The last time each Business Central file reached the app, by whom and from which file, as the pages they're uploaded on.
const UPLOAD_GROUPS = [
  ['sales', 'Customers page', 'Sales upload these (Finance can too)', '/customers', ['finance', 'sales']],
  ['finance', 'Business Central tab', 'Finance upload these', '/bc-check', ['finance', 'executive']],
  ['cards', 'PayHere and merchant statements', 'Finance upload these', null],
];
const UPLOAD_LINK = { ph_payments: '/payhere', ph_payouts: '/payhere', merchant: '/merchant' };
const UPLOAD_NOTE = { history: 'The same upload as Detailed Customer Ledger Entries on the Business Central tab.', cust_ledger: 'The same upload as Customer ledger history on the Customers page.' };
function BcUploads({ role }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { rpc('cc_bc_upload_dates').then((r) => setRows(r ?? [])).catch((e) => setError(e.message)); }, []);
  if (error) return <div className="dash-tile db-uploads"><h2>Latest uploads</h2><p className="error small">{error}</p></div>;
  if (!rows) return <div className="dash-tile db-uploads"><h2>Latest uploads</h2><p className="muted small">Loading…</p></div>;
  return (
    <div className="dash-tile db-uploads">
      <h2>Latest uploads</h2>
      {UPLOAD_GROUPS.filter(([team]) => rows.some((r) => r.team === team)).map(([team, page, who, to, can]) => (
        <div key={team}>
          <h3 className="db-up-team">{to && (can ?? []).includes(role) ? <Link to={to}>{page}</Link> : page} <span className="db-up-who">· {who}</span></h3>
          <table className="db-up-table">
            <thead><tr><th scope="col">File</th><th scope="col">Last uploaded</th><th scope="col">By</th><th scope="col">From</th></tr></thead>
            <tbody>{rows.filter((r) => r.team === team).map((r) => (
              <tr key={r.kind}>
                <td>{UPLOAD_LINK[r.kind] ? <Link to={UPLOAD_LINK[r.kind]}>{r.label}</Link> : r.label}{UPLOAD_NOTE[r.kind] && <span className="muted small db-up-note">{UPLOAD_NOTE[r.kind]}</span>}</td>
                <td>{r.done_at ? <><strong>{dmyTime(r.done_at)}</strong> <span className="muted small">({ago(r.done_at)})</span></> : <span className="muted">Not uploaded yet</span>}</td>
                <td>{r.by ?? '—'}</td>
                <td className="small">{r.file ?? ''}{r.rows ? <span className="muted"> · {Number(r.rows).toLocaleString()} {r.unit ?? 'rows'}</span> : null}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// One week as a bar: identified (green) and not identified (red), on a scale shared by all bars,
// with the weekly average as a dashed line. No empty track: the bar is only as long as what was collected.
function WeekBar({ w, scale, avg, big = false }) {
  const tip = PARTS.map(([k, l]) => `${l}: LKR ${lkr(w[k])}`).join('\n');
  return (
    <div className={`db-track${big ? ' big' : ''}`} title={`Collected LKR ${lkr(w.total)}\n${tip}`}>
      {PARTS.map(([k, , c]) => (n(w[k]) > 0 ? <span key={k} className={`db-seg ${c}`} style={{ width: `${(100 * n(w[k])) / scale}%` }} /> : null))}
      {avg > 0 && <i className="db-avg" style={{ left: `${(100 * avg) / scale}%` }} aria-hidden="true" />}
    </div>
  );
}

// Overdue on AR follow-up as one bar that adds up to the overdue total: still to chase (red), money on its way (blue),
// unapplied credits and disputed invoices (amber), and money in the bank nobody has matched to a customer yet
// (striped purple). Net receivable = overdue less that unidentified money.
// a figure that opens "where it comes from"
const Fig = ({ onClick, title, className = '', children }) => (
  <button type="button" className={`db-fig ${className}`} title={title} onClick={onClick}>{children}</button>
);

function Receivables({ w, more, showWay, toggleWay, onDrill }) {
  if (!w) return <div className="dash-tile db-ar"><p className="muted small">Loading the overdue figures…</p></div>;
  const rows = w.rows ?? [];
  // unidIn: the part of the money not identified the bar can show: never more than what's left to chase
  const { overdue, onWay, other, u, unid, unidIn, chase, netRecv } = arFigures(w, more);
  const receipts = rows.reduce((a, r) => a + n(r.on_way_n), 0);
  const parts = [['chase', 'Still to chase', chase, 'chase'], ['on_way', 'Money on its way', onWay, 'way'],
    ['other', 'Credits and disputes', other, 'other'], ['unid', 'Received, not identified', unidIn, 'unidr']];
  const w100 = (v) => `${overdue ? (100 * v) / overdue : 0}%`;
  const chasePct = pct(chase, overdue);
  return (
    <div className="dash-tile db-ar">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Net receivable <span className="muted small">(overdue, {rows.length} customer{rows.length === 1 ? '' : 's'})</span></p>
          <Fig className="db-big" title={`LKR ${lkr(netRecv)}: see where it comes from`} onClick={() => onDrill({ kind: 'cust', key: 'overdue', mode: 'netrecv' })}><span className="dash-cur">LKR</span> {short(netRecv)}</Fig>
        </div>
        <div className="db-pct low">
          <Fig title={`LKR ${lkr(chase)}: see where it comes from`} onClick={() => onDrill({ kind: 'cust', key: 'net', mode: 'chase' })}><strong>{short(chase)}</strong></Fig>
          <span>still to chase{chasePct != null ? ` · ${chasePct}% of overdue` : ''}</span>
        </div>
      </div>
      <p className="muted small db-sub">Overdue <Fig title={`LKR ${lkr(overdue)}`} onClick={() => onDrill({ kind: 'cust', key: 'overdue', mode: 'overdue' })}><strong>{short(overdue)}</strong></Fig>
        {u ? <> less <Fig title={`LKR ${lkr(unid)}`} onClick={() => onDrill({ kind: 'unid' })}><strong>{short(unid)}</strong></Fig> received but not identified yet</> : null}</p>
      <div className="db-track big" title={parts.map(([, l, v]) => `${l}: LKR ${lkr(v)}`).join('\n')}>
        {parts.map(([k, , v, c]) => (v > 0 ? <span key={k} className={`db-seg ${c}`} style={{ width: w100(v) }} /> : null))}
      </div>
      {unidIn > 0 && (
        <div className="db-brackets" aria-hidden="true">
          <span style={{ width: w100(overdue - unidIn) }}>Net receivable {short(netRecv)}</span>
          <span className="unidr" style={{ width: w100(unidIn) }}>Not identified {short(unid)}</span>
        </div>
      )}
      <ul className="db-legend db-legend-ar">
        {parts.map(([k, l, v, c]) => (k === 'unid' && !u ? null
          : (
            <li key={k}><Fig title={`LKR ${lkr(k === 'unid' ? unid : v)}: see where it comes from`} onClick={() => (k === 'on_way' ? toggleWay(true)
              : onDrill(k === 'unid' ? { kind: 'unid' } : k === 'other' ? { kind: 'cust', key: 'other', mode: 'other' } : { kind: 'cust', key: 'net', mode: 'chase' }))}>
              <i className={`db-dot ${c}`} />{l} <strong>{short(k === 'unid' ? unid : v)}</strong></Fig></li>
          )))}
      </ul>
      <p className="muted small">
        Money on its way: {receipts} receipt{receipts === 1 ? '' : 's'} in the app not in BC yet, parked transfers, card, cash and PayHere.
        {u ? <> Not identified: {n(u.n)} bank credit{n(u.n) === 1 ? '' : 's'} on the statements nobody has matched to a customer yet
          {u.oldest ? <> (oldest {fmtDay(u.oldest)})</> : null}; once matched they move to money on its way.</> : null}
        {unid > unidIn + 0.005 && <> {short(unid - unidIn)} of it is more than what's left to chase, so some of it must be for other invoices.</>}
        {' '}<Link to="/followup">Open AR follow-up</Link>
      </p>
      <button type="button" className="btn small" aria-expanded={showWay} onClick={() => toggleWay()}>
        {showWay ? 'Hide' : 'Show'} what&apos;s in money on its way ({short(onWay)})</button>
    </div>
  );
}

// Promises kept on time over the last four Monday–Sunday weeks: every promise counts in the week of its promised date,
// due or not; hit = paid in full on or before the promised date.
function PromisesOnTime({ more, failed }) {
  const [basis, setBasis] = usePromiseBasis();
  if (failed) return <div className="dash-tile db-prom"><p className="muted small">Promises kept on time shows once the 064 update has been run in the database.</p></div>;
  if (!more) return <div className="dash-tile db-prom"><p className="muted small">Loading promises…</p></div>;
  const hasToday = (more.promises ?? []).some((w) => w.today_amount !== undefined);
  const b = hasToday ? basis : 'date';
  const B = BASIS[b];
  const weeks = (more.promises ?? []).map((w) => ({ ...w, amount: n(w.amount), n: n(w.n),
    hit: n(b === 'today' ? w.today_amount : w.hit_amount), hitN: n(b === 'today' ? w.today_n : w.hit_n) }));
  const tot = weeks.reduce((a, w) => ({ amount: a.amount + w.amount, hit: a.hit + w.hit, n: a.n + w.n, hitN: a.hitN + w.hitN }), { amount: 0, hit: 0, n: 0, hitN: 0 });
  const scale = Math.max(1, ...weeks.map((w) => w.amount));
  const p = pct(tot.hit, tot.amount);
  return (
    <div className="dash-tile db-prom">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">{b === 'today' ? 'Promises paid by today' : 'Promises kept on time'}{weeks.length > 0 && <span className="muted small"> (last 4 weeks, {range(weeks[0].from, weeks[weeks.length - 1].to)})</span>}</p>
          <p className="db-big">{p == null ? '–' : `${p}%`}</p>
        </div>
        <div className="db-pct good">
          <strong title={`LKR ${lkr(tot.hit)} of LKR ${lkr(tot.amount)}`}>{short(tot.hit)}</strong>
          <span>of {short(tot.amount)} promised · {tot.hitN} of {tot.n} promise{tot.n === 1 ? '' : 's'}</span>
        </div>
      </div>
      {hasToday && <BasisSwitch basis={b} onChange={setBasis} />}
      <ol className="db-rows db-prom-rows">
        {weeks.map((w) => (
          <li key={w.from} className="db-row">
            <span className="db-wk">{range(w.from, w.to)}{w.current ? ' (now)' : ''}</span>
            {w.n === 0 ? <span className="muted small">No promises</span> : (
              <div className="db-track" title={`Promised LKR ${lkr(w.amount)}\n${B.paid} LKR ${lkr(w.hit)}`}>
                {w.hit > 0 && <span className="db-seg id" style={{ width: `${(100 * w.hit) / scale}%` }} />}
                {w.amount - w.hit > 0.005 && <span className="db-seg unid" style={{ width: `${(100 * (w.amount - w.hit)) / scale}%` }} />}
              </div>
            )}
            <span className="db-tot">{w.n === 0 ? '' : <>{pct(w.hit, w.amount)}% <small className="muted">{short(w.hit)} of {short(w.amount)} · {w.hitN} of {w.n}</small></>}</span>
          </li>
        ))}
      </ol>
      <ul className="db-legend">
        <li><i className="db-dot id" />{B.paid}</li>
        <li><i className="db-dot unid" />{B.notPaid}</li>
      </ul>
      <p className="muted small">Customers hidden from AR follow-up are left out. Every promise counts in the week of its promised date, whether it has come due or not.
        {b === 'today' ? ' As of today = the promised amount paid in full by today, however late.' : ' Kept on time = the promised amount paid in full on or before that date, no grace days.'}
        {' '}<Link to="/followup/promises">Open promises</Link></p>
    </div>
  );
}

// Net receivable as % of the average monthly sales, a line over the last 13 weeks with the Good / Watch / Behind bands.
// Each week: overdue in BC at its end (this week: today, AR follow-up's customers) less the bank credits not matched to a
// customer by then, ÷ (local customers' sales in the 13 weeks before it ÷ 3). Rolls forward every Monday.
// Reading: % × 30 ≈ days of sales overdue and unpaid. Up to 15% good, 15–30% watch, over 30% behind.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dm = (d) => { const [, m, day] = String(d).split('-'); return [Number(day), MON[Number(m) - 1]]; };
const GOOD = 15; const WATCH = 30;
export const band = (p) => (p == null ? null : p <= GOOD ? { key: 'good', label: 'Good' } : p <= WATCH ? { key: 'watch', label: 'Watch' } : { key: 'behind', label: 'Behind' });
export const daysOf = (p) => Math.round((p * 30) / 100);
const meaning = (p) => { const d = daysOf(p); return d < 1 ? 'less than a day of sales is overdue and unpaid' : `about ${d} day${d === 1 ? '' : 's'} of sales ${d === 1 ? 'is' : 'are'} overdue and unpaid`; };

function useWidth() {
  const [el, setEl] = useState(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return undefined;
    const set = () => setW(el.getBoundingClientRect().width);
    set();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

function RatioTip({ w }) {
  const b = band(w.pct);
  return (
    <>
      <p className="rt-head">Week of {fmtDay(w.from)}{w.current ? ' (to today)' : ''}</p>
      {w.pct == null ? <p>No local sales in the 13 weeks before it, so no %.</p> : (
        <>
          <p className="rt-big"><strong>{Math.round(w.pct)}%</strong> means {meaning(w.pct)}. <span className={`rt-band ${b.key}`}>{b.label}</span></p>
          <dl className="rt-calc">
            <dt>Net receivable</dt><dd>overdue {short(w.overdue)} − {short(w.unidentified)} not identified = <strong>{short(w.net)}</strong></dd>
            <dt>Monthly sales</dt><dd>sales {fmtDay(w.sales_from)} – {fmtDay(w.sales_to)} {short(w.sales)} ÷ 3 = <strong>{short(w.monthly)}</strong></dd>
            <dt>%</dt><dd>{short(w.net)} ÷ {short(w.monthly)} = <strong>{Math.round(w.pct)}%</strong></dd>
            <dt>Days</dt><dd>{Math.round(w.pct)}% × 30 days ≈ <strong>{daysOf(w.pct)} day{daysOf(w.pct) === 1 ? '' : 's'}</strong></dd>
          </dl>
          {w.short_history && <p className="muted small">Less than 13 weeks of sales in the app behind this week, so it reads high.</p>}
        </>
      )}
    </>
  );
}

function OverdueRatio({ r, failed }) {
  const [setBox, width] = useWidth();
  const [active, setActive] = useState(null);
  if (failed) return <div className="dash-tile db-ratio"><p className="muted small">Net receivable as % of monthly sales shows once the 065 update has been run in the database.</p></div>;
  if (!r) return <div className="dash-tile db-ratio"><p className="muted small">Loading net receivable against sales…</p></div>;
  const weeks = (r.weeks ?? []).map((w) => ({ ...w, pct: w.pct == null ? null : Number(w.pct), net: w.net ?? w.overdue, unidentified: w.unidentified ?? 0 }));
  if (!weeks.length) return null;
  const now = weeks[weeks.length - 1];
  const first = weeks.find((w) => w.pct != null);
  const diff = now.pct != null && first && first !== now ? Math.round(now.pct) - Math.round(first.pct) : null;
  const nowBand = band(now.pct);
  const short_ = weeks.some((w) => w.short_history);

  // chart geometry, in pixels of the box
  const H = 260; const L = 40; const R = 58; const T = 14; const B = 34;
  const top = Math.max(45, Math.ceil((Math.max(0, ...weeks.map((w) => w.pct ?? 0)) + 5) / 10) * 10);
  const iw = Math.max(0, width - L - R); const ih = H - T - B; const pad = 16;
  const step = weeks.length > 1 ? (iw - 2 * pad) / (weeks.length - 1) : 0;
  const x = (i) => L + pad + i * step;
  const y = (p) => T + ih - (Math.min(p, top) / top) * ih;
  const segs = []; let cur = [];
  weeks.forEach((w, i) => { if (w.pct == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(`${x(i).toFixed(1)},${y(w.pct).toFixed(1)}`); });
  if (cur.length) segs.push(cur);
  const ticks = [0, GOOD, WATCH, top];
  const act = active == null ? null : weeks[active];
  const narrow = width < 560;

  return (
    <div className="dash-tile db-ratio">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Net receivable as % of monthly sales <span className="muted small">(last 13 weeks)</span></p>
          <p className="db-big">{now.pct == null ? '–' : `${Math.round(now.pct)}%`}
            {nowBand && <span className={`rt-band big ${nowBand.key}`}>{nowBand.label}</span>}</p>
        </div>
        {diff != null && (
          <div className={`db-pct ${diff > 0 ? 'low' : 'good'}`}>
            <strong>{diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff)} pts</strong>
            <span>since the week of {fmtDay(first.from)} ({Math.round(first.pct)}%)</span>
          </div>
        )}
      </div>
      {now.pct != null && <p className="db-meaning">{Math.round(now.pct)}% means {meaning(now.pct)}.</p>}
      <p className="muted small db-sub">This week: net receivable <strong title={`LKR ${lkr(now.net)}`}>{short(now.net)}</strong>
        {' '}(overdue {short(now.overdue)} less {short(now.unidentified)} not identified) ÷ average monthly sales{' '}
        <strong title={`LKR ${lkr(now.monthly)}`}>{short(now.monthly)}</strong> (sales {fmtDay(now.sales_from)} – {fmtDay(now.sales_to)} ÷ 3)</p>

      <div className="rt-box" ref={setBox} onMouseLeave={() => setActive(null)}>
        {width > 0 && (
          <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} preserveAspectRatio="xMinYMin meet" role="img" className="rt-svg"
            aria-label={`Net receivable as % of monthly sales by week: ${weeks.map((w) => `${fmtDay(w.from)} ${w.pct == null ? 'no sales' : `${Math.round(w.pct)}%`}`).join(', ')}`}>
            <rect className="rt-zone behind" x={L} y={y(top)} width={iw} height={y(WATCH) - y(top)} />
            <rect className="rt-zone watch" x={L} y={y(WATCH)} width={iw} height={y(GOOD) - y(WATCH)} />
            <rect className="rt-zone good" x={L} y={y(GOOD)} width={iw} height={y(0) - y(GOOD)} />
            {ticks.map((t) => (
              <g key={t}>
                <line className={`rt-grid${t === GOOD || t === WATCH ? ' th' : ''}`} x1={L} x2={L + iw} y1={y(t)} y2={y(t)} />
                <text className="rt-ylab" x={L - 6} y={y(t) + 4} textAnchor="end">{t}%</text>
              </g>
            ))}
            <text className="rt-zlab behind" x={L + iw + 6} y={(y(top) + y(WATCH)) / 2 + 4}>Behind</text>
            <text className="rt-zlab watch" x={L + iw + 6} y={(y(WATCH) + y(GOOD)) / 2 + 4}>Watch</text>
            <text className="rt-zlab good" x={L + iw + 6} y={(y(GOOD) + y(0)) / 2 + 4}>Good</text>
            {segs.map((sg) => <polyline key={sg[0]} className="rt-line" points={sg.join(' ')} />)}
            {act && <line className="rt-cross" x1={x(active)} x2={x(active)} y1={T} y2={T + ih} />}
            {weeks.map((w, i) => (w.pct == null ? null : (
              <g key={w.from}>
                <circle className={`rt-dot ${band(w.pct).key}${w.current ? ' now' : ''}${w.short_history ? ' short' : ''}${active === i ? ' on' : ''}`}
                  cx={x(i)} cy={y(w.pct)} r={active === i ? 7 : 5} />
                {(!narrow || i === 0 || w.current || active === i) && (
                  <text className="rt-vlab" x={x(i)} y={y(w.pct) - 11} textAnchor="middle">{Math.round(w.pct)}%{w.short_history ? '*' : ''}</text>
                )}
              </g>
            )))}
            {weeks.map((w, i) => { const [d, m] = dm(w.from); const showM = i === 0 || dm(weeks[i - 1].from)[1] !== m;
              const last = i === weeks.length - 1;
              return (narrow && i !== 0 && !last ? null : (
                <text key={`x${w.from}`} className="rt-xlab" x={x(i)} y={T + ih + 16} textAnchor={narrow && last ? 'end' : 'middle'}>
                  {d}{showM || narrow ? ` ${m}` : ''}{w.current && !narrow ? ' (now)' : ''}</text>
              )); })}
            {weeks.map((w, i) => (
              <rect key={`h${w.from}`} className="rt-hit" x={x(i) - step / 2} y={T} width={Math.max(step, 24)} height={ih + 22}
                tabIndex={0} role="button" aria-label={w.pct == null ? `Week of ${fmtDay(w.from)}: no sales` : `Week of ${fmtDay(w.from)}: ${Math.round(w.pct)}%, ${meaning(w.pct)}`}
                onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} onClick={() => setActive(i)} />
            ))}
          </svg>
        )}
        {act && (
          <div className={`rt-tip${x(active) > width / 2 ? ' left' : ''}`} role="status"
            style={x(active) > width / 2 ? { right: Math.max(4, width - x(active) + 12) } : { left: Math.min(Math.max(4, x(active) + 12), Math.max(4, width - 300)) }}>
            <RatioTip w={act} />
          </div>
        )}
      </div>
      <ul className="db-legend rt-legend">
        <li><i className="db-dot rt-g" />Good: up to 15% (about 5 days)</li>
        <li><i className="db-dot rt-w" />Watch: 15–30% (5–10 days)</li>
        <li><i className="db-dot rt-b" />Behind: over 30% (10+ days)</li>
      </ul>
      {short_ && <p className="notice warn-notice small">The BC ledger in the app starts on {fmtDay(r.ledger_from)}, so the weeks marked * have less than 13 weeks of sales behind them and read high. Upload older ledger entries to fill them in.</p>}
      <p className="muted small">Point at a week (or tap it) for what it means and how it is worked out. Each week: net receivable at the end of the week
        (this week: today, as on the Net receivable tile): overdue in BC for the AR follow-up customers less the bank credits not matched to a customer by then;
        ÷ the average monthly sales of the 13 weeks before that week: local customers&apos; invoices less credit notes (no export, staff, no-group or
        hidden-from-AR-follow-up customers), ÷ 3. % × 30 ≈ days of sales overdue. Both roll forward every Monday.</p>
    </div>
  );
}

export default function Dashboard() {
  // Finance (admin or not), Management and Sales see the same figures; links go only to pages the role can open:
  // receipts, Reports and the cheque lists for finance, the Credit limits page for Finance Admins (others get the list here)
  const { role, isAdmin } = useAuth();
  const fin = role === 'finance';
  const canCredit = fin && isAdmin;
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [showWeeks, setShowWeeks] = useState(() => { try { return localStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } });
  const [showUploads, setShowUploads] = useState(() => { try { return localStorage.getItem(UPLOADS_KEY) === '1'; } catch { return false; } });
  const toggleUploads = (e) => { const v = e.target.checked; setShowUploads(v); try { localStorage.setItem(UPLOADS_KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  const toggleWeeks = () => setShowWeeks((v) => { try { localStorage.setItem(SHOW_KEY, v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const [ar, setAr] = useState(null);
  const [more, setMore] = useState(null);
  const [moreFailed, setMoreFailed] = useState(false);
  const [ratio, setRatio] = useState(null);
  const [ratioFailed, setRatioFailed] = useState(false);
  useEffect(() => { rpc('cc_dashboard').then(setD).catch((e) => setError(e.message)); }, []);
  // the overdue customers, every owner's (086); before the 086 SQL, AR follow-up's own list
  useEffect(() => {
    rpc('cc_dashboard_ar').catch(() => rpc('cc_ar_worklist', { p_as_at: null })).then(setAr).catch(() => setAr({ rows: [] }));
  }, []);
  useEffect(() => { rpc('cc_dashboard_ratio').then((x) => { if (x) setRatio(x); else setRatioFailed(true); }).catch(() => setRatioFailed(true)); }, []);
  useEffect(() => { rpc('cc_dashboard_more').then((m) => { if (m) setMore(m); else setMoreFailed(true); }).catch(() => setMoreFailed(true)); }, []);
  // credit limits: the Credit summary groups (as on Credit limits → Credit summary)
  const [credit, setCredit] = useState(null);
  const [creditError, setCreditError] = useState('');
  useEffect(() => {
    rpc('cc_credit_limits', { p_as_at: null, p_settings: null })
      .then((x) => setCredit({ data: x, all: summarise(x?.rows ?? [], Number(x?.settings?.warn_pct ?? 0.8)) }))
      .catch((e) => setCreditError(e.message.includes('cc_credit_limits') ? 'Credit limits show here once the 077 update has been run in the database.' : e.message));
  }, []);
  // cheques still with the drivers
  const [drivers, setDrivers] = useState(null);
  const [driversError, setDriversError] = useState('');
  useEffect(() => {
    // every driver's (086); before the 086 SQL, straight from the receipts
    rpc('cc_dashboard_drivers').then((x) => setDrivers(x ?? [])).catch(() =>
      db.from('collections').select(COLLECTION_SELECT).eq('kind', 'cheque').in('status', ['assigned', 'collected', 'received']).order('created_at')
        .then(({ data, error: e }) => { if (e) setDriversError(e.message); else setDrivers(data ?? []); }));
  }, []);
  // money on its way, item by item (loaded when asked for)
  const [onWayItems, setOnWayItems] = useState(null);
  const [showWay, setShowWay] = useState(false);
  const [onWayError, setOnWayError] = useState('');
  const loadOnWay = useCallback(() => {
    if (onWayItems) return Promise.resolve(onWayItems);
    return rpc('cc_dashboard_on_way').then((x) => { setOnWayItems(x ?? []); return x ?? []; })
      .catch((e) => { setOnWayError(e.message.includes('cc_dashboard_on_way') ? 'This shows once the 075 update has been run in the database.' : e.message); return []; });
  }, [onWayItems]);
  // "where it comes from": clicking a figure opens the items behind it, under the top tiles
  const [drill, setDrill] = useState(null);
  const [drillItems, setDrillItems] = useState(null);
  const [drillError, setDrillError] = useState('');
  const drillRef = useRef(null);
  const openDrill = useCallback((x) => {
    setDrill(x); setDrillItems(null); setDrillError('');
    if (!['cust', 'credit', 'drv'].includes(x.kind)) {
      rpc('cc_dashboard_items', x.kind === 'unid' ? { p_kind: 'unidentified' } : { p_kind: 'collected', p_from: x.from ?? null, p_to: x.to ?? null })
        .then((items) => setDrillItems(items ?? []))
        .catch((e) => setDrillError(e.message.includes('cc_dashboard_items') ? 'This list shows once the 083 update has been run in the database.' : e.message));
    }
    setTimeout(() => drillRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 60);
  }, []);
  const wayRef = useRef(null);
  const weeksRef = useRef(null);
  // the dashboard as an Excel workbook, or the graphs as a PDF (the browser's print → Save as PDF, A4 landscape)
  const [xl, setXl] = useState({ busy: false, error: '' });
  const dlRef = useRef(null);
  const [printedAt, setPrintedAt] = useState('');
  const printPdf = () => {
    const t = new Date(); const p2 = (v) => String(v).padStart(2, '0');
    setPrintedAt(`${p2(t.getDate())}/${p2(t.getMonth() + 1)}/${t.getFullYear()} ${p2(t.getHours())}:${p2(t.getMinutes())}`);
    const st = document.createElement('style');
    st.textContent = '@page { size: A4 landscape; margin: 9mm; }';
    document.head.appendChild(st);
    document.body.classList.add('print-dash');
    const done = () => { document.body.classList.remove('print-dash'); st.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title;
    document.title = `Collections dashboard ${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`;
    setTimeout(() => { window.print(); document.title = old; setTimeout(done, 1000); }, 150);
  };
  const download = async () => {
    setXl({ busy: true, error: '' });
    try {
      const [items, uploads] = await Promise.all([loadOnWay(), rpc('cc_bc_upload_dates').catch(() => [])]);
      const { downloadDashboard } = await import('../lib/dashboardExcel');
      await downloadDashboard({ d, ar, more, ratio, drivers, onWay: items, uploads, credit });
      setXl({ busy: false, error: '' });
    } catch (e) { setXl({ busy: false, error: `Couldn't make the Excel file: ${e.message}` }); }
  };

  if (error) return <section><h1>Dashboard</h1><p className="error">{error}</p></section>;
  if (!d) return <section><h1>Dashboard</h1><p className="muted">Loading…</p></section>;

  const avg = n(d.average);
  const t = d.totals ?? {};
  const now = d.this_week ?? {};
  const nowW = split(now);
  const prog = pct(nowW.total, avg);
  const weeks = (d.by_week ?? []).map(split);
  const heroScale = Math.max(avg, nowW.total, 1);
  const weekScale = Math.max(avg, ...weeks.map((w) => w.total), 1);
  const unidPct = pct(n(t.unidentified), n(t.total));
  const tone = prog == null ? '' : prog >= 100 ? 'good' : prog >= 60 ? 'mid' : 'low';

  return (
    <section className="dash wide">
      <div className="page-head"><h1>Dashboard</h1>
        <div className="row db-head-tools">
          <label className="db-check small"><input type="checkbox" checked={showUploads} onChange={toggleUploads} /> Show upload dates</label>
          <details className="db-dl" ref={dlRef}>
            <summary className="btn small">{xl.busy ? 'Making the file…' : 'Download'}</summary>
            <div className="db-dl-menu" role="menu">
              <button type="button" role="menuitem" disabled={xl.busy || !ar || !drivers} onClick={() => { dlRef.current.open = false; download(); }}>
                <strong>Excel workbook</strong><span>Every figure, with the detail behind it</span></button>
              <button type="button" role="menuitem" disabled={!ar || !drivers || !more} onClick={() => { dlRef.current.open = false; printPdf(); }}>
                <strong>PDF of the graphs</strong><span>The tiles and charts on one page, to save as PDF</span></button>
            </div>
          </details>
        </div></div>
      {xl.error && <p className="error small">{xl.error}</p>}
      <div className="db-print-head" aria-hidden="true"><strong>Oceanpick (Pvt) Ltd</strong> · Collections dashboard <span>As at {printedAt}</span></div>
      {showUploads && <BcUploads role={role} />}

      <div className="db-grid">
      <Receivables w={ar} more={more} showWay={showWay} onDrill={openDrill}
        toggleWay={(open) => { setShowWay((v) => (open === true ? true : !v)); loadOnWay(); if (open === true) setTimeout(() => wayRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 60); }} />
      <div className="db-right">
      <div className="db-right-top">
      <div className="dash-tile db-hero">
        <div className="db-hero-head">
          <div>
            <p className="dash-label">This week so far <span className="muted small">({range(now.from, now.to)})</span></p>
            <Fig className="db-big" title={`LKR ${lkr(nowW.total)}: see where it comes from`}
              onClick={() => openDrill({ kind: 'week', k: 'all', from: now.from, to: now.to, title: `This week so far LKR ${short(nowW.total)} (${range(now.from, now.to)})` })}><span className="dash-cur">LKR</span> {short(nowW.total)}</Fig>
          </div>
          <div className={`db-pct ${tone}`}>
            <strong>{prog == null ? '–' : `${prog}%`}</strong>
            <span>of the weekly average</span>
          </div>
        </div>
        <WeekBar w={nowW} scale={heroScale} avg={avg} big />
        <div className="db-avg-label" style={{ paddingLeft: `min(calc(${(100 * avg) / heroScale}% - 4.5rem), calc(100% - 9rem))` }}>
          <Fig title={`LKR ${lkr(avg)}: see the 13 weeks`} onClick={() => { if (!showWeeks) toggleWeeks(); setTimeout(() => weeksRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 60); }}>Average LKR {short(avg)} a week</Fig>
        </div>
        <ul className="db-legend">
          {PARTS.map(([k, l, c]) => (
            <li key={k}><Fig title={`LKR ${lkr(nowW[k])}: see where it comes from`}
              onClick={() => openDrill({ kind: 'week', k, from: now.from, to: now.to, title: `This week so far, ${l.toLowerCase()} LKR ${short(nowW[k])} (${range(now.from, now.to)})` })}>
              <i className={`db-dot ${c}`} />{l} <strong>{short(nowW[k])}</strong></Fig></li>
          ))}
        </ul>
        <p className="muted small">Average of the last 13 full weeks, {range(d.from, d.to)}; it moves forward every Monday.</p>
      </div>
      <DashDrivers rows={drivers} error={driversError} short={short} onOpen={fin ? null : openDrill} />
      </div>
      <DashCredit data={credit?.data} all={credit?.all} error={creditError} onOpen={canCredit ? null : openDrill} />
      </div>
      </div>
      <div ref={drillRef} className="db-drill-anchor">
        <DashDrill drill={drill} f={arFigures(ar, more)} items={drillItems} error={drillError} onClose={() => setDrill(null)} onDrill={openDrill} short={short}
          credit={credit?.all} drivers={drivers} fin={fin} />
      </div>
      {showWay && ar && (
        <div className="dash-tile db-onway-tile" ref={wayRef}>
          <DashOnWay items={onWayItems} error={onWayError} customers={new Set((ar.rows ?? []).map((r) => r.customer_no))} fin={fin}
            tileTotal={(ar.rows ?? []).reduce((a, r) => a + n(r.on_way), 0)} />
          <button type="button" className="btn small" onClick={() => setShowWay(false)}>Hide</button>
        </div>
      )}

      <div className="db-grid db-grid2">
        <PromisesOnTime more={more} failed={moreFailed} />
        <DashGrades data={credit?.data} all={credit?.all} error={creditError} onOpen={openDrill} />
      </div>
      {/* 087: the ratio has its own row, full width, since the grades sit beside the promises */}
      <div className="db-grid db-grid2 db-grid3">
        <OverdueRatio r={ratio} failed={ratioFailed} />
      </div>

      {(d.stale_banks ?? []).length > 0 && (
        <div className="notice warn-notice small">
          {d.stale_banks.map((b) => `${b.bank}'s statement in the app goes up to ${fmtDay(b.upto)}`).join('; ')}: those weeks read low until the rest is uploaded.
        </div>
      )}

      <button type="button" className="btn small db-toggle" aria-expanded={showWeeks} onClick={toggleWeeks}>
        {showWeeks ? 'Hide the last 13 weeks' : 'Show the last 13 weeks'}</button>
      {showWeeks && (
      <div className="dash-tile db-weeks" ref={weeksRef}>
        <div className="db-weeks-head">
          <h2>The last 13 weeks</h2>
          <ul className="db-legend">
            {PARTS.map(([k, l, c]) => <li key={k}><i className={`db-dot ${c}`} />{l}</li>)}
            <li><i className="db-dash" />Average {short(avg)}</li>
          </ul>
        </div>
        <ol className="db-rows">
          {weeks.map((w) => (
            <li key={w.from} className="db-row">
              <span className="db-wk">{range(w.from, w.to)}</span>
              <WeekBar w={w} scale={weekScale} avg={avg} />
              <span className="db-tot"><Fig title={`LKR ${lkr(w.total)}: see where it comes from`} onClick={() => openDrill({ kind: 'week', k: 'all', from: w.from, to: w.to, title: `Week ${range(w.from, w.to)}: LKR ${short(w.total)}` })}>{short(w.total)}</Fig>
                {n(w.unidentified) > 0 && <Fig className="unid-t" title={`Not identified LKR ${lkr(w.unidentified)}: see the credits`} onClick={() => openDrill({ kind: 'week', k: 'unidentified', from: w.from, to: w.to, title: `Week ${range(w.from, w.to)}, not identified: LKR ${short(w.unidentified)}` })}><small> · {short(w.unidentified)} ?</small></Fig>}</span>
            </li>
          ))}
        </ol>
        <p className="dash-split small">
          Over the 13 weeks: LKR {short(t.total)} collected, of which {short(t.unidentified)}{unidPct != null ? ` (${unidPct}%)` : ''} not identified yet.
          Point at a bar for the exact amounts; click a week's amount to see what it is made of.
        </p>
      </div>
      )}

      <p className="hint small dash-how">Collections are every bank credit on the statements in the app, identified or not, on the day it reached the bank,
        plus cash finance received from handovers. Credits tagged Internal transfer or Other, and money from customers hidden from AR follow-up, are left out.</p>
    </section>
  );
}
