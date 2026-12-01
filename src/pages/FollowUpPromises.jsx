import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useSticky } from '../lib/sticky';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr, todayISO } from '../lib/format';
import { PROMISE, methodLabel, dmy, addDays } from '../lib/followup';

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
const DUE = ['kept', 'part_kept', 'broken'];
const OPEN = ['open', 'due_today', 'grace'];
// The hit rate of a set of promises: kept ÷ due by number; received ÷ promised by value (part kept counts what came in).
function hitOf(list) {
  const due = list.filter((r) => DUE.includes(r.status));
  const kept = due.filter((r) => r.status === 'kept');
  const promised = due.reduce((a, r) => a + Number(r.amount), 0);
  const received = due.reduce((a, r) => a + (r.status === 'kept' ? Number(r.amount) : r.status === 'part_kept' ? Math.min(Number(r.received), Number(r.amount)) : 0), 0);
  return {
    n: list.filter((r) => r.status !== 'cancelled').length, due: due.length, kept: kept.length,
    part: due.filter((r) => r.status === 'part_kept').length, broken: due.filter((r) => r.status === 'broken').length,
    open: list.filter((r) => OPEN.includes(r.status)).length, promised, received,
    rateN: due.length ? Math.round((1000 * kept.length) / due.length) / 10 : null,
    rateV: promised > 0 ? Math.round((1000 * received) / promised) / 10 : null,
  };
}
const Rate = ({ v }) => (v == null ? <span className="muted">–</span> : (
  <span className="fu-rate"><strong>{v}%</strong><span className="fu-rate-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, v)}%` }} /></span></span>
));

// The month's promises week by week (by the date promised), with the hit rate of each week and of the month.
function WeeklyHitRate({ today }) {
  const months = useMemo(() => {
    const out = [];
    const y = +today.slice(0, 4); const m = +today.slice(5, 7);
    for (let k = 1; k >= -11; k -= 1) {
      const d = new Date(Date.UTC(y, m - 1 + k, 1));
      out.push(d.toISOString().slice(0, 7));
    }
    return out;
  }, [today]);
  const [ym, setYm] = useState(today.slice(0, 7));
  const [owner, setOwner] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setData(null); setError('');
    rpc('cc_ar_promises', { p_from: `${ym}-01`, p_to: `${ym}-${String(monthEnd(ym)).padStart(2, '0')}` })
      .then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [ym]);
  const owners = useMemo(() => {
    const m = new Map();
    for (const r of data?.rows ?? []) m.set(r.owner_id ?? 'none', r.owner ?? 'Unassigned');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);
  const rows = (data?.rows ?? []).filter((r) => !owner || (r.owner_id ?? 'none') === owner);
  const weeks = weeksOf(ym).map((w) => ({ ...w, h: hitOf(rows.filter((r) => { const d = +r.promised_on.slice(8, 10); return r.promised_on.slice(0, 7) === ym && d >= w.from && d <= w.to; })) }));
  const month = hitOf(rows.filter((r) => r.promised_on.slice(0, 7) === ym));
  const mon = MON[+ym.slice(5, 7) - 1];
  const started = (w) => `${ym}-${String(w.from).padStart(2, '0')}` <= today;
  const line = (label, sub, h, cls, future) => (
    <tr className={cls}>
      <th scope="row">{label}{sub && <div className="muted small">{sub}</div>}</th>
      <td className="num">{h.n}</td><td className="num">{h.due}</td><td className="num">{h.kept}</td><td className="num">{h.part}</td><td className="num">{h.broken}</td>
      <td className="num">{h.open || ''}</td>
      <td className="num">{h.due ? <Rate v={h.rateN} /> : <span className="muted small">{future ? 'not started' : h.open ? 'not due yet' : '–'}</span>}</td>
      <td className="num">{h.due ? lkr(h.promised) : ''}</td><td className="num">{h.due ? lkr(h.received) : ''}</td>
      <td className="num">{h.due ? <Rate v={h.rateV} /> : ''}</td>
    </tr>
  );
  return (
    <div className="mi-card fu-weekly">
      <div className="mi-head fu-weekly-head">
        <div><h2>Hit rate by week</h2>
          <span className="muted small">Promises by the date promised: week 1 is the 1st to the 7th, week 5 the 29th to the month end. Due = kept, part kept or broken.</span></div>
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
      {error && <p className="error fu-pad">{error}</p>}
      {!data && !error && <p className="muted fu-pad">Loading…</p>}
      {data && (
        <div className="table-wrap flat">
          <table className="table fu-weektable">
            <thead><tr><th scope="col">Week</th><th scope="col" className="num">Promises</th><th scope="col" className="num">Due</th><th scope="col" className="num">Kept</th>
              <th scope="col" className="num">Part kept</th><th scope="col" className="num">Broken</th><th scope="col" className="num">Still open</th>
              <th scope="col" className="num">Hit rate by number</th><th scope="col" className="num">Promised LKR</th><th scope="col" className="num">Received LKR</th>
              <th scope="col" className="num">Hit rate by value</th></tr></thead>
            <tbody>{weeks.map((w) => <Fragment key={w.n}>{line(`Week ${w.n}`, `${w.from} to ${w.to} ${mon}`, w.h, '', !started(w))}</Fragment>)}</tbody>
            <tfoot>{line(`${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`, 'the whole month', month, 'fu-weektotal', `${ym}-01` > today)}</tfoot>
          </table>
        </div>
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
        <p className="lede">A promise is <strong>kept</strong> when the receipts the app records from the customer reach the amount by the promised date plus the grace days,
          or when its invoices close in the ledger. Less than that is <strong>part kept</strong>; nothing is <strong>broken</strong>.</p>
      </div></div>
      <WeeklyHitRate today={t} />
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
