import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr, fmtDay } from '../lib/format';

// Finance Admins: the net receivable (overdue less money not identified yet), this week's collections against the average of the last 13 full Monday–Sunday weeks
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
function Receivables({ w, more }) {
  if (!w) return <div className="dash-tile db-ar"><p className="muted small">Loading the overdue figures…</p></div>;
  const rows = w.rows ?? [];
  const sum = (k) => rows.reduce((a, r) => a + n(r[k]), 0);
  const overdue = sum('overdue'); const net = sum('net'); const onWay = sum('on_way');
  const other = Math.max(0, overdue - net - onWay);
  const u = more?.unidentified;
  const unid = n(u?.amount);
  const unidIn = Math.min(unid, net);          // the part of it the bar can show: never more than what's left to chase
  const chase = net - unidIn;
  const netRecv = Math.max(0, overdue - unid);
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
          <p className="db-big" title={`LKR ${lkr(netRecv)}`}><span className="dash-cur">LKR</span> {short(netRecv)}</p>
        </div>
        <div className="db-pct low">
          <strong title={`LKR ${lkr(chase)}`}>{short(chase)}</strong>
          <span>still to chase{chasePct != null ? ` · ${chasePct}% of overdue` : ''}</span>
        </div>
      </div>
      <p className="muted small db-sub">Overdue <strong title={`LKR ${lkr(overdue)}`}>{short(overdue)}</strong>
        {u ? <> less <strong title={`LKR ${lkr(unid)}`}>{short(unid)}</strong> received but not identified yet</> : null}</p>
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
          : <li key={k}><i className={`db-dot ${c}`} />{l} <strong title={`LKR ${lkr(k === 'unid' ? unid : v)}`}>{short(k === 'unid' ? unid : v)}</strong></li>))}
      </ul>
      <p className="muted small">
        Money on its way: {receipts} receipt{receipts === 1 ? '' : 's'} in the app not in BC yet, parked transfers, card, cash and PayHere.
        {u ? <> Not identified: {n(u.n)} bank credit{n(u.n) === 1 ? '' : 's'} on the statements nobody has matched to a customer yet
          {u.oldest ? <> (oldest {fmtDay(u.oldest)})</> : null}; once matched they move to money on its way.</> : null}
        {unid > unidIn + 0.005 && <> {short(unid - unidIn)} of it is more than what's left to chase, so some of it must be for other invoices.</>}
        {' '}<Link to="/followup">Open AR follow-up</Link>
      </p>
    </div>
  );
}

// Promises kept on time over the last four Monday–Sunday weeks: every promise counts in the week of its promised date,
// due or not; hit = paid in full on or before the promised date.
function PromisesOnTime({ more, failed }) {
  if (failed) return <div className="dash-tile db-prom"><p className="muted small">Promises kept on time shows once the 064 update has been run in the database.</p></div>;
  if (!more) return <div className="dash-tile db-prom"><p className="muted small">Loading promises…</p></div>;
  const weeks = (more.promises ?? []).map((w) => ({ ...w, amount: n(w.amount), hit: n(w.hit_amount), n: n(w.n), hitN: n(w.hit_n) }));
  const tot = weeks.reduce((a, w) => ({ amount: a.amount + w.amount, hit: a.hit + w.hit, n: a.n + w.n, hitN: a.hitN + w.hitN }), { amount: 0, hit: 0, n: 0, hitN: 0 });
  const scale = Math.max(1, ...weeks.map((w) => w.amount));
  const p = pct(tot.hit, tot.amount);
  return (
    <div className="dash-tile db-prom">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Promises kept on time{weeks.length > 0 && <span className="muted small"> (last 4 weeks, {range(weeks[0].from, weeks[weeks.length - 1].to)})</span>}</p>
          <p className="db-big">{p == null ? '–' : `${p}%`}</p>
        </div>
        <div className="db-pct good">
          <strong title={`LKR ${lkr(tot.hit)} of LKR ${lkr(tot.amount)}`}>{short(tot.hit)}</strong>
          <span>of {short(tot.amount)} promised · {tot.hitN} of {tot.n} promise{tot.n === 1 ? '' : 's'}</span>
        </div>
      </div>
      <ol className="db-rows db-prom-rows">
        {weeks.map((w) => (
          <li key={w.from} className="db-row">
            <span className="db-wk">{range(w.from, w.to)}{w.current ? ' (now)' : ''}</span>
            {w.n === 0 ? <span className="muted small">No promises</span> : (
              <div className="db-track" title={`Promised LKR ${lkr(w.amount)}\nPaid on time LKR ${lkr(w.hit)}`}>
                {w.hit > 0 && <span className="db-seg id" style={{ width: `${(100 * w.hit) / scale}%` }} />}
                {w.amount - w.hit > 0.005 && <span className="db-seg unid" style={{ width: `${(100 * (w.amount - w.hit)) / scale}%` }} />}
              </div>
            )}
            <span className="db-tot">{w.n === 0 ? '' : <>{pct(w.hit, w.amount)}% <small className="muted">{short(w.hit)} of {short(w.amount)} · {w.hitN} of {w.n}</small></>}</span>
          </li>
        ))}
      </ol>
      <ul className="db-legend">
        <li><i className="db-dot id" />Paid on or before the promised date</li>
        <li><i className="db-dot unid" />Not paid on time (or not yet)</li>
      </ul>
      <p className="muted small">Customers hidden from AR follow-up are left out. Every promise counts in the week of its promised date, whether it has come due or not. Kept on time = the promised amount
        paid in full on or before that date, no grace days. <Link to="/followup/promises">Open promises</Link></p>
    </div>
  );
}

