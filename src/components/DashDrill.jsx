import { Link } from 'react-router-dom';
import { lkr, fmtDay, ref, personName } from '../lib/format';
import { STATUS } from '../lib/creditSummary';
import { GradePill } from './DashGrades';
import { DRIVER_PARTS } from './DashDrivers';

// "Where this comes from": the items behind a dashboard figure, with a total that is the figure clicked.
//  cust — the overdue customers (AR follow-up), sorted by the column clicked;
//  unid — the bank credits nobody has matched yet;
//  week — what was collected in a week (bank credits and cash finance received), all / identified / not identified;
//  credit — customers behind a Credit limits figure (for everyone but Finance Admins, who have the Credit limits page),
//           or behind a Customer grades figure (grades = the grades to show, for everyone; 087);
//  drv — cheques still with the drivers (for Management and Sales, whose Receipts list shows only their own).
// fin: receipts and Reports open for finance only; others see the reference as it is.
const n = (x) => Number(x ?? 0);

// The Net receivable tile's figures, worked out the same way the tile does.
export function arFigures(w, more) {
  const rows = (w?.rows ?? []).map((r, i) => {
    const overdue = n(r.overdue); const net = n(r.net); const onWay = n(r.on_way);
    return { no: r.customer_no ?? '', key: r.customer_no ?? `row-${i}`, name: String(r.name || r.customer_no || '—'), overdue, net, onWay, other: overdue - net - onWay };
  });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const overdue = sum('overdue'); const net = sum('net'); const onWay = sum('onWay');
  const other = Math.max(0, overdue - net - onWay);
  const u = more?.unidentified;
  const unid = n(u?.amount);
  const unidIn = Math.min(unid, net);
  return { rows, overdue, net, onWay, other, u, unid, unidIn, chase: net - unidIn, netRecv: Math.max(0, overdue - unid) };
}

const LINK_KIND = { transfer: 'Bank transfer', deposit: 'Cheque deposit', merchant: 'Card batch', payhere: 'PayHere payout', tag: 'Tagged', cash: 'Cash deposit' };
const COLS = [['overdue', 'Overdue'], ['onWay', 'Money on its way'], ['other', 'Credits and disputes'], ['net', 'To chase']];

export function drillTitle(d, f, short) {
  if (d.kind === 'cust') {
    return { netrecv: `Net receivable LKR ${short(f.netRecv)}`, chase: `Still to chase LKR ${short(f.chase)}`, overdue: `Overdue LKR ${short(f.overdue)}`,
      other: `Credits and disputes LKR ${short(f.other)}` }[d.mode];
  }
  if (d.kind === 'unid') return `Received, not identified LKR ${short(f.unid)}`;
  return d.title;
}

