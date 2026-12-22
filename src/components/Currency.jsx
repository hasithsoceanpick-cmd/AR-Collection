import { useEffect, useMemo, useState } from 'react';
import { db, rpc } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { lkr } from '../lib/format';

// Foreign-currency invoices settled in LKR (indirect export). The receipt is always LKR (what reached the bank);
// the invoices it pays can be in another currency. Finance sets the customer's invoice currency, and on each receipt
// the exchange rate (LKR for 1 unit). Export to BC then writes those lines in the invoice currency.
export const CURRENCIES = ['LKR', 'USD', 'EUR', 'GBP', 'AUD', 'JPY', 'SGD', 'AED', 'INR', 'CNY'];
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const num = (s) => Number(String(s ?? '').replace(/,/g, ''));
const fx2 = (x) => Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// A customer's invoice currency (LKR when not set).
export function useCustomerCurrency(customerNo) {
  const [cur, setCur] = useState(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    if (!customerNo) { setCur('LKR'); return; }
    db.from('ar_customer_currency').select('currency_code').eq('customer_no', customerNo).maybeSingle()
      .then(({ data, error }) => setCur(error ? 'LKR' : data?.currency_code ?? 'LKR'));
  }, [customerNo, rev]);
  return [cur, () => setRev((n) => n + 1)];
}

// Customer page: finance sets the customer's invoice currency.
export function CustomerCurrency({ customerNo }) {
  const { role } = useAuth();
  const [cur, reload] = useCustomerCurrency(customerNo);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (cur) setPick(cur); }, [cur]);
  if (!cur) return null;
  const canSet = role === 'finance';
  if (!canSet && cur === 'LKR') return null;
  async function save() {
    setBusy(true); setError(''); setMsg('');
    try { await rpc('cc_customer_currency_set', { p_customer_no: customerNo, p_currency: pick }); setMsg(pick === 'LKR' ? 'Back to LKR.' : `Invoices in ${pick}. Set the exchange rate on each receipt.`); reload(); }
    catch (e) { setError(e.message); }
    setBusy(false);
  }
  return (
    <div className="cust-currency">
      <span className="flabel">Invoice currency</span>
      {canSet ? (
        <span className="row">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Invoice currency">
            {[...new Set([...CURRENCIES, cur])].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button type="button" className="btn small" disabled={busy || pick === cur} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </span>
      ) : <strong>{cur}</strong>}
      {cur !== 'LKR' && <span className="hint small">Paid in LKR: each receipt needs the exchange rate before it goes to Business Central.</span>}
      {msg && <span className="ok-text small">{msg}</span>}
      {error && <span className="error small">{error}</span>}
    </div>
  );
}

// The LKR each settlement invoice takes from the receipt: in Sales' order, up to each invoice's open amount (LKR).
export function lkrByInvoice(c) {
  let left = num(c.collected_amount ?? c.expected_amount);
  return (c.settlement ?? []).filter((s) => num(s.remaining_amount) > 0).map((s) => {
    const take = r2(Math.max(0, Math.min(left, num(s.remaining_amount))));
    left = r2(left - take);
    return { doc: s.document_no, open: num(s.remaining_amount), lkr: take };
  });
}

