import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSticky } from '../lib/sticky';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr, todayISO } from '../lib/format';
import { PROMISE, methodLabel, dmy, addDays } from '../lib/followup';
import { BASIS, BasisSwitch, usePromiseBasis } from '../components/PromiseBasis';

const PERIODS = [
  { key: '30', label: 'Last 30 days', range: (t) => [addDays(t, -30), t] },
  { key: '90', label: 'Last 90 days', range: (t) => [addDays(t, -90), t] },
  { key: 'month', label: 'This month', range: (t) => { const [y, m] = t.split('-').map(Number); return [`${t.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)]; } },
  { key: 'next', label: 'Coming up', range: (t) => [t, addDays(t, 60)] },
];
const STATUS_CHIPS = ['all', 'open', 'due_today', 'grace', 'kept', 'part_kept', 'broken', 'cancelled'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthEnd = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
// Weeks of a month by date: 1–7, 8–14, 15–21, 22–28 and 29 to the month end.
const weeksOf = (ym) => {
  const end = monthEnd(ym);
  return [1, 8, 15, 22, 29].filter((d) => d <= end).map((d, i) => ({ n: i + 1, from: d, to: i === 4 ? end : d + 6 }));
};
const Rate = ({ v }) => (v == null ? <span className="muted">–</span> : (
  <span className="fu-rate"><strong>{v}%</strong><span className="fu-rate-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, v)}%` }} /></span></span>
));

