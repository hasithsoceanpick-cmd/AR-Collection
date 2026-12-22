import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase, rpc, uploadPhoto, db } from '../lib/supabase';
import BankLinePicker from '../components/BankLinePicker';
import StatementView from '../components/StatementView';
import { lkr, todayISO, fmtDate } from '../lib/format';
import { notReady as notReadyC } from '../lib/workflow';
import PhotoInput from '../components/PhotoInput';
import InvoicePicker from '../components/InvoicePicker';
import CustomerPicker from '../components/CustomerPicker';
import { fetchAll } from '../lib/bcimport';

function useAction(onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(fn) {
    setBusy(true); setError('');
    try { await fn(); await onDone(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

// Step 3 — finance (or the Sales person who recorded it) sends a driver on a date
export function AssignPanel({ c, onDone, bySales = false }) {
  const [drivers, setDrivers] = useState([]);
  const [driver, setDriver] = useState(c.driver_id ?? '');
  const [date, setDate] = useState(c.collection_date ?? (c.cheque_ready_on && c.cheque_ready_on > todayISO() ? c.cheque_ready_on : todayISO()));
  const [note, setNote] = useState(c.instructions ?? '');
  const [open, setOpen] = useState(c.status === 'submitted' && !bySales);
  const { busy, error, run } = useAction(onDone);

  useEffect(() => {
    // drivers, and people in another role who also drive
    db.from('profiles').select('id, full_name, email, role').or('role.eq.driver,extra_roles.cs.{driver}').eq('active', true)
      .order('full_name').then(({ data }) => setDrivers(data ?? []));
  }, []);

  if (!open) return (
    <div className="action quiet"><button className="btn" onClick={() => setOpen(true)}>{c.status === 'assigned' ? 'Change driver or date' : 'Send a driver'}</button></div>
  );

  return (
    <form className="action" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_assign', {
      p_id: c.id, p_driver: driver, p_date: date, p_instructions: note })); }}>
      <h2>{c.status === 'assigned' ? 'Change driver or date' : 'Send a driver'}</h2>
      {c.status === 'submitted' && c.cheque_ready_on && <p className="hint">Sales says the cheque is ready from <strong>{fmtDate(c.cheque_ready_on)}</strong>.</p>}
      <div className="grid2">
        <label className="field"><span className="flabel">Driver</span>
          <select required value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">Choose a driver</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name || d.email}{d.role !== 'driver' ? ' (also drives)' : ''}</option>)}
          </select>
        </label>
        <label className="field"><span className="flabel">Collection date</span>
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {drivers.length === 0 && <p className="hint">No drivers set up yet. Give someone the driver role under People.</p>}
      {bySales && <p className="hint">The driver and finance are told.</p>}
      <label className="field"><span className="flabel">Instructions for the driver</span>
        <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ask for Mr Perera at accounts" />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>{c.status === 'assigned' ? 'Save and tell the driver' : 'Assign driver'}</button>
        {c.status === 'assigned' && <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Keep as is</button>}
      </div>
    </form>
  );
}

// Step 4 — driver records the cheques
const blankCheque = () => ({ key: crypto.randomUUID(), cheque_no: '', bank: '', cheque_date: '', amount: '', photo: null });

