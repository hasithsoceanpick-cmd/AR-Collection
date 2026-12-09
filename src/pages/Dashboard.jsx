import { useEffect, useState } from 'react';
import { rpc } from '../lib/supabase';
import { lkr, fmtDay } from '../lib/format';

// Finance Admins: the average collected per week over the last 13 full Monday–Sunday weeks,
// rolling forward every Monday, with this week so far against it.
const n = (x) => Number(x ?? 0);
const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : null);
const range = (a, b) => `${fmtDay(a)} – ${fmtDay(b)}`;

export default function Dashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { rpc('cc_dashboard').then(setD).catch((e) => setError(e.message)); }, []);

  if (error) return <section><h1>Dashboard</h1><p className="error">{error}</p></section>;
  if (!d) return <section><h1>Dashboard</h1><p className="muted">Loading…</p></section>;

  const avg = n(d.average);
  const t = d.totals ?? {};
  const now = d.this_week ?? {};
  const prog = pct(n(now.total), avg);
  const unidPct = pct(n(t.unidentified), n(t.total));
  const weeks = d.by_week ?? [];

  return (
    <section className="dash">
      <div className="page-head"><h1>Dashboard</h1></div>

      <div className="dash-tile">
        <p className="dash-label">Average collection per week</p>
        <p className="dash-figure"><span className="dash-cur">LKR</span> {lkr(avg)}</p>
        <p className="muted small">Last 13 full weeks, {range(d.from, d.to)}. Moves forward every Monday.</p>

        <div className="dash-week">
          <div className="dash-week-head">
            <span>This week so far <span className="muted small">({range(now.from, now.to)})</span></span>
            <strong className="num">LKR {lkr(now.total)}</strong>
          </div>
          <div className="dash-bar" role="img" aria-label={prog == null ? 'No average yet' : `${prog}% of the weekly average`}>
            <span style={{ width: `${Math.min(100, prog ?? 0)}%` }} />
          </div>
          <p className="muted small">{prog == null ? 'No average yet.' : `${prog}% of the weekly average`}
            {n(now.unidentified) > 0 ? `, of which LKR ${lkr(now.unidentified)} not identified yet` : ''}.</p>
        </div>

        <p className="dash-split small">
          Over the 13 weeks: LKR {lkr(t.total)} in all, of which LKR {lkr(t.unidentified)}{unidPct != null ? ` (${unidPct}%)` : ''} not identified yet
          and LKR {lkr(t.cash)} cash received from handovers.
        </p>
      </div>

      {(d.stale_banks ?? []).length > 0 && (
        <div className="notice warn-notice small">
          {d.stale_banks.map((b) => `${b.bank}'s statement in the app goes up to ${fmtDay(b.upto)}`).join('; ')}: those weeks read low until the rest is uploaded.
        </div>
      )}

      <p className="hint small dash-how">Collections are every bank credit on the statements in the app, identified or not, on the day it reached the bank,
        plus cash finance received from handovers. Credits tagged Internal transfer or Other are left out.</p>

      <button type="button" className="link small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Hide the 13 weeks' : 'Show the 13 weeks'}</button>
      {open && (
        <div className="table-wrap dash-weeks">
          <table className="table compact">
            <thead><tr><th>Week</th><th className="num">Collected</th><th className="num">Identified</th><th className="num">Not identified</th><th className="num">Cash</th></tr></thead>
            <tbody>{weeks.map((w) => (
              <tr key={w.from}><td>{range(w.from, w.to)}</td><td className="num"><strong>{lkr(w.total)}</strong></td>
                <td className="num">{lkr(w.identified)}</td><td className="num">{n(w.unidentified) ? lkr(w.unidentified) : '–'}</td><td className="num">{n(w.cash) ? lkr(w.cash) : '–'}</td></tr>
            ))}</tbody>
            <tfoot><tr><td>Average per week</td><td className="num">{lkr(avg)}</td><td className="num">{lkr(n(t.identified) / 13)}</td>
              <td className="num">{lkr(n(t.unidentified) / 13)}</td><td className="num">{lkr(n(t.cash) / 13)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
