import { useEffect, useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { supabase, rpc, db } from '../lib/supabase';
import { fetchAll } from '../lib/bcimport';
import { lkr, ref, fmtDate, fmtDateTime } from '../lib/format';
import CustomerPicker from '../components/CustomerPicker';
import InvoicePicker from '../components/InvoicePicker';
import BankLinePicker from '../components/BankLinePicker';
import ReceiptInput, { keptItems, uploadReceiptItems, attachFiles } from '../components/ReceiptInput';
import { useAuth } from '../lib/auth';
import StatementAside from '../components/StatementAside';

export default function TransferForm() {
  const nav = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [fresh, setFresh] = useState([]);
  const [customer, setCustomer] = useState(null);
  const [docs, setDocs] = useState([]);
  const [snapshot, setSnapshot] = useState([]);   // invoices already on the parked entry being edited
  const [snapshotCustomer, setSnapshotCustomer] = useState(null);
  const [invoiceTotal, setInvoiceTotal] = useState(null);
  const [instructions, setInstructions] = useState('');
  const [amount, setAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [exact, setExact] = useState(null);
  const [accountId, setAccountId] = useState('');
  const [line, setLine] = useState(null);
  const [files, setFiles] = useState([]);                    // the receipt's files (photos / PDFs)
  const [noReceipt, setNoReceipt] = useState(false);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [method, setMethod] = useState('transfer');
  const [methodTouched, setMethodTouched] = useState(false);
  const [chequeNo, setChequeNo] = useState('');
  const [params] = useSearchParams();
  const editId = Number(params.get('edit')) || null;          // editing a parked entry
  const { role } = useAuth();
  const [parkedHere, setParkedHere] = useState([]);   // Sales: my parked payments that could be the line this was opened from

  useEffect(() => {
    fetchAll(() => db.from('customers').select('customer_no,name').eq('in_latest_list', true).order('name'))
      .then(setCustomers).catch(() => setCustomers([]));
    rpc('cc_statement_freshness').then(setFresh).catch(() => setFresh([]));
  }, []);

  // Opened from an unidentified bank line (Reports → Bank reconciliation): start from that line.
  useEffect(() => {
    const id = Number(params.get('line'));
    if (!id) return;
    db.from('bank_credits').select('*').eq('id', id).is('link_kind', null).maybeSingle().then(({ data }) => {
      if (!data) { setError('That bank line has already been identified.'); return; }
      setAccountId(String(data.account_id)); setAmount(Number(data.credit).toFixed(2)); setAmountTouched(true);
      setExact(Math.round(Number(data.credit) * 100) / 100); pickLine(data);
    });
    if (role === 'sales') rpc('cc_parked_for_line', { p_line_id: id }).then((d) => setParkedHere(d ?? [])).catch(() => setParkedHere([]));
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editId) return;
    db.from('collections').select('*').eq('id', editId).maybeSingle().then(({ data: c }) => {
      if (!c || c.status !== 'parked') { setError('Only a parked payment can be edited here.'); return; }
      setCustomer({ customer_no: c.customer_no, name: c.customer_name });
      setSnapshot(c.settlement ?? []); setSnapshotCustomer(c.customer_no); setDocs((c.settlement ?? []).map((x) => x.document_no)); setInstructions(c.settlement_instructions ?? '');
      setAmount(Number(c.expected_amount).toFixed(2)); setAmountTouched(true); setExact(Math.round(Number(c.expected_amount) * 100) / 100);
      if (c.account_id) setAccountId(String(c.account_id));
      setMethod(c.pay_method ?? 'transfer'); setMethodTouched(true); setChequeNo(c.cheque_no ?? '');
      setNotes(c.notes ?? ''); setFiles(keptItems(c));
      if (!c.receipt_path) { setNoReceipt(true); setReason(c.no_receipt_reason ?? ''); }
    });
  }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A line carrying a cheque number is most likely a cheque the customer deposited.
  function pickLine(l) {
    setLine(l);
    if (l && !methodTouched) {
      if (l.cheque_no) { setMethod('cheque'); setChequeNo(l.cheque_no); } else { setMethod('transfer'); setChequeNo(''); }
    }
  }

  // A cheque deposit is set off by its cheque number: the bank line's amount becomes the amount.
  function pickChequeLine(l) {
    setLine(l);
    if (l) { setAmount(Number(l.credit).toFixed(2)); setAmountTouched(true); setExact(Math.round(Number(l.credit) * 100) / 100); }
  }

  const acct = fresh.find((a) => String(a.account_id) === String(accountId));
  const amountNum = Math.round((Number(String(amount).replace(/,/g, '')) || 0) * 100) / 100;

  // Look for bank lines only once the typed amount settles.
  useEffect(() => {
    const t = setTimeout(() => {
      setExact(amountNum > 0 ? amountNum : null);
      if (method !== 'cheque') setLine((l) => (l && Math.round(Number(l.credit) * 100) / 100 === amountNum ? l : null));
    }, 400);
    return () => clearTimeout(t);
  }, [amountNum]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e, mode = 'send') {
    e?.preventDefault?.();
    setBusy(true); setError('');
    try {
      if (!customer) throw new Error('Choose the customer.');
      if (mode === 'send' && !line) throw new Error('Pick the bank line this payment arrived as, or park it until the line shows.');
      if (method === 'cheque' && !chequeNo.trim()) throw new Error('Enter the cheque number.');
      if (noReceipt ? !reason.trim() : !files.length) throw new Error('Attach the receipt, or tick "No receipt" and give the reason.');
      const paths = noReceipt ? [] : await uploadReceiptItems(files, 'receipt');
      const path = paths[0] ?? null;
      const p = {
        customer_no: customer.customer_no, customer_name: customer.name, settlement_docs: docs,
        settlement_instructions: instructions, account_id: accountId ? Number(accountId) : null,
        amount: amountNum, receipt_path: path, no_receipt_reason: path ? null : reason, notes,
        pay_method: method, cheque_no: method === 'cheque' ? chequeNo.trim() : null };
      let id;
      if (mode === 'park' || editId) {
        id = await rpc('cc_park_transfer', { p: { ...p, id: editId } });            // park, or save the parked entry
        if (mode === 'send') await rpc('cc_send_parked', { p_id: id, p_account_id: Number(accountId), p_line_id: line.id });
      } else {
        id = await rpc('cc_create_transfer', { p: { ...p, line_id: line.id } });
      }
      if (paths.length > 1 || editId) await attachFiles(id, paths);
      nav(`/c/${id}`);
    } catch (err) { setError(err.message); setBusy(false); }
  }


  return (
    <div className="split-page split">
    <section className="split-main">
      <div className="page-head"><h1>{editId ? 'Edit the parked payment' : 'Record a transfer or cheque deposit'}</h1></div>
      <p className="lede">For money the customer paid straight into our bank: an online transfer, or a cheque they deposited themselves. It must already be on the bank statement in the app. Pick the customer and invoices, the amount, then its bank line.</p>

      {!editId && parkedHere.length > 0 && (
        <div className="notice ok-notice">
          <strong>You already parked {parkedHere.length === 1 ? 'a payment that could be' : 'payments that could be'} this bank line.</strong> Link {parkedHere.length === 1 ? 'it' : 'the right one'} instead of recording it again:
          <ul className="plain">{parkedHere.map((p) => (
            <li key={p.id}><Link to={`/c/${p.id}?line=${params.get('line')}`}>{ref(p.id)} {p.customer_name}, LKR {lkr(p.amount)}</Link>
              {' '}<span className="muted">parked {fmtDate(p.created_at)}{p.exact ? ', same amount' : `, bank shows LKR ${lkr(Math.abs(Number(p.diff)))} ${Number(p.diff) < 0 ? 'less' : 'more'}`}</span></li>
          ))}</ul>
        </div>
      )}
      <form onSubmit={save} className="stack">
        <fieldset className="field method-pick"><span className="flabel">How did the money arrive?</span>
          <label className="check"><input type="radio" name="method" checked={method === 'transfer'} onChange={() => { setMethod('transfer'); setMethodTouched(true); }} /> Bank transfer or online payment</label>
          <label className="check"><input type="radio" name="method" checked={method === 'cheque'} onChange={() => { setMethod('cheque'); setMethodTouched(true); if (!chequeNo && line?.cheque_no) setChequeNo(line.cheque_no); }} /> Cheque deposited by the customer into our account</label>
        </fieldset>
        {method === 'cheque' && (
          <label className="field"><span className="flabel">Cheque number</span>
            <input required inputMode="numeric" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} placeholder="As on the cheque or the bank line" />
            {line?.cheque_no && <span className="hint">Taken from the bank line ({line.narration}).</span>}
          </label>
        )}
        <div className="field"><span className="flabel">Customer</span>
          <CustomerPicker customers={customers} selected={customer} onSelect={(c) => { setCustomer(c); setDocs([]); setInvoiceTotal(null); }} />
        </div>

        {customer?.customer_no && (
          <div className="field"><span className="flabel">Invoices being settled</span>
            <InvoicePicker key={customer.customer_no} customerNo={customer.customer_no} selected={docs}
              snapshot={editId && customer.customer_no === snapshotCustomer ? snapshot : []} collectionId={editId}
              onChange={(d, t) => { setDocs(d); setInvoiceTotal(d.length ? t : null); if (!amountTouched && d.length) setAmount(t.toFixed(2)); }} />
          </div>
        )}
        {customer && (
          <label className="field"><span className="flabel">Settlement instructions{docs.length ? ' (optional)' : ''}</span>
            <textarea rows="2" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="E.g. settle oldest first, or advance" />
          </label>
        )}

        {customer && (
          <label className="field"><span className="flabel">{method === 'cheque' ? 'Cheque amount (LKR)' : 'Transfer amount (LKR)'}</span>
            <input required inputMode="decimal" value={amount} placeholder="Exactly as it arrived in the bank"
              onChange={(e) => { setAmountTouched(true); setAmount(e.target.value); }} />
            {invoiceTotal != null && amountNum > 0 && Math.abs(amountNum - invoiceTotal) >= 0.005 && (
              <span className="warn-text">
                {amountNum < invoiceTotal
                  ? `LKR ${lkr(invoiceTotal - amountNum)} less than the ticked invoices: it will settle the oldest invoices first.`
                  : `LKR ${lkr(amountNum - invoiceTotal)} more than the ticked invoices: the excess stays unapplied on the customer.`}
              </span>
            )}
          </label>
        )}

        <label className="field"><span className="flabel">Paid into</span>
          <select required value={accountId} onChange={(e) => { setAccountId(e.target.value); setLine(null); }}>
            <option value="">Choose the bank account</option>
            {fresh.map((a) => <option key={a.account_id} value={a.account_id}>{a.name}</option>)}
          </select>
          {acct && <span className="hint">
            {acct.last_upload ? `Statement last updated ${fmtDateTime(acct.last_upload)}, with lines up to ${fmtDate(acct.last_line_date)}.` : 'No statement uploaded for this account yet.'}
            {' '}If today's transfer isn't listed, wait for finance's next upload.</span>}
        </label>

        {accountId && method === 'cheque' && (
          <div className="field"><span className="flabel">The bank line (cheque {chequeNo.trim() || '…'})</span>
            <BankLinePicker accountId={Number(accountId)} chequeNos={[chequeNo.trim()]} value={line?.id} onChange={pickChequeLine} />
            {line && <span className="hint">The amount is taken from the bank line: LKR {lkr(line.credit)}.</span>}
          </div>
        )}
        {accountId && method !== 'cheque' && exact != null && (
          <div className="field"><span className="flabel">The bank line (LKR {lkr(exact)} only)</span>
            <BankLinePicker accountId={Number(accountId)} exact={exact} value={line?.id} onChange={pickLine} />
          </div>
        )}
        {accountId && method !== 'cheque' && exact == null && <p className="hint">Enter the amount to see the matching bank lines.</p>}

        {!noReceipt && <ReceiptInput label="Receipt: one or more photos or PDFs" items={files} onChange={setFiles} />}
        <label className="check"><input type="checkbox" checked={noReceipt} onChange={(e) => setNoReceipt(e.target.checked)} /> No receipt available</label>
        {noReceipt && (
          <label className="field"><span className="flabel">Why is there no receipt?</span>
            <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Customer confirmed by phone" /></label>
        )}
        <label className="field"><span className="flabel">Notes for finance</span>
          <textarea rows="2" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

        {role === 'sales' && !line && (
          <p className="hint">Not on the bank statement in the app yet? <strong>Park it</strong>: finance won't see it until the line shows and you link it and send it.</p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn primary" disabled={busy || !line}>{busy ? 'Saving…' : 'Send to finance'}</button>
          {role === 'sales' && (
            <button type="button" className="btn" disabled={busy} onClick={(e) => save(e, 'park')}
              title="Finance won't see it until you link the bank line and send it">{editId ? 'Save, keep parked' : 'Park it until the bank line shows'}</button>
          )}
          <Link className="btn ghost" to={editId ? `/c/${editId}` : '/'}>Cancel</Link>
        </div>
      </form>
    </section>
    <StatementAside accountId={accountId} highlightIds={line ? [line.id] : []} focusDate={line?.txn_date ?? acct?.last_line_date} />
    </div>
  );
}
