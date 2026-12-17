import { Link } from 'react-router-dom';
import { lkr } from '../lib/format';
import { dmy } from '../lib/followup';

const pc = (v) => `${(Number(v ?? 0) * 100).toFixed(1)}%`;
const n0 = (v) => Math.round(Number(v ?? 0)).toLocaleString('en-US');

// A row of horizontal bars, largest = full width.
function Bars({ items, label }) {
  const max = Math.max(...items.map((i) => i.amt), 0);
  return (
    <div className="rs-bars" role="img" aria-label={label}>
      {items.map((i) => (
        <div key={i.label} className="rs-bar">
          <span className="rs-bar-l">{i.label}</span>
          <span className="rs-bar-t"><i style={{ width: `${max ? (i.amt / max) * 100 : 0}%` }} /></span>
          <span className="rs-bar-v">{i.amt >= 0.005 ? `${n0(i.amt / 1000)}K` : '–'}</span>
        </div>
      ))}
    </div>
  );
}

// The AR review summary (the review Excel's Summary sheet, on the page): key metrics, ageing, follow-up status, top 10.
// S: reviewSummary(...) from lib/arSummary.js.
export default function ReviewSummary({ S, asAt, frozen }) {
  const M = S.metrics;
  const row = (label, v, b) => <tr className={b ? 'rv-strong' : ''}><th scope="row">{label}</th><td className="num">{v}</td></tr>;
  return (
    <div className="mi-card rs-card">
      <div className="mi-head"><div><h2>AR review summary</h2>
        <span className="muted small">As at {dmy(asAt)}{frozen ? ', as frozen when the review was completed' : ''}: every overdue invoice on the AR follow-up list, with the promises, notes and remarks recorded for it.
          The same figures as the Summary sheet of “Download completed review”.</span></div></div>
      <div className="rs-grid">
        <section>
          <h3>1. Key metrics</h3>
          <table className="table rv-table rs-table"><tbody>
            {row('Total overdue balance (LKR)', lkr(M.total), true)}
            {row('Number of overdue invoices', n0(M.invoices))}
            {row('Customers with overdue balances', n0(M.customers))}
            {row('Average overdue per customer (LKR)', lkr(M.avg))}
            {row('Weighted average days past due', n0(M.days))}
            {row('Overdue more than 90 days (LKR)', lkr(M.over90))}
            {row('% of balance overdue more than 90 days', pc(M.over90_pct))}
            {row('Broken promises (LKR)', lkr(M.broken))}
            {row('Total promised to pay (LKR)', lkr(M.promised), true)}
            {row('% of overdue balance with a payment promise', pc(M.promised_pct))}
            {row('Invoices with a payment promise', n0(M.promised_n))}
            {row(`– Promised this week (to ${dmy(S.keys['This Friday'])})`, lkr(M.p_week))}
            {row(`– Promised next week (to ${dmy(S.keys['Next week'])})`, lkr(M.p_next))}
            {row(`– Promised by month end (${dmy(S.keys['Month end'])})`, lkr(M.p_month))}
            {row('No payment promise yet (LKR)', lkr(M.none), true)}
            {row('Top 10 customers – share of total overdue', pc(M.top10_pct))}
          </tbody></table>
        </section>
        <section>
          <h3>2. Ageing profile (days past due)</h3>
          <table className="table rv-table rs-table">
            <thead><tr><th>Ageing bucket</th><th className="num">Overdue (LKR)</th><th className="num">% of total</th><th className="num">Invoices</th></tr></thead>
            <tbody>{S.ageing.map((a) => <tr key={a.label}><th scope="row">{a.label}</th><td className="num">{lkr(a.amt)}</td><td className="num">{pc(a.pct)}</td><td className="num">{a.n}</td></tr>)}
              <tr className="rv-strong"><th scope="row">Total</th><td className="num">{lkr(M.total)}</td><td className="num">{M.total ? '100.0%' : '–'}</td><td className="num">{M.invoices}</td></tr></tbody>
          </table>
          <Bars items={S.ageing} label="Overdue balance by ageing bucket" />
        </section>
        <section>
          <h3>3. Collection follow-up status</h3>
          <table className="table rv-table rs-table">
            <thead><tr><th>Status</th><th className="num">Overdue (LKR)</th><th className="num">% of total</th><th className="num">Invoices</th></tr></thead>
            <tbody>{S.status.map((s) => <tr key={s.key}><th scope="row">{s.label}<div className="muted small">{s.rule}</div></th><td className="num">{lkr(s.amt)}</td><td className="num">{pc(s.pct)}</td><td className="num">{s.n}</td></tr>)}
              <tr className="rv-strong"><th scope="row">Total</th><td className="num">{lkr(M.total)}</td><td className="num">{M.total ? '100.0%' : '–'}</td><td className="num">{M.invoices}</td></tr></tbody>
          </table>
          <Bars items={S.status} label="Overdue balance by follow-up status" />
          <p className="muted small">Each invoice counts once: promised by its promise date, otherwise by the words of its note.</p>
        </section>
        <section>
          <h3>4. Top 10 customers by overdue balance</h3>
          <table className="table rv-table rs-table">
            <thead><tr><th>Customer</th><th className="num">Invoices</th><th className="num">Overdue (LKR)</th><th className="num">%</th><th className="num">Over 90 days</th></tr></thead>
            <tbody>{S.top.map((c) => (
              <tr key={c.customer_no}><th scope="row"><Link to={`/customer/${encodeURIComponent(c.customer_no)}#follow-up`}>{c.name}</Link><div className="muted small">{c.customer_no}</div></th>
                <td className="num">{c.n}</td><td className="num">{lkr(c.amt)}</td><td className="num">{pc(c.pct)}</td><td className="num">{c.over90 >= 0.005 ? lkr(c.over90) : '–'}</td></tr>))}</tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