// Receipt page (finance): the invoice currency and exchange rate for this receipt.
export function ReceiptCurrency({ c, onDone }) {
  const { role } = useAuth();
  const [custCur] = useCustomerCurrency(c.customer_no);
  const fx = c.fx ?? null;
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(fx?.currency ?? '');
  const [rate, setRate] = useState(fx?.rate != null ? String(fx.rate) : '');
  const [fcy, setFcy] = useState(() => Object.fromEntries(Object.entries(fx?.fcy ?? {}).map(([k, v]) => [k, String(v)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!cur && custCur) setCur(fx?.currency ?? (custCur !== 'LKR' ? custCur : 'USD')); }, [custCur, fx, cur]);
  const inv = useMemo(() => lkrByInvoice(c), [c]);
  if (!custCur) return null;
  const foreign = (fx && fx.currency !== 'LKR') || custCur !== 'LKR';
  if (!foreign && !open) {
    return role === 'finance'
      ? <div className="action quiet"><button type="button" className="btn small ghost" onClick={() => setOpen(true)}>Invoices in another currency?</button></div>
      : null;
  }
  const rateN = num(rate);
  const missing = !fx && custCur !== 'LKR';
  if (role !== 'finance') {
    return fx ? <div className="notice small">Invoices in {fx.currency} at LKR {fx2(fx.rate)} for 1 {fx.currency}.</div> : null;
  }
  async function save(clear = false) {
    setBusy(true); setError('');
    try {
      const map = Object.fromEntries(Object.entries(fcy).filter(([, v]) => String(v).trim() !== '').map(([k, v]) => [k, num(v)]));
      await rpc('cc_collection_fx', { p_id: c.id, p_currency: clear ? 'LKR' : cur, p_rate: clear ? null : rateN, p_fcy: clear ? null : map });
      setOpen(false); onDone?.();
    } catch (e) { setError(e.message); }
    setBusy(false);
  }
  const total = inv.reduce((a, x) => a + (num(fcy[x.doc]) || (rateN > 0 ? r2(x.lkr / rateN) : 0)), 0);
  return (
    <div className={`action fx-box${missing ? ' fx-missing' : ''}`}>
      <h2>Invoice currency</h2>
      {missing && <p className="warn-text">{c.customer_name}&apos;s invoices are in {custCur}. Set the exchange rate before this receipt goes to Business Central: the export stops until it&apos;s set.</p>}
      {fx && !open && (
        <>
          <p>Invoices in <strong>{fx.currency}</strong> at <strong>LKR {fx2(fx.rate)}</strong> for 1 {fx.currency}. In Business Central each line goes out in {fx.currency}: Amount in {fx.currency}, Amount (LCY) the LKR received.</p>
          <button type="button" className="btn small" onClick={() => setOpen(true)}>Change</button>
        </>
      )}
      {(open || !fx) && (
        <>
          <div className="grid2">
            <label className="field"><span className="flabel">Invoice currency</span>
              <select value={cur} onChange={(e) => setCur(e.target.value)}>
                {CURRENCIES.filter((x) => x !== 'LKR').map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            <label className="field"><span className="flabel">Exchange rate: LKR for 1 {cur}</span>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 298.50" /></label>
          </div>
          {inv.length > 0 && (
            <div className="table-wrap">
              <table className="fx-table">
                <thead><tr><th scope="col">Invoice</th><th scope="col" className="num">LKR set off</th><th scope="col" className="num">{cur} set off</th></tr></thead>
                <tbody>{inv.map((x) => (
                  <tr key={x.doc}><td>{x.doc}</td><td className="num">{lkr(x.lkr)}</td>
                    <td className="num"><input inputMode="decimal" className="fx-in" aria-label={`${x.doc} in ${cur}`} value={fcy[x.doc] ?? ''}
                      placeholder={rateN > 0 ? fx2(r2(x.lkr / rateN)) : ''} onChange={(e) => setFcy((m) => ({ ...m, [x.doc]: e.target.value }))} /></td></tr>
                ))}</tbody>
                <tfoot><tr><th scope="row">Total</th><td className="num">{lkr(inv.reduce((a, x) => a + x.lkr, 0))}</td><td className="num">{rateN > 0 ? fx2(r2(total)) : '–'}</td></tr></tfoot>
              </table>
            </div>
          )}
          <p className="hint small">Leave a {cur} amount empty to use LKR ÷ rate. Type the invoice&apos;s {cur} amount when the customer paid it in full, so the invoice closes in BC; Business Central books the exchange difference.</p>
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || !(rateN > 0)} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save the rate'}</button>
            {fx && <button type="button" className="btn ghost" disabled={busy} onClick={() => save(true)}>Back to LKR</button>}
            {(fx || !missing) && <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>}
          </div>
        </>
      )}
    </div>
  );
}
