import { Link, useNavigate } from 'react-router-dom';
import { lkr, fmtDay } from '../lib/format';
import { groups as groupsOf } from '../lib/creditSummary';

// The dashboard's Credit limits tile: the Credit summary groups (worst first) as one line each: customers, owed, limit,
// over by / room left, overdue. A line opens Credit limits → Credit summary filtered to that group; with onOpen (everyone but
// Finance Admins, who alone have the Credit limits page, 086) the same customers open in a list on the dashboard.
const n = (x) => Number(x ?? 0);
const short = (x) => {
  const v = n(x); const a = Math.abs(v);
  if (a >= 999950) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1000) return `${Math.round(v / 1000)}K`;
  return a >= 0.5 ? String(Math.round(v)) : '0';
};

export function creditTotals(all) {
  const g = groupsOf(all);
  const over = g.filter((x) => x.k === 'nocredit' || x.k === 'exceeded');
  return { g, overN: over.reduce((a, x) => a + x.n, 0), overBy: over.reduce((a, x) => a + x.over, 0), total: all.length };
}

export default function DashCredit({ data, all, error, onOpen }) {
  const navigate = useNavigate();
  if (error) {
    return (
      <div className="dash-tile db-credit">
        <p className="dash-label">Credit limits</p>
        <p className="muted small">{error}</p>
      </div>
    );
  }
  if (!data || !all) return <div className="dash-tile db-credit"><p className="muted small">Loading the credit limits…</p></div>;
  const { g, overN, overBy, total } = creditTotals(all);
  const sum = (k) => g.reduce((t, x) => t + x[k], 0);
  const warn = Math.round(n(data.settings?.warn_pct ?? 0.8) * 100);
  // every amount opens the customers it is made of: the Credit summary, filtered to the line's category (none for
  // the Total line) and sorted by that amount, biggest first, so the list's total is the figure clicked
  const sumTo = (k, sort) => `/credit-limits?v=summary${k ? `&g=${k}` : ''}${sort ? `&s=${sort}` : ''}`;
  // a link's query as the list to open: g = category ('over' = the two exceeded ones, none = every customer), s = sort
  const open = (to, label) => {
    const q = new URLSearchParams(to.split('?')[1] ?? '');
    const g = q.get('v') === 'over' ? 'over' : q.get('g') ?? '';
    onOpen({ kind: 'credit', g, s: q.get('s') ?? '', title: label });
  };
  const Go = ({ to, className, title, label, children }) => (onOpen
    ? <button type="button" className={`${className} db-fig-btn`} title={title} onClick={(e) => { e.stopPropagation(); open(to, label); }}>{children}</button>
    : <Link to={to} className={className} title={title} onClick={(e) => e.stopPropagation()}>{children}</Link>);
  const lab = (k) => (k ? g.find((x) => x.k === k)?.label : 'All customers who owe');
  const Amt = ({ to, title, children }) => {
    const q = new URLSearchParams(to.split('?')[1] ?? '');
    const what = { owed: 'owed', lim: 'credit limits', over: 'over the limit', room: 'room left', overdue: 'overdue' }[q.get('s')];
    return <Go to={to} className="dbc-amt" title={title} label={`Credit limits: ${lab(q.get('g'))}${what ? `, by ${what}` : ''}`}>{children}</Go>;
  };
  return (
    <div className="dash-tile db-credit">
      <div className="db-hero-head">
        <div>
          <p className="dash-label" title="Credit limit = the limit approved in the app, otherwise the recommended one">Credit limits <span className="muted small">(customers who owe, against their credit limit, {fmtDay(data.as_at)})</span></p>
          <Go to="/credit-limits?v=over" className="dbc-amt dbc-big" title={`LKR ${lkr(overBy)}: see the customers over their limit`} label={`Owed above the credit limits LKR ${short(overBy)}`}><span className="dash-cur">LKR</span> {short(overBy)} <span>owed above the credit limits</span></Go>
        </div>
        <Go to="/credit-limits?v=over" className="dbc-amt db-pct low" title="See the customers over their limit" label={`Customers over their limit: ${overN} of ${total}`}>
          <strong>{overN} <small>of {total}</small></strong>
          <span>customers over their limit</span>
        </Go>
      </div>
      <table className="dbc-table">
        <thead><tr><th>Category</th><th className="num">Customers</th><th className="num">Owed</th><th className="num">Credit limit</th><th className="num"><span className="dbc-long">Over / room left</span><span className="dbc-short">Over / left</span></th><th className="num">Overdue</th></tr></thead>
        <tbody>
          {g.map((x) => {
            const over = x.k === 'nocredit' || x.k === 'exceeded';
            const to = `/credit-limits?v=summary&g=${x.k}`;
            return (
              <tr key={x.k} className={`dbc-${x.k}`} onClick={() => (onOpen ? open(to, `Credit limits: ${x.label}`) : navigate(to))}
                title={`${x.label}: ${x.n} customer${x.n === 1 ? '' : 's'}\nOwed LKR ${lkr(x.owed)}\nCredit limits LKR ${lkr(x.lim)}\nOverdue LKR ${lkr(x.overdue)}${x.k === 'about' ? `\n(owing ${warn}% of the limit or more)` : ''}`}>
                <td><Go to={to} className="dbc-cat" label={`Credit limits: ${x.label}`}><span className={`cs-pill cs-${x.k}`}><span className="dbc-long">{x.label}</span><span className="dbc-short">{x.k === 'nocredit' ? 'No credit allowed' : x.label}</span></span></Go>
                  <span className="dbc-sub">{x.n} customer{x.n === 1 ? '' : 's'}</span></td>
                <td className="num"><Amt to={to} title={`${x.n} customer${x.n === 1 ? '' : 's'}`}>{x.n}</Amt></td>
                <td className="num strong"><Amt to={sumTo(x.k, 'owed')} title={`LKR ${lkr(x.owed)}`}>{short(x.owed)}</Amt></td>
                <td className="num"><Amt to={sumTo(x.k, 'lim')} title={`LKR ${lkr(x.lim)}`}>{short(x.lim)}</Amt></td>
                <td className={`num ${over ? 'dbc-bad' : 'dbc-ok'}`}><Amt to={sumTo(x.k, over ? 'over' : 'room')} title={`LKR ${lkr(Math.abs(x.owed - x.lim))}`}>{over ? `${short(x.owed - x.lim)} over` : `${short(x.lim - x.owed)} left`}</Amt></td>
                <td className="num"><Amt to={sumTo(x.k, 'overdue')} title={`LKR ${lkr(x.overdue)}`}>{short(x.overdue)}</Amt></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><td data-n={`${total} customers`}>Total</td>
          <td className="num"><Amt to={sumTo('', '')} title={`${total} customers`}>{total}</Amt></td>
          <td className="num"><Amt to={sumTo('', 'owed')} title={`LKR ${lkr(sum('owed'))}`}>{short(sum('owed'))}</Amt></td>
          <td className="num"><Amt to={sumTo('', 'lim')} title={`LKR ${lkr(sum('lim'))}`}>{short(sum('lim'))}</Amt></td><td />
          <td className="num"><Amt to={sumTo('', 'overdue')} title={`LKR ${lkr(sum('overdue'))}`}>{short(sum('overdue'))}</Amt></td></tr></tfoot>
      </table>
      <div className="dbc-foot">
        <span className="muted small">Click any figure to see the customers it is made of. Limit = approved in the app, otherwise recommended.</span>
        {!onOpen && <Link to="/credit-limits?v=summary" className="small">Open the credit summary</Link>}
      </div>
    </div>
  );
}
