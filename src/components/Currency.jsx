import { Fragment, useEffect, useMemo, useState } from 'react';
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

// A settlement invoice's currency (its own Currency Code, or the one it was converted from) and its open amount in
// that currency. Once finance saves a rate the receipt's list is held in LKR: remaining_amount is then the LKR set
// off, and remaining_fcy the invoice's own open amount.
export const invCurrency = (s, fallback = null) => s.fx_currency
  || (s.currency_code && String(s.currency_code).toUpperCase() !== 'LKR' ? String(s.currency_code).toUpperCase() : fallback);
export const invOpen = (s) => num(s.remaining_fcy ?? s.remaining_amount);

// What finance gives for each invoice: the amount in the invoice currency and in LKR. Empty boxes take the defaults:
// the invoice's open amount × rate, taken from the receipt in Sales' order (the last invoice may get less).
export function fxLines(c, rate, typed) {
  const recv = num(c.collected_amount ?? c.expected_amount);
  let left = recv;
  const tol = rate > 0 ? Math.round(rate * 0.005 * 10000) / 10000 + 0.005 : 0;
  const lines = (c.settlement ?? []).filter((s) => invOpen(s) > 0).map((s) => {
    const doc = s.document_no; const open = invOpen(s);
    const t = typed[doc] ?? {}; const tu = String(t.usd ?? '').trim(); const tl = String(t.lkr ?? '').trim();
    let usd; let lkrAmt;
    if (rate > 0) {
      if (tu && tl) { usd = num(tu); lkrAmt = num(tl); }
      else if (tu) { usd = num(tu); lkrAmt = r2(usd * rate); }
      else if (tl) { lkrAmt = num(tl); usd = r2(lkrAmt / rate); }
      else { const full = r2(open * rate); lkrAmt = r2(Math.max(0, Math.min(left, full))); usd = Math.abs(lkrAmt - full) < 0.005 ? open : r2(lkrAmt / rate); }
    } else { usd = tu ? num(tu) : open; lkrAmt = tl ? num(tl) : null; }
    left = r2(left - (lkrAmt ?? 0));
    const errs = [];
    if (rate > 0) {
      if (!(usd > 0) || !(lkrAmt > 0)) errs.push('The amounts must be more than 0.');
      else {
        if (usd > open + 0.005) errs.push(`More than the ${fx2(open)} open on the invoice.`);
        if (Math.abs(lkrAmt - usd * rate) > tol) {
          errs.push(`LKR ${fx2(lkrAmt)} doesn't match ${fx2(usd)} × ${rate} = LKR ${fx2(r2(usd * rate))}. These two amounts give a rate of ${(lkrAmt / usd).toFixed(4)}.`);
        }
      }
    }
    return { doc, open, usd, lkr: lkrAmt, typedUsd: tu, typedLkr: tl, errs };
  });
  const sumLkr = r2(lines.reduce((a, x) => a + (x.lkr ?? 0), 0));
  const totalErrs = rate > 0 && sumLkr > recv + 0.005 ? [`The invoices take LKR ${fx2(sumLkr)}, more than the receipt's LKR ${fx2(recv)}.`] : [];
  return { lines, recv, sumLkr, unapplied: rate > 0 && recv - sumLkr > 0.005 ? r2(recv - sumLkr) : 0, totalErrs,
    ok: rate > 0 && lines.length > 0 && totalErrs.length === 0 && lines.every((x) => x.errs.length === 0) };
}