export function CollectPanel({ c, onDone, asFinance }) {
  const [list, setList] = useState([{ ...blankCheque(), amount: String(c.expected_amount) }]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState(null); // null = hidden, string = open
  const [notReady, setNotReady] = useState(null); // null = hidden, string = open
  const [readyOn, setReadyOn] = useState('');
  const [progress, setProgress] = useState('');
  const [show, setShow] = useState(!asFinance);
  const nav = useNavigate();
  const { busy, error, run } = useAction(onDone);

  const total = list.reduce((s, q) => s + (Number(String(q.amount).replace(/,/g, '')) || 0), 0);
  const diff = Math.round((total - Number(c.expected_amount)) * 100) / 100;
  const upd = (key, k, v) => setList((l) => l.map((q) => (q.key === key ? { ...q, [k]: v } : q)));

  function submit(e) {
    e.preventDefault();
    run(async () => {
      if (list.some((q) => !q.photo)) throw new Error('Take a photo of each cheque before saving.');
      const rows = [];
      for (let i = 0; i < list.length; i++) {
        setProgress(`Uploading photo ${i + 1} of ${list.length}…`);
        const q = list[i];
        const path = await uploadPhoto(c.id, 'cheque', q.photo);
        rows.push({ cheque_no: q.cheque_no, bank: q.bank, cheque_date: q.cheque_date || null,
          amount: String(q.amount).replace(/,/g, ''), photo_path: path });
      }
      setProgress('Saving…');
      await rpc('cc_collect', { p_id: c.id, p_cheques: rows, p_note: note });
    }).finally(() => setProgress(''));
  }

  if (!show) return (
    <div className="action quiet"><button className="btn" onClick={() => setShow(true)}>Record the collection myself</button></div>
  );

  if (notReady !== null) return (
    <form className="action" onSubmit={(e) => { e.preventDefault(); run(async () => {
      await rpc('cc_cheque_not_ready', { p_id: c.id, p_note: notReady, p_ready_on: readyOn || null });
      if (!asFinance) nav('/');
    }); }}>
      <h2>Cheque not ready</h2>
      <p className="hint">It goes back to Sales to follow up with the customer, and comes off your list. Finance is told too.</p>
      <label className="field"><span className="flabel">What did the customer say?</span>
        <textarea rows="3" required value={notReady} onChange={(e) => setNotReady(e.target.value)} placeholder="Signatory is abroad; cheque will be signed next week" />
      </label>
      <label className="field"><span className="flabel">When will it be ready? (if they said)</span>
        <input type="date" min={todayISO()} value={readyOn} onChange={(e) => setReadyOn(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy || !notReady.trim()}>{busy ? 'Sending…' : 'Send back to Sales'}</button>
        <button type="button" className="btn ghost" onClick={() => setNotReady(null)}>Back</button>
      </div>
    </form>
  );

  if (problem !== null) return (
    <form className="action" onSubmit={(e) => { e.preventDefault(); run(async () => {
      await rpc('cc_report_problem', { p_id: c.id, p_note: problem });
      if (!asFinance) nav('/');
    }); }}>
      <h2>Couldn't collect</h2>
      <p className="hint">This goes back to finance to rearrange, for example the shop was closed or no one was there. Sales will be told too. If the cheque simply isn't ready, use <button type="button" className="link" onClick={() => { setProblem(null); setNotReady(''); }}>Cheque not ready</button> instead.</p>
      <label className="field"><span className="flabel">What happened?</span>
        <textarea rows="3" required value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Customer said the cheque will be ready on Monday" />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>Send back to finance</button>
        <button type="button" className="btn ghost" onClick={() => setProblem(null)}>Back</button>
      </div>
    </form>
  );

  return (
    <form className="action" onSubmit={submit}>
      <h2>{asFinance ? 'Record the collection' : 'Collect the cheques'}</h2>
      <p className="hint">Check each cheque's amount against LKR {lkr(c.expected_amount)} and photograph it.</p>
      {!asFinance && <p className="hint small">Cheque not ready? <button type="button" className="link" onClick={() => setNotReady('')}>Tell Sales</button></p>}
      {list.map((q, i) => (
        <fieldset key={q.key} className="cheque-entry">
          <legend>Cheque {list.length > 1 ? i + 1 : ''}</legend>
          <PhotoInput label="Photo of the cheque" value={q.photo} onChange={(b) => upd(q.key, 'photo', b)} />
          <div className="grid2">
            <label className="field"><span className="flabel">Cheque number</span>
              <input required inputMode="numeric" value={q.cheque_no} onChange={(e) => upd(q.key, 'cheque_no', e.target.value)} />
            </label>
            <label className="field"><span className="flabel">Amount (LKR)</span>
              <input required inputMode="decimal" value={q.amount} onChange={(e) => upd(q.key, 'amount', e.target.value)} />
            </label>
            <label className="field"><span className="flabel">Bank</span>
              <input value={q.bank} onChange={(e) => upd(q.key, 'bank', e.target.value)} placeholder="BOC, Commercial, HNB…" />
            </label>
            <label className="field"><span className="flabel">Cheque date</span>
              <input type="date" value={q.cheque_date} onChange={(e) => upd(q.key, 'cheque_date', e.target.value)} />
            </label>
          </div>
          {list.length > 1 && (
            <button type="button" className="link" onClick={() => setList((l) => l.filter((x) => x.key !== q.key))}>Remove this cheque</button>
          )}
        </fieldset>
      ))}
      <button type="button" className="btn ghost" onClick={() => setList((l) => [...l, { ...blankCheque() }])}>Add another cheque</button>

      <div className={diff === 0 ? 'total ok' : 'total warn'}>
        <span>Total LKR {lkr(total)}</span>
        {diff !== 0 && <span>{diff > 0 ? 'More' : 'Less'} than expected by LKR {lkr(Math.abs(diff))}. Finance and sales will be notified.</span>}
      </div>
      {list.length > 1 && (() => {
        const inv = (c.settlement ?? []).reduce((t, x) => t + Math.max(0, Number(x.remaining_amount) || 0), 0);
        return inv > 0 && Math.abs(total - inv) < 0.005
          ? <p className="hint ok-text">The {list.length} cheques add up to the invoices Sales gave (LKR {lkr(inv)}), so the app shares the invoices across them and finance can receive them straight away.</p>
          : <p className="hint">With {list.length} cheques that don&apos;t add up to the invoices Sales gave, Sales will be asked which invoices each cheque pays.</p>;
      })()}
      <label className="field"><span className="flabel">Note (optional)</span>
        <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={diff !== 0 ? 'Why is the amount different?' : ''} />
      </label>
      {progress && <p className="hint">{progress}</p>}
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>Save collection</button>
        <button type="button" className="btn ghost" onClick={() => setNotReady('')}>Cheque not ready</button>
        <button type="button" className="btn ghost" onClick={() => setProblem('')}>Couldn't collect</button>
      </div>
    </form>
  );
}

// Step 5 — finance receives the cheques
export function ReceivePanel({ c, onDone }) {
  const { busy, error, run } = useAction(onDone);
  if (c.split_needed && !c.split_at) return (
    <div className="action">
      <h2>Receive the cheques</h2>
      <p className="warn-text">The driver collected more than one cheque. Waiting for Sales to say which invoices each cheque pays, before the cheques can be received.</p>
    </div>
  );
  return (
    <div className="action">
      <h2>Receive the cheques</h2>
      <p className="hint">Confirm you have the physical cheques from the driver and they match the photos below.</p>
      <AmountCheck c={c} />
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy} onClick={() => run(() => rpc('cc_receive', { p_id: c.id }))}>
        I have the cheques
      </button>
    </div>
  );
}

// The collected amount against the invoices on the request: when they differ, Sales may need to re-instruct.
function AmountCheck({ c }) {
  if (c.collected_amount == null || !(c.settlement ?? []).length) return null;
  const inv = (c.settlement ?? []).reduce((t, s) => t + Number(s.remaining_amount), 0);
  const d = Math.round((Number(c.collected_amount) - inv) * 100) / 100;
  if (Math.abs(d) < 0.005) return null;
  return <p className="warn-text">Collected LKR {lkr(c.collected_amount)} against invoices of LKR {lkr(inv)} ({d < 0 ? `LKR ${lkr(-d)} short` : `LKR ${lkr(d)} over`}).
    If Sales must give new settlement instructions, use <strong>Reject: back to Sales</strong> below.</p>;
}

export function CancelPanel({ c, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction(onDone);
  const what = c.kind === 'cheque' ? 'collection' : 'payment';
  if (!open) return <button className="btn ghost danger-text" onClick={() => setOpen(true)}>Cancel {what}</button>;
  return (
    <form className="action cancel-box" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_cancel', { p_id: c.id, p_reason: reason })); }}>
      <h2>Cancel this {what}?</h2>
      <label className="field"><span className="flabel">Reason</span>
        <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Customer paid by bank transfer" />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy}>Cancel {what}</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Keep it</button>
      </div>
    </form>
  );
}

// Sales — a receipt finance sent back can be deleted (and recorded again) unless the money is already in hand:
// transfers, cheques the customer deposited and card payments; cheque collections not collected yet.
export const canDeleteSentBack = (c) => c.status === 'rejected' && c.kind !== 'cash' && !c.handover_id
  && (['transfer', 'card'].includes(c.kind) || ['submitted', 'assigned'].includes(c.rejected_from));

// Sales — after deleting a receipt that was sent back: where to record it again.
export function RecordAgain({ c }) {
  const to = c.kind === 'transfer' ? (c.cancelled_line_id ? `/transfer?line=${c.cancelled_line_id}` : '/transfer')
    : c.kind === 'card' ? '/card' : '/new';
  const what = c.kind === 'transfer' ? (c.pay_method === 'cheque' ? 'cheque deposit' : 'transfer') : c.kind === 'card' ? 'card payment' : 'collection';
  return (
    <div className="action quiet">
      <Link className="btn primary" to={to}>Record the {what} again</Link>
      <span className="hint">{c.kind === 'transfer' ? 'Its bank line is free again: record it against the right customer.'
        : c.kind === 'card' ? 'Its sale on the merchant statement is free again: record the card payment against the right customer and set it off.'
          : 'Record the collection again with the right customer.'}</span>
    </div>
  );
}

// Sales — a receipt of theirs that was cancelled after it was sent: reopen it to correct it and send it again.
export const canReopenCancelled = (c) => c.status === 'cancelled' && ['cheque', 'transfer', 'card'].includes(c.kind) && !c.handover_id
  && Boolean(c.cancelled_from) && c.cancelled_from !== 'parked';
const STEP_NAME = { submitted: 'waiting for a driver', assigned: 'with the driver to collect', collected: 'collected, on its way to finance', received: 'received by finance' };
export function ReopenCancelledPanel({ c, onDone }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const navigate = useNavigate();
  const { busy, error, run } = useAction(onDone);
  const what = c.kind === 'cheque' ? 'collection' : c.kind === 'card' ? 'card payment' : c.pay_method === 'cheque' ? 'cheque deposit' : 'transfer';
  const after = c.kind === 'transfer'
    ? 'It comes back to you as a parked entry: correct it, link the bank line again and send it. Finance reviews it again.'
    : c.kind === 'card'
      ? 'It comes back to you as a parked card payment: correct it, set it off against its sale on the merchant statement again and send it. Finance reviews it again.'
      : 'You correct the customer, invoices or instructions and send it; it goes back to the step it was at'
        + (STEP_NAME[c.cancelled_from === 'rejected' ? c.rejected_from : c.cancelled_from] ? ` (${STEP_NAME[c.cancelled_from === 'rejected' ? c.rejected_from : c.cancelled_from]})` : '') + '.';
  if (!open) return (
    <div className="action quiet">
      <button className="btn primary" onClick={() => setOpen(true)}>Reopen and correct</button>
      <span className="hint">Cancelled by mistake, or fixable? Reopen this {what} and send it again.</span>
    </div>
  );
  return (
    <form className="action" onSubmit={(e) => {
      e.preventDefault();
      run(async () => {
        const r = await rpc('cc_reopen_cancelled', { p_id: c.id, p_note: note });
        if (r?.line_id) navigate(`/c/${c.id}?line=${r.line_id}`, { replace: true });
      });
    }}>
      <h2>Reopen this {what}?</h2>
      <p className="hint">{after} Its invoices are checked again: any that are no longer open, or that another receipt has covered since, are taken off and listed here.</p>
      <label className="field"><span className="flabel">What changes (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Customer confirmed it is for RT-02150, not RT-02105" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Reopening…' : 'Reopen'}</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Keep it cancelled</button>
      </div>
    </form>
  );
}

// Transfers — finance reviews: close, or send back to sales (unlinks the bank line)
export function TransferReviewPanel({ c, line, onDone }) {
  const [note, setNote] = useState('');
  const [back, setBack] = useState(false);
  const { busy, error, run } = useAction(onDone);
  const invTotal = c.settlement?.length ? c.settlement.reduce((t, s) => t + Number(s.remaining_amount), 0) : null;
  const differs = line && invTotal != null && Math.abs(Number(line.credit) - invTotal) >= 0.005;
  return (
    <div className="action">
      <h2>{back ? 'Wrong bank line? Send back to relink' : 'Review this transfer'}</h2>
      {back && <p className="hint">The bank line is unlinked and Sales links the right one. If the customer or invoices are wrong instead, use <strong>Send back to Sales</strong> below: the line stays linked.</p>}
      {!back && <p className="hint">Check the bank line, the receipt and the invoices below, then close it.</p>}
      {!back && differs && <p className="warn-text">Transfer LKR {lkr(line.credit)} vs invoices LKR {lkr(invTotal)}: {Number(line.credit) < invTotal ? 'short payment, settles the oldest invoices first' : 'overpayment, the excess stays unapplied'}.</p>}
      <label className="field"><span className="flabel">{back ? 'What needs fixing?' : 'Note (optional)'}</span>
        <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        {back ? (
          <>
            <button className="btn danger" disabled={busy} onClick={() => run(() => rpc('cc_send_back_transfer', { p_id: c.id, p_reason: note }))}>Unlink the bank line and send back</button>
            <button className="btn ghost" onClick={() => setBack(false)}>Back</button>
          </>
        ) : (
          <>
            <button className="btn primary" disabled={busy} onClick={() => run(() => rpc('cc_close_transfer', { p_id: c.id, p_note: note }))}>Checked, close it</button>
            <button className="btn ghost" onClick={() => setBack(true)}>Something's wrong</button>
          </>
        )}
      </div>
      {!back && c.account_id && <StatementView accountId={c.account_id} highlightIds={c.line_id ? [c.line_id] : []} focusDate={line?.txn_date} />}
    </div>
  );
}

// Transfers — relink after being sent back or reopened
export function RelinkPanel({ c, onDone, parked = false }) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState(c.account_id ? String(c.account_id) : '');
  const [line, setLine] = useState(null);
  const { busy, error, run } = useAction(onDone);
  useEffect(() => {
    db.from('bank_accounts').select('id, name').eq('active', true).order('name').then(({ data }) => setAccounts(data ?? []));
  }, []);
  return (
    <div className="action">
      <h2>{parked ? 'Link the bank line and send to finance' : 'Link to the right bank line'}</h2>
      {parked && <p className="hint">Parked: finance can't see this yet. When the payment shows on the bank statement in the app, pick its line here (exact amount LKR {lkr(c.expected_amount)}). If the bank amount differs, edit the entry first.</p>}
      <label className="field"><span className="flabel">Paid into</span>
        <select value={accountId} onChange={(e) => { setAccountId(e.target.value); setLine(null); }}>
          <option value="">Choose the bank account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
      {accountId && (c.pay_method === 'cheque' && c.cheque_no
        ? <BankLinePicker accountId={Number(accountId)} chequeNos={[c.cheque_no]} value={line?.id} onChange={setLine} />
        : <BankLinePicker accountId={Number(accountId)} exact={c.expected_amount} value={line?.id} onChange={setLine} />)}
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy || !line} onClick={() => run(() => rpc(parked ? 'cc_send_parked' : 'cc_relink_transfer', { p_id: c.id, p_account_id: Number(accountId), p_line_id: line.id }))}>
        Link and send to finance
      </button>
      {accountId && <StatementView key={accountId} accountId={Number(accountId)} highlightIds={line ? [line.id] : []} focusDate={line?.txn_date} compact />}
    </div>
  );
}

// Sales — match a parked transfer to its bank line (any account) and send it to finance.
// Lines of the same amount, or a close one (the bank took charges), are offered best first.
export function ParkedMatchPanel({ c, onDone, lineId = null }) {
  const [entry, setEntry] = useState(null);
  const [pick, setPick] = useState(null);
  const [takeBank, setTakeBank] = useState(false);
  const { busy, error, run } = useAction(onDone);
  useEffect(() => {
    rpc('cc_parked_candidates', { p_id: c.id }).then((d) => {
      const e = d?.[0] ?? { lines: [] };
      setEntry(e);
      const pre = e.lines.find((l) => l.id === lineId) ?? (e.lines.length === 1 && e.lines[0].exact ? e.lines[0] : null);
      if (pre) setPick(pre);
    }).catch(() => setEntry({ lines: [] }));
  }, [c.id, c.collected_amount, lineId]);
  if (!entry) return <div className="action"><p className="muted">Looking for the bank line…</p></div>;
  const amt = Number(c.collected_amount);
  const diffText = (l) => `LKR ${lkr(Math.abs(Number(l.diff)))} ${Number(l.diff) < 0 ? 'less' : 'more'}`;
  return (
    <div className="action parked-match">
      <h2>Match it to the bank line and send to finance</h2>
      <p className="hint">Parked: finance can't see this yet. {entry.lines.length
        ? `These money-in lines could be this payment of LKR ${lkr(amt)}. Pick the right one.`
        : `No bank line of LKR ${lkr(amt)}, or close to it, is in the app yet. When finance uploads the statement it shows here, and you are told.`}</p>
      {entry.lines.length > 0 && (
        <ul className="pm-lines">
          {entry.lines.map((l) => (
            <li key={l.id} className={pick?.id === l.id ? 'on' : ''}>
              <label>
                <input type="radio" name="parked-line" checked={pick?.id === l.id} onChange={() => { setPick(l); setTakeBank(false); }} />
                <span className="lp-main">
                  <span className="lp-narr">{l.narration || '(no narration)'}</span>
                  <span className="lp-meta">
                    <span>{fmtDate(l.txn_date)}</span><span>{l.account_name}</span>
                    {l.reference && <span>Ref {l.reference}</span>}
                    {l.cheque_no && <span>Cheque {l.cheque_no}</span>}
                    {l.exact ? <span className="lp-exact">Same amount</span> : <span className="lp-close">{diffText(l)}</span>}
                    {l.names_customer && <span className="lp-exact">Customer's name</span>}
                    {l.cheque_match && <span className="lp-exact">Cheque number</span>}
                  </span>
                </span>
                <span className="num lp-amt">{lkr(l.credit)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {pick && !pick.exact && (
        <label className="check warn-box"><input type="checkbox" checked={takeBank} onChange={(e) => setTakeBank(e.target.checked)} />
          The bank received LKR {lkr(pick.credit)}, {diffText(pick)} than entered. Change this payment to LKR {lkr(pick.credit)} and link it.</label>
      )}
      {error && <p className="error">{error}</p>}
      {entry.lines.length > 0 && (
        <button className="btn primary" disabled={busy || !pick || (!pick.exact && !takeBank)}
          onClick={() => run(() => rpc('cc_link_parked', { p_id: c.id, p_line_id: pick.id, p_take_bank_amount: !pick.exact && takeBank }))}>
          Link and send to finance
        </button>
      )}
      <p className="hint">Not listed? If the customer paid a different amount, <Link to={`/transfer?edit=${c.id}`}>edit the parked entry</Link> first.</p>
    </div>
  );
}

// Finance — reopen a closed item
export function ReopenPanel({ c, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction(onDone);
  if (!open) return <button className="btn ghost" onClick={() => setOpen(true)}>Reopen</button>;
  return (
    <div className="action cancel-box">
      <h2>Reopen {c.kind === 'transfer' ? 'this transfer' : 'this collection'}?</h2>
      <p className="hint">{c.kind === 'transfer'
        ? 'The bank line is unlinked and the transfer goes back to sales to relink.'
        : 'Its deposit slip is unlinked from the bank, so every collection on that slip goes back to "Deposited" until the slip is matched again.'}</p>
      <label className="field"><span className="flabel">Reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Linked to the wrong bank line" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy} onClick={() => run(() => rpc('cc_reopen', { p_id: c.id, p_reason: reason }))}>Reopen</button>
        <button className="btn ghost" onClick={() => setOpen(false)}>Keep closed</button>
      </div>
    </div>
  );
}

// Finance — mark one cheque as returned (bounced)
export function ReturnChequePanel({ c, cheques, onDone }) {
  const [open, setOpen] = useState(false);
  const [chequeId, setChequeId] = useState(cheques.length === 1 ? String(cheques[0].id) : '');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction(onDone);
  if (!open) return <button className="btn ghost danger-text" onClick={() => setOpen(true)}>Mark a cheque returned</button>;
  return (
    <div className="action cancel-box">
      <h2>Cheque returned by the bank</h2>
      <p className="hint">The collection is marked Returned and sales is asked to raise a replacement.</p>
      {cheques.length > 1 && (
        <label className="field"><span className="flabel">Which cheque?</span>
          <select value={chequeId} onChange={(e) => setChequeId(e.target.value)}>
            <option value="">Choose</option>
            {cheques.map((q) => <option key={q.id} value={q.id}>No. {q.cheque_no}, LKR {lkr(q.amount)}</option>)}
          </select></label>
      )}
      <label className="field"><span className="flabel">Return reason</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Refer to drawer / insufficient funds" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy || !chequeId} onClick={() => run(() => rpc('cc_return_cheque', { p_cheque_id: Number(chequeId), p_reason: reason }))}>Mark returned</button>
        <button className="btn ghost" onClick={() => setOpen(false)}>Back</button>
      </div>
    </div>
  );
}

// Sales says which of its invoices each cheque pays (only when there are 2+ cheques).
export function SplitPanel({ c, cheques, onDone }) {
  const inv = (c.settlement ?? []).filter((s) => Number(s.remaining_amount) > 0);
  const [alloc, setAlloc] = useState(() => {
    const a = {};
    for (const q of cheques) for (const s of inv) if (Math.abs(Number(s.remaining_amount) - Number(q.amount)) < 0.005 && !Object.values(a).some((x) => x[s.document_no])) a[q.id] = { ...(a[q.id] ?? {}), [s.document_no]: String(q.amount) };
    return a;
  });
  const { busy, error, run } = useAction(onDone);
  const set = (qid, doc, v) => setAlloc((a) => ({ ...a, [qid]: { ...(a[qid] ?? {}), [doc]: v.replace(/[^0-9.]/g, '') } }));
  const qTotal = (qid) => Object.values(alloc[qid] ?? {}).reduce((t, v) => t + (Number(v) || 0), 0);
  const invTotal = (doc) => cheques.reduce((t, q) => t + (Number(alloc[q.id]?.[doc]) || 0), 0);
  const problems = [
    ...cheques.filter((q) => qTotal(q.id) === 0).map((q) => `Cheque ${q.cheque_no} has no invoices`),
    ...cheques.filter((q) => qTotal(q.id) > Number(q.amount) + 0.004).map((q) => `Cheque ${q.cheque_no}: more than LKR ${lkr(q.amount)} split onto it`),
    ...inv.filter((s) => invTotal(s.document_no) > Number(s.remaining_amount) + 0.004).map((s) => `${s.document_no}: more than its open LKR ${lkr(s.remaining_amount)}`),
  ];
  const payload = cheques.flatMap((q) => Object.entries(alloc[q.id] ?? {}).filter(([, v]) => Number(v) > 0).map(([doc, v]) => ({ cheque_id: q.id, document_no: doc, amount: Number(v) })));
  return (
    <div className="action">
      <h2>Which invoices does each cheque pay?</h2>
      <p className="hint">The customer gave {cheques.length} cheques. Using your invoice list, enter the amount of each invoice paid by each cheque. An invoice can be split across cheques; anything a cheque pays beyond its invoices stays unapplied on the customer.</p>
      <div className="table-wrap flat"><table className="table split-table">
        <thead><tr><th>Invoice (open LKR)</th>{cheques.map((q) => <th key={q.id} className="num">Cheque {q.cheque_no}<div className="muted small">LKR {lkr(q.amount)}</div></th>)}</tr></thead>
        <tbody>
          {inv.map((s) => (
            <tr key={s.document_no}><td>{s.document_no} <span className="muted">({lkr(s.remaining_amount)})</span></td>
              {cheques.map((q) => <td key={q.id}><input inputMode="decimal" className="num" value={alloc[q.id]?.[s.document_no] ?? ''} onChange={(e) => set(q.id, s.document_no, e.target.value)} placeholder="0" /></td>)}</tr>
          ))}
          <tr className="total-row"><td>On this cheque</td>{cheques.map((q) => <td key={q.id} className="num">{lkr(qTotal(q.id))}{Number(q.amount) - qTotal(q.id) > 0.004 && <div className="muted small">{lkr(Number(q.amount) - qTotal(q.id))} unapplied</div>}</td>)}</tr>
        </tbody>
      </table></div>
      {problems.map((p) => <p key={p} className="error">{p}</p>)}
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy || problems.length > 0} onClick={() => run(() => rpc('cc_split_cheques', { p_id: c.id, p_alloc: payload }))}>Save the split</button>
    </div>
  );
}

// Finance — reject a cheque collection back to Sales (new invoices / settlement instructions needed)
export const REJECTABLE = ['submitted', 'assigned', 'collected', 'received'];
export function RejectPanel({ c, onDone, startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction(onDone);
  if (!open) return <button className="btn ghost" onClick={() => setOpen(true)}>Reject: back to Sales</button>;
  return (
    <form className="action cancel-box" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_reject', { p_id: c.id, p_note: note })); }}>
      <h2>Reject and send back to Sales?</h2>
      <p className="hint">For when Sales must change the invoices or the settlement instructions, for example because the cheque amount is different.
        Sales sees it as Rejected with your note, corrects it and sends it back; it then returns to this step.
        {c.status === 'assigned' && ' The driver is told not to collect it for now.'}</p>
      <label className="field"><span className="flabel">What should Sales change?</span>
        <textarea required rows="3" value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Cheque is LKR 12,500, not 15,000. Tell us which invoices it pays." /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy || !note.trim()}>Reject</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Keep it</button>
      </div>
    </form>
  );
}

// Finance — send a finished receipt back to Sales to fix (transfers and cards with finance or closed,
// cheques deposited or closed, cash received or closed). Its BC document, if exported, is kept as
// reversed: finance reverses it in BC and the corrected receipt is exported under a new number.
export const SEND_BACK = { transfer: ['review', 'closed'], card: ['review', 'closed'], cheque: ['deposited', 'closed'], cash: ['received', 'closed'] };
export const canSendBack = (c) => (SEND_BACK[c.kind] ?? []).includes(c.status);
export function SendBackPanel({ c, onDone, startOpen = false, onCancel }) {
  const [open, setOpen] = useState(startOpen);
  const [note, setNote] = useState('');
  const [docs, setDocs] = useState(null);
  const { busy, error, run } = useAction(onDone);
  useEffect(() => {
    if (!open) return;
    rpc('cc_send_back_preview', { p_id: c.id }).then((d) => setDocs(d ?? [])).catch(() => setDocs([]));
  }, [open, c.id]);
  if (!open) return <button className="btn ghost" onClick={() => setOpen(true)}>Send back to Sales</button>;
  const close = () => { setOpen(false); onCancel?.(); };
  return (
    <form className="action cancel-box send-back" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_send_back', { p_id: c.id, p_note: note })); }}>
      <h2>Send it back to Sales to fix?</h2>
      <p className="hint">Sales can change the customer, the invoices and instructions{c.kind === 'cash' ? ', the amount' : ''}{['transfer', 'card'].includes(c.kind) ? ' and the receipt files' : ''}, then send it back
        {['transfer', 'card'].includes(c.kind) ? ' for you to review again' : ''}. {c.kind === 'transfer' && 'Its bank line stays linked.'}</p>
      {docs === null ? <p className="muted small">Checking Business Central…</p> : docs.length === 0
        ? <p className="hint">It isn't exported to Business Central yet, so nothing changes there.</p>
        : docs.map((d) => (
          <div key={d.doc_no} className="notice">
            <strong>{d.doc_no}</strong> {d.in_bc || d.post_status !== 'exported' ? 'is posted in BC: reverse it there.' : 'was exported: reverse it in BC if it was posted, or delete its journal lines if not.'}
            {' '}The corrected receipt is exported under a new number, with &quot;Replaces {d.doc_no}&quot; in its Comment.
            {d.others.length > 0 && <> {d.doc_no} also carries {d.others.map((o) => `${o.ref} (${o.customer})`).join(', ')}: {d.others.length === 1 ? 'it is' : 'they are'} exported again with it.</>}
          </div>
        ))}
      <label className="field"><span className="flabel">What should Sales fix?</span>
        <textarea required rows="3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="This is Beta Cafe's payment, not Alpha Hotel's." /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy || !note.trim() || docs === null}>Send back to Sales</button>
        <button type="button" className="btn ghost" onClick={close}>Keep it</button>
      </div>
    </form>
  );
}

// Sales — correct a receipt finance sent back (or a rejected cheque collection) and send it back.
// Customer, invoices and instructions; the expected amount (cheque, before collection) or the amount (cash).
// Sales (or finance): the customer's cheque is ready. Back to finance to send a driver, from the ready date.
export function ChequeReadyPanel({ c, onDone, asFinance = false, hint = '' }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(c.cheque_ready_on && c.cheque_ready_on > todayISO() ? c.cheque_ready_on : todayISO());
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction(onDone);
  if (!open) return (
    <div className={asFinance ? 'action quiet' : 'row'}>
      <button type="button" className={asFinance ? 'btn' : 'btn primary'} onClick={() => setOpen(true)}>The cheque is ready</button>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
  return (
    <form className={asFinance ? 'action' : 'stack'} onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_cheque_ready', { p_id: c.id, p_ready_on: date || null, p_note: note })); }}>
      {asFinance && <h2>The cheque is ready</h2>}
      <label className="field"><span className="flabel">Ready to collect from</span>
        <input type="date" required min={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="field"><span className="flabel">Note for finance (optional)</span>
        <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Collect from Mr Perera after 2 pm" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : asFinance ? 'Send for collection' : 'Send to finance'}</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

// Sent back: the cheques as Sales can change them (number, bank, date, amount, photo; add or remove one).
const chequeRows = (cheques) => cheques.filter((q) => !q.returned_at).map((q) => ({ key: `q${q.id}`, id: q.id, cheque_no: q.cheque_no ?? '', bank: q.bank ?? '',
  cheque_date: q.cheque_date ?? '', amount: q.amount != null ? Number(q.amount).toFixed(2) : '', photo: null, had_photo: Boolean(q.photo_path) }));
const numOf = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;

function SentBackCheques({ list, setList, deposited }) {
  const upd = (key, k, v) => setList((l) => l.map((q) => (q.key === key ? { ...q, [k]: v } : q)));
  return (
    <div className="field sb-cheques">
      <span className="flabel">Cheques</span>
      {deposited && <p className="hint small">The cheques are already deposited: their amounts stay as the bank has them. You can correct the numbers, banks, dates and photos.</p>}
      {list.map((q, i) => (
        <fieldset key={q.key} className="cheque-entry">
          <legend>Cheque {list.length > 1 ? i + 1 : ''}{!q.id ? ' (new)' : ''}</legend>
          <PhotoInput label={q.id ? (q.had_photo ? 'New photo (leave empty to keep the photo)' : 'Photo of the cheque') : 'Photo of the cheque'} value={q.photo} onChange={(b) => upd(q.key, 'photo', b)} />
          <div className="grid2">
            <label className="field"><span className="flabel">Cheque number</span>
              <input required inputMode="numeric" value={q.cheque_no} onChange={(e) => upd(q.key, 'cheque_no', e.target.value)} /></label>
            <label className="field"><span className="flabel">Amount (LKR)</span>
              <input required inputMode="decimal" value={q.amount} disabled={deposited && Boolean(q.id)} onChange={(e) => upd(q.key, 'amount', e.target.value)} /></label>
            <label className="field"><span className="flabel">Bank</span>
              <input value={q.bank} onChange={(e) => upd(q.key, 'bank', e.target.value)} placeholder="BOC, Commercial, HNB…" /></label>
            <label className="field"><span className="flabel">Cheque date</span>
              <input type="date" value={q.cheque_date} onChange={(e) => upd(q.key, 'cheque_date', e.target.value)} /></label>
          </div>
          {!deposited && list.length > 1 && <button type="button" className="link" onClick={() => setList((l) => l.filter((x) => x.key !== q.key))}>Remove this cheque</button>}
        </fieldset>
      ))}
      {!deposited && <button type="button" className="btn ghost small" onClick={() => setList((l) => [...l, { key: crypto.randomUUID(), id: null, cheque_no: '', bank: '', cheque_date: '', amount: '', photo: null, had_photo: false }])}>Add a cheque</button>}
    </div>
  );
}

// Money already in hand: Sales ask finance to delete it.
function DeleteAsk({ c, onDone }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const { busy, error, run } = useAction(onDone);
  if (c.delete_asked_at) return <p className="notice warn-notice small">You asked finance to delete it on {fmtDate(c.delete_asked_at)}: {c.delete_ask_reason}. Waiting for finance.</p>;
  if (!open) return (
    <div className="row">
      <button type="button" className="btn ghost danger-text" onClick={() => setOpen(true)}>Ask finance to delete it</button>
      <span className="hint small">The {c.kind === 'cash' ? 'cash' : 'cheque'} is already with finance, so finance deletes it.</span>
    </div>
  );
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_delete_ask', { p_id: c.id, p_reason: why })); }}>
      <p className="hint">Finance is told and deletes it, or tells you why it stays. The {c.kind === 'cash' ? 'cash' : 'cheque'} stays with finance until the right receipt is recorded.</p>
      <label className="field"><span className="flabel">Why should it be deleted?</span>
        <input required value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Recorded twice: CC-00123 is the right one" /></label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn danger" disabled={busy || !why.trim()}>{busy ? 'Sending…' : 'Ask finance'}</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

// Finance: Sales asked to delete a sent-back receipt.
export function DeleteAskedPanel({ c, onDone }) {
  const [keeping, setKeeping] = useState(false);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction(onDone);
  return (
    <div className="action reject-box">
      <h2>Sales ask to delete it</h2>
      <p className="quote">{c.delete_ask_reason}</p>
      <p className="hint">Asked on {fmtDate(c.delete_asked_at)}. Deleting it frees what it was linked to, as when finance cancels a receipt; the {c.kind === 'cash' ? 'cash' : 'cheque'} stays with you until the right receipt is recorded.</p>
      {error && <p className="error">{error}</p>}
      {!keeping ? (
        <div className="row">
          <button type="button" className="btn danger" disabled={busy}
            onClick={() => window.confirm(`Delete ${c.customer_name}'s receipt?`) && run(() => rpc('cc_cancel', { p_id: c.id, p_reason: `Deleted at Sales' request: ${c.delete_ask_reason}` }))}>Delete it</button>
          <button type="button" className="btn ghost" onClick={() => setKeeping(true)}>Keep it</button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_delete_decline', { p_id: c.id, p_note: note })); }}>
          <label className="field"><span className="flabel">Why does it stay? (Sales are told)</span>
            <input required value={note} onChange={(e) => setNote(e.target.value)} placeholder="It's the right one: correct the invoices instead" /></label>
          <div className="row">
            <button className="btn primary" disabled={busy || !note.trim()}>Keep it and tell Sales</button>
            <button type="button" className="btn ghost" onClick={() => setKeeping(false)}>Back</button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ResubmitPanel({ c, cheques = [], line = null, onDone }) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [qs, setQs] = useState(() => chequeRows(cheques));
  useEffect(() => { setQs(chequeRows(cheques)); }, [cheques]);
  const [newLine, setNewLine] = useState(null);
  const [lineOpen, setLineOpen] = useState(false);
  const [pm, setPm] = useState(c.pay_method ?? 'transfer');
  const [chqNo, setChqNo] = useState(c.cheque_no ?? '');
  const [progress, setProgress] = useState('');
  const [why, setWhy] = useState('');
  const [customers, setCustomers] = useState(null);
  const [customer, setCustomer] = useState(c.customer_no || c.customer_name ? { customer_no: c.customer_no ?? null, name: c.customer_name } : null);
  const [docs, setDocs] = useState((c.settlement ?? []).map((s) => s.document_no));
  const [invTotal, setInvTotal] = useState(null);
  const [instructions, setInstructions] = useState(c.settlement_instructions ?? '');
  const [amount, setAmount] = useState(c.expected_amount != null ? Number(c.expected_amount).toFixed(2) : '');
  const [cash, setCash] = useState(c.collected_amount != null ? Number(c.collected_amount).toFixed(2) : '');
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction(onDone);
  useEffect(() => {
    if (!open || customers) return;
    fetchAll(() => db.from('customers').select('customer_no,name').eq('in_latest_list', true).order('name')).then(setCustomers).catch(() => setCustomers([]));
  }, [open, customers]);

  const isCash = c.kind === 'cash';
  const fixedAmount = ['transfer', 'card'].includes(c.kind) || (c.kind === 'cheque' && ['collected', 'received', 'deposited', 'closed'].includes(c.rejected_from));
  const editExpected = c.kind === 'cheque' && !fixedAmount;
  const sameCustomer = (customer?.customer_no ?? null) === (c.customer_no ?? null) && customer?.name === c.customer_name;
  const hasCheques = c.kind === 'cheque' && qs.length > 0;
  const deposited = Boolean(c.deposit_id);
  const chequeTotal = hasCheques ? qs.reduce((t, q) => t + numOf(q.amount), 0) : cheques.reduce((t, q) => t + Number(q.amount), 0);
  const num = (v) => Number(String(v).replace(/,/g, '')) || 0;
  const target = isCash ? num(cash) : c.kind === 'cheque' && fixedAmount ? chequeTotal : editExpected ? num(amount)
    : newLine ? Number(newLine.credit) : Number(c.collected_amount ?? c.expected_amount ?? 0);
  const orig = chequeRows(cheques);
  const chequesChanged = hasCheques && (qs.length !== orig.length || qs.some((q) => q.photo || !q.id) || qs.some((q, i) => {
    const o = orig[i]; return !o || o.id !== q.id || o.cheque_no !== q.cheque_no || o.bank !== q.bank || (o.cheque_date || '') !== (q.cheque_date || '') || numOf(o.amount) !== numOf(q.amount);
  }));
  const isT = c.kind === 'transfer';
  const transferChanged = isT && (Boolean(newLine) || pm !== (c.pay_method ?? 'transfer') || (pm === 'cheque' && chqNo.trim() !== (c.cheque_no ?? '')));
  const total = invTotal ?? (sameCustomer ? (c.settlement ?? []).reduce((t, s) => t + Number(s.remaining_amount), 0) : 0);
  const diff = Math.round((target - total) * 100) / 100;
  const banked = Number(c.banked_amount ?? 0);
  const posted = c.replaces_doc;
  const what = { transfer: 'transfer', card: 'card payment', cash: 'cash receipt', cheque: 'collection' }[c.kind] ?? 'receipt';

  if (notReadyC(c) && !open && !deleting) return (
    <div className="action reject-box not-ready-box">
      <h2>Cheque not ready</h2>
      <p className="quote">{c.reject_note}</p>
      <p className="hint">The driver sent it back on {fmtDate(c.rejected_at)}{c.cheque_ready_on ? `; the customer said it will be ready on ${fmtDate(c.cheque_ready_on)}` : ''}.
        {' '}Follow up with the customer; when the cheque is ready, tell finance and a driver is sent.</p>
      <ChequeReadyPanel c={c} onDone={onDone} />
      <div className="row">
        <button type="button" className="btn ghost" onClick={() => setOpen(true)}>Change the invoices or amount</button>
        {canDeleteSentBack(c) && <button type="button" className="btn ghost danger-text" onClick={() => setDeleting(true)}>Delete it</button>}
      </div>
    </div>
  );

  return (
    <div className="action reject-box">
      <h2>{notReadyC(c) ? 'Cheque not ready: change it and send it to finance' : c.reopened_at ? 'Reopened: correct it and send it again' : canDeleteSentBack(c) ? 'Sent back by finance: correct it, or delete it' : 'Sent back by finance: correct it and send it back'}</h2>
      <p className="quote">{c.reject_note}</p>
      {posted && <p className="hint">Finance reverses {posted} in Business Central; once you send this back it is exported again under a new number.</p>}
      {!open && !deleting && (
        <div className="row">
          <button className="btn primary" onClick={() => setOpen(true)}>{c.reopened_at ? 'Correct it' : 'Correct and send back'}</button>
          {canDeleteSentBack(c) && <button className="btn ghost danger-text" onClick={() => setDeleting(true)}>Delete it</button>}
        </div>
      )}
      {!open && !deleting && c.delete_declined_at && <p className="notice small">Finance kept it on {fmtDate(c.delete_declined_at)}: {c.delete_decline_note}</p>}
      {!open && !deleting && !canDeleteSentBack(c) && <DeleteAsk c={c} onDone={onDone} />}
      {deleting && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => rpc('cc_cancel', { p_id: c.id, p_reason: why })); }}>
          <p className="hint">{c.kind === 'transfer' ? 'Its bank line is freed' : c.kind === 'card' ? 'Its sale on the merchant statement is freed' : c.driver_id ? 'The driver is told' : 'Nothing has been collected yet'}
            {' '}and finance is told. You can then record it again against the right customer.</p>
          <label className="field"><span className="flabel">Why delete it?</span>
            <input required value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Recorded against the wrong customer; recording it again for the right one" /></label>
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button className="btn danger" disabled={busy || !why.trim()}>{busy ? 'Deleting…' : 'Delete it'}</button>
            <button type="button" className="btn ghost" onClick={() => setDeleting(false)}>Keep it</button>
          </div>
        </form>
      )}
      {open && (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            if (chequesChanged) {
              const rows = [];
              for (let i = 0; i < qs.length; i++) {
                const q = qs[i];
                let path = null;
                if (q.photo) { setProgress(`Uploading photo ${i + 1} of ${qs.length}…`); path = await uploadPhoto(c.id, 'cheque', q.photo); }
                else if (!q.id) throw new Error(`Add a photo of cheque ${q.cheque_no || i + 1}.`);
                rows.push({ id: q.id, cheque_no: q.cheque_no, bank: q.bank, cheque_date: q.cheque_date || null, amount: String(q.amount).replace(/,/g, ''), photo_path: path });
              }
              setProgress('Saving the cheques…');
              await rpc('cc_sentback_cheques', { p_id: c.id, p_cheques: rows });
            }
            if (transferChanged) await rpc('cc_sentback_transfer', { p_id: c.id, p_line_id: newLine?.id ?? null, p_pay_method: pm, p_cheque_no: pm === 'cheque' ? chqNo : null });
            setProgress('Sending…');
            await rpc('cc_resubmit', { p_id: c.id, p: {
            ...(sameCustomer ? {} : { customer_no: customer?.customer_no ?? null, customer_name: customer?.name ?? '' }),
            settlement_docs: docs, settlement_instructions: instructions, note,
            expected_amount: editExpected ? String(amount).replace(/,/g, '') : null,
            amount: isCash ? String(cash).replace(/,/g, '') : null } });
          }).finally(() => setProgress(''));
        }}>
          <div className="field"><span className="flabel">Customer</span>
            {customers === null ? <p className="muted small">Loading customers…</p>
              : <CustomerPicker customers={customers} selected={customer} onSelect={(x) => { setCustomer(x); setDocs([]); setInvTotal(null); }} />}
          </div>
          {customer?.customer_no ? (
            <div className="field"><span className="flabel">Invoices being settled</span>
              <InvoicePicker key={customer.customer_no} customerNo={customer.customer_no} selected={docs} snapshot={sameCustomer ? c.settlement ?? [] : []} collectionId={c.id}
                onChange={(d, t) => { setDocs(d); setInvTotal(t); }} />
            </div>
          ) : customer && <p className="hint">This customer isn't in the BC customer list, so there are no invoices to tick. Use the settlement instructions.</p>}
          {isCash && (
            <label className="field"><span className="flabel">Amount (LKR)</span>
              <input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
              {banked > 0 && <span className="hint">LKR {lkr(banked)} of it is already banked: it can't be less than that.</span>}
              {num(cash) !== Number(c.collected_amount) && <span className="warn-text">Changing the amount means the handover no longer adds up to the cash finance counted: say why in the note.</span>}
            </label>
          )}
          {editExpected && (
            <label className="field"><span className="flabel">Expected amount (LKR)</span>
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          )}
          {hasCheques && <SentBackCheques list={qs} setList={setQs} deposited={deposited} />}
          {isT && (
            <div className="field sb-bank">
              <span className="flabel">Bank</span>
              <div className="method-pick">
                <label className="check"><input type="radio" name="sbpm" checked={pm === 'transfer'} onChange={() => setPm('transfer')} /> Bank transfer or online payment</label>
                <label className="check"><input type="radio" name="sbpm" checked={pm === 'cheque'} onChange={() => { setPm('cheque'); if (!chqNo && (newLine ?? line)?.cheque_no) setChqNo((newLine ?? line).cheque_no); }} /> Cheque deposited by the customer into our account</label>
              </div>
              {pm === 'cheque' && <label className="field"><span className="flabel">Cheque number</span>
                <input required inputMode="numeric" value={chqNo} onChange={(e) => setChqNo(e.target.value)} /></label>}
              <p className="small">{newLine ? <>New bank line: <strong>{fmtDate(newLine.txn_date)}</strong> · {newLine.narration} · LKR {lkr(newLine.credit)}</>
                : line ? <>Bank line: {fmtDate(line.txn_date)} · {line.account_name} · {line.narration} · LKR {lkr(line.credit)}</> : 'Not linked to a bank line.'}
                {' '}<button type="button" className="link" onClick={() => setLineOpen((v) => !v)}>{lineOpen ? 'Close' : newLine ? 'Pick another' : 'Change the bank line'}</button>
                {newLine && <> · <button type="button" className="link" onClick={() => setNewLine(null)}>Keep the old one</button></>}</p>
              {lineOpen && <BankLinePicker showAccount chequeNos={pm === 'cheque' ? [chqNo.trim()] : null} value={newLine?.id ?? null} onChange={(l) => { setNewLine(l); setLineOpen(false); }} />}
            </div>
          )}
          {fixedAmount && !hasCheques && !newLine && <p className="hint">{c.kind === 'cheque'
            ? <>The {cheques.length === 1 ? 'cheque is' : `${cheques.length} cheques are`} <strong>LKR {lkr(chequeTotal)}</strong>; {['deposited', 'closed'].includes(c.rejected_from) ? 'the bank has them, so the amount stays' : 'that amount stays'}.</>
            : <>The {what} is <strong>LKR {lkr(c.collected_amount ?? c.expected_amount)}</strong>, {c.kind === 'transfer' ? 'as on the bank line' : 'as on the merchant statement'}.
              {' '}You can add or change the receipt files below.</>}</p>}
          {docs.length > 0 && Math.abs(diff) >= 0.005 && target > 0 && (
            <p className="warn-text">{diff < 0
              ? `The ticked invoices are LKR ${lkr(-diff)} more than the ${what}: the oldest are settled first, unless your instructions say otherwise.`
              : `LKR ${lkr(diff)} more than the ticked invoices: the excess stays unapplied on the customer, unless your instructions say otherwise.`}</p>
          )}
          <label className="field"><span className="flabel">Settlement instructions{docs.length ? ' (optional)' : ''}</span>
            <textarea rows="2" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="E.g. BB-01435 in full, the balance to BB-01367" /></label>
          <label className="field"><span className="flabel">Note for finance (optional)</span>
            <textarea rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Customer short paid; balance next week" /></label>
          {(hasCheques ? qs.length : cheques.length) > 1 && <p className="hint">There are {hasCheques ? qs.length : cheques.length} cheques. If they add up to the invoices, the app shares the invoices across them; if not, you'll be asked which invoices each cheque pays.</p>}
          {progress && <p className="hint">{progress}</p>}
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button className="btn primary" disabled={busy || !customer || (!docs.length && !instructions.trim())}>{c.reopened_at ? 'Send it again' : 'Send back to finance'}</button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Close</button>
          </div>
        </form>
      )}
    </div>
  );
}
