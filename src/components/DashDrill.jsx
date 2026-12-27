import { Link } from 'react-router-dom';
import { lkr, fmtDay } from '../lib/format';

// "Where this comes from": the items behind a dashboard figure, with a total that is the figure clicked.
//  cust — the overdue customers (AR follow-up), sorted by the column clicked;
//  unid — the bank credits nobody has matched yet;
//  week — what was collected in a week (bank credits and cash finance received), all / identified / not identified.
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

export default function DashDrill({ drill, f, items, error, onClose, onDrill, short }) {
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
                    : x.collection_id ? <><Link to={`/c/${x.collection_id}`}>{x.ref ?? `#${x.collection_id}`}</Link>{x.customer ? ` · ${x.customer}` : ''}</>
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
        ? <p className="muted small">Bank credits on the statements in the app that nobody has matched to a customer yet. Once matched they move to money on its way. <Link to="/reports">Open Reports to identify them</Link></p>
        : <p className="muted small">Every bank credit on the statements in the app, identified or not, on the day it reached the bank, plus cash finance received from handovers. Credits tagged Internal transfer or Other are left out.</p>}
    </div>
  );
}
