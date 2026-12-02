import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { useSticky } from '../lib/sticky';
import { fmtDay } from '../lib/format';
import CustomerPin from '../components/CustomerPin';

// Drivers (and anyone who drops pins): pick a customer and drop or move its one map pin.
// Customers on the driver's open collections come first, then those still without a pin.
export default function Pins() {
  const [params, setParams] = useSearchParams();
  const picked = params.get('c');
  const [q, setQ] = useSticky('q', '');
  const [missing, setMissing] = useSticky('missing', true);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const load = useCallback(() => {
    const n = ++seq.current;
    return rpc('cc_pin_customers', { p_search: q.trim() || null, p_missing: missing, p_limit: 60 })
      .then((d) => { if (n === seq.current) { setData(d); setError(''); } })
      .catch((e) => { if (n === seq.current) setError(e.message); });
  }, [q, missing]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);

  const pick = (no) => { setParams(no ? { c: no } : {}); window.scrollTo(0, 0); };
  const rows = data?.rows ?? [];
  const left = data ? data.customers - data.pinned : null;

  if (picked) {
    const r = rows.find((x) => x.customer_no === picked);
    return (
      <section className="pins">
        <button type="button" className="link back" onClick={() => pick(null)}>‹ Choose another customer</button>
        <h1>{r?.name ?? picked}</h1>
        <p className="muted small">{picked}{r?.address ? ` · ${r.address}` : ''}</p>
        <CustomerPin key={picked} customerNo={picked} title="Pin" onSaved={load} />
      </section>
    );
  }

  return (
    <section className="pins">
      <div className="page-head"><h1>Customer pins</h1></div>
      <p className="lede">Pick a customer and drop a pin where you collect from them. Each customer has one pin; everyone uses it to find the place.</p>
      {data && <p className="pins-count"><strong>{data.pinned}</strong> of {data.customers} customers pinned{left > 0 ? `; ${left} to go` : ''}.</p>}
      <div className="filters">
        <input className="search" type="search" placeholder="Search name, number or town" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <div className="tabs" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={missing} className={`tab${missing ? ' on' : ''}`} onClick={() => setMissing(true)}>No pin yet</button>
          <button type="button" role="tab" aria-selected={!missing} className={`tab${!missing ? ' on' : ''}`} onClick={() => setMissing(false)}>All customers</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && !rows.length && <p className="muted">{missing && !q ? 'Every customer has a pin.' : 'No customer matches.'}</p>}
      {rows.length > 0 && (
        <ul className="pins-list">
          {rows.map((r) => (
            <li key={r.customer_no}>
              <button type="button" className="pins-row" onClick={() => pick(r.customer_no)}>
                <span className="pins-main">
                  <strong>{r.name}</strong>
                  <span className="muted small">{r.customer_no}{r.address ? ` · ${r.address}` : ''}</span>
                </span>
                <span className="pins-side">
                  {r.mine && <span className="pill warn">On your list</span>}
                  {r.has_pin ? <span className="pill ok" title={r.pinned_at ? `Pinned ${fmtDay(r.pinned_at)}` : undefined}>Pinned</span>
                    : <span className="pill muted">No pin</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && data.found > rows.length && <p className="muted small">Showing {rows.length} of {data.found}. Search to find others.</p>}
    </section>
  );
}
