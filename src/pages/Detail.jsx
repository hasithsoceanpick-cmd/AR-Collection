import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { supabase, COLLECTION_SELECT, db, SCHEMA } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { lkr, ref, fmtDate, fmtDateTime, personName } from '../lib/format';
import { notReady, shownStatus } from '../lib/workflow';
import StatusStamp from '../components/StatusStamp';
import Progress from '../components/Progress';
import MapView, { directionsUrl } from '../components/MapView';
import CustomerPin from '../components/CustomerPin';
import SignedImage from '../components/SignedImage';
import DepositLink from '../components/DepositLink';
import StatementView from '../components/StatementView';
import Reminders from '../components/Reminders';
import ReceiptFiles from '../components/ReceiptFiles';
import {
  AssignPanel, CollectPanel, ReceivePanel, SplitPanel, CancelPanel, TransferReviewPanel, RelinkPanel, ReopenPanel, ReturnChequePanel,
  RejectPanel, ResubmitPanel, ChequeReadyPanel, DeleteAskedPanel, REJECTABLE, ParkedMatchPanel, SendBackPanel, canSendBack, ReopenCancelledPanel, canReopenCancelled, RecordAgain,
} from './actions';
import { useCardDraft, CardFacts, CardSetOffPanel, CardReviewPanel, CardReopenPanel } from './cardActions';
import { ReceiptCurrency, invCurrency, invOpen } from '../components/Currency';

