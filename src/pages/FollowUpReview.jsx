import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { lkr, todayISO } from '../lib/format';
import { dmy, dmyTime, addDays, methodLabel } from '../lib/followup';
import { STATE, CATEGORY, CLOSABLE, BROKEN_STATUS, weekStart, weekLabel, weekLong, pctOf, downloadWeekly, downloadNotesBook } from '../lib/review';
import { Columns } from '../components/Charts';
import { PALETTE } from '../lib/analysis';
import ReviewSummary from '../components/ReviewSummary';
import { reviewSummary } from '../lib/arSummary';
import { meetingSheets, reviewSheets } from '../lib/arMeeting';
import { writeXlsx, COMPANY } from '../lib/xlsxStyled';

const cust = (r) => (
  <><Link to={`/customer/${encodeURIComponent(r.customer_no)}#follow-up`}>{r.name}</Link>
    <div className="muted small">{r.customer_no}{r.owner ? ` · ${r.owner}` : ''}</div></>
);
const invs = (r) => ((r.invoices ?? []).length ? r.invoices.map((i) => i.doc_no).join(', ') : 'No invoice given');
// invoice remarks (cc_ar_invoice_marks), keyed 'customer|doc'
const Remarks = createContext({});
function InvCell({ r }) {
  const m = useContext(Remarks);
  const rem = (r.invoices ?? []).map((i) => [i.doc_no, m[`${r.customer_no}|${i.doc_no}`]?.remark]).filter(([, x]) => x);
  return <>{invs(r)}{rem.map(([d, x]) => <div key={d} className="muted small fu-rv-remark">{d}: {x}</div>)}</>;
}
const Pill = ({ s }) => <span className={`pill ${STATE[s]?.tone ?? 'muted'}`}>{STATE[s]?.label ?? s}</span>;
const Pct = ({ v }) => (v == null ? <span className="muted">–</span> : (
  <span className="fu-rate"><strong>{v}%</strong><span className="fu-rate-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, v)}%` }} /></span></span>
));

// Stop carrying forward a promise that is past its date with money owing (customer won't pay it, dispute, written off…).
function CloseForm({ r, onDone, onCancel }) {
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(e) {
    e.preventDefault(); setBusy(true); setError('');
    try { await rpc('cc_ar_promise_close', { p_id: r.id, p_reason: why }); onDone(); } catch (x) { setError(x.message); setBusy(false); }
  }
  return (
    <form className="rv-close" onSubmit={go}>
      <span className="small">Stop carrying forward LKR {lkr(r.outstanding)}. To give a new date instead, promise the invoices again on the customer&apos;s page.</span>
      <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why (kept with the promise)" aria-label="Why the promise is closed" autoFocus maxLength={300} />
      <button className="btn small primary" type="submit" disabled={busy || why.trim().length < 5}>{busy ? 'Closing…' : 'Close'}</button>
      <button className="link small" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      {error && <span className="error small">{error}</span>}
    </form>
  );
}

