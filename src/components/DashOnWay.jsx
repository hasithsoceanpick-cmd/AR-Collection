import { Link } from 'react-router-dom';
import { lkr, ref, fmtDay } from '../lib/format';
import { STATUS, KIND_LABEL } from '../lib/workflow';

// The receipts behind the dashboard's "Money on its way": recorded in the app, not in the BC customer ledger upload yet.
export const STAGES = [
  ['not_exported', 'In the app, not exported to BC yet', 'Recorded in the app; the bank line isn\'t matched or exported to Business Central yet.'],
  ['not_in_ledger', 'Exported to BC, not in the BC ledger upload yet', 'On a BC document already; not posted in BC yet, or posted after the latest customer ledger upload.'],
  ['payhere', 'PayHere payments, not in BC yet', 'Web payments whose PayHere payout isn\'t posted in BC yet.'],
];
const n = (x) => Number(x ?? 0);
export const itemRef = (w) => (w.src === 'payhere' ? `PayHere #${w.id}` : ref(w.id));
export const itemStatus = (w) => (w.src === 'payhere' ? (w.status || 'PayHere') : STATUS[w.status]?.label ?? w.status);

// items for the customers the tile counts (AR follow-up's overdue list), grouped by stage
export function onWayGroups(items, customers) {
  const keep = customers ? (items ?? []).filter((w) => customers.has(w.customer_no)) : (items ?? []);
  return STAGES.map(([key, label, note]) => {
    const list = keep.filter((w) => w.stage === key);
    return { key, label, note, list, amount: list.reduce((a, w) => a + n(w.amount), 0) };
  }).filter((g) => g.list.length);
}

// fin: receipts open for finance; for Management and Sales the reference is shown as it is
export default function DashOnWay({ items, error, customers, tileTotal, fin = true }) {
  if (error) return <p className="error small">Couldn&apos;t load the breakdown: {error}</p>;
  if (!items) return <p className="muted small">Loading the breakdown…</p>;
  const groups = onWayGroups(items, customers);
  const total = groups.reduce((a, g) => a + g.amount, 0);
  const count = groups.reduce((a, g) => a + g.list.length, 0);
  return (
    <div className="db-onway">
      <h3>Money on its way: {count} item{count === 1 ? '' : 's'}, LKR {lkr(total)}</h3>
      {tileTotal != null && Math.abs(total - tileTotal) >= 0.005 && (
        <p className="warn-text small">The tile shows LKR {lkr(tileTotal)}; the list adds up to LKR {lkr(total)}. Reload the page if a receipt changed just now.</p>
      )}
      {groups.length === 0 ? <p className="muted">Nothing on its way.</p> : groups.map((g) => (
        <section key={g.key} className="db-onway-group">
          <h4>{g.label} <span className="muted small">· {g.list.length} · LKR {lkr(g.amount)}</span></h4>
          <p className="muted small">{g.note}</p>
          <div className="table-wrap">
            <table className="db-onway-table">
              <thead><tr><th scope="col">Ref</th><th scope="col">Date</th><th scope="col">Customer</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">BC document</th><th scope="col" className="num">LKR</th></tr></thead>
              <tbody>{g.list.map((w) => (
                <tr key={`${w.src}-${w.id}-${w.customer_no}`}>
                  <td>{w.src === 'payhere' ? <Link to="/payhere">{itemRef(w)}</Link> : fin ? <Link to={`/c/${w.id}`}>{itemRef(w)}</Link> : itemRef(w)}</td>
                  <td>{w.at ? fmtDay(String(w.at).slice(0, 10)) : ''}</td>
                  <td><Link to={`/customer/${encodeURIComponent(w.customer_no)}`}>{w.customer_name}</Link> <span className="muted small">{w.customer_no}</span></td>
                  <td>{w.src === 'payhere' ? 'PayHere' : KIND_LABEL[w.kind] ?? w.kind}</td>
                  <td>{itemStatus(w)}{w.driver ? <span className="muted small"> · {w.driver}</span> : null}</td>
                  <td>{(w.docs ?? []).join(', ') || <span className="muted">–</span>}</td>
                  <td className="num">{lkr(w.amount)}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><th colSpan={6} scope="row">Subtotal</th><td className="num"><strong>{lkr(g.amount)}</strong></td></tr></tfoot>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
