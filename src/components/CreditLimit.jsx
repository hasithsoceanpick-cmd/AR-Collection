import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { dmy, dmyTime } from '../lib/followup';

// 077: the customer's approved credit limit, for everyone who can open the customer: the balance against it,
// what is left, and the hold flag. Finance Admins approve limits on the Credit limits page.
export default function CreditLimit({ customerNo }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    setD(null); setError(false);
    rpc('cc_credit_limit', { p_customer_no: customerNo }).then((x) => { if (live) setD(x); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [customerNo]);

  if (error) return null;   // not installed yet, or not for this role
  if (!d) return <div className="terms-box credit-box"><span className="muted small">Credit limit…</span></div>;
  const lim = d.limit == null ? null : Number(d.limit);
  const bal = Number(d.balance);
  const used = lim > 0 ? Math.max(0, bal) / lim : 0;
  const bcDiff = lim != null && Math.abs(Number(d.bc_limit ?? 0) - lim) >= 0.5;
  const tone = d.over || d.hold || lim === 0 ? 'bad' : used >= 0.8 ? 'warn' : 'ok';

  return (
    <div className={`terms-box credit-box cb-${lim == null ? 'none' : tone}`} id="credit-limit">
      <div className="terms-view">
        <div className="cb-main">
          <span className="flabel">Credit limit</span>
          {lim == null ? <span className="small">None approved yet{d.bc_limit != null ? ` · BC has LKR ${lkr(d.bc_limit)}` : ''}</span>
            : lim === 0 ? <><strong className="terms-name">No credit</strong> <span className="small">cash or advance only</span></>
              : <><strong className="terms-name">LKR {lkr(lim)}</strong>
                <span className="small"> · balance {lkr(bal)} · {d.over ? <strong className="late">over by {lkr(bal - lim)}</strong> : <>available <strong>{lkr(Math.max(0, lim - bal))}</strong></>}</span></>}
          {lim > 0 && (
            <div className="cb-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(used, 1) * 100)}
              aria-label={`${Math.round(used * 100)}% of the credit limit used`}>
              <span className="cb-track"><i style={{ width: `${Math.min(used, 1) * 100}%` }} /></span>
              <span className="small">{Math.round(used * 100)}% used</span>
            </div>
          )}
          {d.hold && <div className="small cb-hold"><span className="pill bad">On hold</span> An invoice has been unpaid for {d.oldest} days (more than {d.hold_days}). Collect it before new orders.</div>}
          <div className="muted small">
            {lim != null && <>Approved by {d.by ?? '—'} on {dmy(d.at)}{d.note ? ` · ${d.note}` : ''} · </>}
            {lim != null && <>BC: {d.bc_limit == null ? 'no limit' : `LKR ${lkr(d.bc_limit)}`}{bcDiff ? ' (not the same: update BC)' : ''}</>}
            {lim == null && 'Finance Admins set credit limits.'}
          </div>
        </div>
        {d.can_edit && <Link className="btn small" to={`/credit-limits?c=${encodeURIComponent(customerNo)}`}>{lim == null ? 'Work out a limit' : 'Change'}</Link>}
      </div>
      {d.can_edit && d.history?.length > 0 && (
        <details className="terms-history"><summary className="small">History ({d.history.length})</summary>
          <ul>{d.history.map((h) => <li key={h.at} className="small"><span className="muted">{dmyTime(h.at)} · {h.by ?? '—'}</span> {h.new == null ? 'Removed' : `${h.old == null ? 'Approved' : `${lkr(h.old)} →`} ${Number(h.new) === 0 ? 'no credit' : lkr(h.new)}`}{h.note ? ` · ${h.note}` : ''}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
