import { Link } from 'react-router-dom';
import { lkr, personName } from '../lib/format';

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

// The dashboard tile: the total still with the drivers, to collect and to deposit. Each figure opens its receipts.
// (The driver-by-driver detail is in the Excel download.)
export default function DashDrivers({ rows, error, short }) {
  if (error) return <div className="dash-tile db-drv"><p className="error small">Couldn&apos;t load the driver collections: {error}</p></div>;
  if (!rows) return <div className="dash-tile db-drv"><p className="muted small">Loading driver collections…</p></div>;
  const { tot } = driverSummary(rows);
  const all = DRIVER_PARTS.map(([st]) => st);
  const toDeposit = { n: tot.collected.n + tot.received.n, amount: tot.collected.amount + tot.received.amount };
  return (
    <div className="dash-tile db-drv">
      <div className="db-hero-head">
        <div>
          <p className="dash-label">Driver collections <span className="muted small">(cheques still with the drivers)</span></p>
          <Link className="db-big db-link" to={listLink(all, 'Cheques with drivers')} title={`LKR ${lkr(tot.total)} · ${tot.n} cheque collection${tot.n === 1 ? '' : 's'}`}>
            <span className="dash-cur">LKR</span> {short(tot.total)}</Link>
        </div>
        <div className="db-drv-split">
          <Link to={listLink(['assigned'], 'Cheques to collect')} className="db-drv-fig collect">
            <strong title={`LKR ${lkr(tot.assigned.amount)}`}>{short(tot.assigned.amount)}</strong><span>to collect · {tot.assigned.n}</span></Link>
          <Link to={listLink(['collected', 'received'], 'Cheques to deposit')} className="db-drv-fig deposit">
            <strong title={`LKR ${lkr(toDeposit.amount)}`}>{short(toDeposit.amount)}</strong><span>to deposit · {toDeposit.n}</span></Link>
        </div>
      </div>
    </div>
  );
}
