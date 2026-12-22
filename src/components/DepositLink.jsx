import { useCallback, useEffect, useRef, useState } from 'react';
import { db, rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { skipFinanceOnly } from '../lib/payhere';
import BankLinePicker, { lineHasCheque } from './BankLinePicker';
import StatementView from './StatementView';
import ChequeLines, { suggestGroups } from './ChequeLines';
import { useAuth } from '../lib/auth';

// Can an amount be made up of some of the slip's cheques (one, several or all)?
function canMake(amount, cheques) {
  const target = Math.round(Number(amount) * 100);
  let sums = new Set([0]);
  for (const q of cheques) {
    const a = Math.round(Number(q.amount) * 100);
    sums = new Set([...sums, ...[...sums].map((x) => x + a).filter((x) => x <= target)]);
    if (sums.has(target)) return true;
  }
  return false;
}
// Can the slip be matched the usual way: one line for the whole slip, or a line of each cheque's amount?
function usualWorks(cheques, lines, total) {
  const c = (n) => Math.round(Number(n) * 100);
  if (lines.some((l) => c(l.credit) === c(total))) return true;
  const used = new Set();
  return cheques.every((q) => { const l = lines.find((x) => !used.has(x.id) && c(x.credit) === c(q.amount)); if (l) used.add(l.id); return Boolean(l); });
}

// Finance: match a deposit slip to its bank credit line(s). Banks often list each
// cheque as its own line, so several lines may make up one slip.
export default function DepositLink({ deposit, onDone }) {
  const { isAdmin, role } = useAuth();
  const admin = isAdmin && role === 'finance';
  const [cheques, setCheques] = useState(null);
  const [picked, setPicked] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [back, setBack] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Finance Admin: every unlinked money-in line on the account, to match cheque by cheque
  const [bankLines, setBankLines] = useState(null);
  const [byCheque, setByCheque] = useState(false);
  const [prefer, setPrefer] = useState([]);
  const [shown, setShown] = useState([]);
  // Finance Admin: the account to pick the lines from (the slip's own, or the one the cheques really went into)
  const [lineAcc, setLineAcc] = useState(deposit.account_id);
  const [accounts, setAccounts] = useState([]);
  const auto = useRef(false);

  const loadCheques = useCallback(() => db.from('collections').select('id, customer_name, cheques!cheques_collection_id_fkey(id, cheque_no, amount, returned_at)')
    .eq('deposit_id', deposit.id).neq('status', 'cancelled')
    .then(({ data, error: e }) => {
      if (e) setError(`Couldn't load the slip's cheques: ${e.message}`);
      setCheques((data ?? []).flatMap((c) => c.cheques.filter((q) => !q.returned_at).map((q) => ({ ...q, customer: c.customer_name }))));
    }), [deposit.id]);
  useEffect(() => { loadCheques(); }, [loadCheques]);
  useEffect(() => {
    if (!admin) return;
    db.from('bank_accounts').select('id, name').eq('active', true).order('name').then(({ data }) => setAccounts(data ?? []));
  }, [admin]);
  useEffect(() => {
    if (!admin) return;
    setBankLines(null);
    skipFinanceOnly(db.from('bank_credits').select('*').eq('account_id', lineAcc).is('link_kind', null))
      .order('txn_date', { ascending: false }).limit(500)
      .then(({ data, error: e }) => { if (e) setError(`Couldn't load the bank lines: ${e.message}`); setBankLines(data ?? []); });
  }, [admin, lineAcc]);
  const accName = (id) => accounts.find((a) => a.id === id)?.name ?? 'this account';
  const moved = lineAcc !== deposit.account_id;
  // when the usual way can't match the slip but the bank lines add up cheque by cheque, open that straight away
  useEffect(() => {
    if (!admin || auto.current || !cheques?.length || !bankLines) return;
    auto.current = true;
    // nothing to match on the slip's own account: open cheque by cheque, where the account can be changed
    if (bankLines.length === 0) { setByCheque(true); return; }
    if (!usualWorks(cheques, bankLines, deposit.slip_total) && suggestGroups(cheques, bankLines, { depositDate: deposit.deposit_date }).complete) setByCheque(true);
  }, [admin, cheques, bankLines, deposit.slip_total, deposit.deposit_date]);

  // Pre-select by cheque number only: the line carrying each cheque's number (never a line that
  // merely has the same amount; two cheques of the same amount would be mixed up).
  function suggest(lines) {
    const ids = [];
    for (const q of cheques ?? []) {
      const hit = lines.find((l) => !ids.includes(l.id) && lineHasCheque(l, q.cheque_no));
      if (hit) ids.push(hit.id);
    }
    return ids;
  }

  const total = picked.reduce((s, l) => s + Number(l.credit), 0);
  const ok = picked.length > 0 && Math.abs(total - Number(deposit.slip_total)) < 0.005;
  // the bank shows a cheque differently from what was recorded (e.g. one recorded cheque as two bank lines)
  const odd = ok && cheques ? picked.filter((l) => !canMake(l.credit, cheques)) : [];

  async function run(fn) {
    setBusy(true); setError('');
    try { await fn(); await onDone(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  if (back) return (
    <div className="action cancel-box">
      <h2>Send slip D-{deposit.id} back</h2>
      <p className="hint">Its collections go back to "To deposit" so the slip can be recorded again.</p>
      <label className="field"><span className="flabel">What's wrong?</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Slip total doesn't match the photo" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy} onClick={() => run(() => rpc('cc_cancel_deposit', { p_deposit_id: deposit.id, p_reason: reason }))}>Send back</button>
        <button className="btn ghost" onClick={() => setBack(false)}>Back</button>
      </div>
    </div>
  );

  if (admin && byCheque) return (
    <div className="action">
      <h2>Match slip D-{deposit.id} to the bank</h2>
      <label className="field dl-acc"><span className="flabel">Bank account the cheques went into</span>
        <select value={lineAcc} onChange={(e) => { setBankLines(null); setLineAcc(Number(e.target.value)); setShown([]); setPrefer([]); }}>
          {!accounts.some((a) => a.id === deposit.account_id) && <option value={deposit.account_id}>The slip&apos;s account</option>}
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.id === deposit.account_id ? ' (the slip\'s account)' : ''}</option>)}
        </select></label>
      {moved && <p className="hint">Slip D-{deposit.id} is recorded on {accName(deposit.account_id)}. Matching it to lines here moves the slip to {accName(lineAcc)}.</p>}
      {bankLines && bankLines.length === 0 && (
        <p className="warn-text">{accName(lineAcc)} has no unmatched money-in lines{moved ? '' : ': its statement may not be uploaded yet, or the cheques went into another account. Choose that account above'}.</p>
      )}
      {!cheques || !bankLines ? <p className="muted">Loading…</p> : (
        <ChequeLines key={`${lineAcc}-${prefer.join()}`} deposit={deposit} accountId={lineAcc} cheques={cheques} lines={bankLines} prefer={prefer} onLinesChange={setShown}
          onDone={onDone} cancelLabel="Match the usual way instead" onCancel={() => { setByCheque(false); setPrefer([]); setShown([]); setLineAcc(deposit.account_id); }} />
      )}
      <StatementView key={lineAcc} accountId={lineAcc} highlightIds={shown} focusDate={deposit.deposit_date} />
    </div>
  );

  return (
    <div className="action">
      <h2>Match slip D-{deposit.id} to the bank</h2>
      <p className="hint">Tick the money-in line(s) for this slip. Cheques are matched by their cheque number, not by amount: the lines carrying the slip&apos;s cheque numbers are shown and ticked for you. Every collection on the slip closes when you confirm.</p>
      {cheques === null ? <p className="muted">Loading…</p> : (
        <>
          <p className="hint">
            {showAll ? 'Showing every unlinked money-in line on this account: tick only the lines that are this slip\'s cheques.'
              : `Showing the lines carrying cheque ${cheques.map((q) => q.cheque_no).filter(Boolean).join(', ')}.`}{' '}
            <button type="button" className="link" onClick={() => { setShowAll((v) => !v); setPicked([]); }}>
              {showAll ? 'Show the cheque numbers only' : 'Bank combined the cheques in one line, or shows no number? Show all lines'}
            </button>
          </p>
          {admin && (
            <p className="hint">Finance Admin: the bank shows a cheque as several lines?{' '}
              <button type="button" className="link" onClick={() => { setPrefer([]); setByCheque(true); }}>Match cheque by cheque</button>
            </p>
          )}
          <BankLinePicker key={showAll ? 'all' : 'exact'} multiple accountId={deposit.account_id}
            chequeNos={showAll ? null : cheques.map((q) => q.cheque_no)} hideAllLink
            value={picked.map((l) => l.id)} onChange={setPicked} suggest={suggest} />
        </>
      )}
      <div className={ok ? 'total ok' : 'total warn'}>
        <span>Ticked: LKR {lkr(total)} of LKR {lkr(deposit.slip_total)}</span>
        {picked.length > 0 && !ok && <span>{total < deposit.slip_total ? 'Short' : 'Over'} by LKR {lkr(Math.abs(deposit.slip_total - total))}.</span>}
      </div>
      {odd.length > 0 && !admin && (
        <p className="warn-text">The bank shows {odd.map((l) => `LKR ${lkr(l.credit)}`).join(' and ')}, which {odd.length === 1 ? "isn't" : "aren't"} one of the cheques recorded on this slip:
          Sales recorded them differently. Only a Finance Admin can match this slip (splitting the recorded cheque to match the bank).</p>
      )}
      {odd.length > 0 && admin && (
        <div className="row">
          <p className="warn-text">The bank shows {odd.map((l) => `LKR ${lkr(l.credit)}`).join(' and ')}, which {odd.length === 1 ? "isn't" : "aren't"} one of the cheques recorded on this slip.</p>
          <button type="button" className="btn primary" disabled={!bankLines} onClick={() => { setPrefer(picked.map((l) => l.id)); setByCheque(true); }}>Match cheque by cheque with these lines</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <div className="row">
        {odd.length === 0 && (
          <button className="btn primary" disabled={busy || !ok} onClick={() => run(() => rpc('cc_link_deposit', { p_deposit_id: deposit.id, p_line_ids: picked.map((l) => l.id) }))}>
            Match and close
          </button>
        )}
        <button className="btn ghost" onClick={() => setBack(true)}>Something's wrong</button>
      </div>
      <StatementView accountId={deposit.account_id} highlightIds={picked.map((l) => l.id)} focusDate={deposit.deposit_date} />
    </div>
  );
}