// One group of promises (due last week, carried forward, new…), with its own columns.
function Group({ title, sub, rows, kind, canClose, onChanged, empty }) {
  const [closing, setClosing] = useState(null);
  if (!rows.length) return empty ? <div className="mi-card"><div className="mi-head"><div><h2>{title}</h2>{sub && <span className="muted small">{sub}</span>}</div></div><p className="muted fu-pad">{empty}</p></div> : null;
  // a promise changed again the same week counts once (its latest date)
  const counted = rows.filter((r) => !(kind === 'new' && r.ended_how === 'revised'));
  const sum = (k) => counted.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const cols = kind === 'carried' ? 9 : kind === 'new' ? 7 : 8;
  return (
    <div className="mi-card">
      <div className="mi-head"><div><h2>{title} ({rows.length})</h2>{sub && <span className="muted small">{sub}</span>}</div></div>
      <div className="table-wrap flat">
        <table className="table fu-table rv-table">
          <thead><tr>
            <th>Customer</th><th>Invoices</th>
            {kind === 'carried' && <th>First promised</th>}
            <th>{kind === 'carried' ? 'Promised now' : 'Promised'}</th>
            {kind === 'carried' && <th className="num">Owing at the week&apos;s start</th>}
            <th className="num">{kind === 'carried' ? 'Collected this week' : 'Collected'}</th>
            {kind !== 'new' && <th className="num">Outstanding</th>}
            {kind === 'last_week' && <th className="num">Achieved</th>}
            {kind === 'new' && <th className="num">Outstanding</th>}
            <th>Status</th><th />
          </tr></thead>
          <tbody>{rows.map((r) => (
            <Fragment key={r.id}>
              <tr>
                <td data-label="Customer">{cust(r)}</td>
                <td data-label="Invoices" className="small"><InvCell r={r} /></td>
                {kind === 'carried' && <td data-label="First promised">Week of {weekLabel(r.root_week)}<div className="muted small">LKR {lkr(r.root_amount)} by {dmy(r.root_on)} · {r.weeks_carried} week{r.weeks_carried === 1 ? '' : 's'} ago</div></td>}
                <td data-label={kind === 'carried' ? 'Promised now' : 'Promised'}><strong>LKR {lkr(r.amount)}</strong> by {dmy(r.promised_on)}
                  <div className="muted small">{kind === 'new' ? `Made ${dmy(r.made_on)} by ${r.by}` : `Made ${dmy(r.made_on)}`}{r.method ? ` · ${methodLabel(r.method)}` : ''}</div>
                  {(r.revises ?? []).length > 0 && <div className="small rv-was">New date for: {r.revises.map((x) => `LKR ${lkr(x.amount)} by ${dmy(x.promised_on)}`).join('; ')}
                    {r.root_on !== r.promised_on && kind !== 'carried' && <> · first promised {dmy(r.root_on)}</>}</div>}</td>
                {kind === 'carried' && <td data-label="Owing at the week's start" className="num">{lkr(r.outstanding_start)}</td>}
                <td data-label={kind === 'carried' ? 'Collected this week' : 'Collected'} className="num">
                  {Number(kind === 'carried' ? r.collected_week : r.collected) > 0 ? lkr(kind === 'carried' ? r.collected_week : r.collected) : <span className="muted">–</span>}
                  {kind !== 'carried' && Number(r.late) > 0 && <div className="small warn-text">LKR {lkr(r.late)} late</div>}
                  {kind === 'carried' && <div className="muted small">{lkr(r.chain_collected)} in all</div>}
                  {r.settled && <div className="muted small">Settled in BC</div>}
                </td>
                <td data-label="Outstanding" className="num">{Number(r.outstanding) > 0 ? <strong>{lkr(r.outstanding)}</strong> : <span className="muted">–</span>}</td>
                {kind === 'last_week' && <td data-label="Achieved" className="num"><Pct v={pctOf(r.collected, r.amount)} /></td>}
                <td data-label="Status"><Pill s={r.state} />
                  {r.ended_note && <div className="muted small">{r.ended_how === 'revised' ? `To ${r.ended_note}` : r.ended_note}</div>}</td>
                <td>{canClose && !r.ended_how && CLOSABLE.includes(r.state) && closing !== r.id
                  && <button type="button" className="link small" onClick={() => setClosing(r.id)}>Close…</button>}</td>
              </tr>
              {closing === r.id && <tr className="sub-row"><td colSpan={cols + 1}><CloseForm r={r} onCancel={() => setClosing(null)} onDone={() => { setClosing(null); onChanged(); }} /></td></tr>}
            </Fragment>
          ))}</tbody>
          {rows.length > 1 && (
            <tfoot><tr>
              <th scope="row">Total</th><td />
              {kind === 'carried' && <td />}
              <td className="num"><strong>LKR {lkr(sum('amount'))}</strong></td>
              {kind === 'carried' && <td className="num">{lkr(sum('outstanding_start'))}</td>}
              <td className="num">{lkr(sum(kind === 'carried' ? 'collected_week' : 'collected'))}</td>
              <td className="num"><strong>{lkr(sum('outstanding'))}</strong></td>
              {kind === 'last_week' && <td className="num"><Pct v={pctOf(sum('collected'), sum('amount'))} /></td>}
              <td /><td />
            </tr></tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// The comparison at the top: last week's promises against what came in, what's carried, what's new.
function Summary({ t, R }) {
  const lw = t.last_week;
  const line = (label, v, extra, strong) => (
    <tr className={strong ? 'rv-strong' : ''}><th scope="row">{label}</th><td className="num">{v}</td><td className="muted small">{extra}</td></tr>
  );
  return (
    <div className="rv-summary">
      <div className="rv-tiles">
        <div className="rv-tile"><span className="flabel">Promised for last week</span><strong>LKR {lkr(lw.promised)}</strong><span className="muted small">{lw.n} promise{lw.n === 1 ? '' : 's'}, {weekLabel(R.last_start)}</span></div>
        <div className="rv-tile"><span className="flabel">Collected against it</span><strong>LKR {lkr(lw.collected)}</strong><span className="muted small">{lkr(lw.on_time)} on time · {lkr(lw.late)} late</span></div>
        <div className="rv-tile"><span className="flabel">Promise achievement</span><strong>{lw.pct == null ? '–' : `${lw.pct}%`}</strong><span className="muted small">{lw.pct_on_time == null ? 'nothing due' : `${lw.pct_on_time}% on time`}</span></div>
        <div className="rv-tile rv-tile-key"><span className="flabel">Total outstanding promises</span><strong>LKR {lkr(t.outstanding)}</strong><span className="muted small">as at {dmy(R.as_at)}</span></div>
      </div>
      <div className="table-wrap flat">
        <table className="table rv-compare">
          <thead><tr><th>Description</th><th className="num">LKR</th><th /></tr></thead>
          <tbody>
            {line("Previous week's promised collection", lkr(lw.promised), `${lw.n} promise${lw.n === 1 ? '' : 's'} due ${weekLong(R.last_start)}`)}
            {line('Actual collection received', lkr(lw.collected), `${lkr(lw.on_time)} on time, ${lkr(lw.late)} late`)}
            {line('Previous week: still owing', lkr(lw.outstanding), Number(lw.moved) > 0 ? `plus LKR ${lkr(lw.moved)} moved to a new date, cancelled or closed` : '')}
            {line('Promise achievement', lw.pct == null ? '–' : `${lw.pct}%`, lw.pct_on_time == null ? '' : `${lw.pct_on_time}% on time`, true)}
            {line('Carried forward from earlier weeks', lkr(t.carried.owing_at_start), `${t.carried.n} promise${t.carried.n === 1 ? '' : 's'} owing at the start of the week; ${lkr(t.carried.collected_week)} collected since`)}
            {line('Previous promises still owing', lkr(t.previous_outstanding), 'last week + carried forward, now', true)}
            {line('New promises made this week', lkr(t.new.promised), `${t.new.n} promise${t.new.n === 1 ? '' : 's'}`)}
            {Number(t.revisions.n) > 0 && line('New dates for earlier promises', lkr(t.revisions.promised), `${t.revisions.n}: the old promise shows above as revised`)}
            {line('Due this week and later (promised before)', lkr(Number(t.this_week.outstanding) + Number(t.later.outstanding)), `${t.this_week.n + t.later.n} promise${t.this_week.n + t.later.n === 1 ? '' : 's'}`)}
            {line('Total outstanding promises', lkr(t.outstanding), `collected this week against promises: LKR ${lkr(t.collected_week)}`, true)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Total overdue split by promise: running, broken and still owing, no promise; customer by customer underneath.
function OverdueSplit({ R }) {
  const [open, setOpen] = useState(false);
  const [only, setOnly] = useState('');
  const ot = R.overdue_totals;
  const cust = useMemo(() => {
    const m = new Map();
    for (const l of R.overdue) {
      if (!m.has(l.customer_no)) m.set(l.customer_no, { customer_no: l.customer_no, name: l.name, owner: l.owner, remaining: 0, running: 0, broken: 0, none: 0, n: 0 });
      const c = m.get(l.customer_no);
      c.remaining += Number(l.remaining); c.running += Number(l.running); c.broken += Number(l.broken); c.none += Number(l.none); c.n += 1;
    }
    return [...m.values()].sort((a, b) => b.remaining - a.remaining);
  }, [R.overdue]);
  const list = cust.filter((c) => !only || c[only] >= 0.005);
  const part = (k, label, tone) => (
    <button type="button" className={`rv-part ${tone}${only === k ? ' on' : ''}`} onClick={() => { setOnly(only === k ? '' : k); setOpen(true); }} aria-pressed={only === k}>
      <span className="flabel">{label}</span><strong>LKR {lkr(ot[k])}</strong><span className="muted small">{pctOf(ot[k], ot.overdue) ?? 0}% of overdue</span>
    </button>
  );
  return (
    <div className="mi-card rv-overdue">
      <div className="mi-head"><div><h2>Overdue and promises</h2>
        <span className="muted small">As at {dmy(R.as_at)}: LKR {lkr(ot.overdue)} overdue on {ot.invoices} invoices, {ot.customers} customers (the AR follow-up list).
          A promise covers its own invoices first, oldest first; one with no invoices covers the customer&apos;s oldest overdue.</span></div></div>
      <div className="rv-split-bar" role="img" aria-label={`Promise running ${pctOf(ot.running, ot.overdue) ?? 0}%, broken ${pctOf(ot.broken, ot.overdue) ?? 0}%, no promise ${pctOf(ot.none, ot.overdue) ?? 0}%`}>
        {['running', 'broken', 'none'].map((k) => Number(ot[k]) > 0 && <i key={k} className={`rv-${k}`} style={{ flexGrow: Number(ot[k]) }} />)}
      </div>
      <div className="rv-parts">
        {part('running', 'Promise running', 'ok')}
        {part('broken', 'Promised but broken, still owing', 'bad')}
        {part('none', 'No promise', 'warn')}
      </div>
      <p className="fu-pad small"><button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide customers' : `Show customers (${cust.length})`}</button>
        {only && <> · showing customers with {only === 'none' ? 'overdue with no promise' : only === 'broken' ? 'broken promises' : 'promises running'} <button type="button" className="link" onClick={() => setOnly('')}>show all</button></>}
        {ot.customers_none > 0 && <span className="muted"> · {ot.customers_none} customer{ot.customers_none === 1 ? ' has' : 's have'} no promise at all</span>}</p>
      {open && (
        <div className="table-wrap flat">
          <table className="table fu-table">
            <thead><tr><th>Customer</th><th className="num">Invoices</th><th className="num">Overdue</th><th className="num">Promise running</th><th className="num">Broken, still owing</th><th className="num">No promise</th></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.customer_no}>
                <td data-label="Customer"><Link to={`/customer/${encodeURIComponent(c.customer_no)}#follow-up`}>{c.name}</Link><div className="muted small">{c.customer_no}{c.owner ? ` · ${c.owner}` : ''}</div></td>
                <td data-label="Invoices" className="num">{c.n}</td><td data-label="Overdue" className="num"><strong>{lkr(c.remaining)}</strong></td>
                <td data-label="Promise running" className="num">{c.running >= 0.005 ? lkr(c.running) : '–'}</td>
                <td data-label="Broken" className="num">{c.broken >= 0.005 ? lkr(c.broken) : '–'}</td>
                <td data-label="No promise" className="num">{c.none >= 0.005 ? lkr(c.none) : '–'}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><th scope="row">Total</th><td className="num">{list.reduce((a, c) => a + c.n, 0)}</td>
              {['remaining', 'running', 'broken', 'none'].map((k) => <td key={k} className="num"><strong>{lkr(list.reduce((a, c) => a + c[k], 0))}</strong></td>)}</tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

// Broken promises, each counted in the week of its first promised date.
function Broken({ R }) {
  const [open, setOpen] = useState(null);
  const bt = R.broken_totals;
  const lw = bt.last_week; const bf = bt.before;
  const fmt = (v) => `LKR ${lkr(v)}`;
  const linesOf = (wk) => R.broken.filter((b) => b.week === wk && (Number(b.broken) >= 0.005 || b.in_grace));
  const Lines = ({ wk, owing }) => {
    const ls = linesOf(wk).filter((b) => !owing || Number(b.still_owing) >= 0.005);
    return (
      <tr className="sub-row"><td colSpan={4}>
        <table className="table rv-broken-lines">
          <thead><tr><th>Customer</th><th>First promised</th><th className="num">Promised</th><th className="num">In by the date</th><th className="num">Broken</th><th className="num">Still owing</th><th>Status</th></tr></thead>
          <tbody>{ls.map((b) => (
            <tr key={b.root_id}><td><Link to={`/customer/${encodeURIComponent(b.customer_no)}#follow-up`}>{b.name}</Link>
              <div className="muted small">{b.customer_no}{(b.invoices ?? []).length ? ` · ${b.invoices.join(', ')}` : ''}</div></td>
              <td>{dmy(b.promised_on)}{b.promised_now && <div className="muted small">now {dmy(b.promised_now)}</div>}</td>
              <td className="num">{lkr(b.amount)}</td><td className="num">{lkr(b.on_time)}</td><td className="num"><strong>{lkr(b.broken)}</strong></td>
              <td className="num">{Number(b.still_owing) >= 0.005 ? lkr(b.still_owing) : '–'}</td><td><span className="small">{BROKEN_STATUS[b.status] ?? b.status}</span></td></tr>
          ))}</tbody>
        </table>
      </td></tr>
    );
  };
  const toggle = (k) => setOpen(open === k ? null : k);
  return (
    <div className="mi-card rv-broken">
      <div className="mi-head"><div><h2>Broken promises</h2>
        <span className="muted small">Counted in the week of the first promised date, even when a new date was given later. Broken = promised less what came in by
          the date plus {R.grace_days} grace days.</span></div></div>
      <div className="table-wrap flat">
        <table className="table rv-compare rv-broken-table">
          <thead><tr><th>Description</th><th className="num">LKR</th><th className="num">%</th><th>Basis for the percentage</th></tr></thead>
          <tbody>
            <tr><th scope="row"><button type="button" className="link" onClick={() => toggle('last')} aria-expanded={open === 'last'}>Broken promise last week</button>
              <div className="muted small">{weekLabel(lw.week)}{Number(lw.in_grace) > 0 ? ` · ${fmt(lw.in_grace)} still within grace days` : ''}</div></th>
              <td className="num"><strong>{lkr(lw.broken)}</strong></td><td className="num">{lw.pct == null ? '–' : `${lw.pct}%`}</td>
              <td className="small">of {fmt(lw.promised)} promised for last week</td></tr>
            {open === 'last' && <Lines wk={lw.week} />}
            <tr><th scope="row">Broken promises from weeks before, still owing</th>
              <td className="num"><strong>{lkr(bf.still_owing)}</strong></td><td className="num">{bf.pct == null ? '–' : `${bf.pct}%`}</td>
              <td className="small">of {fmt(bf.promised)} promised before last week ({fmt(bf.broken)} broken at the time)</td></tr>
            {bt.weeks.map((w) => (
              <Fragment key={w.week}>
                <tr className="rv-indent"><th scope="row"><button type="button" className="link" onClick={() => toggle(w.week)} aria-expanded={open === w.week}>Week of {weekLabel(w.week)}</button></th>
                  <td className="num">{lkr(w.still_owing)}</td><td className="num">{pctOf(w.still_owing, w.promised) ?? '–'}%</td>
                  <td className="small muted">of {fmt(w.promised)} promised that week · {w.n} promise{w.n === 1 ? '' : 's'}</td></tr>
                {open === w.week && <Lines wk={w.week} owing />}
              </Fragment>
            ))}
            <tr className="rv-strong"><th scope="row">Total broken promises</th><td className="num">{lkr(bt.total_broken)}</td>
              <td className="num">{pctOf(bt.total_broken, bt.total_promised) ?? '–'}%</td><td className="small">of the total promised</td></tr>
            <tr><th scope="row">Total promised</th><td className="num">{lkr(bt.total_promised)}</td><td /><td className="small muted">last week and every week before, by first promised date</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Notes({ notes }) {
  const by = useMemo(() => {
    const m = new Map();
    for (const n of notes) { if (!m.has(n.customer_no)) m.set(n.customer_no, { name: n.name, list: [] }); m.get(n.customer_no).list.push(n); }
    return [...m.entries()];
  }, [notes]);
  return (
    <div className="mi-card">
      <div className="mi-head"><div><h2>Notes this week ({notes.length})</h2><span className="muted small">Written, edited or cleared this week, customer by customer.</span></div></div>
      {by.length === 0 ? <p className="muted fu-pad">No notes this week.</p> : (
        <div className="rv-notes">{by.map(([no, c]) => (
          <div key={no} className="rv-note-cust">
            <h3><Link to={`/customer/${encodeURIComponent(no)}#follow-up`}>{c.name}</Link> <span className="muted small">{no}</span></h3>
            <ul>{c.list.map((n) => (
              <li key={n.id} className={n.current ? '' : 'rv-old'}>
                <span className="small muted">{n.doc_no ?? 'Customer'}</span> {n.text}
                <span className="muted small"> · {n.by}, {dmyTime(n.at)}{n.edited ? ' (edited)' : ''}{n.due_on ? ` · due ${dmy(n.due_on)}` : ''}{!n.current ? ' · since edited' : ''}</span>
                {n.cleared_at && <span className="small ok-text"> · cleared {dmy(n.cleared_at)} by {n.cleared_by}{n.cleared_note ? `: ${n.cleared_note}` : ''}</span>}
              </li>
            ))}</ul>
          </div>
        ))}</div>
      )}
    </div>
  );
}

function History({ W, onPick, current }) {
  if (!W) return null;
  const weeks = W.weeks;
  const labels = weeks.map((w) => weekLabel(w.start).split(' – ')[0]);
  const thisWeek = W.this_week;
  return (
    <>
      <h2>Week by week</h2>
      <p className="muted small">Promises by the week they were due, with what has come in since: on time or late. Click a week to open its review.</p>
      <Columns title="Promised and collected, by the week due (LKR)" labels={labels} titles={weeks.map((w) => `Week ${weekLabel(w.start)}`)} fmt={lkr}
        series={[{ name: 'Promised', color: PALETTE[0], values: weeks.map((w) => Number(w.promised)) },
          { name: 'Collected on time', color: PALETTE[2], values: weeks.map((w) => Number(w.on_time)) },
          { name: 'Collected late', color: PALETTE[1], values: weeks.map((w) => Number(w.late)) }]} />
      <div className="table-wrap">
        <table className="table fu-table rv-weeks">
          <thead><tr><th>Week (Tue–Mon)</th><th className="num">Promises</th><th className="num">Promised</th><th className="num">On time</th><th className="num">Late</th>
            <th className="num">Still owing</th><th className="num">Achieved</th><th className="num">On time</th><th>Review</th></tr></thead>
          <tbody>{[...weeks].reverse().map((w) => (
            <tr key={w.start} className={w.start === current ? 'row-picked' : ''}>
              <td data-label="Week"><button type="button" className="link" onClick={() => onPick(w.start)}>{weekLabel(w.start)}</button></td>
              <td data-label="Promises" className="num">{w.n}</td><td data-label="Promised" className="num">{lkr(w.promised)}</td>
              <td data-label="On time" className="num">{lkr(w.on_time)}</td><td data-label="Late" className="num">{lkr(w.late)}</td>
              <td data-label="Still owing" className="num">{Number(w.outstanding) > 0 ? <strong>{lkr(w.outstanding)}</strong> : '–'}</td>
              <td data-label="Achieved" className="num">{w.start === thisWeek ? <span className="muted small">this week</span> : <Pct v={w.pct} />}</td>
              <td data-label="On time %" className="num">{w.start === thisWeek || w.pct_on_time == null ? '–' : `${w.pct_on_time}%`}</td>
              <td data-label="Review">{w.completed ? <span className="small">Completed by {w.completed.by}, {dmy(w.completed.at)}</span> : <span className="muted small">Not completed</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {W.repeat.length > 0 && (
        <div className="mi-card">
          <div className="mi-head"><div><h2>Customers who keep paying late ({W.repeat.length})</h2>
            <span className="muted small">Two or more promises in these weeks not collected in full by the promised date plus grace days.</span></div></div>
          <div className="table-wrap flat">
            <table className="table fu-table">
              <thead><tr><th>Customer</th><th className="num">Promises due</th><th className="num">Late or short</th><th className="num">Not on time</th><th className="num">Still owing</th><th>Last promised</th></tr></thead>
              <tbody>{W.repeat.map((c) => (
                <tr key={c.customer_no}>
                  <td data-label="Customer">{cust(c)}</td><td data-label="Promises due" className="num">{c.n}</td><td data-label="Late or short" className="num"><strong>{c.late_n}</strong></td>
                  <td data-label="Not on time" className="num">{lkr(c.late_amount)}</td><td data-label="Still owing" className="num">{Number(c.outstanding) > 0 ? lkr(c.outstanding) : '–'}</td>
                  <td data-label="Last promised">{dmy(c.last_promised)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

// Finance completes the week's review: its figures, promises and notes are frozen as they stand.
function Complete({ R, onDone }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(e) {
    e.preventDefault(); setBusy(true); setError('');
    try { await rpc('cc_ar_review_complete', { p_week: R.start, p_note: note || null }); setOpen(false); setNote(''); onDone(); }
    catch (x) { setError(x.message); } finally { setBusy(false); }
  }
  if (!open) return <button type="button" className="btn primary" onClick={() => setOpen(true)}>{R.frozen ? 'Complete again' : 'Complete review'}</button>;
  return (
    <form className="action rv-complete" onSubmit={go}>
      <h2>{R.frozen ? 'Complete the review again' : 'Complete this week’s review'}</h2>
      <p className="hint">Freezes this week&apos;s figures, promises and notes as they stand now (as at {dmy(R.today < R.end ? R.today : R.end)}), so the summary can be downloaded the same way later.
        {R.frozen ? ' The earlier frozen copy is kept as history.' : ''} The live figures keep updating.</p>
      <label className="field"><span className="flabel">Note (optional)</span>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reviewed with Sales on Tuesday" maxLength={500} /></label>
      {error && <p className="error small">{error}</p>}
      <div className="btn-row">
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Completing…' : 'Complete review'}</button>
        <button className="btn" type="button" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

// AR follow-up → Weekly review: promises week by week (Tuesday to Monday), carried forward until collected.
export default function FollowUpReview() {
  const { role } = useAuth();
  const today = todayISO();
  const thisWeek = weekStart(today);
  const [sp, setSp] = useSearchParams();
  const week = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('week') ?? '') ? weekStart(sp.get('week')) : thisWeek;
  const live = sp.get('live') === '1';
  const [R, setR] = useState(null);
  const [W, setW] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const canClose = role === 'finance' || role === 'sales';
  const [marks, setMarks] = useState({});
  useEffect(() => {
    rpc('cc_ar_invoice_marks').then((l) => setMarks(Object.fromEntries((l ?? []).filter((m) => m.remark).map((m) => [`${m.customer_no}|${m.doc_no}`, m])))).catch(() => {});
  }, []);

  const [RM, setRM] = useState(null);   // the review's marks: promise date, note, remark per overdue invoice
  const S = useMemo(() => (R?.overdue && RM ? reviewSummary(R.overdue,
    Object.fromEntries((RM.marks ?? []).map((m) => [`${m.customer_no}|${m.doc_no}`, m])), R.as_at) : null), [R, RM]);
  const load = useCallback(async () => {
    try {
      const [r, w, m] = await Promise.all([rpc('cc_ar_review', { p_week: week, p_live: live }), rpc('cc_ar_review_weeks', { p_weeks: 12 }),
        rpc('cc_ar_review_marks', { p_week: week, p_live: live }).catch(() => null)]);
      setR(r); setW(w); setRM(m); setError('');
    } catch (e) { setError(e.message); }
  }, [week, live]);
  useEffect(() => { setR(null); load(); }, [load]);

  const go = (w, l = false) => setSp(() => { const n = {}; if (w !== thisWeek) n.week = w; if (l) n.live = '1'; return n; }, { replace: true });
  const options = useMemo(() => Array.from({ length: 26 }, (_, i) => addDays(thisWeek, -7 * i)), [thisWeek]);
  const cat = (k) => (R?.rows ?? []).filter((r) => r.category === k);
  async function dl(kind) {
    setBusy(kind);
    try {
      if (kind === 'weekly') await downloadWeekly(R, W);
      else if (kind === 'sheet') {   // the blank AR review sheet: every overdue invoice now, to fill in at the meeting
        const now = await rpc('cc_ar_review', { p_week: null, p_live: true });
        await writeXlsx(`AR review sheet ${now.as_at}.xlsx`, meetingSheets({ invoices: now.overdue ?? [], t: now.as_at, mode: 'blank',
          filterText: 'all overdue invoices on the AR follow-up list' }), { title: 'AR review sheet', company: COMPANY });
      } else if (kind === 'review') {   // the completed review: Summary + the three sheets
        const marks = Object.fromEntries((RM?.marks ?? []).map((m) => [`${m.customer_no}|${m.doc_no}`, m]));
        const done = R.frozen && !R.live;
        await writeXlsx(`AR review ${R.start}${done ? '' : ' (live)'}.xlsx`, reviewSheets({ rows: R.overdue ?? [], marks, asAt: R.as_at,
          subtitle: `Weekly review ${weekLabel(R.start)}${done ? `, completed by ${R.frozen.by} on ${dmy(String(R.frozen.at).slice(0, 10))}` : ' (not completed: live figures)'}` }),
        { title: 'AR review', company: COMPANY });
      } else await downloadNotesBook(await rpc('cc_ar_review_book'));
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  }

  return (
    <Remarks.Provider value={marks}>
    <section className="wide follow-up rv-page">
      <div className="page-head"><div>
        <h1>Weekly AR review</h1>
        <p className="lede">Weeks run Tuesday to Monday. Last week&apos;s promises against what came in, every earlier promise still owing (carried forward until it&apos;s
          collected, given a new date or closed), and the promises and notes made this week. Money is put against a customer&apos;s earliest promise first; money after the
          promised date and {R?.grace_days ?? 2} grace days counts as collected late.</p>
      </div>
      <div className="rv-downloads">
        <button type="button" className="btn" disabled={!R || !!busy} onClick={() => dl('weekly')}>{busy === 'weekly' ? 'Preparing…' : 'Download weekly summary'}</button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => dl('notes')}>{busy === 'notes' ? 'Preparing…' : 'Download notes by customer'}</button>
        <button type="button" className="btn" disabled={!!busy} onClick={() => dl('sheet')} title="Every overdue invoice, with Promises, Promise date, Note and Remarks to fill in at the meeting">{busy === 'sheet' ? 'Preparing…' : 'Download AR review sheet'}</button>
        <button type="button" className="btn primary" disabled={!R || !RM || !!busy} onClick={() => dl('review')}
          title={R?.frozen && !R?.live ? 'The completed review, with its Summary sheet' : 'Not completed yet: the live figures, with a Summary sheet'}>
          {busy === 'review' ? 'Preparing…' : R?.frozen && !R?.live ? 'Download completed review' : 'Download review (live)'}</button>
      </div></div>

      <div className="rv-weekbar">
        <button type="button" className="btn small" onClick={() => go(addDays(week, -7))} aria-label="Previous week">‹</button>
        <label className="field inline"><span className="sr-only">Week</span>
          <select value={week} onChange={(e) => go(e.target.value)} aria-label="Week">
            {options.map((w) => <option key={w} value={w}>{w === thisWeek ? `This week, ${weekLabel(w)}` : weekLabel(w)}</option>)}
          </select></label>
        <button type="button" className="btn small" onClick={() => go(addDays(week, 7))} disabled={week >= thisWeek} aria-label="Next week">›</button>
        {week !== thisWeek && <button type="button" className="link" onClick={() => go(thisWeek)}>This week</button>}
        <span className="rv-status small">
          {R && (R.frozen && !R.live
            ? <>Completed by <strong>{R.frozen.by}</strong> on {dmyTime(R.frozen.at)}{R.frozen.note ? ` (“${R.frozen.note}”)` : ''}. Frozen figures as at {dmy(R.frozen.as_at)}.
                {' '}<button type="button" className="link" onClick={() => go(week, true)}>Show live figures</button></>
            : R.frozen ? <>Live figures as at {dmy(R.as_at)}. Completed by {R.frozen.by} on {dmy(R.frozen.at)}: <button type="button" className="link" onClick={() => go(week)}>show the frozen copy</button></>
              : <>Live figures as at {dmy(R.as_at)}. {week < thisWeek ? 'Not completed.' : ''}</>)}
        </span>
        {R?.can_complete && <span className="rv-complete-btn"><Complete R={R} onDone={() => { go(week); load(); }} /></span>}
      </div>

      {error && <p className="error">{error}</p>}
      {!R && !error && <p className="muted">Loading…</p>}
      {R && (
        <>
          <Summary t={R.totals} R={R} />
          {R.overdue_totals && <OverdueSplit R={R} />}
          {S && <ReviewSummary S={S} asAt={R.as_at} frozen={Boolean(R.frozen && !R.live && RM?.frozen)} />}
          {R.broken_totals && <Broken R={R} />}
          <Group kind="last_week" title="Due last week" sub={`Promised for ${weekLong(R.last_start)}, and what has come in.`} rows={cat('last_week')} canClose={canClose} onChanged={load}
            empty="No promises were due last week." />
          <Group kind="carried" title="Carried forward" sub="First promised before last week and still owing at the start of this week. They stay here until collected, given a new date or closed."
            rows={cat('carried')} canClose={canClose} onChanged={load} empty="Nothing carried forward." />
          <Group kind="new" title="New this week" sub="Promises made this week, including new dates for earlier promises." rows={cat('new')} canClose={false} onChanged={load}
            empty="No promises made this week yet." />
          <Group kind="due" title="Due this week" sub="Promised before this week." rows={cat('this_week')} canClose={canClose} onChanged={load} />
          <Group kind="due" title="Due later" sub="Promised before this week, due after it." rows={cat('later')} canClose={canClose} onChanged={load} />
          <Notes notes={R.notes} />
        </>
      )}
      <History W={W} current={week} onPick={(w) => { go(w); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
    </section>
    </Remarks.Provider>
  );
}
