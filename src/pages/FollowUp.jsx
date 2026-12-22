import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useSticky } from '../lib/sticky';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { BUCKETS } from '../lib/aging';
import { PROMISE, ACTIVE, dmy, outcomeLabel, channelLabel, addDays, daysBetween, zero, payMethodLabel } from '../lib/followup';
import LedgerStatus from '../components/LedgerStatus';
import NotesList from '../components/NotesList';
import InvoiceNotes from '../components/InvoiceNotes';
import { writeXlsx, boardTable, COMPANY } from '../lib/xlsxStyled';
import { meetingSheets } from '../lib/arMeeting';
import MeetingUpload from '../components/MeetingUpload';

const OVERDUE = BUCKETS.filter((b) => b.key !== 'not_due');

const QUICK = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Next action due', test: (r, t) => r.next_action_on && r.next_action_on <= t },
  { key: 'stale', label: 'No contact in 7+ days', test: (r, t) => !r.last_contact || daysBetween(r.last_contact.at.slice(0, 10), t) >= 7 },
  { key: 'week', label: 'Promise due this week', test: (r, t) => r.promise && ACTIVE.includes(r.promise.status) && r.promise.promised_on <= addDays(t, 7) },
  { key: 'broken', label: 'Broken promise', test: (r) => r.broken_60 > 0 },
  { key: 'disputed', label: 'Disputed', test: (r) => r.disputes_n > 0 },
  { key: 'over90', label: 'Over 90 days', test: (r) => !zero(r.over90) },
  { key: 'outer', label: 'Past the outer limit', test: (r) => r.window && !zero(r.beyond) },
  { key: 'window', label: 'Within the credit window', test: (r) => r.window && zero(r.beyond) },
  { key: 'flags', label: 'In credit or over limit', test: (r) => r.in_credit || r.over_limit },
];

// The overdue amount with a small bar of its buckets.
function OverdueCell({ r }) {
  const parts = OVERDUE.map((b) => ({ ...b, v: Math.max(0, Number(r[b.key])) })).filter((b) => b.v > 0);
  return (
    <>
      <strong className="num-strong">{lkr(r.overdue)}</strong>
      <span className="fu-bar" role="img" aria-label={parts.map((b) => `${b.label}: ${lkr(b.v)}`).join(', ')}>
        {parts.map((b) => <i key={b.key} className={`b-${b.key}`} style={{ flexGrow: b.v }} title={`${b.label}: LKR ${lkr(b.v)}`} />)}
      </span>
      <span className="muted small">oldest {r.oldest} day{r.oldest === 1 ? '' : 's'}{!zero(r.over90) ? ` · 90+ ${lkr(r.over90)}` : ''}</span>
    </>
  );
}

const KIND = { cheque: 'Cheque', transfer: 'Transfer', card: 'Card', cash: 'Cash', payhere: 'PayHere' };
const BOX_TITLE = { overdue: 'Overdue invoices', net: 'Net to chase, customer by customer', on_way: 'Money on its way', disputed: 'Disputed', action: 'Next action due' };

// The list behind a box: every line adds up to the box above it, for the customers shown.
// Every column sorts: click its heading (again to turn the order round).
const ageText = (d) => (d == null || d <= 0 ? '–' : `${d} day${d === 1 ? '' : 's'}`);
const cmp = (a, b) => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
};

