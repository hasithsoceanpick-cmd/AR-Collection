import { useEffect, useMemo, useState } from 'react';
import { db } from '../lib/supabase';
import { lkr, fmtDate } from '../lib/format';
import { skipFinanceOnly } from '../lib/payhere';

// Pick unlinked bank credit line(s).
//  single:   value = line id,        onChange(line)
//  multiple: value = [line ids],     onChange([lines]); `suggest(lines)` may return ids to pre-select.
// HNB merchant settlements ("HNB MERCHANT SLIPS") and PayHere payouts are left out: finance matches those
// to merchant statement batches and PayHere payouts. `merchant` shows the HNB ones instead (for that match).
// The numbers in a cheque number or a narration, without leading zeros ("007907" = "7907").
const digitsOf = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
const numbersIn = (s) => String(s ?? '').split(/\D+/).map((x) => x.replace(/^0+/, '')).filter(Boolean);
// A bank line carries the cheque when its cheque number, narration or reference shows that number.
export const lineHasCheque = (l, no) => {
  const n = digitsOf(no);
  return n.length > 0 && (digitsOf(l.cheque_no) === n || numbersIn(l.narration).includes(n) || numbersIn(l.reference).includes(n));
};

// chequeNos: cheques are set off by their cheque number, never by amount: only lines carrying one
// of these numbers are shown (any amount), with "Show all lines" for a bank line that shows no number.
export default function BankLinePicker({ accountId, amount = null, exact = null, amounts = null, chequeNos = null, hideAllLink = false, value, onChange, multiple = false, suggest = null, showAccount = false, merchant = false }) {
  const byCheque = Array.isArray(chequeNos);
  const nos = byCheque ? chequeNos.map(digitsOf).filter(Boolean) : [];
  const amountsKey = byCheque ? `chq:${nos.join('|')}` : amounts ? amounts.join('|') : '';
  const [lines, setLines] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

  useEffect(() => {
    let live = true;
    setLines(null);
    let query = db.from('bank_credits').select('*').is('link_kind', null).order('txn_date', { ascending: false }).limit(500);
    if (accountId) query = query.eq('account_id', accountId);
    query = merchant ? query.ilike('narration', '%MERCHANT SLIPS%') : skipFinanceOnly(query);
    if (!byCheque && exact != null) query = query.eq('credit', Number(exact));
    if (!byCheque && amounts?.length) query = query.in('credit', amounts.map(Number));
    query.then(({ data: rows, error }) => {
      if (!live) return;
      if (error) { setError(error.message); return; }
      const data = byCheque && !all ? (rows ?? []).filter((l) => nos.some((n) => lineHasCheque(l, n))) : rows;
      setLines(data);
      if (multiple && suggest) {
        const ids = suggest(data);
        if (ids.length) onChange(data.filter((l) => ids.includes(l.id)));
      }
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, exact, amountsKey, merchant, all]);

  const chosen = multiple ? new Set(value ?? []) : new Set(value ? [value] : []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/,/g, '');
    let list = lines ?? [];
    if (t) list = list.filter((l) => l.narration.toLowerCase().includes(t) || (l.reference ?? '').toLowerCase().includes(t)
      || String(l.credit).includes(t));
    const near = (l) => amount != null && Math.abs(Number(l.credit) - Number(amount)) < 0.005;
    list = [...list.filter((l) => chosen.has(l.id)), ...list.filter((l) => !chosen.has(l.id) && near(l)).map((l) => ({ ...l, exact: true })),
      ...list.filter((l) => !chosen.has(l.id) && !near(l))];
    return list.slice(0, 80);
  }, [lines, q, amount, value]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(l) {
    if (!multiple) { onChange(l); return; }
    const picked = (lines ?? []).filter((x) => (x.id === l.id ? !chosen.has(x.id) : chosen.has(x.id)));
    onChange(picked);
  }

  if (error) return <p className="error">{error}</p>;
  if (lines === null) return <p className="muted">Loading bank lines…</p>;
  const allLink = byCheque && !hideAllLink && (
    <button type="button" className="link small" onClick={() => setAll((v) => !v)}>
      {all ? `Show only lines with cheque ${chequeNos.filter(Boolean).join(', ')}` : 'The bank line doesn\'t show the cheque number? Show all lines'}</button>
  );
  if (byCheque && !nos.length) return <p className="hint">Enter the cheque number to see the bank lines that carry it.</p>;
  if (lines.length === 0 && byCheque) return (
    <div><p className="warn-text">No unlinked line{accountId ? ' on this account' : ''} carries cheque {chequeNos.filter(Boolean).join(', ')} yet.
      Check the number, or upload the latest statement if the cheque has cleared.</p>{allLink}</div>
  );
  if (lines.length === 0 && amounts?.length) return (
    <p className="warn-text">No unlinked line of LKR {amounts.map((a) => lkr(a)).join(' or ')} on this account yet. If the bank credited it, upload the latest statement.</p>
  );
  if (lines.length === 0) return exact != null ? (
    <p className="warn-text">No unlinked LKR {lkr(exact)} line{accountId ? ' on this account' : ''} yet. Check the amount, or wait for the next statement upload.</p>
  ) : (
    <p className="hint">No unlinked money-in lines{accountId ? ' on this account' : ''}. If the payment is recent, finance may need to upload the latest statement.</p>
  );

  return (
    <div className="linepicker">
      {byCheque && <p className="hint small">{all ? 'Every unlinked line is shown: make sure the one you pick is this cheque.' : `Lines carrying cheque ${chequeNos.filter(Boolean).join(', ')} (any amount).`} {allLink}</p>}
      <input type="search" placeholder="Filter by amount, narration, reference or cheque number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter bank lines" />
      <ul>
        {shown.map((l) => (
          <li key={l.id} className={chosen.has(l.id) ? 'on' : ''}>
            <label>
              <input type={multiple ? 'checkbox' : 'radio'} name="bankline" checked={chosen.has(l.id)} onChange={() => toggle(l)} />
              <span className="lp-main">
                <span className="lp-narr">{l.narration || '(no narration)'}</span>
                <span className="lp-meta">
                  <span>{fmtDate(l.txn_date)}</span>
                  {l.reference && <span>Ref {l.reference}</span>}
                  {l.cheque_no && <span>Cheque {l.cheque_no}</span>}
                  {showAccount && <span>{l.account_name}</span>}
                  {l.exact && !byCheque && <span className="lp-exact">Amount matches</span>}
                  {byCheque && nos.some((n) => lineHasCheque(l, n)) && <span className="lp-exact">Cheque number matches</span>}
                </span>
              </span>
              <span className="num lp-amt">{lkr(l.credit)}</span>
            </label>
          </li>
        ))}
      </ul>
      {shown.length === 80 && <p className="hint">Showing the first 80. Filter to narrow down.</p>}
    </div>
  );
}
