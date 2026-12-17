import { useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr } from '../lib/format';
import { dmy } from '../lib/followup';
import { readMeetingFile } from '../lib/arMeeting';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Upload the AR meeting Excel (the Overdue invoices download, filled in at the meeting): preview, then save.
export default function MeetingUpload({ onDone, onClose }) {
  const [file, setFile] = useState(null);
  const [rows, setRows] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const [showAll, setShowAll] = useState(false);

  async function pick(f) {
    setFile(f); setRows(null); setPreview(null); setDone(null); setError('');
    if (!f) return;
    setBusy(true);
    try {
      const r = await readMeetingFile(f);
      setRows(r.rows);
      setPreview(await rpc('cc_ar_meeting_upload', { p_rows: r.rows.map(({ promise_text, ...x }) => x), p_file: f.name, p_apply: false }));
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError('');
    try {
      const res = await rpc('cc_ar_meeting_upload', { p_rows: rows.map(({ promise_text, ...x }) => x), p_file: file.name, p_apply: true });
      setDone(res); setPreview(null);
      await onDone?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const list = preview?.rows ?? [];
  const adds = list.filter((r) => r.status === 'add');
  const skipped = list.filter((r) => r.status === 'skipped');
  const same = list.filter((r) => r.status === 'nothing');
  const groups = preview?.promises ?? [];
  const cust = (no) => <Link to={`/customer/${encodeURIComponent(no)}#follow-up`}>{no}</Link>;
  return (
    <div className="mi-card fu-meeting">
      <div className="mi-head">
        <div><h2>Upload the meeting Excel</h2>
          <span className="muted small">The Overdue invoices Excel, filled in at the AR follow-up meeting: Promise date (or This week / This Friday / Next week / Month end in Note), the promised amount (Promises / Amount column; blank = all that is open), Note and Remarks per invoice.</span></div>
        <button type="button" className="link small" onClick={onClose}>Close</button>
      </div>
      <div className="fu-pad">
        <label className="field"><span className="flabel">Excel file</span>
          <input type="file" accept=".xlsx,.xls" onChange={(e) => pick(e.target.files?.[0] ?? null)} disabled={busy} aria-label="Meeting Excel file" /></label>
        {busy && !preview && !done && <p className="muted">Reading the file…</p>}
        {error && <p className="error">{error}</p>}

        {preview && (
          <>
            <p><strong>{plural(list.length, 'invoice row')}</strong> read from {file.name}: {plural(groups.length, 'promise')} to make,
              {' '}{plural(preview.notes, 'note')} and {plural(preview.remarks, 'remark')} to add; {same.length} already as the sheet says; {skipped.length} can&apos;t be used.</p>
            {groups.length > 0 && (
              <div className="table-wrap flat">
                <table className="table fu-table">
                  <thead><tr><th>Customer</th><th>Promise date</th><th>Invoices</th><th className="num">Promised amount</th><th>Replaces</th></tr></thead>
                  <tbody>{groups.map((g) => (
                    <tr key={`${g.customer_no}${g.promised_on}`}>
                      <td data-label="Customer">{cust(g.customer_no)}</td>
                      <td data-label="Promise date">{dmy(g.promised_on)}</td>
                      <td data-label="Invoices">{g.invoices.join(', ')}{g.kept?.length > 0 && <div className="muted small">{g.kept.join(', ')} kept from the earlier promise (not given a date in the sheet)</div>}</td>
                      <td data-label="Amount" className="num">{lkr(g.amount)}</td>
                      <td data-label="Replaces" className="small">{g.replaces?.length ? g.replaces.map((o) => `${dmy(o.promised_on)} (${o.invoices.join(', ')})`).join('; ') : '–'}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
            {skipped.length > 0 && (
              <details className="notice fu-skipped" open={skipped.length <= 8}>
                <summary><strong>{plural(skipped.length, 'row')} can&apos;t be used</strong> and will be left out</summary>
                <ul>{skipped.map((r) => <li key={`s${r.row}`}>Row {r.row}: {r.name || r.customer_no} {r.doc_no} · {r.why}</li>)}</ul>
              </details>
            )}
            <button type="button" className="link small" onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide' : 'Show'} every row</button>
            {showAll && (
              <div className="table-wrap flat">
                <table className="table fu-table">
                  <thead><tr><th>Row</th><th>Customer</th><th>Invoice</th><th>What happens</th><th>Note</th></tr></thead>
                  <tbody>{list.map((r) => (
                    <tr key={`r${r.row}`}><td>{r.row}</td><td>{r.customer_no}</td><td>{r.doc_no}</td>
                      <td>{r.status === 'add' ? r.does.join(', ') : r.status === 'nothing' ? 'Nothing new' : 'Left out'}</td>
                      <td className="small muted">{r.why ?? ''}</td></tr>))}</tbody>
                </table>
              </div>
            )}
            <div className="row">
              <button type="button" className="btn primary" disabled={busy || adds.length === 0} onClick={save}>
                {busy ? 'Saving…' : adds.length ? `Save ${plural(groups.length, 'promise')}, ${plural(preview.notes, 'note')}, ${plural(preview.remarks, 'remark')}` : 'Nothing new to save'}</button>
              <span className="hint">A new date replaces the customer&apos;s open promise on those invoices. Uploading the same file again adds nothing.</span>
            </div>
          </>
        )}

        {done && (
          <div className="notice ok-notice" role="status">
            Saved from {file.name}: {plural(done.promises, 'promise')}, {plural(done.notes, 'note')}, {plural(done.remarks, 'remark')}.
            {done.failed?.length > 0 && <div className="error small">Not saved: {done.failed.map((f) => `${f.customer_no} ${f.what} (${f.why})`).join('; ')}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
