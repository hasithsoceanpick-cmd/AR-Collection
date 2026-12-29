import { lkr, fmtDay } from '../lib/format';
import { gradeMeans, gradeTotals } from '../lib/creditSummary';

// The dashboard's Customer grades tile (087): the customers who owe (the same ones as the Credit limits tile and
// Credit limits → By grade), by payment grade: how many, % of them, what they owe and how many are over their limit.
// Every figure opens its customers in the list on the dashboard (onOpen), for every role, so the list adds up to it.
const n = (x) => Number(x ?? 0);
const short = (x) => {
  const v = n(x); const a = Math.abs(v);
  if (a >= 999950) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1000) return `${Math.round(v / 1000)}K`;
  return a >= 0.5 ? String(Math.round(v)) : '0';
};
const pctOf = (x, t) => (t > 0 ? Math.round((100 * x) / t) : 0);

// what each grade means, short enough for one line beside the grade (the full wording is in the row's tooltip)
const shortMeans = (g, c) => (g === 'A' || g === 'B' || g === 'C' ? `Up to ${c[`${g.toLowerCase()}_late`]} days late` : g === 'D' ? `Over ${c.c_late} days late` : 'No payments yet');

export function GradePill({ g }) {
  return <span className={`cl-grade g-${String(g).toLowerCase()}`} title={g === 'New' ? 'No payment record yet' : `Grade ${g}`}>{g}</span>;
}

export default function DashGrades({ data, all, error, onOpen }) {
  if (error) {
    return (
      <div className="dash-tile db-grades">
        <p className="dash-label">Customer grades</p>
        <p className="muted small">{error}</p>
      </div>
    );
  }
  if (!data || !all) return <div className="dash-tile db-grades"><p className="muted small">Loading the customer grades…</p></div>;
  const cfg = data.settings ?? {};
  const rows = gradeTotals(all);
  const total = all.length;
  const by = Object.fromEntries(rows.map((x) => [x.g, x]));
  const ab = n(by.A?.n) + n(by.B?.n);
  const owedSum = rows.reduce((a, x) => a + x.owed, 0);
  const overSum = rows.reduce((a, x) => a + x.overN, 0);
  // open the customers of some grades (all of them when none), only those over their limit with over, sorted by s
  const open = (grades, { over = false, s = '', what = '' } = {}) => onOpen({
    kind: 'credit', grades, g: over ? 'over' : '', s,
    title: `Customer grades: ${grades.length ? grades.join(' and ') : 'all customers who owe'}${over ? ', over their limit' : ''}${what ? `, by ${what}` : ''}`,
  });
  const Go = ({ grades, over, s, what, className = 'dbc-amt', title, children }) => (
    <button type="button" className={`${className} db-fig-btn`} title={title}
      onClick={(e) => { e.stopPropagation(); open(grades, { over, s, what }); }}>{children}</button>
  );
  return (
    <div className="dash-tile db-grades">
      <div className="db-hero-head">
        <div>
          <p className="dash-label" title="Payment grade from the average days to pay against the customer's terms, over the last 12 months">Customer grades <span className="muted small">(customers who owe, {fmtDay(data.as_at)})</span></p>
          <Go grades={['A', 'B']} className="dbc-amt dbc-big" title={`See the ${ab} grade A and B customers`}>
            {ab} <small>of {total}</small> <span>grade A or B: up to {cfg.b_late} days late</span></Go>
        </div>
        <Go grades={['D']} className="dbc-amt db-pct low" title="See the grade D customers">
          <strong>{n(by.D?.n)}</strong>
          <span>grade D: over {cfg.c_late} days late</span>
        </Go>
      </div>
      <table className="dbg-table">
        <thead><tr><th>Grade</th><th className="num">Customers</th><th className="num">% of customers</th><th className="num">Owed</th><th className="num"><span className="dbc-long">Over their limit</span><span className="dbc-short">Over limit</span></th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.g} className={`dbg-${x.g.toLowerCase()}`} onClick={() => open([x.g])}
              title={`Grade ${x.g}: ${gradeMeans(x.g, cfg)}\n${x.n} customer${x.n === 1 ? '' : 's'}, owing LKR ${lkr(x.owed)}\n${x.overN} over their limit`}>
              <td><div className="dbg-g"><Go grades={[x.g]} className="dbg-cat" title={`See the grade ${x.g} customers`}><GradePill g={x.g} /></Go>
                <span className="dbg-means">{shortMeans(x.g, cfg)}</span></div></td>
              <td className="num"><Go grades={[x.g]} title={`${x.n} customer${x.n === 1 ? '' : 's'}`}>{x.n}</Go></td>
              <td className="num">{pctOf(x.n, total)}%</td>
              <td className="num strong"><Go grades={[x.g]} s="owed" what="owed" title={`LKR ${lkr(x.owed)}`}>{short(x.owed)}</Go></td>
              <td className={`num ${x.overN > 0 ? 'dbc-bad' : ''}`}>
                <Go grades={[x.g]} over s="over" what="over the limit" title={x.overN ? `${x.overN} over their limit, by LKR ${lkr(x.overBy)}` : 'None over their limit'}>{x.overN}</Go></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>Total</td>
          <td className="num"><Go grades={[]} title={`${total} customers`}>{total}</Go></td>
          <td className="num">{total ? '100%' : '–'}</td>
          <td className="num"><Go grades={[]} s="owed" what="owed" title={`LKR ${lkr(owedSum)}`}>{short(owedSum)}</Go></td>
          <td className="num"><Go grades={[]} over s="over" what="over the limit" title={`${overSum} over their limit`}>{overSum}</Go></td></tr></tfoot>
      </table>
      <p className="muted small">Grade = how late they pay against their terms, on average over the last 12 months. A also needs {cfg.min_months_a}+ months
        of purchases (less history = B at best); New = no paid invoices yet. Set in Credit limits. Click any figure to see the customers.</p>
    </div>
  );
}