export default function Detail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navNotice = useLocation().state?.notice;
  const { role, session, isAdmin } = useAuth();
  const uid = session.user.id;
  const [c, setC] = useState(undefined);
  const [cheques, setCheques] = useState([]);
  const [events, setEvents] = useState([]);
  const [deposit, setDeposit] = useState(null);
  const [line, setLine] = useState(null);
  const [depLines, setDepLines] = useState([]);
  const [replacement, setReplacement] = useState(null);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    const [a, b, e] = await Promise.all([
      db.from('collections').select(COLLECTION_SELECT).eq('id', id).maybeSingle(),
      db.from('cheques').select('*').eq('collection_id', id).order('id'),
      db.from('events').select('*, actor:profiles(full_name,email)').eq('collection_id', id).order('id'),
    ]);
    const col = a.data ?? null;
    setLoadError(a.error?.message || b.error?.message || e.error?.message || '');
    setC(col); setCheques(b.data ?? []); setEvents(e.data ?? []);
    if (!col) return;
    let lineId = col.kind === 'transfer' ? col.line_id : null;
    if (col.deposit_id) {
      const { data } = await db.from('deposits').select('*, account:bank_accounts(name), collections(id, customer_name, collected_amount)')
        .eq('id', col.deposit_id).maybeSingle();
      setDeposit(data);
      const dl = await db.from('bank_credits').select('*').eq('deposit_id', col.deposit_id).order('txn_date');
      setDepLines(dl.data ?? []);
    } else { setDeposit(null); setDepLines([]); }
    if (lineId) {
      const { data } = await db.from('bank_credits').select('*').eq('id', lineId).maybeSingle();
      setLine(data);
    } else setLine(null);
    if (col.status === 'returned') {
      const { data } = await db.from('collections').select('id, status').eq('replaces_id', col.id).neq('status', 'cancelled').maybeSingle();
      setReplacement(data);
    }
  }, [id]);

  const draft = useCardDraft(c);

  useEffect(() => {
    load();
    const ch = supabase.channel(`collection-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: SCHEMA, table: 'collections', filter: `id=eq.${id}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id, load]);

  if (c === undefined) return <p className="muted">Loading…</p>;
  if (loadError) return <div className="empty"><p className="error">Couldn't load this item: {loadError}</p><Link to={role === 'finance' || role === 'executive' ? '/collections' : '/'}>Back to collections</Link></div>;
  if (c === null) return (
    <div className="empty"><p>This item doesn't exist or isn't shared with you.</p><Link to={role === 'finance' || role === 'executive' ? '/collections' : '/'}>Back to collections</Link></div>
  );

  const isTransfer = c.kind === 'transfer';
  const isCard = c.kind === 'card';
  const isCheque = c.kind === 'cheque';
  const isDriver = role === 'driver' && (c.driver_id === uid || isAdmin);
  const isFinance = role === 'finance';
  // the receipt's invoices by currency: USD invoices of an indirect export show in USD (and the LKR set off once
  // finance has saved the rate), not as LKR
  const setCurs = [...new Set((c.settlement ?? []).map((s) => invCurrency(s)).filter(Boolean))];
  const setTotals = Object.entries((c.settlement ?? []).reduce((m, s) => {
    const k = invCurrency(s) ?? 'LKR'; m[k] = (m[k] ?? 0) + (invCurrency(s) ? invOpen(s) : Number(s.remaining_amount)); return m;
  }, {}));
  const setLkrOff = (c.settlement ?? []).filter((s) => s.fx_lkr).reduce((t, s) => t + Number(s.remaining_amount), 0);
  const isCreator = c.created_by === uid || isAdmin;
  const canEdit = isCheque && ((role === 'sales' && isCreator && c.status === 'submitted')
    || (isFinance && ['submitted', 'assigned'].includes(c.status)));
  const canCancel = (isFinance && ['submitted', 'assigned', 'collected', 'received', 'review', 'relink', 'rejected'].includes(c.status))
    || (role === 'sales' && isCreator && ['submitted', 'review', 'relink', 'parked'].includes(c.status));   // sent back: delete from the correction panel
  const canReject = isFinance && isCheque && REJECTABLE.includes(c.status);
  const canReturn = isFinance && isCheque && ['deposited', 'closed'].includes(c.status) && cheques.some((q) => !q.returned_at);
  const photosGone = Boolean(c.photos_deleted_at);
  const canEditFiles = (isTransfer || isCard) && c.created_by === uid && ['parked', 'review', 'relink', 'rejected'].includes(c.status);
  const sendBack = isFinance && canSendBack(c);
  const shownAmount = c.collected_amount ?? c.expected_amount;
  const reopenEv = c.reopened_at ? [...events].reverse().find((e) => e.action === 'reopened by Sales') : null;

  return (
    <section className="detail">

      <div className="slip">
        <div className="slip-top">
          <span className="slip-ref">{ref(c.id)} · {isTransfer ? 'Bank transfer' : isCard ? 'Card payment' : 'Cheque collection'}</span>
          <span className="slip-date">Recorded {fmtDate(c.created_at)} by {personName(c.creator)}</span>
        </div>
        <div className="slip-payee">
          <span className="slip-cap">Received from{c.customer_no ? `, customer ${c.customer_no}` : ''}</span>
          <h1>{c.customer_name}</h1>
        </div>
        <div className="slip-amount">
          <span className="slip-cap">{isTransfer ? 'Transferred' : isCard ? 'Paid by card' : c.collected_amount != null ? 'Collected' : 'Expected'}</span>
          <span className="slip-figure">LKR {lkr(shownAmount)}</span>
          {c.amount_changed && <span className="slip-changed">Expected LKR {lkr(c.expected_amount)}. The amount changed at collection.</span>}
        </div>
        {c.invoice_refs && <p className="slip-memo">Settling {c.invoice_refs}</p>}
        <div className="slip-stamp"><StatusStamp status={shownStatus(c)} big /></div>
      </div>

      <Progress status={c.status === 'rejected' ? c.rejected_from : c.status} kind={c.kind} />

      {c.notes?.startsWith('Practice scenario') && <div className="notice practice-notice">Practice scenario: real customer and real open invoices, made up to show this stage. Try the next step yourself.</div>}
      {navNotice && <div className="notice warn-notice">{navNotice}</div>}
      {c.status === 'cancelled' && <div className="notice">Cancelled {fmtDate(c.cancelled_at)}: {c.cancel_reason}</div>}
      {c.status === 'cancelled' && role === 'sales' && isCreator && c.cancelled_from === 'rejected' && c.cancelled_by === uid && <RecordAgain c={c} />}
      {c.status === 'cancelled' && role === 'sales' && isCreator && canReopenCancelled(c) && <ReopenCancelledPanel c={c} onDone={load} />}
      {c.reopened_at && ['parked', 'rejected'].includes(c.status) && reopenEv && (
        <div className="notice">Reopened {fmtDate(c.reopened_at)} by {personName(reopenEv.actor)}. {reopenEv.note}</div>
      )}
      {c.replaces_id && <div className="notice">This replaces returned collection <Link to={`/c/${c.replaces_id}`}>{ref(c.replaces_id)}</Link>.</div>}
      {c.status === 'returned' && (
        <div className="notice danger-notice">
          Cheque returned {fmtDate(c.returned_at)}: {c.return_reason}.{' '}
          {replacement ? <>Replacement: <Link to={`/c/${replacement.id}`}>{ref(replacement.id)}</Link>.</>
            : (isFinance || (role === 'sales' && isCreator)) ? <Link to={`/new?replaces=${c.id}`}>Raise a replacement collection</Link>
            : 'No replacement raised yet.'}
        </div>
      )}
      {c.status === 'relink' && <div className="notice">This transfer isn't linked to a bank line.</div>}
      {notReady(c) && !(role === 'sales' && isCreator) && (
        <div className="notice warn-notice">Cheque not ready: sent back to Sales on {fmtDate(c.rejected_at)}. {c.reject_note}
          {c.cheque_ready_on ? ` The customer said it will be ready on ${fmtDate(c.cheque_ready_on)}.` : ''} Waiting for Sales to say the cheque is ready.</div>
      )}
      {notReady(c) && (isFinance || (role === 'sales' && !isCreator)) && <ChequeReadyPanel c={c} onDone={load} asFinance hint={isFinance ? 'If the customer told finance, send it for collection without waiting for Sales.' : 'As the customer\'s follow-up owner you can send it for collection.'} />}
      {c.status === 'rejected' && !notReady(c) && !(role === 'sales' && isCreator) && (
        <div className="notice danger-notice">{c.reopened_at ? <>Reopened by Sales on {fmtDate(c.reopened_at)} after it was cancelled. Waiting for Sales to correct it and send it again.</>
          : <>Sent back to Sales by finance on {fmtDate(c.rejected_at)}: {c.reject_note}. Waiting for Sales to correct it and send it back.</>}
          {c.replaces_doc && <> Reverse <strong>{c.replaces_doc}</strong> in Business Central; the corrected receipt is exported under a new number.</>}</div>
      )}
      {c.status === 'rejected' && role === 'sales' && isCreator && <ResubmitPanel c={c} cheques={cheques} line={line} onDone={load} />}
      {c.status === 'rejected' && isFinance && c.delete_asked_at && <DeleteAskedPanel c={c} onDone={load} />}
      {c.status === 'parked' && <div className="notice">Parked: only you can see this. Finance sees it once you {isCard ? 'set it off against the merchant statement' : 'link the bank line'} and send it.</div>}

      {c.customer_no && !['cancelled', 'returned'].includes(c.status) && (isFinance || c.fx) && <ReceiptCurrency c={c} onDone={load} />}

      {/* The action for whoever is next */}
      {isCheque && (isFinance || (role === 'sales' && c.created_by === uid)) && ['submitted', 'assigned'].includes(c.status)
        && <AssignPanel c={c} onDone={load} bySales={!isFinance} />}
      {isCheque && (isDriver || isFinance) && c.status === 'assigned' && <CollectPanel c={c} onDone={load} asFinance={!isDriver} />}
      {isCheque && c.split_needed && !c.split_at && role === 'sales' && isCreator && cheques.length > 1 && <SplitPanel c={c} cheques={cheques} onDone={load} />}
      {isCheque && isFinance && c.status === 'collected' && <ReceivePanel c={c} onDone={load} />}
      {isCheque && c.split_needed && c.split_at && <SplitSummary cheques={cheques} auto={!c.split_by} />}
      {isCheque && (isDriver || isFinance) && c.status === 'received' && (
        <div className="action quiet">
          <Link className="btn primary" to="/deposits">Record the deposit slip</Link>
          <span className="hint">Deposits are recorded per slip, so several collections can go on one.</span>
        </div>
      )}
      {isCheque && isFinance && c.status === 'deposited' && deposit && !deposit.closed_at && <DepositLink deposit={deposit} onDone={load} />}
      {isCard && c.status === 'parked' && role === 'sales' && isCreator && <CardSetOffPanel c={c} onDone={load} />}
      {isCard && isFinance && c.status === 'review' && <CardReviewPanel c={c} draft={draft} onDone={load} />}
      {isTransfer && isFinance && c.status === 'review' && <TransferReviewPanel c={c} line={line} onDone={load} />}
      {isTransfer && c.status === 'relink' && (isFinance || (role === 'sales' && isCreator)) && <RelinkPanel c={c} onDone={load} />}
      {isTransfer && c.status === 'parked' && role === 'sales' && isCreator && (
        <>
          <ParkedMatchPanel c={c} onDone={load} lineId={Number(params.get('line')) || null} />
          <p><Link className="btn" to={`/transfer?edit=${c.id}`}>Edit the parked entry</Link></p>
        </>
      )}
      {isFinance && <Reminders id={c.id} watch={`${c.status}|${c.driver_id}|${c.split_at}|${c.updated_at}`} onDone={load} />}

      {(c.settlement?.length > 0 || c.settlement_instructions) && (
        <div className="facts">
          <h2>Settlement</h2>
          {c.settlement?.length > 0 && (
            <div className="table-wrap flat">
              <table className="table">
                <thead><tr><th>Document</th><th>Type</th><th>Posted</th><th>Due</th><th className="num">{setCurs.length ? 'Open' : 'Open LKR'}</th></tr></thead>
                <tbody>
                  {c.settlement.map((s) => {
                    const cur = invCurrency(s);
                    return (
                      <tr key={s.document_no}>
                        <td>{s.document_no}</td><td>{s.document_type || '—'}</td>
                        <td>{fmtDate(s.posting_date)}</td><td>{fmtDate(s.due_date)}</td>
                        <td className="num">{cur ? <>{cur} {lkr(invOpen(s))}{s.fx_lkr && <div className="muted small">LKR {lkr(s.remaining_amount)} set off</div>}</> : (setCurs.length ? `LKR ${lkr(s.remaining_amount)}` : lkr(s.remaining_amount))}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot><tr><td colSpan="4">Total of invoices</td>
                  <td className="num">{setTotals.map(([k, v]) => (setCurs.length ? `${k} ${lkr(v)}` : lkr(v))).join(' + ')}
                    {setLkrOff > 0 && <div className="muted small">LKR {lkr(setLkrOff)} set off</div>}</td></tr></tfoot>
              </table>
            </div>
          )}
          {c.settlement_instructions && <p className="quote">Instructions: {c.settlement_instructions}</p>}
        </div>
      )}

      {isTransfer && (
        <div className="facts">
          <h2>Bank</h2>
          {line ? (
            <dl>
              <dt>Received as</dt><dd>{c.pay_method === 'cheque' ? `Cheque deposited by the customer, cheque ${c.cheque_no}` : 'Bank transfer or online payment'}</dd>
              <dt>Account</dt><dd>{line.account_name}</dd>
              <dt>Bank date</dt><dd>{fmtDate(line.txn_date)}</dd>
              <dt>Narration</dt><dd>{line.narration}</dd>
              {line.reference && <><dt>Reference</dt><dd>{line.reference}</dd></>}
              <dt>Amount</dt><dd>LKR {lkr(line.credit)}</dd>
            </dl>
          ) : <p className="muted">Not linked to a bank line.</p>}
          <ReceiptFiles c={c} label="Receipt" short="receipt" kind="receipt" photosGone={photosGone} canEdit={canEditFiles} onDone={load} />
          {c.notes && <p className="quote">Notes: {c.notes}</p>}
        </div>
      )}

      {isCard && <CardFacts c={c} draft={draft} photosGone={photosGone} canEditFiles={canEditFiles} onDone={load} />}

      {isCheque && (
        <div className="facts">
          <h2>Where and who</h2>
          <dl>
            {c.location_text && <><dt>Address</dt><dd>{c.location_text}</dd></>}
            {c.contact_person && <><dt>Contact</dt><dd>{c.contact_person}</dd></>}
            {c.contact_phone && <><dt>Phone</dt><dd><a href={`tel:${c.contact_phone}`}>{c.contact_phone}</a></dd></>}
            {c.driver_id && <><dt>Driver</dt><dd>{personName(c.driver)}</dd></>}
            {c.collection_date && <><dt>Collection date</dt><dd>{fmtDate(c.collection_date)}</dd></>}
            {c.instructions && <><dt>Instructions</dt><dd>{c.instructions}</dd></>}
            {c.notes && <><dt>Notes from sales</dt><dd>{c.notes}</dd></>}
          </dl>
          {c.lat != null && c.lng != null ? (
            <>
              <MapView lat={c.lat} lng={c.lng} />
              <a className="btn" href={directionsUrl(c.lat, c.lng)} target="_blank" rel="noreferrer">Directions in Google Maps</a>
            </>
          ) : <p className="muted">No map pin was added.</p>}
        </div>
      )}
      {c.customer_no && ['finance', 'sales', 'driver', 'executive'].includes(role) && (
        <CustomerPin customerNo={c.customer_no} title="Customer's pin" from={c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng, id: c.id } : null} />
      )}

      {cheques.length > 0 && (
        <div className="facts">
          <h2>Cheques</h2>
          {c.collection_note && <p className="quote">Driver's note: {c.collection_note}</p>}
          <ul className="cheque-list">
            {cheques.map((q) => (
              <li key={q.id}>
                {!q.photo_path ? <div className="img-missing">No photo (imported record)</div>
                  : photosGone ? <div className="img-missing">Photo deleted after backup</div>
                  : <SignedImage path={q.photo_path} alt={`Cheque ${q.cheque_no}`} />}
                <div>
                  <strong>No. {q.cheque_no}</strong>
                  <span>{q.bank || 'Bank not given'}</span>
                  <span>Dated {fmtDate(q.cheque_date)}</span>
                  <span className="num">LKR {lkr(q.amount)}</span>
                  {q.returned_at && <span className="warn-text">Returned {fmtDate(q.returned_at)}: {q.return_reason}</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {deposit && (
        <div className="facts">
          <h2>Deposit slip D-{deposit.id}</h2>
          <dl>
            <dt>Account</dt><dd>{deposit.account?.name}</dd>
            <dt>Deposited on</dt><dd>{fmtDate(deposit.deposit_date)}</dd>
            {deposit.reference && <><dt>Reference</dt><dd>{deposit.reference}</dd></>}
            <dt>Slip total</dt><dd>LKR {lkr(deposit.slip_total)}</dd>
            <dt>On this slip</dt>
            <dd>{deposit.collections.map((x, i) => <span key={x.id}>{i > 0 && ', '}<Link to={`/c/${x.id}`}>{ref(x.id)}</Link> {x.customer_name}</span>)}</dd>
            <dt>In the bank</dt>
            <dd>{depLines.length ? depLines.map((l) => <div key={l.id}>{fmtDate(l.txn_date)}, {l.narration}, LKR {lkr(l.credit)}</div>) : 'Not matched yet'}</dd>
          </dl>
          <div className="slip-photo">
            {!deposit.slip_path ? <div className="img-missing">No slip photo (imported record)</div>
              : photosGone ? <div className="img-missing">Photo deleted after backup</div> : <SignedImage path={deposit.slip_path} alt="Deposit slip" />}
          </div>
        </div>
      )}
      {!deposit && c.deposit_slip_path && (
        <div className="facts">
          <h2>Earlier deposit slip</h2>
          <div className="slip-photo">{photosGone ? <div className="img-missing">Photo deleted after backup</div> : <SignedImage path={c.deposit_slip_path} alt="Deposit slip" />}</div>
        </div>
      )}

      {(isFinance || role === 'executive') && ((isTransfer && c.line_id && c.status !== 'review') || (deposit?.closed_at && depLines.length > 0)) && (
        <details className="facts stmt-details">
          <summary>Show on the bank statement</summary>
          <StatementView accountId={isTransfer ? c.account_id : deposit.account_id}
            highlightIds={isTransfer ? [c.line_id] : depLines.map((l) => l.id)}
            focusDate={isTransfer ? line?.txn_date : depLines[0]?.txn_date} />
        </details>
      )}

      <div className="facts">
        <h2>History</h2>
        <ol className="timeline">
          {events.map((e) => (
            <li key={e.id}>
              <span className="t-when">{fmtDateTime(e.created_at)}</span>
              <span className="t-what"><strong>{personName(e.actor)}</strong> {e.action}{e.note ? `: ${e.note}` : ''}</span>
            </li>
          ))}
        </ol>
      </div>

      {(canEdit || canCancel || canReturn || canReject || sendBack || (isFinance && c.status === 'closed')) && (
        <div className="quiet-actions">
          {canEdit && <Link className="btn ghost" to={`/c/${c.id}/edit`}>Edit details</Link>}
          {isFinance && c.status === 'closed' && !isCard && <ReopenPanel c={c} onDone={load} />}
          {isFinance && c.status === 'closed' && isCard && <CardReopenPanel c={c} draft={draft} onDone={load} />}
          {canReturn && <ReturnChequePanel c={c} cheques={cheques.filter((q) => !q.returned_at)} onDone={load} />}
          {canReject && <RejectPanel c={c} onDone={load} />}
          {sendBack && <SendBackPanel c={c} onDone={load} />}
          {canCancel && <CancelPanel c={c} onDone={load} />}
        </div>
      )}
    </section>
  );
}

function SplitSummary({ cheques, auto }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    db.from('cheque_allocations').select('cheque_id, document_no, amount').in('cheque_id', cheques.map((q) => q.id)).order('id')
      .then(({ data }) => setRows(data ?? []));
  }, [cheques]);
  if (!rows) return null;
  return (
    <div className="facts">
      <h2>{auto ? 'Invoices shared across the cheques' : "Sales' split of invoices across the cheques"}</h2>
      {auto && <p className="hint">The cheques add up to the invoices Sales gave, so the app shared them out: a cheque for exactly an invoice's amount pays that invoice, the rest in order.</p>}
      <ul className="plain">{cheques.map((q) => (
        <li key={q.id}>Cheque {q.cheque_no} (LKR {lkr(q.amount)}): {rows.filter((r) => r.cheque_id === q.id).map((r) => `${r.document_no} ${lkr(r.amount)}`).join(', ') || 'nothing'}</li>
      ))}</ul>
    </div>
  );
}