// Net receivable as % of the average monthly sales, one column per week for the last 13 weeks. Each week: overdue in BC at its end
// (this week: today, AR follow-up's customers) less the bank credits not matched to a customer by then, ÷ (local customers' sales in
// the 13 weeks before it ÷ 3). Rolls forward every Monday; this week's net receivable is the Net receivable tile's.
const dm = (d) => { const [, m, day] = String(d).split('-'); return [Number(day), ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]]; };
function OverdueRatio({ r, failed }) {
  if (failed) return <div className="dash-tile db-ratio"><p className="muted small">Net receivable as % of monthly sales shows once the 065 update has been run in the database.</p></div>;
  if (!r) return <div className="dash-tile db-ratio"><p className="muted small">Loading net receivable against sales…</p></div>;
  const weeks = (r.weeks ?? []).map((w) => ({ ...w, pct: w.pct == null ? null : Number(w.pct), net: w.net ?? w.overdue, unidentified: w.unidentified ?? 0 }));
  if (!weeks.length) return null;
  const now = weeks[weeks.length - 1];
  const first = weeks.find((w) => w.pct != null);
  const diff = now.pct != null && first && first !== now ? Math.round(now.pct) - Math.round(first.pct) : null;
  const top = Math.max(75, Math.ceil(Math.max(0, ...weeks.map((w) => w.pct ?? 0)) / 25) * 25);
  const grid = []; for (let g = 0; g <= top; g += 25) grid.push(g);
  const short_ = weeks.some((w) => w.short_history);
  const tip = (w) => `Week of ${fmtDay(w.from)}${w.current ? ' (to today)' : ''}\nAt ${fmtDay(w.as_at)}: overdue LKR ${lkr(w.overdue)}`
    + ` less not identified LKR ${lkr(w.unidentified)} = net receivable LKR ${lkr(w.net)}\n`
    + `Sales ${fmtDay(w.sales_from)} – ${fmtDay(w.sales_to)}: LKR ${lkr(w.sales)} ÷ 3 = LKR ${lkr(w.monthly)} a month\n`
    + (w.pct == null ? 'No sales in those weeks' : `${w.pct}% of monthly sales`);
  return (
    <div className="dash-tile db-ratio">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Net receivable as % of monthly sales <span className="muted small">(last 13 weeks)</span></p>
          <p className="db-big">{now.pct == null ? '–' : `${Math.round(now.pct)}%`}</p>
        </div>
        {diff != null && (
          <div className={`db-pct ${diff > 0 ? 'low' : 'good'}`}>
            <strong>{diff > 0 ? '+' : diff < 0 ? '−' : '±'}{Math.abs(diff)} pts</strong>
            <span>since the week of {fmtDay(first.from)} ({Math.round(first.pct)}%)</span>
          </div>
        )}
      </div>
      <p className="muted small db-sub">This week: net receivable <strong title={`LKR ${lkr(now.net)}`}>{short(now.net)}</strong>
        {' '}(overdue {short(now.overdue)} less {short(now.unidentified)} not identified) ÷ average monthly sales{' '}
        <strong title={`LKR ${lkr(now.monthly)}`}>{short(now.monthly)}</strong> (sales {fmtDay(now.sales_from)} – {fmtDay(now.sales_to)} ÷ 3)</p>
      <div className="db-cols" role="img" aria-label={weeks.map((w) => `Week of ${fmtDay(w.from)}: ${w.pct == null ? 'no sales' : `${Math.round(w.pct)}%`}`).join('; ')}>
        {grid.map((g) => <div key={g} className="db-gl" style={{ bottom: `${(100 * g) / top}%` }}><span>{g}%</span></div>)}
        <div className="db-col-row">
          {weeks.map((w, i) => (
            <div key={w.from} className={`db-col${i === 0 || w.current ? ' key' : ''}`} title={tip(w)}>
              <span className="db-col-v">{w.pct == null ? '–' : `${Math.round(w.pct)}%`}{w.short_history ? '*' : ''}</span>
              {w.pct != null && <span className={`db-col-bar${w.current ? ' now' : ''}`} style={{ height: `${(100 * Math.min(w.pct, top)) / top}%` }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="db-col-x" aria-hidden="true">
        {weeks.map((w, i) => { const [d, m] = dm(w.from); const showM = i === 0 || dm(weeks[i - 1].from)[1] !== m;
          return <span key={w.from}>{d}<br />{showM ? m : '\u00a0'}{w.current ? <><br />(now)</> : null}</span>; })}
      </div>
      {short_ && <p className="notice warn-notice small">The BC ledger in the app starts on {fmtDay(r.ledger_from)}, so the weeks marked * have less than 13 weeks of sales behind them and read high. Upload older ledger entries to fill them in.</p>}
      <p className="muted small">Each week: net receivable at the end of the week (this week: today, as on the Net receivable tile): overdue in BC for the
        AR follow-up customers less the bank credits not matched to a customer by then; ÷ the average monthly sales of the 13 weeks before that week:
        local customers&apos; invoices less credit notes (no export, staff, no-group or hidden-from-AR-follow-up customers), ÷ 3. Both roll forward every Monday. Point at a column for the figures.</p>
    </div>
  );
}

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [showWeeks, setShowWeeks] = useState(() => { try { return localStorage.getItem(SHOW_KEY) === '1'; } catch { return false; } });
  const toggleWeeks = () => setShowWeeks((v) => { try { localStorage.setItem(SHOW_KEY, v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const [ar, setAr] = useState(null);
  const [more, setMore] = useState(null);
  const [moreFailed, setMoreFailed] = useState(false);
  const [ratio, setRatio] = useState(null);
  const [ratioFailed, setRatioFailed] = useState(false);
  useEffect(() => { rpc('cc_dashboard').then(setD).catch((e) => setError(e.message)); }, []);
  useEffect(() => { rpc('cc_ar_worklist', { p_as_at: null }).then(setAr).catch(() => setAr({ rows: [] })); }, []);
  useEffect(() => { rpc('cc_dashboard_ratio').then((x) => { if (x) setRatio(x); else setRatioFailed(true); }).catch(() => setRatioFailed(true)); }, []);
  useEffect(() => { rpc('cc_dashboard_more').then((m) => { if (m) setMore(m); else setMoreFailed(true); }).catch(() => setMoreFailed(true)); }, []);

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
      <div className="page-head"><h1>Dashboard</h1></div>

      <div className="db-grid">
      <Receivables w={ar} more={more} />
      <div className="dash-tile db-hero">
        <div className="db-hero-head">
          <div>
            <p className="dash-label">This week so far <span className="muted small">({range(now.from, now.to)})</span></p>
            <p className="db-big" title={`LKR ${lkr(nowW.total)}`}><span className="dash-cur">LKR</span> {short(nowW.total)}</p>
          </div>
          <div className={`db-pct ${tone}`}>
            <strong>{prog == null ? '–' : `${prog}%`}</strong>
            <span>of the weekly average</span>
          </div>
        </div>
        <WeekBar w={nowW} scale={heroScale} avg={avg} big />
        <div className="db-avg-label" style={{ paddingLeft: `min(calc(${(100 * avg) / heroScale}% - 4.5rem), calc(100% - 9rem))` }}>
          <span title={`LKR ${lkr(avg)}`}>Average LKR {short(avg)} a week</span>
        </div>
        <ul className="db-legend">
          {PARTS.map(([k, l, c]) => <li key={k}><i className={`db-dot ${c}`} />{l} <strong title={`LKR ${lkr(nowW[k])}`}>{short(nowW[k])}</strong></li>)}
        </ul>
        <p className="muted small">Average of the last 13 full weeks, {range(d.from, d.to)}; it moves forward every Monday.</p>
      </div>
      </div>

      <PromisesOnTime more={more} failed={moreFailed} />
      <OverdueRatio r={ratio} failed={ratioFailed} />

      {(d.stale_banks ?? []).length > 0 && (
        <div className="notice warn-notice small">
          {d.stale_banks.map((b) => `${b.bank}'s statement in the app goes up to ${fmtDay(b.upto)}`).join('; ')}: those weeks read low until the rest is uploaded.
        </div>
      )}

      <button type="button" className="btn small db-toggle" aria-expanded={showWeeks} onClick={toggleWeeks}>
        {showWeeks ? 'Hide the last 13 weeks' : 'Show the last 13 weeks'}</button>
      {showWeeks && (
      <div className="dash-tile db-weeks">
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
              <span className="db-tot" title={`LKR ${lkr(w.total)}`}>{short(w.total)}{n(w.unidentified) > 0 && <small className="unid-t" title={`Not identified LKR ${lkr(w.unidentified)}`}> · {short(w.unidentified)} ?</small>}</span>
            </li>
          ))}
        </ol>
        <p className="dash-split small">
          Over the 13 weeks: LKR {short(t.total)} collected, of which {short(t.unidentified)}{unidPct != null ? ` (${unidPct}%)` : ''} not identified yet.
          Point at a bar for the exact amounts.
        </p>
      </div>
      )}

      <p className="hint small dash-how">Collections are every bank credit on the statements in the app, identified or not, on the day it reached the bank,
        plus cash finance received from handovers. Credits tagged Internal transfer or Other, and money from customers hidden from AR follow-up, are left out.</p>
    </section>
  );
}
