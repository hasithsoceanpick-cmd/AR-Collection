import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { groupBroken, invoicesOf, owedOf } from '../lib/brokenPromises';

// 076: the Monday digest, in the app. Sales see their own week (their customers + unassigned ones);
// Finance and management see the team, or pick one salesperson. Figures are as at Monday morning and
// stay fixed for the week; the "Right now" box is live, on screen only (not in the PDF or the Excel, 084).
const n = (x) => Number(x ?? 0);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const dm = (iso) => { if (!iso) return ''; const [, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}`; };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const wd = (iso) => (iso ? WD[new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).getUTCDay()] : '');
const plural = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const addDays = (iso, k) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
const mondayOf = (iso) => { const t = new Date(`${iso}T00:00:00Z`); const d = (t.getUTCDay() + 6) % 7; return addDays(iso, -d); };

function Change({ now, prev }) {
  const d = n(now) - n(prev);
  if (Math.abs(d) < 0.5) return <span className="wk-chg flat">same as last Monday</span>;
  const up = d > 0;
  return <span className={`wk-chg ${up ? 'up' : 'down'}`}>{up ? '▲' : '▼'} {lkr(Math.abs(d))} {up ? 'more' : 'less'} than last Monday</span>;
}

function Card({ title, amount, sub, children, tone }) {
  return (
    <div className={`wk-card ${tone ?? ''}`}>
      <h3>{title}</h3>
      {amount != null && <p className="wk-amt">{lkr(amount)}</p>}
      {sub && <p className="wk-sub">{sub}</p>}
      {children}
    </div>
  );
}

function Table({ cols, rows, empty, total }) {
  if (!rows.length) return <p className="muted small">{empty}</p>;
  return (
    <div className="table-wrap"><table className="wk-table">
      <thead><tr>{cols.map(([l, , num]) => <th key={l} className={num ? 'num' : ''}>{l}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{cols.map(([l, f, num]) => <td key={l} className={num ? 'num' : ''}>{f(r)}</td>)}</tr>)}</tbody>
      {total != null && <tfoot><tr>{cols.map(([l, , num], i) => <td key={l} className={num ? 'num' : ''}>{i === 0 ? 'Total' : num === 'sum' ? lkr(total) : ''}</td>)}</tr></tfoot>}
    </table></div>
  );
}

const cust = (r) => <Link to={`/customer/${encodeURIComponent(r.customer_no)}`}>{r.name ?? r.customer_no}</Link>;

// 084: broken promises, one line per customer; ▸ opens the customer's promises invoice by invoice
function BrokenTable({ groups, total }) {
  const [open, setOpen] = useState(() => new Set());
  if (!groups.length) return <p className="muted small">No broken promises.</p>;
  const toggle = (k) => setOpen((s) => { const t = new Set(s); if (t.has(k)) t.delete(k); else t.add(k); return t; });
  const all = open.size === groups.length;
  return (
    <>
      <div className="wk-br-tools"><button type="button" className="link small" onClick={() => setOpen(all ? new Set() : new Set(groups.map((g) => g.customer_no)))}>
        {all ? 'Close all' : 'Open all'}</button></div>
      <div className="table-wrap"><table className="wk-table wk-broken">
        <thead><tr><th className="wk-tg" aria-label="Show the invoices" /><th>Customer</th><th className="num">Invoices</th><th>Oldest promise</th>
          <th className="num">Promised</th><th className="num">Paid</th><th className="num">Still owed</th><th className="num">Days late</th></tr></thead>
        {groups.map((g) => {
          const isOpen = open.has(g.customer_no);
          return (
            <tbody key={g.customer_no} className={isOpen ? 'open' : ''}>
              <tr className="wk-br-cust">
                <td className="wk-tg"><button type="button" className="wk-tg-btn" aria-expanded={isOpen}
                  aria-label={`${isOpen ? 'Hide' : 'Show'} ${g.name}'s promises by invoice`} onClick={() => toggle(g.customer_no)}>{isOpen ? '▾' : '▸'}</button></td>
                <td>{cust(g)}<span className="muted small"> · {g.promises.length} promise{g.promises.length === 1 ? '' : 's'}</span></td>
                <td className="num">{g.invoices ?? '–'}</td>
                <td>{dmy(g.oldest)}</td>
                <td className="num">{lkr(g.amount)}</td>
                <td className="num">{lkr(g.paid)}</td>
                <td className="num strong">{lkr(g.owed)}</td>
                <td className="num late">{g.days_late}</td>
              </tr>
              {isOpen && g.promises.map((r) => (
                <tr key={r.id} className="wk-br-inv">
                  <td />
                  <td colSpan="2">{invoicesOf(r).join(', ') || <span className="muted">No invoice given</span>}</td>
                  <td>{dmy(r.promised_on)}</td>
                  <td className="num">{lkr(r.amount)}</td>
                  <td className="num">{lkr(r.paid)}</td>
                  <td className="num">{lkr(owedOf(r))}</td>
                  <td className="num">{r.days_late}</td>
                </tr>
              ))}
            </tbody>
          );
        })}
        <tfoot><tr><td /><td>Total ({groups.length} customer{groups.length === 1 ? '' : 's'})</td>
          <td className="num">{groups.every((g) => g.invoices != null) ? groups.reduce((a, g) => a + g.invoices, 0) : ''}</td><td />
          <td className="num">{lkr(groups.reduce((a, g) => a + g.amount, 0))}</td><td className="num">{lkr(groups.reduce((a, g) => a + g.paid, 0))}</td>
          <td className="num">{lkr(total)}</td><td /></tr></tfoot>
      </table></div>
    </>
  );
}