// The month's promises week by week (by the date promised): kept (paid in full) by the promised date or as of today,
// broken (date passed, not paid in full) and not due yet. Clicking a Broken figure lists those promises below.
const sum = (l, f) => l.reduce((a, r) => a + Number(f(r) || 0), 0);
function WeeklyPromises({ today }) {
  const months = useMemo(() => {
    const out = [];
    const y = +today.slice(0, 4); const m = +today.slice(5, 7);
    for (let k = 1; k >= -11; k -= 1) out.push(new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7));
    return out;
  }, [today]);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [owner, setOwner] = useState('');
  const [basis, setBasis] = usePromiseBasis();
  const [pick, setPick] = useState(null);           // { key, label } of the Broken figure clicked
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(''); setPick(null);
    rpc('cc_ar_promise_hits', { p_from: `${ym}-01`, p_to: `${ym}-${String(monthEnd(ym)).padStart(2, '0')}` })
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) setError(/cc_ar_promise_hits/.test(e.message) ? 'This table needs the 070 update in the database.' : e.message); });
    return () => { live = false; };
  }, [ym]);
  useEffect(() => { if (pick && listRef.current) listRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [pick]);
  const owners = useMemo(() => {
    const m = new Map();
    for (const r of data?.rows ?? []) m.set(r.owner_id ?? 'none', r.owner ?? 'Unassigned');
    return [...m.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [data]);
  const B = BASIS[basis];
  const rows = (data?.rows ?? []).filter((r) => !owner || (r.owner_id ?? 'none') === owner)
    .map((r) => {
      const paid = Number(basis === 'today' ? r.paid_today : r.paid_by_date);
      const hit = basis === 'today' ? r.hit_today : r.hit_date;
      return { ...r, paid, hit, state: hit ? 'kept' : r.promised_on < today ? 'broken' : 'notdue', short: Math.max(0, Number(r.amount) - paid) };
    });
  const stats = (l) => {
    const k = l.filter((r) => r.state === 'kept'); const br = l.filter((r) => r.state === 'broken'); const nd = l.filter((r) => r.state === 'notdue');
    const amt = sum(l, (r) => r.amount); const kAmt = sum(k, (r) => r.amount);
    return { l, n: l.length, amt, k: k.length, kAmt, b: br.length, bAmt: sum(br, (r) => r.amount), bShort: sum(br, (r) => r.short),
      nd: nd.length, ndAmt: sum(nd, (r) => r.amount), rate: amt > 0 ? Math.round((1000 * kAmt) / amt) / 10 : null, broken: br };
  };
  const inWeek = (r, w) => { const d = +r.promised_on.slice(8, 10); return r.promised_on.slice(0, 7) === ym && d >= w.from && d <= w.to; };
  const mon = MON[+ym.slice(5, 7) - 1];
  const weeks = weeksOf(ym).map((w) => ({ ...w, key: `w${w.n}`, label: `Week ${w.n} (${w.from} to ${w.to} ${mon})`, h: stats(rows.filter((r) => inWeek(r, w))) }));
  const month = { key: 'month', label: `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`, h: stats(rows.filter((r) => r.promised_on.slice(0, 7) === ym)) };
  const picked = pick ? (pick.key === 'month' ? month : weeks.find((w) => w.key === pick.key)) : null;
  const Pair = ({ n, amt }) => (n ? <><strong>{n}</strong><div className="muted small">{lkr(amt)}</div></> : <span className="muted">0</span>);
  const line = (w, label, sub, cls) => (
    <tr className={`${cls}${pick?.key === w.key ? ' fu-picked' : ''}`} key={w.key}>
      <th scope="row">{label}{sub && <div className="muted small">{sub}</div>}</th>
      <td className="num"><Pair n={w.h.n} amt={w.h.amt} /></td>
      <td className="num"><Pair n={w.h.k} amt={w.h.kAmt} /></td>
      <td className="num">{w.h.b ? (
        <button type="button" className="fu-broken-btn" onClick={() => setPick({ key: w.key })} aria-label={`Show the ${w.h.b} broken promises of ${w.label}`}>
          <strong>{w.h.b}</strong><span className="small">{lkr(w.h.bAmt)}</span></button>
      ) : <span className="muted">0</span>}</td>
      <td className="num"><Pair n={w.h.nd} amt={w.h.ndAmt} /></td>
      <td className="num">{w.h.n ? <><Rate v={w.h.rate} /><div className="muted small">{w.h.k} of {w.h.n}</div></> : <span className="muted small">no promises</span>}</td>
    </tr>
  );
  return (
    <div className="mi-card fu-weekly">
      <div className="mi-head fu-weekly-head">
        <div><h2>Promises by week</h2>
          <span className="muted small">By the date promised: week 1 is the 1st to the 7th, week 5 the 29th to the month end. Every promise counts, due or not.</span></div>
        <div className="fu-weekly-pick">
          <select value={ym} onChange={(e) => setYm(e.target.value)} aria-label="Month">
            {months.map((m) => <option key={m} value={m}>{MONTHS[+m.slice(5, 7) - 1]} {m.slice(0, 4)}{m === today.slice(0, 7) ? ' (this month)' : ''}</option>)}
          </select>
          {owners.length > 1 && (
            <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
              <option value="">All owners</option>
              {owners.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
        </div>
      </div>
      <div className="fu-pad fu-basis">
        <BasisSwitch basis={basis} onChange={setBasis} />
        <p className="muted small">{basis === 'today'
          ? <><strong>Kept</strong> = the promised amount paid in full by today, however late. <strong>Broken</strong> = its date has passed and it still isn&apos;t paid in full.</>
          : <><strong>Kept</strong> = the promised amount paid in full on or before the promised date (no grace days). <strong>Broken</strong> = its date has passed and it wasn&apos;t paid in full by then.</>}
          {' '}<strong>Not due yet</strong> = its date is today or later. Kept % = kept LKR ÷ promised LKR. Click a Broken figure to see those promises.</p>
      </div>
      {error && <p className="error fu-pad">{error}</p>}
      {!data && !error && <p className="muted fu-pad">Loading…</p>}
      {data && (
        <>
          <div className="table-wrap flat">
            <table className="table fu-weektable">
              <thead><tr><th scope="col">Week</th><th scope="col" className="num">Promised</th><th scope="col" className="num">Kept</th>
                <th scope="col" className="num">Broken</th><th scope="col" className="num">Not due yet</th><th scope="col" className="num">Kept %</th></tr></thead>
              <tbody>{weeks.map((w) => line(w, `Week ${w.n}`, `${w.from} to ${w.to} ${mon}`, ''))}</tbody>
              <tfoot>{line(month, month.label, 'the whole month', 'fu-weektotal')}</tfoot>
            </table>
          </div>
          <div ref={listRef} className="fu-broken-list" id="broken-promises">
            {!picked ? (
              month.h.b ? <p className="muted small fu-pad">Click a Broken figure above to list those promises here.</p> : null
            ) : (
              <>
                <div className="fu-broken-head">
                  <h3>Broken promises: {picked.label} <span className="muted small">({B.label.toLowerCase()})</span></h3>
                  <div className="row">
                    {picked.key !== 'month' && month.h.b > picked.h.b && <button type="button" className="link" onClick={() => setPick({ key: 'month' })}>All {month.h.b} this month</button>}
                    <button type="button" className="link" onClick={() => setPick(null)}>Close</button>
                  </div>
                </div>
                <p className="muted small fu-pad">{picked.h.b} promise{picked.h.b === 1 ? '' : 's'} for {lkr(picked.h.bAmt)}; still short {lkr(picked.h.bShort)}.</p>
                <div className="table-wrap flat">
                  <table className="table fu-table">
                    <thead><tr><th>Customer</th><th>Promised for</th><th className="num">Promised</th><th className="num">Paid by the date</th>
                      <th className="num">Paid by today</th><th className="num">Still short</th><th>Owner</th><th>Promise made</th></tr></thead>
                    <tbody>{picked.h.broken.map((r) => (
                      <tr key={r.id}>
                        <td data-label="Customer"><Link to={`/customer/${encodeURIComponent(r.customer_no)}#follow-up`}>{r.name}</Link>
                          <div className="muted small">{r.customer_no}{r.invoices?.length ? ` · ${r.invoices.map((i) => i.doc_no).join(', ')}` : ''}</div>
                          {r.ended_how && <div className="muted small">{r.ended_how === 'revised' ? 'Changed to a new promise after its date' : r.ended_how === 'cancelled' ? 'Cancelled after its date' : 'Closed after its date'}</div>}</td>
                        <td data-label="Promised for">{dmy(r.promised_on)}</td>
                        <td data-label="Promised" className="num"><strong>{lkr(r.amount)}</strong>{r.method && <div className="muted small">{methodLabel(r.method)}</div>}</td>
                        <td data-label="Paid by the date" className="num">{Number(r.paid_by_date) > 0 ? lkr(r.paid_by_date) : <span className="muted">–</span>}</td>
                        <td data-label="Paid by today" className="num">{Number(r.paid_today) > 0 ? lkr(r.paid_today) : <span className="muted">–</span>}</td>
                        <td data-label="Still short" className="num"><strong className="fu-short">{lkr(r.short)}</strong></td>
                        <td data-label="Owner">{r.owner ?? <span className="muted">Unassigned</span>}</td>
                        <td data-label="Promise made">{dmy(r.at)}<div className="muted small">{r.by}</div></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// Promises to pay with their status, and how often each owner's promises were kept.
export default function FollowUpPromises() {
  const t = todayISO();
  const [period, setPeriod] = useSticky('period', '90');
  const [st, setSt] = useSticky('st', 'all');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const p = PERIODS.find((x) => x.key === period);
    const [from, to] = p.range(t);
    try { setData(await rpc('cc_ar_promises', { p_from: from, p_to: to })); setError(''); } catch (e) { setError(e.message); }
  }, [period, t]);
  useEffect(() => { setData(null); load(); }, [load]);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => st === 'all' || r.status === st), [data, st]);
  const count = (k) => (data?.rows ?? []).filter((r) => k === 'all' || r.status === k).length;
  return (
    <section className="wide follow-up">
      <div className="page-head"><div>
        <h1>Promises to pay</h1>
        <p className="lede">The weekly table judges every promise by its own date, or as of today: paid in full counts as kept.
          The status list further down still allows the grace days: there a promise is <strong>kept</strong> when the receipts reach the amount by the promised date plus the grace days,
          <strong> part kept</strong> when some of it came in, and <strong>broken</strong> when none did.</p>
      </div></div>
      <WeeklyPromises today={t} />
      <div className="chips" role="group" aria-label="Promised dates">
        {PERIODS.map((p) => <button key={p.key} type="button" className={period === p.key ? 'chip on' : 'chip'} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</button>)}
      </div>
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <>
          <div className="mi-card">
            <div className="mi-head"><div><h2>Hit rate, {dmy(data.from)} to {dmy(data.to)}</h2>
              <span className="muted small">Promises whose date and grace have passed, or that were kept early. Owner when the promise was made.</span></div></div>
            {data.hit.length === 0 ? <p className="muted fu-pad">No promise in this period has come due yet.</p> : (
              <div className="table-wrap flat">
                <table className="table">
                  <thead><tr><th>Owner</th><th className="num">Due</th><th className="num">Kept</th><th className="num">Part kept</th><th className="num">Broken</th>
                    <th className="num">By number</th><th className="num">Promised LKR</th><th className="num">Received LKR</th><th className="num">By value</th></tr></thead>
                  <tbody>{data.hit.map((h) => (
                    <tr key={h.owner_id ?? 'none'}>
                      <td>{h.owner}</td><td className="num">{h.due_n}</td><td className="num">{h.kept_n}</td><td className="num">{h.part_n}</td><td className="num">{h.broken_n}</td>
                      <td className="num"><strong>{h.rate_n}%</strong></td><td className="num">{lkr(h.due_amt)}</td><td className="num">{lkr(h.kept_amt)}</td>
                      <td className="num"><strong>{h.rate_amt ?? 0}%</strong></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
          <div className="chips" role="group" aria-label="Status">
            {STATUS_CHIPS.map((k) => <button key={k} type="button" className={st === k ? 'chip on' : 'chip'} aria-pressed={st === k} onClick={() => setSt(k)}>
              {k === 'all' ? 'All' : PROMISE[k].label} <span className="count">{count(k)}</span></button>)}
          </div>
          {rows.length === 0 ? <div className="empty"><p>No promise here.</p></div> : (
            <div className="table-wrap">
              <table className="table fu-table">
                <thead><tr><th>Customer</th><th className="num">Promised</th><th>Pay by</th><th>Status</th><th className="num">Received</th><th>Owner</th><th>Logged</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Customer"><Link to={`/customer/${encodeURIComponent(r.customer_no)}#follow-up`}>{r.name}</Link>
                      <div className="muted small">{r.customer_no}{r.invoices?.length ? ` · ${r.invoices.map((i) => i.doc_no).join(', ')}` : ''}</div></td>
                    <td data-label="Promised" className="num"><strong>{lkr(r.amount)}</strong>{r.method && <div className="muted small">{methodLabel(r.method)}</div>}</td>
                    <td data-label="Pay by">{dmy(r.promised_on)}</td>
                    <td data-label="Status"><span className={`pill ${PROMISE[r.status].tone}`}>{PROMISE[r.status].label}</span>
                      {r.cancel_reason && <div className="muted small">{r.cancel_reason}</div>}</td>
                    <td data-label="Received" className="num">{Number(r.received) > 0 ? lkr(r.received) : <span className="muted">–</span>}</td>
                    <td data-label="Owner">{r.owner ?? <span className="muted">Unassigned</span>}</td>
                    <td data-label="Logged">{dmy(r.at)}<div className="muted small">{r.by}</div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
