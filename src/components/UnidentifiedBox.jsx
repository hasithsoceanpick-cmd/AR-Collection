import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../lib/supabase';
import { lkr, fmtDay } from '../lib/format';
import { FINANCE_ONLY } from '../lib/payhere';
import { writeXlsx, boardTable, COMPANY } from '../lib/xlsxStyled';

// Age groups for money in the bank not yet identified: these should clear within days.
export const AGES = [
  { key: 'a7', label: '0–7 days', max: 7 },
  { key: 'a14', label: '8–14 days', max: 14 },
  { key: 'a30', label: '15–30 days', max: 30 },
  { key: 'a60', label: '31–60 days', max: 60 },
  { key: 'a60p', label: 'Over 60 days', max: Infinity },
];
const DAY = 86400000;
const daysOf = (d, today) => Math.max(0, Math.round((new Date(`${today}T00:00:00`) - new Date(`${String(d).slice(0, 10)}T00:00:00`)) / DAY));
const ageOf = (n) => AGES.find((a) => n <= a.max);
const isCard = (l) => FINANCE_ONLY.test(l.narration ?? '');
const kindOf = (l) => (isCard(l) ? 'Card / PayHere settlement' : 'Receipt');

// Bank by bank: lines, amount, oldest, and the amount in each age group.
export function summarise(lines, today) {
  const m = new Map();
  for (const l of lines) {
    const k = l.account_name;
    if (!m.has(k)) m.set(k, { bank: k, n: 0, amount: 0, oldest: null, card_n: 0, card: 0, ...Object.fromEntries(AGES.map((a) => [a.key, 0])) });
    const b = m.get(k); const d = daysOf(l.txn_date, today); const amt = Number(l.credit);
    b.n += 1; b.amount += amt; b[ageOf(d).key] += amt; b.oldest = Math.max(b.oldest ?? 0, d);
    if (isCard(l)) { b.card_n += 1; b.card += amt; }
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}

export async function downloadUnidentified(lines, today) {
  const sub = `Receipts in the bank not yet identified as at ${fmtDay(today)} · ${lines.length} lines · card and PayHere settlements are marked (finance clears them)`;
  const banks = summarise(lines, today);
  const title = 'Unidentified bank receipts';
  const summary = boardTable({ name: 'By bank', title: `${title}: by bank`, sub,
    cols: [['Bank', 'text', 22], ['Lines', 'int', 8], ['Amount', 'money', 16], ...AGES.map((a) => [a.label, 'money', 14]), ['Oldest (days)', 'int', 10], ['of which card / PayHere', 'money', 16]],
    rows: banks.map((b) => [b.bank, b.n, b.amount, ...AGES.map((a) => b[a.key]), b.oldest, b.card]),
    total: ['Total', banks.reduce((x, b) => x + b.n, 0), banks.reduce((x, b) => x + b.amount, 0), ...AGES.map((a) => banks.reduce((x, b) => x + b[a.key], 0)),
      Math.max(0, ...banks.map((b) => b.oldest ?? 0)), banks.reduce((x, b) => x + b.card, 0)] });
  const rows = [];
  for (const b of banks) {
    const ls = lines.filter((l) => l.account_name === b.bank).sort((x, y) => String(x.txn_date).localeCompare(String(y.txn_date)));
    rows.push({ group: `${b.bank} · ${b.n} line${b.n === 1 ? '' : 's'}` });
    for (const l of ls) {
      const d = daysOf(l.txn_date, today); const ag = ageOf(d);
      rows.push([l.txn_date, l.narration, l.reference || l.cheque_no || '', kindOf(l), Number(l.credit), d, ag.label, ...AGES.map((a) => (a.key === ag.key ? Number(l.credit) : null))]);
    }
    rows.push({ sub: b.bank, values: [null, null, null, null, b.amount, null, null, ...AGES.map((a) => b[a.key])] });
  }
  const tx = boardTable({ name: 'Transactions', title: `${title}: transaction by transaction`, sub,
    cols: [['Date', 'date', 11], ['Particulars', 'text', 40], ['Reference / cheque', 'text', 18], ['Type', 'text', 16], ['Amount', 'money', 15], ['Days', 'int', 7], ['Age', 'text', 12],
      ...AGES.map((a) => [a.label, 'money', 13])],
    rows, total: [null, null, null, null, lines.reduce((x, l) => x + Number(l.credit), 0), null, null, ...AGES.map((a) => banks.reduce((x, b) => x + b[a.key], 0))] });
  return writeXlsx(`Unidentified bank receipts ${today}.xlsx`, [summary, tx], { title, company: COMPANY });
}

// Today: one box with the total not identified; it opens a bank-by-bank summary with the Excel download.
export default function UnidentifiedBox({ q, today }) {
  const ref = useRef(null);
  const [lines, setLines] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const n = Number(q?.count ?? 0);
  const oldest = q?.oldest ? daysOf(q.oldest, today) : null;
  useEffect(() => {
    const d = ref.current; if (!d) return undefined;
    const close = () => setError('');
    d.addEventListener('close', close);
    return () => d.removeEventListener('close', close);
  }, []);
  async function open() {
    ref.current?.showModal?.();
    setError('');
    try {
      const r = await db.from('bank_credits').select('*').is('link_kind', null).order('txn_date').limit(5000);
      if (r.error) throw new Error(r.error.message);
      setLines(r.data ?? []);
    } catch (e) { setError(e.message); }
  }
  async function download() {
    setBusy(true);
    try { await downloadUnidentified(lines, today); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const banks = lines ? summarise(lines, today) : [];
  const tot = (k) => banks.reduce((x, b) => x + b[k], 0);
  return (
    <>
      <button type="button" className={`t-unid${n ? '' : ' t-unid-zero'}`} onClick={open} aria-haspopup="dialog">
        <small>Unidentified bank receipts</small>
        <strong>LKR {lkr(q?.amount ?? 0)}</strong>
        <small>{n ? `${n} line${n === 1 ? '' : 's'} · oldest ${oldest} day${oldest === 1 ? '' : 's'}` : 'Everything is identified'}</small>
      </button>
      <dialog ref={ref} className="t-dialog" aria-labelledby="unid-title">
        <div className="t-dialog-head">
          <h2 id="unid-title">Unidentified bank receipts</h2>
          <button type="button" className="link" onClick={() => ref.current?.close()} aria-label="Close">Close</button>
        </div>
        <p className="muted small">Money in the bank not yet matched to a receipt or tagged, as at {fmtDay(today)}. Card and PayHere settlements clear when finance adds their statement or payout.</p>
        {error && <p className="error small">{error}</p>}
        {!lines && !error && <p className="muted">Loading…</p>}
        {lines && (
          <>
            <div className="table-wrap flat">
              <table className="table t-unid-table">
                <thead><tr><th>Bank</th><th className="num">Lines</th><th className="num">Amount</th>{AGES.map((a) => <th key={a.key} className="num">{a.label}</th>)}<th className="num">Oldest</th></tr></thead>
                <tbody>{banks.map((b) => (
                  <tr key={b.bank}>
                    <th scope="row">{b.bank}{b.card_n > 0 && <div className="muted small">{b.card_n} card / PayHere: {lkr(b.card)}</div>}</th>
                    <td className="num">{b.n}</td><td className="num"><strong>{lkr(b.amount)}</strong></td>
                    {AGES.map((a) => <td key={a.key} className={`num${a.max > 30 && b[a.key] > 0 ? ' bad-text' : ''}`}>{b[a.key] ? lkr(b[a.key]) : '–'}</td>)}
                    <td className="num">{b.oldest} d</td>
                  </tr>
                ))}</tbody>
                <tfoot><tr><th scope="row">Total</th><td className="num">{tot('n')}</td><td className="num"><strong>{lkr(tot('amount'))}</strong></td>
                  {AGES.map((a) => <td key={a.key} className="num"><strong>{tot(a.key) ? lkr(tot(a.key)) : '–'}</strong></td>)}
                  <td className="num">{Math.max(0, ...banks.map((b) => b.oldest ?? 0))} d</td></tr></tfoot>
              </table>
            </div>
            <div className="btn-row t-dialog-act">
              <button type="button" className="btn primary" onClick={download} disabled={busy || !lines.length}>{busy ? 'Preparing…' : 'Download transactions (Excel)'}</button>
              <Link className="btn" to="/money-in" onClick={() => ref.current?.close()}>Open Money in</Link>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