export function BoxList({ box, shown, details, t, filterText, onClose }) {
  const [sort, setSort] = useState({ col: null, dir: 1 });
  const [marks, setMarks] = useState(null);   // per invoice: latest remark, open note, running promise date
  useEffect(() => { setSort({ col: null, dir: 1 }); }, [box]);
  useEffect(() => { if (!details) setMarks(null); }, [details]);
  useEffect(() => {
    if (box !== 'overdue' || marks) return;
    rpc('cc_ar_invoice_marks').then((l) => setMarks(Object.fromEntries((l ?? []).map((m) => [`${m.customer_no}|${m.doc_no}`, m])))).catch(() => setMarks({}));
  }, [box, marks]);
  const mk = (x) => marks?.[`${x.customer_no}|${x.document_no}`] ?? {};
  const nos = new Set(shown.map((r) => r.customer_no));
  const name = Object.fromEntries(shown.map((r) => [r.customer_no, r.name]));
  const cust = (no) => <><Link to={`/customer/${encodeURIComponent(no)}#follow-up`}>{name[no] ?? no}</Link><div className="muted small">{no}</div></>;
  const sum = (list, k) => list.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const N = (v) => (v == null || v === '' ? null : Number(v));
  // cols: [heading, sort value (x), cell (x), number column?]
  let cols; let list; let extraRows = []; let foot; let excel; let note = null;
  if (box === 'overdue') {
    list = (details?.invoices ?? []).filter((x) => nos.has(x.customer_no));
    cols = [
      ['Customer', (x) => name[x.customer_no] ?? x.customer_no, (x) => cust(x.customer_no)],
      ['Invoice', (x) => x.document_no, (x) => x.document_no],
      ['Invoice date', (x) => x.posting_date, (x) => dmy(x.posting_date)],
      ['Due', (x) => x.due_date, (x) => dmy(x.due_date)],
      ['Days past due', (x) => N(x.days_late), (x) => x.days_late, true],
      ['Overdue', (x) => N(x.remaining), (x) => lkr(x.remaining), true],
      ['Promise running', (x) => N(x.running), (x) => (zero(x.running) ? '–' : lkr(x.running)), true],
      ['Broken', (x) => N(x.broken), (x) => (zero(x.broken) ? '–' : lkr(x.broken)), true],
      ['No promise', (x) => N(x.none), (x) => (zero(x.none) ? '–' : lkr(x.none)), true],
      ['Note', (x) => mk(x).note ?? null, (x) => (mk(x).note ? <span className="small">{mk(x).note}</span> : <span className="muted">–</span>)],
      ['Remarks', (x) => mk(x).remark ?? null, (x) => (mk(x).remark ? <span className="small" title={`${mk(x).remark_by ?? ''} ${mk(x).remark_at ? dmy(mk(x).remark_at.slice(0, 10)) : ''}`}>{mk(x).remark}</span> : <span className="muted">–</span>)]];
    foot = ['Total', `${list.length} invoices`, '', '', '', lkr(sum(list, 'remaining')), lkr(sum(list, 'running')), lkr(sum(list, 'broken')), lkr(sum(list, 'none')), '', ''];
    note = 'Note: the latest open note on the invoice. Remarks: the latest remark (from the meeting Excel or the invoice line). The Excel is the AR meeting sheet: fill in Promise date, Note and Remarks, then upload it with “Upload meeting Excel”.';
    excel = (l) => ({ cols: [['Customer', 'text', 28], ['No.', 'text', 10], ['Invoice', 'text', 14], ['Invoice date', 'date', 11], ['Due', 'date', 11], ['Days past due', 'int', 9], ['Overdue', 'money', 15], ['Promise running', 'money', 15], ['Broken', 'money', 15], ['No promise', 'money', 15]],
      rows: l.map((x) => [name[x.customer_no] ?? x.customer_no, x.customer_no, x.document_no, x.posting_date, x.due_date, x.days_late, x.remaining, x.running, x.broken, x.none]) });
  } else if (box === 'net') {
    list = shown.map((r) => ({ ...r, raw: Number(r.overdue) - Number(r.on_way) + Number(r.credits) - Number(r.disputed) }));
    const floored = list.filter((r) => r.raw < -0.005);
    cols = [
      ['Customer', (r) => r.name ?? r.customer_no, (r) => cust(r.customer_no)],
      ['Age (days past due)', (r) => N(r.oldest), (r) => ageText(r.oldest), true],
      ['Overdue', (r) => N(r.overdue), (r) => lkr(r.overdue), true],
      ['Money on its way', (r) => N(r.on_way), (r) => (zero(r.on_way) ? '–' : `−${lkr(r.on_way)}`), true],
      ['Unapplied credits', (r) => N(r.credits), (r) => (zero(r.credits) ? '–' : lkr(r.credits)), true],
      ['Disputed', (r) => N(r.disputed), (r) => (zero(r.disputed) ? '–' : `−${lkr(r.disputed)}`), true],
      ['Net to chase', (r) => N(r.net), (r) => <>{lkr(r.net)}{r.raw < -0.005 && <div className="muted small">{lkr(r.raw)} → 0</div>}</>, true]];
    const neg = (v) => (zero(v) ? '–' : `−${lkr(v)}`);
    foot = ['Total', '', lkr(sum(list, 'overdue')), neg(sum(list, 'on_way')), zero(sum(list, 'credits')) ? '–' : lkr(sum(list, 'credits')), neg(sum(list, 'disputed')), lkr(sum(list, 'net'))];
    note = <>Age is how many days past its due date (the end of the customer&apos;s credit period) the customer&apos;s oldest overdue invoice is.
      {floored.length > 0 && <> {floored.length} customer{floored.length === 1 ? ' has' : 's have'} more on the way or in credit than overdue (LKR {lkr(-floored.reduce((a, r) => a + r.raw, 0))} in all); each counts as 0, not below.</>}</>;
    excel = (l) => ({ cols: [['Customer', 'text', 30], ['No.', 'text', 10], ['Age (days past due)', 'int', 11], ['Overdue', 'money', 15], ['Money on its way', 'money', 15], ['Unapplied credits', 'money', 15], ['Disputed', 'money', 15], ['Net to chase', 'money', 15]],
      rows: l.map((r) => [r.name, r.customer_no, r.oldest > 0 ? r.oldest : null, r.overdue, -Number(r.on_way), r.credits, -Number(r.disputed), r.net]) });
  } else if (box === 'on_way') {
    list = (details?.on_way ?? []).filter((x) => nos.has(x.customer_no));
    cols = [
      ['Customer', (x) => name[x.customer_no] ?? x.customer_no, (x) => cust(x.customer_no)],
      ['Receipt', (x) => x.ref, (x) => (x.src === 'collection' ? <Link to={`/c/${x.id}`}>{x.ref}</Link> : x.ref)],
      ['Type', (x) => KIND[x.kind] ?? x.kind, (x) => KIND[x.kind] ?? x.kind],
      ['Status', (x) => x.status, (x) => x.status],
      ['Recorded', (x) => x.at, (x) => dmy(x.at)],
      ['By', (x) => x.by ?? '', (x) => x.by ?? ''],
      ['BC document', (x) => (x.docs ?? []).join(', '), (x) => (x.docs ?? []).join(', ') || '–'],
      ['Amount', (x) => N(x.amount), (x) => lkr(x.amount), true]];
    foot = ['Total', `${list.length} receipts`, '', '', '', '', '', lkr(sum(list, 'amount'))];
    note = 'Receipts in the app not in BC yet, parked transfers, card, cash and PayHere. A BC number means it was exported but isn’t in the latest ledger upload.';
    excel = (l) => ({ cols: [['Customer', 'text', 28], ['No.', 'text', 10], ['Receipt', 'text', 14], ['Type', 'text', 10], ['Status', 'text', 12], ['Recorded', 'date', 11], ['By', 'text', 12], ['BC document', 'text', 16], ['Amount', 'money', 15]],
      rows: l.map((x) => [name[x.customer_no] ?? x.customer_no, x.customer_no, x.ref, KIND[x.kind] ?? x.kind, x.status, x.at?.slice(0, 10), x.by, (x.docs ?? []).join(', '), x.amount]) });
  } else if (box === 'disputed') {
    list = (details?.disputes ?? []).filter((x) => nos.has(x.customer_no));
    const capped = shown.map((r) => ({ r, d: sum(list.filter((x) => x.customer_no === r.customer_no), 'counted') })).filter(({ r, d }) => d - Number(r.disputed) > 0.005);
    cols = [
      ['Customer', (x) => name[x.customer_no] ?? x.customer_no, (x) => cust(x.customer_no)],
      ['Invoices', (x) => (x.invoices ?? []).join(', '), (x) => (x.invoices ?? []).join(', ') || '–'],
      ['Reason', (x) => x.reason, (x) => x.reason.replace(/_/g, ' ')],
      ['With', (x) => x.owner_role, (x) => x.owner_role],
      ['Opened', (x) => x.opened, (x) => dmy(x.opened)],
      ['Disputed', (x) => N(x.amount), (x) => lkr(x.amount), true],
      ['Counted (overdue on it)', (x) => N(x.counted), (x) => lkr(x.counted), true]];
    extraRows = capped.map(({ r, d }) => [cust(r.customer_no), '', 'Capped at the customer’s overdue', '', '', '', `−${lkr(d - Number(r.disputed))}`]);
    foot = ['Total', `${list.length} disputes`, '', '', '', lkr(sum(list, 'amount')), lkr(sum(shown, 'disputed'))];
    note = 'A dispute counts the overdue amount on its invoices, up to the disputed amount.';
    excel = (l) => ({ cols: [['Customer', 'text', 28], ['No.', 'text', 10], ['Invoices', 'text', 18], ['Reason', 'text', 16], ['With', 'text', 10], ['Opened', 'date', 11], ['Disputed', 'money', 15], ['Counted', 'money', 15]],
      rows: [...l.map((x) => [name[x.customer_no] ?? x.customer_no, x.customer_no, (x.invoices ?? []).join(', '), x.reason.replace(/_/g, ' '), x.owner_role, x.opened?.slice(0, 10), x.amount, x.counted]),
        ...capped.map(({ r, d }) => [r.name, r.customer_no, '', 'Capped at overdue', '', null, null, -(d - Number(r.disputed))])] });
  } else {
    list = shown.filter((r) => r.next_action_on && r.next_action_on <= t);
    const broken = (details?.broken ?? []).filter((x) => nos.has(x.customer_no));
    cols = [
      ['Customer', (r) => r.name ?? r.customer_no, (r) => cust(r.customer_no)],
      ['Next action', (r) => r.next_action_on, (r) => dmy(r.next_action_on)],
      ['Last contact', (r) => r.last_contact?.at ?? null, (r) => (r.last_contact ? `${dmy(r.last_contact.at.slice(0, 10))} · ${outcomeLabel(r.last_contact.outcome)}` : 'Never')],
      ['Owner', (r) => r.owner ?? 'Unassigned', (r) => r.owner ?? 'Unassigned'],
      ['Age (days past due)', (r) => N(r.oldest), (r) => ageText(r.oldest), true],
      ['Overdue', (r) => N(r.overdue), (r) => lkr(r.overdue), true],
      ['Net to chase', (r) => N(r.net), (r) => lkr(r.net), true]];
    foot = ['Total', `${list.length} customers`, '', '', '', lkr(sum(list, 'overdue')), lkr(sum(list, 'net'))];
    excel = (l) => ({ cols: [['Customer', 'text', 30], ['No.', 'text', 10], ['Next action', 'date', 11], ['Last contact', 'date', 11], ['Owner', 'text', 14], ['Age (days past due)', 'int', 11], ['Overdue', 'money', 15], ['Net to chase', 'money', 15]],
      rows: l.map((r) => [r.name, r.customer_no, r.next_action_on, r.last_contact?.at?.slice(0, 10), r.owner ?? 'Unassigned', r.oldest > 0 ? r.oldest : null, r.overdue, r.net]),
      extra: { name: 'Broken promises', title: 'Broken promises in the last 60 days', cols: [['Customer', 'text', 30], ['No.', 'text', 10], ['Invoices', 'text', 18], ['Made', 'date', 11], ['By', 'text', 12], ['Promised date', 'date', 11], ['Promised', 'money', 15], ['Received', 'money', 15], ['Short', 'money', 15]],
        rows: broken.map((x) => [name[x.customer_no] ?? x.customer_no, x.customer_no, (x.invoices ?? []).join(', '), x.made_on, x.by, x.promised_on, x.amount, x.received, Number(x.amount) - Number(x.received)]) } });
    note = broken.length ? (
      <>
        <strong>Broken promises in the last 60 days ({broken.length})</strong>
        <ul className="fu-boxbroken">{broken.map((x) => <li key={x.id}><Link to={`/customer/${encodeURIComponent(x.customer_no)}#follow-up`}>{name[x.customer_no] ?? x.customer_no}</Link>
          {' '}LKR {lkr(x.amount)} by {dmy(x.promised_on)}, LKR {lkr(x.received)} in{(x.invoices ?? []).length ? ` · ${x.invoices.join(', ')}` : ''}</li>)}</ul>
      </>) : null;
  }
  const sorted = sort.col == null ? list : [...list].sort((a, b) => sort.dir * cmp(cols[sort.col][1](a), cols[sort.col][1](b)) || cmp(name[a.customer_no] ?? a.name, name[b.customer_no] ?? b.name));
  const by = (i) => setSort((s) => (s.col === i ? { col: i, dir: -s.dir } : { col: i, dir: cols[i][3] ? -1 : 1 }));   // numbers start biggest first
  async function download() {
    if (box === 'overdue') {
      const inv = list.map((x) => ({ ...x, name: name[x.customer_no] ?? x.customer_no }));
      await writeXlsx(`AR follow-up - Overdue invoices ${t}.xlsx`, meetingSheets({ invoices: inv, marks: marks ?? {}, t, filterText }), { title: 'Overdue invoices', company: COMPANY });
      return;
    }
    const sub = `As at ${dmy(t)} · ${filterText}${sort.col != null ? ` · sorted by ${cols[sort.col][0]}` : ''}`;
    const ex = excel(sorted);
    const sheets = [boardTable({ name: BOX_TITLE[box].slice(0, 31), title: BOX_TITLE[box], sub, cols: ex.cols, rows: ex.rows })];
    if (ex.extra) sheets.push(boardTable({ name: ex.extra.name, title: ex.extra.title, sub, cols: ex.extra.cols, rows: ex.extra.rows }));
    await writeXlsx(`AR follow-up - ${BOX_TITLE[box]} ${t}.xlsx`, sheets, { title: BOX_TITLE[box], company: COMPANY });
  }
  const isNum = (i) => Boolean(cols[i]?.[3]);
  return (
    <div className="mi-card fu-boxlist">
      <div className="mi-head"><div><h2>{BOX_TITLE[box]}</h2><span className="muted small">Adds up to the box above · {filterText} · click a heading to sort</span></div>
        <div className="btn-row"><button type="button" className="btn small" onClick={download} disabled={(!details && box !== 'net' && box !== 'action') || (box === 'overdue' && !marks)}>Download Excel</button>
          <button type="button" className="link small" onClick={onClose}>Close</button></div></div>
      {!details && box !== 'net' ? <p className="muted fu-pad">Loading…</p> : (
        <div className="table-wrap flat">
          <table className="table fu-table">
            <thead><tr>{cols.map(([h], i) => (
              <th key={h} className={isNum(i) ? 'num' : ''} aria-sort={sort.col === i ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                <button type="button" className="fu-sort" onClick={() => by(i)}>{h}<span className="fu-sort-mark" aria-hidden="true">{sort.col === i ? (sort.dir > 0 ? '▲' : '▼') : '↕'}</span></button>
              </th>))}</tr></thead>
            <tbody>{sorted.length || extraRows.length ? <>
              {sorted.map((x, ri) => <tr key={ri}>{cols.map(([h, , cell], i) => <td key={h} data-label={h} className={isNum(i) ? 'num' : ''}>{cell(x)}</td>)}</tr>)}
              {extraRows.map((cells, ri) => <tr key={`x${ri}`}>{cells.map((c, i) => <td key={i} data-label={cols[i][0]} className={isNum(i) ? 'num' : ''}>{c}</td>)}</tr>)}
            </> : <tr><td colSpan={cols.length} className="muted">Nothing here.</td></tr>}</tbody>
            <tfoot><tr>{foot.map((c, i) => (i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i} className={isNum(i) ? 'num' : ''}><strong>{c}</strong></td>))}</tr></tfoot>
          </table>
        </div>
      )}
      {note && <div className="fu-pad small">{note}</div>}
    </div>
  );
}