export default function MyWeek() {
  const [w, setW] = useState(null);
  const [error, setError] = useState('');
  const [owner, setOwner] = useState('');
  const [week, setWeek] = useState('');
  const [busy, setBusy] = useState(false);
  const [printedAt, setPrintedAt] = useState('');
  const dlRef = useRef(null);
  const [mailNote, setMailNote] = useState(''); // 085
  const [mailErr, setMailErr] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const x = await rpc('cc_my_week', { p_owner: owner || null, p_week: week || null });
      setW(x);
    } catch (e) {
      setError(e.message.includes('cc_my_week') ? 'My week shows once the 076 update has been run in the database.' : e.message);
    }
  }, [owner, week]);
  useEffect(() => { load(); }, [load]);

  const weeks = useMemo(() => {
    if (!w?.today) return [];
    const m = mondayOf(w.today);
    return Array.from({ length: 8 }, (_, i) => addDays(m, -7 * i));
  }, [w?.today]);

  if (error) return <section><h1>My week</h1><p className="error">{error}</p></section>;
  if (!w) return <section><h1>My week</h1><p className="muted">Loading…</p></section>;

  const team = !w.owner;
  const who = team ? 'Team' : (w.owner_name ?? 'My week');
  const od = w.overdue ?? {};
  const due = w.due_week ?? [];
  const prom = w.promises_week ?? [];
  const broken = w.broken ?? [];
  const lw = w.last_week ?? {};
  const chase = w.chase ?? [];
  const live = w.live ?? {};
  const sum = (l, k) => l.reduce((a, r) => a + n(r[k]), 0);
  const brokenOwed = broken.reduce((a, r) => a + Math.max(0, n(r.amount) - n(r.paid)), 0);
  const brokenBy = groupBroken(broken);
  const keptPct = n(lw.promises) ? Math.round((100 * n(lw.kept)) / n(lw.promises)) : null;
  const title = `${team ? 'Team week' : `${who} — week`} of ${dmy(w.week_start)}`;
  const thisWeek = w.week_start === mondayOf(w.today);

  const printPdf = () => {
    const t = new Date(); const p2 = (v) => String(v).padStart(2, '0');
    setPrintedAt(`${p2(t.getDate())}/${p2(t.getMonth() + 1)}/${t.getFullYear()} ${p2(t.getHours())}:${p2(t.getMinutes())}`);
    const st = document.createElement('style');
    st.textContent = '@page { size: A4 portrait; margin: 10mm; }';
    document.head.appendChild(st);
    document.body.classList.add('print-week');
    const done = () => { document.body.classList.remove('print-week'); st.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const old = document.title;
    document.title = `My week ${who} ${w.week_start}`;
    setTimeout(() => { window.print(); document.title = old; setTimeout(done, 1000); }, 150);
  };
  // 085: the weekly email to the team — an Outlook draft with the Excel attached, or the text to paste
  const email = async (how) => {
    setBusy(true); setMailErr(''); setMailNote('');
    try {
      const e = await rpc('cc_week_email', { p_owner: owner || null, p_week: w.week_start });
      const { emailBody, emlFile, saveBlob, copyEmail } = await import('../lib/weekEmail');
      const body = emailBody(w, e, { thisWeek });
      if (how === 'copy') {
        await copyEmail(body);
        setMailNote('The email text is copied: paste it into a new email.');
      } else {
        const { downloadWeek } = await import('../lib/weekExcel');
        const att = await downloadWeek(w, who, { blob: true });
        saveBlob(await emlFile({ ...body, attachment: att }), `AR weekly stats ${w.week_start}.eml`);
        setMailNote('Open the downloaded file: Outlook shows the email ready to address and send, with the My week Excel attached.');
      }
    } catch (e) {
      setMailErr(/cc_week_email/.test(e.message) ? 'The email needs the 085 update in the database.' : `Couldn't make the email: ${e.message}`);
    }
    setBusy(false);
  };
  const excel = async () => {
    setBusy(true);
    try {
      const { downloadWeek } = await import('../lib/weekExcel');
      await downloadWeek(w, who);
    } catch (e) { setError(`Couldn't make the Excel file: ${e.message}`); }
    setBusy(false);
  };

  return (
    <section className="wk wide">
      <div className="page-head"><h1>My week</h1>
        <div className="row wk-tools">
          {(w.owners ?? []).length > 0 && (
            <label className="small">Show <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Whole team</option>
              {w.owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></label>
          )}
          <label className="small">Week of <select value={week || w.week_start} onChange={(e) => setWeek(e.target.value)}>
            {weeks.map((m, i) => <option key={m} value={m}>{dmy(m)}{i === 0 ? ' (this week)' : ''}</option>)}
          </select></label>
          <details className="db-dl" ref={dlRef}>
            <summary className="btn small">{busy ? 'Making the file…' : 'Download'}</summary>
            <div className="db-dl-menu" role="menu">
              <button type="button" role="menuitem" disabled={busy} onClick={() => { dlRef.current.open = false; excel(); }}>
                <strong>Excel workbook</strong><span>The summary and every list, one sheet each</span></button>
              <button type="button" role="menuitem" onClick={() => { dlRef.current.open = false; printPdf(); }}>
                <strong>PDF</strong><span>This page as it is on screen, to save as PDF</span></button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { dlRef.current.open = false; email('eml'); }}>
                <strong>Email to the team</strong><span>An Outlook email with this week&apos;s figures, the Excel attached</span></button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => { dlRef.current.open = false; email('copy'); }}>
                <strong>Copy the email text</strong><span>The same email, to paste into a new one</span></button>
            </div>
          </details>
        </div>
      </div>
      {(mailNote || mailErr) && <p className={`wk-mailnote ${mailErr ? 'error' : 'notice small'}`} role="status">{mailErr || mailNote}</p>}
      <div className="db-print-head wk-print-head" aria-hidden="true"><strong>Oceanpick (Pvt) Ltd</strong> · {title} <span>Printed {printedAt}</span></div>
      <p className="muted small wk-basis">{team ? 'All customers' : `${who}'s customers and customers with no owner`} · figures as at Monday {dmy(w.week_start)} morning, fixed for the week (Monday to Sunday {dm(w.week_start)}–{dm(w.week_end)}).</p>

      <div className="wk-cards">
        <Card title="Overdue to collect" amount={od.amount} tone="navy"
          sub={`${plural(n(od.invoices), 'invoice')} · ${plural(n(od.customers), 'customer')}`}>
          <Change now={od.amount} prev={od.prev_amount} />
        </Card>
        <Card title="Falling due this week" amount={sum(due, 'amount')} sub={plural(due.length, 'invoice')} />
        <Card title="Promises due this week" amount={sum(prom, 'amount')} sub={plural(prom.length, 'promise')} />
        <Card title="Promises broken" amount={brokenOwed} tone={broken.length ? 'red' : ''}
          sub={broken.length ? `${plural(broken.length, 'promise')} · ${plural(brokenBy.length, 'customer')} past the date, still unpaid` : 'None — well done'} />
        <Card title="Last week" amount={lw.collected}
          sub={`collected · ${plural(n(lw.payments), 'payment')} (${dm(lw.from)}–${dm(lw.to)})`}>
          <span className="wk-chg flat">{n(lw.promises) ? `Promises kept ${lw.kept} of ${lw.promises} (${keptPct}%)` : 'No promises were due'}</span>
        </Card>
      </div>

      {thisWeek && (
        <div className="wk-live">
          <h2>Right now</h2>
          <ul>
            <li><span>Receipts sent back to fix</span><strong>{live.sent_back?.length ? <Link to="/collections?status=rejected">{plural(live.sent_back.length, 'receipt')} · {lkr(sum(live.sent_back, 'amount'))}</Link> : 'None'}</strong></li>
            <li><span>Receipts not ready</span><strong>{live.not_ready?.length ? <Link to="/collections?status=not_ready">{plural(live.not_ready.length, 'receipt')} · {lkr(sum(live.not_ready, 'amount'))}</Link> : 'None'}</strong></li>
            <li><span>Money on its way (in the app, not in BC yet)</span><strong>{n(live.on_way?.n) ? `${plural(n(live.on_way.n), 'item')} · ${lkr(live.on_way.amount)}` : 'None'}</strong></li>
          </ul>
        </div>
      )}

      {team && (w.by_owner ?? []).length > 0 && (
        <div className="wk-sec">
          <h2>By salesperson</h2>
          <Table rows={w.by_owner} empty=""
            cols={[
              ['Salesperson', (r) => (r.owner ? <button type="button" className="link" onClick={() => setOwner(r.owner)}>{r.name}</button> : r.name)],
              ['Overdue', (r) => lkr(r.overdue), true],
              ['Due this week', (r) => (r.due_n ? `${r.due_n} · ${lkr(r.due)}` : '–'), true],
              ['Promises due', (r) => (r.prom_n ? `${r.prom_n} · ${lkr(r.prom)}` : '–'), true],
              ['Broken, unpaid', (r) => (r.broken_n ? `${r.broken_n} · ${lkr(r.broken)}` : '–'), true],
            ]} />
        </div>
      )}

      <div className="wk-sec">
        <h2>Chase first <span className="muted small">overdue, no promise and no contact in the last 14 days</span></h2>
        <Table rows={chase} empty="Everyone overdue has a promise or was contacted in the last 14 days."
          cols={[['Customer', cust], ['Overdue', (r) => lkr(r.amount), true], ['Oldest', (r) => `${r.oldest} days`, true],
            ['Last contact', (r) => (r.last_contact ? dmy(r.last_contact) : 'never')]]} />
      </div>

      <div className="wk-sec">
        <h2>Promises broken <span className="muted small">past the promised date and not paid in full as at Monday · one line per customer, days late from the oldest promise</span></h2>
        <BrokenTable groups={brokenBy} total={brokenOwed} />
      </div>

      <div className="wk-sec">
        <h2>Promises due this week</h2>
        <Table rows={prom} empty="No promises fall due this week." total={sum(prom, 'amount')}
          cols={[['Day', (r) => `${wd(r.promised_on)} ${dm(r.promised_on)}`], ['Customer', cust], ['Invoices', (r) => r.invoices || '–'],
            ['Amount', (r) => lkr(r.amount), 'sum']]} />
      </div>

      <div className="wk-sec">
        <h2>Invoices falling due this week</h2>
        <Table rows={due} empty="No invoices fall due this week." total={sum(due, 'amount')}
          cols={[['Due', (r) => `${wd(r.due_date)} ${dm(r.due_date)}`], ['Customer', cust], ['Invoice', (r) => r.document_no],
            ['Amount', (r) => lkr(r.amount), 'sum']]} />
      </div>

      <div className="wk-sec">
        <h2>Overdue by customer</h2>
        <Table rows={od.list ?? []} empty="Nothing overdue." total={n(od.amount)}
          cols={[['Customer', cust], ...(team ? [['Owner', (r) => r.owner ?? 'Unassigned']] : []), ['Invoices', (r) => r.invoices, true],
            ['Oldest', (r) => `${r.oldest} days`, true], ['Overdue', (r) => lkr(r.amount), 'sum']]} />
      </div>
    </section>
  );
}
