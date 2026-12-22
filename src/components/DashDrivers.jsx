import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { lkr, ref, fmtDay, personName } from '../lib/format';

// Cheques still with the drivers, as the dashboard shows them:
//  to collect = assigned to a driver, not collected yet;
//  to hand in = collected, not received by finance yet;
//  to deposit = received by finance, for the driver to bank.
export const DRIVER_PARTS = [
  ['assigned', 'To collect', 'collect'],
  ['collected', 'Collected, to hand in', 'handin'],
  ['received', 'To deposit', 'deposit'],
];
const n = (x) => Number(x ?? 0);
const amountOf = (c) => n(c.collected_amount ?? c.expected_amount);
const NO_DRIVER = '—';

export function driverSummary(rows) {
  const by = new Map();
  const live = new Set(DRIVER_PARTS.map(([st]) => st));
  for (const c of (rows ?? []).filter((x) => live.has(x.status))) {
    const k = c.driver_id ?? NO_DRIVER;
    if (!by.has(k)) by.set(k, { id: c.driver_id ?? null, name: c.driver_id ? personName(c.driver) : 'No driver', items: [] });
    by.get(k).items.push(c);
  }
  const drivers = [...by.values()].map((d) => {
    const out = { ...d, total: 0, n: 0 };
    for (const [st] of DRIVER_PARTS) {
      const list = d.items.filter((c) => c.status === st);
      out[st] = { n: list.length, amount: list.reduce((a, c) => a + amountOf(c), 0) };
      out.total += out[st].amount; out.n += list.length;
    }
    return out;
  }).sort((a, b) => b.total - a.total);
  const tot = { total: 0, n: 0 };
  for (const [st] of DRIVER_PARTS) {
    tot[st] = { n: drivers.reduce((a, d) => a + d[st].n, 0), amount: drivers.reduce((a, d) => a + d[st].amount, 0) };
    tot.total += tot[st].amount; tot.n += tot[st].n;
  }
  return { drivers, tot };
}

// /collections filtered to these statuses (and one driver), with a title for the filter bar
export const listLink = (statuses, title, driver) => {
  const p = new URLSearchParams({ status: statuses.join(','), kind: 'cheque', title });
  if (driver) p.set('driver', driver);
  return `/collections?${p.toString()}`;
};

export default function DashDrivers({ rows, error, short }) {
  const [open, setOpen] = useState(null);   // a driver whose receipts are shown
  if (error) return <div className="dash-tile db-drv"><p className="error small">Couldn&apos;t load the driver collections: {error}</p></div>;
  if (!rows) return <div className="dash-tile db-drv"><p className="muted small">Loading driver collections…</p></div>;
  const { drivers, tot } = driverSummary(rows);
  const all = DRIVER_PARTS.map(([st]) => st);
  const toDeposit = { n: tot.collected.n + tot.received.n, amount: tot.collected.amount + tot.received.amount };
  return (
    <div className="dash-tile db-drv">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Driver collections <span className="muted small">(cheques still with the drivers)</span></p>
          <Link className="db-big db-link" to={listLink(all, 'Cheques with drivers')} title={`LKR ${lkr(tot.total)}`}><span className="dash-cur">LKR</span> {short(tot.total)}</Link>
        </div>
        <div className="db-drv-split">
          <Link to={listLink(['assigned'], 'Cheques to collect')} className="db-drv-fig collect">
            <strong title={`LKR ${lkr(tot.assigned.amount)}`}>{short(tot.assigned.amount)}</strong><span>to collect · {tot.assigned.n}</span></Link>
          <Link to={listLink(['collected', 'received'], 'Cheques to deposit')} className="db-drv-fig deposit">
            <strong title={`LKR ${lkr(toDeposit.amount)}`}>{short(toDeposit.amount)}</strong><span>to deposit · {toDeposit.n}</span></Link>
        </div>
      </div>
      {drivers.length === 0 ? <p className="muted">No cheques are with the drivers now.</p> : (
        <div className="table-wrap">
          <table className="db-drv-table">
            <thead><tr><th scope="col">Driver</th>{DRIVER_PARTS.map(([st, l]) => <th key={st} scope="col" className="num">{l}</th>)}<th scope="col" className="num">Total</th></tr></thead>
            <tbody>
              {drivers.map((d) => (
                <Fragment key={d.id ?? 'none'}>
                  <tr>
                    <th scope="row"><button type="button" className="link" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>{d.name}</button></th>
                    {DRIVER_PARTS.map(([st, l]) => (
                      <td key={st} className="num">{d[st].n ? <Link to={listLink([st], `${d.name}: ${l.toLowerCase()}`, d.id)} title={`LKR ${lkr(d[st].amount)}`}>
                        {lkr(d[st].amount)} <small className="muted">· {d[st].n}</small></Link> : <span className="muted">–</span>}</td>
                    ))}
                    <td className="num"><Link to={listLink(all, `${d.name}: cheques with the driver`, d.id)}><strong>{lkr(d.total)}</strong> <small className="muted">· {d.n}</small></Link></td>
                  </tr>
                  {open === d.id && (
                    <tr className="db-drv-items"><td colSpan={DRIVER_PARTS.length + 2}>
                      <ul>{d.items.slice().sort((a, b) => String(a.collection_date ?? a.created_at).localeCompare(String(b.collection_date ?? b.created_at))).map((c) => (
                        <li key={c.id}><Link to={`/c/${c.id}`}>{ref(c.id)}</Link> {c.customer_name}
                          <span className="muted small"> · {DRIVER_PARTS.find(([s]) => s === c.status)?.[1]}{c.collection_date ? ` · ${fmtDay(c.collection_date)}` : ''}</span>
                          <span className="num">{lkr(amountOf(c))}</span></li>
                      ))}</ul>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">Total</th>{DRIVER_PARTS.map(([st]) => <td key={st} className="num"><strong>{lkr(tot[st].amount)}</strong> <small className="muted">· {tot[st].n}</small></td>)}
              <td className="num"><strong>{lkr(tot.total)}</strong> <small className="muted">· {tot.n}</small></td></tr></tfoot>
          </table>
        </div>
      )}
      <p className="muted small">To deposit = collected cheques still to hand in to finance, plus cheques finance received for the driver to bank. Click a figure for the receipts behind it, or a driver&apos;s name for their list.</p>
    </div>
  );
}
