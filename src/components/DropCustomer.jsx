import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { fmtDate } from '../lib/format';
import { useAuth } from '../lib/auth';

const WHAT = 'the customer list, its page, Customer aging, AR follow-up, Analysis, the new-receipt picker and every dashboard graph';

// Finance Admins: drop a customer from the whole app (export, group company, closed…). Later BC uploads skip it.
export function DropControl({ customerNo, name }) {
  const { isAdmin } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!isAdmin) return null;
  async function go(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await rpc('cc_customer_drop', { p_customer_no: customerNo, p_reason: why.trim() });
      nav('/customer-list?dropped=' + encodeURIComponent(customerNo));
    } catch (x) { setError(x.message); setBusy(false); }
  }
  return (
    <div className="facts drop-zone">
      {!open ? (
        <button type="button" className="btn danger-outline" onClick={() => setOpen(true)}>Drop from the app…</button>
      ) : (
        <form onSubmit={go} className="drop-form">
          <h2>Drop {name || customerNo} from the app</h2>
          <p>{customerNo} leaves {WHAT}. Its BC ledger copy, open invoices, sales lines and credit terms in the app are removed, and later BC uploads skip it.
            Receipts already recorded for it stay in the receipt and bank history. You can bring it back from the Customers page.</p>
          <label className="field"><span className="flabel">Why (kept with it)</span>
            <input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} autoFocus placeholder="For example: export customer, group company" />
          </label>
          <div className="row">
            <button type="submit" className="btn danger" disabled={busy || why.trim().length < 5}>{busy ? 'Dropping…' : `Drop ${customerNo}`}</button>
            <button type="button" className="link" onClick={() => { setOpen(false); setError(''); }} disabled={busy}>Cancel</button>
          </div>
          {error && <p className="error small">{error}</p>}
        </form>
      )}
    </div>
  );
}

function useDropped(isAdmin) {
  const [list, setList] = useState(null);
  const load = useCallback(() => rpc('cc_dropped_list').then((l) => setList(l ?? [])).catch(() => setList([])), []);
  useEffect(() => { if (isAdmin) load(); }, [isAdmin, load]);
  return [list, load];
}

function BringBack({ row, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (row.kind !== 'dropped') return <span className="muted small">Export in BC: comes back when its posting group changes</span>;
  async function go() {
    setBusy(true); setError('');
    try { await rpc('cc_customer_bring_back', { p_customer_no: row.customer_no }); await onDone(); } catch (x) { setError(x.message); } finally { setBusy(false); }
  }
  return <>{<button type="button" className="btn small" disabled={busy} onClick={go}>{busy ? 'Bringing back…' : 'Bring it back'}</button>}{error && <span className="error small"> {error}</span>}</>;
}

// On a customer page that is no longer in the app: say why, with Bring it back.
export function DroppedNotice({ customerNo }) {
  const { isAdmin } = useAuth();
  const [list, load] = useDropped(isAdmin);
  const [back, setBack] = useState(false);
  const row = list?.find((x) => x.customer_no === customerNo);
  if (back) return <p className="notice small">{customerNo} is back in the app. Its ledger and sales lines return with the next BC uploads.</p>;
  if (!row) return null;
  return (
    <div className="notice drop-note">
      <p><strong>{row.name || customerNo} was dropped from the app</strong>{row.reason ? <>: {row.reason}</> : null}
        {row.at && <span className="muted small"> ({row.by ?? 'set up'}, {fmtDate(row.at.slice(0, 10))})</span>}.</p>
      <BringBack row={row} onDone={async () => { await load(); setBack(true); }} />
    </div>
  );
}

// Customers page: everything kept out of the app.
export function DroppedList({ highlight }) {
  const { isAdmin } = useAuth();
  const [list, load] = useDropped(isAdmin);
  if (!isAdmin || !list || !list.length) return null;
  const dropped = list.filter((x) => x.kind === 'dropped');
  const exp = list.length - dropped.length;
  return (
    <details className="notice drop-list" open={Boolean(highlight)}>
      <summary><strong>{list.length} customer{list.length === 1 ? ' is' : 's are'} out of the app</strong>: {dropped.length} dropped by hand, {exp} export in BC.
        {highlight && <> {highlight} was just dropped.</>}</summary>
      <div className="table-wrap flat">
        <table className="table">
          <thead><tr><th>Customer</th><th>Why</th><th>When</th><th /></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.customer_no} className={r.customer_no === highlight ? 'hl' : ''}>
              <td>{r.name || <span className="muted">no name</span>}<div className="muted small">{[r.customer_no, r.group].filter(Boolean).join(' · ')}</div></td>
              <td>{r.kind === 'dropped' ? (r.reason || '—') : 'Export posting group or currency in BC'}{r.by && <div className="muted small">{r.by}</div>}</td>
              <td>{r.at ? fmtDate(r.at.slice(0, 10)) : '—'}</td>
              <td><BringBack row={r} onDone={load} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  );
}