// Receipt page (finance): the invoice currency, the exchange rate, and for each invoice the amount set off in that
// currency and in LKR. The two must agree with the rate (the control); the export to BC uses exactly these amounts.
export function ReceiptCurrency({ c, onDone }) {
  const { role } = useAuth();
  const [custCur] = useCustomerCurrency(c.customer_no);
  const fx = c.fx ?? null;
  const invCur = useMemo(() => (c.settlement ?? []).map((s) => invCurrency(s)).find(Boolean) ?? null, [c.settlement]);
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(fx?.currency ?? '');
  const [rate, setRate] = useState(fx?.rate != null ? String(fx.rate) : '');
  const [typed, setTyped] = useState(() => Object.fromEntries(Object.keys({ ...(fx?.fcy ?? {}), ...(fx?.lkr ?? {}) })
    .map((k) => [k, { usd: fx?.fcy?.[k] != null ? String(fx.fcy[k]) : '', lkr: fx?.lkr?.[k] != null ? String(fx.lkr[k]) : '' }])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!cur && custCur) setCur(fx?.currency ?? invCur ?? (custCur !== 'LKR' ? custCur : 'USD')); }, [custCur, fx, cur, invCur]);
  const rateN = num(rate);
  const calc = useMemo(() => fxLines(c, rateN, typed), [c, rateN, typed]);
  if (!custCur) return null;
  const foreign = (fx && fx.currency !== 'LKR') || custCur !== 'LKR' || !!invCur;
  if (!foreign && !open) {
    return role === 'finance'
      ? <div className="action quiet"><button type="button" className="btn small ghost" onClick={() => setOpen(true)}>Invoices in another currency?</button></div>
      : null;
  }
  const missing = !fx && (custCur !== 'LKR' || !!invCur);
  // the rate was saved before 083, or Sales changed the invoices since: it has to be saved again
  const stale = !!fx && ((c.settlement ?? []).some((s) => invOpen(s) > 0 && (!s.fx_lkr || fx.lkr?.[s.document_no] == null)) || !fx.lkr);
  const saved = fx ? Object.keys(fx.lkr ?? fx.fcy ?? {}).map((k) => ({ doc: k, usd: fx.fcy?.[k], lkr: fx.lkr?.[k] })) : [];
  const savedTable = saved.length > 0 && (
    <table className="fx-table">
      <thead><tr><th scope="col">Invoice</th><th scope="col" className="num">{fx.currency} set off</th><th scope="col" className="num">LKR set off</th></tr></thead>
      <tbody>{saved.map((x) => <tr key={x.doc}><td>{x.doc}</td><td className="num">{x.usd != null ? fx2(x.usd) : '–'}</td><td className="num">{x.lkr != null ? lkr(x.lkr) : '–'}</td></tr>)}</tbody>
    </table>
  );
  if (role !== 'finance') {
    return fx ? <div className="notice small">Invoices in {fx.currency} at LKR {fx2(fx.rate)} for 1 {fx.currency}.{savedTable}</div> : null;
  }
  async function save(clear = false) {
    setBusy(true); setError('');
    try {
      const pick = (k) => Object.fromEntries(calc.lines.map((x) => [x.doc, x[k]]));
      await rpc('cc_collection_fx', clear
        ? { p_id: c.id, p_currency: 'LKR', p_rate: null, p_fcy: null, p_lkr: null }
        : { p_id: c.id, p_currency: cur, p_rate: rateN, p_fcy: pick('usd'), p_lkr: pick('lkr') });
      setOpen(false); onDone?.();
    } catch (e) {
      setError(/cc_collection_fx/.test(e.message) && /p_lkr|function/i.test(e.message)
        ? 'Saving the LKR and USD amounts needs the 083 update in the database.' : e.message);
    }
    setBusy(false);
  }
  const setT = (doc, k, v) => setTyped((m) => ({ ...m, [doc]: { ...(m[doc] ?? {}), [k]: v } }));
  const editing = open || !fx || stale;
  return (
    <div className={`action fx-box${missing || stale ? ' fx-missing' : ''}`}>
      <h2>Invoice currency</h2>
      {missing && <p className="warn-text">{c.customer_name}&apos;s invoices are in {invCur ?? custCur}. Set the exchange rate and the amounts before this receipt goes to Business Central: the export stops until they&apos;re set.</p>}
      {stale && <p className="warn-text">{fx.lkr ? 'The invoices changed since the rate was saved.' : 'This rate was saved before the LKR and USD amounts were asked for each invoice.'} Check the amounts and save again: the export stops until then.</p>}
      {fx && !editing && (
        <>
          <p>Invoices in <strong>{fx.currency}</strong> at <strong>LKR {fx2(fx.rate)}</strong> for 1 {fx.currency}. In Business Central each line goes out in {fx.currency}: Amount = the {fx.currency} set off, Amount (LCY) = the LKR set off.</p>
          {savedTable}
          <button type="button" className="btn small" onClick={() => setOpen(true)}>Change</button>
        </>
      )}
      {editing && (
        <>
          <div className="grid2">
            <label className="field"><span className="flabel">Invoice currency</span>
              <select value={cur} onChange={(e) => setCur(e.target.value)}>
                {[...new Set([...CURRENCIES.filter((x) => x !== 'LKR'), cur].filter(Boolean))].map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            <label className="field"><span className="flabel">Exchange rate: LKR for 1 {cur}</span>
              <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 298.50" /></label>
          </div>
          {calc.lines.length > 0 && (
            <div className="table-wrap">
              <table className="fx-table fx-edit">
                <thead><tr><th scope="col">Invoice</th><th scope="col" className="num">Open {cur}</th><th scope="col" className="num">{cur} set off</th><th scope="col" className="num">LKR set off</th></tr></thead>
                <tbody>{calc.lines.map((x) => (
                  <Fragment key={x.doc}>
                    <tr className={x.errs.length ? 'fx-bad' : ''}>
                      <td>{x.doc}</td>
                      <td className="num">{fx2(x.open)}</td>
                      <td className="num"><input inputMode="decimal" className="fx-in" aria-label={`${x.doc} in ${cur}`} aria-invalid={x.errs.length > 0}
                        value={typed[x.doc]?.usd ?? ''} placeholder={rateN > 0 ? fx2(x.usd) : fx2(x.open)} onChange={(e) => setT(x.doc, 'usd', e.target.value)} /></td>
                      <td className="num"><input inputMode="decimal" className="fx-in" aria-label={`${x.doc} in LKR`} aria-invalid={x.errs.length > 0}
                        value={typed[x.doc]?.lkr ?? ''} placeholder={rateN > 0 && x.lkr != null ? fx2(x.lkr) : ''} onChange={(e) => setT(x.doc, 'lkr', e.target.value)} /></td>
                    </tr>
                    {x.errs.length > 0 && <tr className="fx-err"><td colSpan="4" role="alert">{x.doc}: {x.errs.join(' ')}</td></tr>}
                  </Fragment>
                ))}</tbody>
                <tfoot>
                  <tr><th scope="row">Total</th><td className="num">{fx2(calc.lines.reduce((a, x) => a + x.open, 0))}</td>
                    <td className="num">{rateN > 0 ? fx2(r2(calc.lines.reduce((a, x) => a + x.usd, 0))) : '–'}</td>
                    <td className="num">{rateN > 0 ? lkr(calc.sumLkr) : '–'}</td></tr>
                  <tr className="fx-recv"><th scope="row" colSpan="3">Receipt (LKR received)</th><td className="num">{lkr(calc.recv)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
          {calc.totalErrs.map((t) => <p key={t} className="error" role="alert">{t}</p>)}
          {calc.unapplied > 0 && <p className="hint">LKR {lkr(calc.unapplied)} of the receipt is left on the customer, unapplied.</p>}
          <p className="hint small">Type the {cur} and the LKR set off on each invoice; an empty box is worked out from the other and the rate. The LKR must equal {cur} × rate: a difference is shown in red and stops the save. Type the invoice&apos;s full {cur} amount when the customer paid it in full, so the invoice closes in BC; Business Central books the exchange difference.</p>
          {error && <p className="error" style={{ whiteSpace: 'pre-line' }}>{error}</p>}
          <div className="row">
            <button type="button" className="btn primary" disabled={busy || !calc.ok} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save the rate and amounts'}</button>
            {fx && <button type="button" className="btn ghost" disabled={busy} onClick={() => save(true)}>Back to LKR</button>}
            {fx && !stale && <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>}
            {!fx && !missing && <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>}
          </div>
        </>
      )}
    </div>
  );
}