// Customers finance has taken off AR follow-up, with why.
function HiddenList({ list }) {
  if (!list?.length) return null;
  return (
    <details className="notice fu-hidden">
      <summary><strong>{list.length} customer{list.length === 1 ? ' is' : 's are'} hidden from AR follow-up</strong>: not followed up, and left out of every total here. Unhide on the customer&apos;s page.</summary>
      <ul>{list.map((c) => <li key={c.customer_no}><Link to={`/customer/${encodeURIComponent(c.customer_no)}#follow-up`}>{c.name}</Link>
        <span className="muted small"> {c.customer_no} · overdue {lkr(c.overdue)} · {c.reason} ({c.by ?? 'set up'}, {dmy(c.at.slice(0, 10))})</span></li>)}</ul>
    </details>
  );
}

function Settings({ data, onDone }) {
  const [days, setDays] = useState(String(data.settings.retail_overdue_days));
  const [grace, setGrace] = useState(String(data.settings.grace_days));
  const [alertDays, setAlertDays] = useState(null);   // days before the due date Sales are reminded (075)
  useEffect(() => { rpc('cc_ar_due_soon').then((x) => setAlertDays(String(x?.days ?? 3))).catch(() => setAlertDays(null)); }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      await rpc('cc_ar_settings_set', { p_retail_days: Number(days), p_grace_days: Number(grace) });
      if (alertDays != null) await rpc('cc_ar_due_alert_set', { p_days: Number(alertDays) });
      await onDone();
    }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <form className="fu-settings" onSubmit={save}>
      <label className="field"><span className="flabel">Retail customers (RT-/WEB- invoices only) join the list after</span>
        <span className="row"><input type="number" min="0" max="365" value={days} onChange={(e) => setDays(e.target.value)} aria-label="Days overdue" /> days overdue</span></label>
      <label className="field"><span className="flabel">A promise is broken this many days after its date</span>
        <span className="row"><input type="number" min="0" max="14" value={grace} onChange={(e) => setGrace(e.target.value)} aria-label="Grace days" /> days</span></label>
      {alertDays != null && (
        <label className="field"><span className="flabel">Remind Sales before an invoice falls due</span>
          <span className="row"><input type="number" min="0" max="30" value={alertDays} onChange={(e) => setAlertDays(e.target.value)} aria-label="Days before the due date" /> days before, and on the day (0 = off)</span></label>
      )}
      <button className="btn small primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      {err && <p className="error small">{err}</p>}
    </form>
  );
}