export default function DashDrill({ drill, f, items, error, onClose, onDrill, short, credit, drivers, fin = true }) {
  if (!drill) return null;
  const head = (
    <div className="db-drill-head">
      <h2>Where it comes from: {drillTitle(drill, f, short)}</h2>
      <button type="button" className="btn small" onClick={onClose}>Hide</button>
    </div>
  );
  if (drill.kind === 'cust') {
    const key = drill.key;
    // every customer on the tile, so the total is the figure; credits and disputes: the customers that have some
    const list = f.rows.filter((r) => (drill.mode === 'other' ? Math.abs(r.other) > 0.005 : true))
      .sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
    const tot = (k) => list.reduce((a, r) => a + r[k], 0);
    return (
      <div className="dash-tile db-drill" id="db-drill">
        {head}
        <div className="table-wrap flat">
          <table className="table db-drill-t">
            <thead><tr><th>Customer ({list.length})</th>{COLS.map(([k, l]) => <th key={k} className={`num${k === key ? ' on' : ''}`}>{l}{k === key ? ' ▼' : ''}</th>)}</tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.key}>
                <td>{r.no ? <Link to={`/customer/${encodeURIComponent(r.no)}`}>{r.name}</Link> : r.name}<div className="muted small">{r.no}</div></td>
                {COLS.map(([k]) => <td key={k} className={`num${k === key ? ' on' : ''}`}>{Math.abs(r[k]) > 0.005 ? lkr(r[k]) : '–'}</td>)}
              </tr>
            ))}</tbody>
            <tfoot><tr><td>Total</td>{COLS.map(([k]) => <td key={k} className={`num${k === key ? ' on' : ''}`}>{lkr(tot(k))}</td>)}</tr></tfoot>
          </table>
        </div>
        {drill.mode === 'netrecv' && (
          <p className="db-drill-sum">Overdue LKR {lkr(f.overdue)} − received, not identified LKR {lkr(f.unid)} = <strong>net receivable LKR {lkr(f.netRecv)}</strong>.
            {' '}<button type="button" className="link" onClick={() => onDrill({ kind: 'unid' })}>See the bank credits not identified</button></p>
        )}
        {drill.mode === 'chase' && (
          <p className="db-drill-sum">To chase LKR {lkr(f.net)} − received, not identified LKR {lkr(f.unidIn)} (bank credits not matched to a customer yet) = <strong>still to chase LKR {lkr(f.chase)}</strong>.
            {' '}<button type="button" className="link" onClick={() => onDrill({ kind: 'unid' })}>See the bank credits not identified</button></p>
        )}
        {drill.mode === 'other' && <p className="db-drill-sum">Unapplied credits (credit notes, payments not applied in BC) and disputed overdue invoices of these customers: overdue less money on its way less to chase.</p>}
        <p className="muted small">The overdue customers on AR follow-up; click a customer for their invoices. <Link to="/followup">Open AR follow-up</Link></p>
      </div>
    );
  }
  if (drill.kind === 'credit') return <CreditList drill={drill} all={credit ?? []} head={head} />;
  if (drill.kind === 'drv') return <DriverList drill={drill} rows={drivers ?? []} head={head} fin={fin} />;
  if (error) return <div className="dash-tile db-drill" id="db-drill">{head}<p className="error">{error}</p></div>;
  if (!items) return <div className="dash-tile db-drill" id="db-drill">{head}<p className="muted small">Loading…</p></div>;
  const shown = drill.kind === 'week' && drill.k !== 'all'
    ? items.filter((x) => (drill.k === 'unidentified' ? x.k === 'unidentified' : x.k !== 'unidentified')) : items;
  const total = shown.reduce((a, x) => a + n(x.amount), 0);
  return (
    <div className="dash-tile db-drill" id="db-drill">
      {head}
      {shown.length === 0 ? <p className="muted">Nothing here.</p> : (
        <div className="table-wrap flat">
          <table className="table db-drill-t">
            <thead><tr><th>Date</th><th>Bank</th><th className="num">Amount</th>{drill.kind === 'week' && <th>What it is</th>}<th>Narration</th></tr></thead>
            <tbody>{shown.map((x) => (
              <tr key={`${x.src}-${x.id}`}>
                <td>{fmtDay(x.date)}</td>
                <td>{x.bank ?? '—'}</td>
                <td className="num strong">{lkr(x.amount)}</td>
                {drill.kind === 'week' && (
                  <td>{x.k === 'unidentified' ? <span className="db-unid-t">Not identified yet</span>
                    : x.collection_id ? <>{fin ? <Link to={`/c/${x.collection_id}`}>{x.ref ?? `#${x.collection_id}`}</Link> : x.ref ?? `#${x.collection_id}`}{x.customer ? ` · ${x.customer}` : ''}</>
                      : <>{LINK_KIND[x.link_kind] ?? (x.k === 'cash' ? 'Cash received' : 'Identified')}{x.tag_note ? ` · ${x.tag_note}` : ''}</>}</td>
                )}
                <td className="small">{[x.narration, x.reference, x.cheque_no && `Chq ${x.cheque_no}`].filter(Boolean).join(' · ') || (x.k === 'cash' ? 'Cash from a handover' : '—')}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td colSpan="2">Total ({shown.length})</td><td className="num">{lkr(total)}</td>{drill.kind === 'week' && <td />}<td /></tr></tfoot>
          </table>
        </div>
      )}
      {drill.kind === 'unid'
        ? <p className="muted small">Bank credits on the statements in the app that nobody has matched to a customer yet. Once matched they move to money on its way.{fin && <> <Link to="/reports">Open Reports to identify them</Link></>}</p>
        : <p className="muted small">Every bank credit on the statements in the app, identified or not, on the day it reached the bank, plus cash finance received from handovers. Credits tagged Internal transfer or Other are left out.</p>}
    </div>
  );
}

// The customers behind a Credit limits or Customer grades figure: g = category ('over' = both exceeded ones, '' = all who owe),
// grades = only these payment grades (none = all), s = sort.
const CREDIT_SORT = { owed: (x) => x.owed, lim: (x) => x.lim, over: (x) => x.owed - x.lim, room: (x) => x.lim - x.owed, overdue: (x) => x.overdue };
function CreditList({ drill, all, head }) {
  const g = drill.g ?? '';
  const key = CREDIT_SORT[drill.s] ? drill.s : g === 'over' ? 'over' : 'owed';
  const grades = drill.grades ?? [];
  const list = all.filter((x) => (g === 'over' ? x.status === 'nocredit' || x.status === 'exceeded' : g ? x.status === g : true))
    .filter((x) => !grades.length || grades.includes(x.r.grade ?? 'New'))
    .sort((a, b) => CREDIT_SORT[key](b) - CREDIT_SORT[key](a) || String(a.r.name ?? '').localeCompare(String(b.r.name ?? '')));
  const tot = (k) => list.reduce((a, x) => a + n(x[k]), 0);
  const diff = tot('owed') - tot('lim');
  const label = Object.fromEntries(STATUS);
  const on = (k) => (k === key || (k === 'over' && key === 'room') ? ' on' : '');
  return (
    <div className="dash-tile db-drill" id="db-drill">
      {head}
      {list.length === 0 ? <p className="muted">No customers here.</p> : (
        <div className="table-wrap flat">
          <table className="table db-drill-t">
            <thead><tr><th>Customer ({list.length})</th><th>Category</th><th>Grade</th><th className={`num${on('owed')}`}>Owed</th><th className={`num${on('lim')}`}>Credit limit</th>
              <th className={`num${on('over')}`}>Over / room left</th><th className={`num${on('overdue')}`}>Overdue</th></tr></thead>
            <tbody>{list.map((x) => {
              const over = x.owed - x.lim;
              return (
                <tr key={x.r.customer_no}>
                  <td><Link to={`/customer/${encodeURIComponent(x.r.customer_no)}`}>{x.r.name ?? x.r.customer_no}</Link><div className="muted small">{x.r.customer_no}</div></td>
                  <td><span className={`cs-pill cs-${x.status}`}>{label[x.status]}</span></td>
                  <td><GradePill g={x.r.grade ?? 'New'} /></td>
                  <td className={`num${on('owed')}`}>{lkr(x.owed)}</td>
                  <td className={`num${on('lim')}`}>{lkr(x.lim)}<div className="muted small">{x.from}</div></td>
                  <td className={`num${on('over')} ${over > 0.005 ? 'dbc-bad' : 'dbc-ok'}`}>{over > 0.005 ? `${lkr(over)} over` : `${lkr(-over)} left`}</td>
                  <td className={`num${on('overdue')}`}>{x.overdue > 0.005 ? lkr(x.overdue) : '–'}</td>
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td colSpan="3">Total</td><td className={`num${on('owed')}`}>{lkr(tot('owed'))}</td><td className={`num${on('lim')}`}>{lkr(tot('lim'))}</td>
              <td className={`num${on('over')}`}>{diff > 0.005 ? `${lkr(diff)} over` : `${lkr(-diff)} left`}</td><td className={`num${on('overdue')}`}>{lkr(tot('overdue'))}</td></tr></tfoot>
          </table>
        </div>
      )}
      <p className="muted small">Customers who owe, against their credit limit: the limit approved in the app, otherwise the recommended one. Click a customer for their invoices.</p>
    </div>
  );
}

// The cheques still with the drivers, for the figure clicked (statuses), oldest first.
function DriverList({ drill, rows, head, fin }) {
  const part = Object.fromEntries(DRIVER_PARTS.map(([st, l]) => [st, l]));
  const list = rows.filter((c) => (drill.statuses ?? []).includes(c.status))
    .sort((a, b) => String(a.collection_date ?? a.created_at ?? '').localeCompare(String(b.collection_date ?? b.created_at ?? '')) || n(a.id) - n(b.id));
  const amt = (c) => n(c.collected_amount ?? c.expected_amount);
  const total = list.reduce((a, c) => a + amt(c), 0);
  return (
    <div className="dash-tile db-drill" id="db-drill">
      {head}
      {list.length === 0 ? <p className="muted">Nothing here.</p> : (
        <div className="table-wrap flat">
          <table className="table db-drill-t">
            <thead><tr><th>Receipt</th><th>Customer</th><th>Driver</th><th>Where it is</th><th>Collection date</th><th className="num">Amount</th></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.id}>
                <td>{fin ? <Link to={`/c/${c.id}`}>{ref(c.id)}</Link> : ref(c.id)}</td>
                <td>{c.customer_no ? <Link to={`/customer/${encodeURIComponent(c.customer_no)}`}>{c.customer_name ?? c.customer_no}</Link> : c.customer_name ?? '—'}</td>
                <td>{c.driver_id ? personName(c.driver) : 'No driver'}</td>
                <td>{part[c.status] ?? c.status}</td>
                <td>{fmtDay(c.collection_date ?? c.created_at)}</td>
                <td className="num strong">{lkr(amt(c))}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td colSpan="5">Total ({list.length})</td><td className="num">{lkr(total)}</td></tr></tfoot>
          </table>
        </div>
      )}
      <p className="muted small">Cheque collections still with the drivers: to collect, collected and not handed in yet, or received by finance for the driver to bank.</p>
    </div>
  );
}