// AR follow-up worklist: every local customer with an overdue balance, highest priority first.
// staff: the staff purchases accounts instead (finance only), which are kept off the main list.
export default function FollowUp({ staff = false }) {
  const { reloadToday } = useOutletContext() ?? {};
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useSticky('q', '');
  const [seg, setSeg] = useSticky('seg', '');
  const [owner, setOwner] = useSticky('owner', '');
  const [quick, setQuick] = useSticky('quick', 'all');
  const [showSettings, setShowSettings] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [box, setBox] = useState('');              // the box whose list is open
  const [details, setDetails] = useState(null);    // invoices, receipts, disputes, broken promises behind the boxes
  const [hidden, setHidden] = useState([]);
  const [open, setOpen] = useState(() => new Set());   // customers whose invoice lines are showing
  const setRow = (no, patch) => setData((d) => ({ ...d, rows: d.rows.map((x) => (x.customer_no === no ? { ...x, ...patch } : x)) }));
  const flipOpen = (no) => setOpen((s) => { const n = new Set(s); if (n.has(no)) n.delete(no); else n.add(no); return n; });

  const load = useCallback(async () => {
    try {
      rpc('cc_ar_tick').then(() => reloadToday?.()).catch(() => {});
      setData(await rpc('cc_ar_worklist', staff ? { p_as_at: null, p_staff: true } : { p_as_at: null })); setError(''); setDetails(null);
    } catch (e) { setError(e.message); }
  }, [reloadToday, staff]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (box && !details) rpc('cc_ar_worklist_details', { p_staff: staff }).then(setDetails).catch((e) => setError(e.message)); }, [box, details, staff]);
  useEffect(() => { if (!staff && data?.tie) rpc('cc_ar_hidden_list').then(setHidden).catch(() => setHidden([])); }, [staff, data]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const t = data?.today;
  const owners = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => r.owner_id && m.set(r.owner_id, r.owner));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const qt = QUICK.find((x) => x.key === quick);
  const shown = rows.filter((r) => (!seg || r.seg === seg)
    && (!owner || (owner === 'none' ? !r.owner_id : r.owner_id === owner))
    && (!q.trim() || `${r.name} ${r.customer_no}`.toLowerCase().includes(q.trim().toLowerCase()))
    && (!qt.test || qt.test(r, t)));
  const sum = (k, list = shown) => list.reduce((a, r) => a + Number(r[k] || 0), 0);
  const unassigned = rows.filter((r) => !r.owner_id).length;
  const actionsDue = shown.filter((r) => r.next_action_on && r.next_action_on <= t).length;
  const brokenN = shown.filter((r) => r.broken_60 > 0).length;
  const filtered = shown.length !== rows.length;
  const filterText = [q.trim() && `search “${q.trim()}”`, seg, owner && (owner === 'none' ? 'unassigned' : owners.find(([id]) => id === owner)?.[1]),
    quick !== 'all' && QUICK.find((x) => x.key === quick)?.label].filter(Boolean).join(' · ') || 'every customer on the list';

  const title = staff ? 'Staff purchases' : 'AR follow-up';
  if (!data && !error) return <section className="wide"><h1>{title}</h1><p className="muted">Loading…</p></section>;
  if (!data) return <section className="wide"><h1>{title}</h1><p className="error">{error}</p></section>;
  const tie = staff ? null : data.tie;
  const promisedN = shown.reduce((a, r) => a + Number(r.promised_n || 0), 0);
  return (
    <section className="wide follow-up">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {staff
            ? <p className="lede">Staff purchases accounts with overdue invoices. They are kept off the main worklist and its totals, and only finance sees them.
                Tag or untag an account on the customer’s page.</p>
            : <p className="lede">Local customers with overdue invoices, highest priority first. <strong>Net to chase</strong> is what is overdue less the money
                already on its way (receipts in the app not in BC yet, parked transfers, card, cash and PayHere), unapplied credits and disputed invoices.</p>}
        </div>
        <div className="btn-row">
          {data.can.write && !staff && <button className="btn small" type="button" aria-expanded={showUpload} onClick={() => setShowUpload(!showUpload)}>Upload meeting Excel</button>}
          {data.can.admin && !staff && <button className="btn small" type="button" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}>Settings</button>}
        </div>
      </div>
      {showSettings && <Settings data={data} onDone={async () => { setShowSettings(false); await load(); }} />}
      {showUpload && <MeetingUpload onDone={load} onClose={() => setShowUpload(false)} />}
      <LedgerStatus status={data.status} />

      <div className="kpis fu-kpis fu-boxes">
        {[
          ['overdue', 'Overdue', lkr(sum('overdue')), `${shown.length} customer${shown.length === 1 ? '' : 's'}`, ''],
          ['net', 'Net to chase', lkr(sum('net')), 'after money on its way, credits, disputes', 'fu-net'],
          ['on_way', 'Money on its way', lkr(sum('on_way')), `${shown.reduce((a, r) => a + r.on_way_n, 0)} receipts not in BC yet`, ''],
          ['disputed', 'Disputed', lkr(sum('disputed')), (() => { const n = shown.filter((r) => r.disputes_n > 0).length; return `${n} customer${n === 1 ? '' : 's'}`; })(), ''],
          ['action', 'Next action due', actionsDue, `${brokenN} with a broken promise`, actionsDue ? 'fu-due' : ''],
        ].map(([k, label, v, small, cls]) => (
          <button key={k} type="button" className={`${cls}${box === k ? ' on' : ''}`} aria-expanded={box === k} onClick={() => setBox(box === k ? '' : k)}
            title={`Show the list behind ${label}`}><small>{label}</small><span>{v}</span><small>{small}</small></button>
        ))}
      </div>
      {filtered && <p className="muted small fu-filtered">The boxes show the customers listed below: {filterText}.</p>}
      {box && <BoxList box={box} shown={shown} details={details} t={t} filterText={filterText} onClose={() => setBox('')} />}

      {tie && (
        <p className="fu-tie muted small">
          Ties to <Link to={`/aging?asAt=${data.as_at}`}>Customer aging</Link> as at {dmy(data.as_at)}: overdue LKR {lkr(tie.aging.overdue)} = {lkr(tie.listed.overdue)} on this list
          {!zero(tie.retail.overdue) && <> + {lkr(tie.retail.overdue)} retail customers under {data.settings.retail_overdue_days} days ({tie.retail.customers})</>}
          {!zero(tie.no_group.overdue) && <> + {lkr(tie.no_group.overdue)} needing a posting group ({tie.no_group.customers})</>}
          {tie.staff && !zero(tie.staff.overdue) && <> + {lkr(tie.staff.overdue)} on <Link to="/followup/staff">staff purchases</Link> ({tie.staff.customers})</>}
          {tie.hidden && !zero(tie.hidden.overdue) && <> + {lkr(tie.hidden.overdue)} not followed up ({tie.hidden.customers})</>}.
        </p>
      )}
      {!staff && <HiddenList list={hidden} />}
      {!staff && data.no_group?.length > 0 && (
        <details className="notice fu-nogroup">
          <summary><strong>{data.no_group.length} customer{data.no_group.length === 1 ? ' has' : 's have'} no posting group in BC</strong> and {data.no_group.length === 1 ? 'is' : 'are'} kept off the list. Give {data.no_group.length === 1 ? 'it' : 'them'} one in BC and upload the customer list again.</summary>
          <ul>{data.no_group.map((c) => <li key={c.customer_no}><Link to={`/customer/${encodeURIComponent(c.customer_no)}`}>{c.name}</Link> <span className="muted small">{c.customer_no}{c.in_list ? '' : ' · not in the customer list'} · overdue {lkr(c.overdue)}</span></li>)}</ul>
        </details>
      )}

      <div className="filters">
        <input className="search" type="search" placeholder="Search customer name or number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <select value={seg} onChange={(e) => setSeg(e.target.value)} aria-label="Segment">
          <option value="">HORECA and Local</option><option value="HORECA">HORECA</option><option value="Local">Local</option>
        </select>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
          <option value="">Every owner</option>
          <option value="none">Unassigned ({unassigned})</option>
          {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {data.can.admin && unassigned > 0 && <Link className="small" to="/followup/owners?show=unowned">Assign owners</Link>}
      </div>
      <div className="chips" role="group" aria-label="Show">
        {QUICK.map((x) => {
          const n = x.test ? rows.filter((r) => x.test(r, t)).length : rows.length;
          return <button key={x.key} type="button" className={quick === x.key ? 'chip on' : 'chip'} aria-pressed={quick === x.key} onClick={() => setQuick(x.key)}>{x.label} <span className="count">{n}</span></button>;
        })}
      </div>

      {shown.length === 0 ? <div className="empty"><p>{rows.length ? 'No customer matches.' : 'No local customer has an overdue balance.'}</p></div> : (
        <div className="table-wrap fu-wrap">
          <table className="table fu-table">
            <thead><tr>
              <th>Customer</th><th className="num">Overdue</th><th className="num">On its way</th><th className="num">Net to chase</th>
              <th>Last contact</th><th>Promise</th><th>Next action</th>
            </tr></thead>
            <tbody>{shown.map((r) => {
              const href = `/customer/${encodeURIComponent(r.customer_no)}#follow-up`;
              const late = r.next_action_on && r.next_action_on < t;
              const ps = r.promise ? PROMISE[r.promise.status] : null;
              const isOpen = open.has(r.customer_no);
              return (
                <Fragment key={r.customer_no}>
                <tr className={`click${isOpen ? ' fu-open' : ''}`} onClick={(e) => { if (!e.target.closest('a,button,textarea,input,select,label,form,.ap-notes')) nav(href); }}>
                  <td data-label="Customer">
                    <Link to={href} className="fu-name">{r.name}</Link>
                    <div className="muted small">{r.customer_no} · {r.seg}{r.terms ? ` · ${r.terms}` : ''} · {r.owner ?? <em>Unassigned</em>}</div>
                    <div className="fu-flags">
                      {!r.terms && <span className="pill warn" title="No credit terms in the app or BC: everything is overdue from the invoice date">No terms</span>}
                      {r.window && !zero(r.beyond) && <span className="pill bad" title={`Overdue past the outer limit of ${r.window.max} days`}>Past {r.window.max} days {lkr(r.beyond)}</span>}
                      {r.window && zero(r.beyond) && <span className="pill warn" title={`Overdue, but still inside ${r.window.min}–${r.window.max} days`}>Within {r.window.min}–{r.window.max} days</span>}
                      {r.in_credit && <span className="pill warn" title="Unapplied payments and credit notes are more than the invoices: finance to check">In credit</span>}
                      {r.over_limit && <span className="pill bad">Over limit</span>}
                      {r.broken_60 > 0 && <span className="pill bad">{r.broken_60} broken</span>}
                      {r.disputes_n > 0 && <span className="pill warn">Disputed {lkr(r.disputed)}</span>}
                      {r.pay_method && <span className="pill method">{payMethodLabel(r.pay_method)}</span>}
                    </div>
                    <div className="fu-rownote">
                      <NotesList customerNo={r.customer_no} notes={r.notes} canWrite={data.can.write} compact onChanged={load} />
                      <button type="button" className="link small fu-inv-toggle" aria-expanded={isOpen} onClick={() => flipOpen(r.customer_no)}>
                        {isOpen ? 'Hide invoices' : `Invoices (${r.n_open})`}{r.inv_notes > 0 ? ` · ${r.inv_notes} note${r.inv_notes === 1 ? '' : 's'}` : ''}
                      </button>
                    </div>
                  </td>
                  <td data-label="Overdue" className="num"><OverdueCell r={r} /></td>
                  <td data-label="On its way" className="num">{zero(r.on_way) ? <span className="muted">–</span> : <Link to={href}>{lkr(r.on_way)}</Link>}
                    {r.on_way_n > 0 && <div className="muted small">{r.on_way_n} receipt{r.on_way_n === 1 ? '' : 's'}</div>}</td>
                  <td data-label="Net to chase" className="num"><strong className={zero(r.net) ? 'muted' : 'num-strong'}>{lkr(r.net)}</strong></td>
                  <td data-label="Last contact">{r.last_contact ? <>{dmy(r.last_contact.at)}<div className="muted small">{channelLabel(r.last_contact.channel)}, {outcomeLabel(r.last_contact.outcome).toLowerCase()} · {r.last_contact.by}</div></>
                    : <span className="muted">Never</span>}</td>
                  <td data-label="Promise">{r.promise ? <><span className={`pill ${ps.tone}`}>{ps.label}</span><div className="small">{lkr(r.promise.amount)} by {dmy(r.promise.promised_on)}</div>
                    {r.promised_n > 1 && <div className="muted small">{r.promised_n} promises, LKR {lkr(r.promised_open)}</div>}</> : <span className="muted">–</span>}</td>
                  <td data-label="Next action" className={late ? 'fu-late' : ''}>{r.next_action_on ? <>{dmy(r.next_action_on)}{late && <div className="small">{daysBetween(r.next_action_on, t)} days late</div>}{r.next_action_on === t && <div className="small">Today</div>}</> : <span className="muted">–</span>}</td>
                </tr>
                {isOpen && (
                  <tr className="fu-expand">
                    <td colSpan="7" className="fu-expand-cell" aria-label={`${r.name}: invoices and notes`}>
                      <InvoiceNotes customerNo={r.customer_no} onChange={(n) => setRow(r.customer_no, { inv_notes: n })} onPromise={load} />
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}</tbody>
            <tfoot><tr>
              <td>Total ({shown.length}{shown.length !== rows.length ? ` of ${rows.length}` : ''})</td>
              <td className="num">{lkr(sum('overdue'))}</td><td className="num">{lkr(sum('on_way'))}</td><td className="num">{lkr(sum('net'))}</td><td />
              <td className="fu-promised-total">{promisedN > 0 ? <>LKR {lkr(sum('promised_open'))}<div className="muted small">{promisedN} promise{promisedN === 1 ? '' : 's'} still expected</div></> : <span className="muted">–</span>}</td><td />
            </tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
