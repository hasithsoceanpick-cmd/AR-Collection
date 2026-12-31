import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { db, rpc, IS_DEMO } from '../lib/supabase';
import { fmtDateTime, daysAgo, personName } from '../lib/format';
import { takeBackup } from '../lib/backup';
import { useAuth } from '../lib/auth';

export const BACKUP_DUE_DAYS = 7;

// Finance Admin: download every receipt, its settlement and everything around it, and see past backups.
export default function Backup() {
  const [log, setLog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');
  // 088: the full backup — every table, every row, every stored file, in one ZIP
  const { profile } = useAuth();
  const [full, setFull] = useState(null);          // { text, done, total } while it runs
  const [fullDone, setFullDone] = useState(null);
  const [fullError, setFullError] = useState('');

  const load = useCallback(async () => {
    const { data } = await db.from('data_backups').select('*, by:profiles(full_name, email)').order('taken_at', { ascending: false }).limit(20);
    setLog(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function go() {
    setBusy(true); setError(''); setDone(null);
    try {
      const r = await takeBackup(setStatus);
      await rpc('cc_backup_record', { p_file: r.file, p_counts: r.counts });
      setDone(r); setStatus('');
      await load();
    } catch (e) { setError(`The backup failed: ${e.message}`); setStatus(''); }
    finally { setBusy(false); }
  }

  async function goFull() {
    setBusy(true); setFullError(''); setFullDone(null); setDone(null); setError('');
    try {
      const { takeFullBackup, saveBlob } = await import('../lib/fullBackup');
      const who = profile ? `${profile.full_name || ''}${profile.email ? ` <${profile.email}>` : ''}`.trim() : '';
      const r = await takeFullBackup(setFull, { who });
      saveBlob(r.blob, r.file);
      await rpc('cc_backup_record', { p_file: r.file, p_counts: r.counts }).catch(() => {});
      setFullDone(r); setFull(null);
      await load();
    } catch (e) {
      setFullError(/cc_backup_(tables|rows)/.test(e.message) ? 'The full backup needs the 088 update in the database.' : `The full backup failed: ${e.message}`);
      setFull(null);
    } finally { setBusy(false); }
  }

  const last = log?.[0];
  const age = last ? daysAgo(last.taken_at) : null;
  return (
    <section className="narrow backup-page">
      <div className="page-head"><h1>Data backup</h1></div>
      <p className="lede">Keep a copy of the app's data{IS_DEMO ? " (Demo section)" : ''} somewhere safe, at least every {BACKUP_DUE_DAYS} days.
        The <strong>full backup</strong> has everything, photos included; the quick backup is the receipts and what is around them in one Excel file.</p>

      {log !== null && (last
        ? <div className={`notice${age >= BACKUP_DUE_DAYS ? '' : ' ok-notice'}`}>Last backup {fmtDateTime(last.taken_at)} by {personName(last.by)}
            {age >= BACKUP_DUE_DAYS ? `: ${age} days ago, so one is due.` : '.'}</div>
        : <div className="notice">No backup has been taken yet.</div>)}

      <div className="action full-backup">
        <h2>Full backup: everything</h2>
        <p className="hint">Every table in the app{IS_DEMO ? "'s Demo section" : ''}, every row from the first entry to the moment you download, and every photo, slip and
          attachment in storage, in one <strong>ZIP</strong> file. Inside: the exact data (one file per table), the same in Excel (one sheet per table),
          the photos in their folders, and a README with the counts. The app checks every table against the database and says if anything changed while it ran.
          With all the photos it can take a few minutes and be large: keep this page open until it has downloaded.</p>
        <div className="row"><button className="btn primary" disabled={busy} onClick={goFull}>{full ? 'Taking the full backup…' : 'Download full backup (ZIP)'}</button></div>
        {full && (
          <div className="fb-progress" role="status">
            <p className="hint">{full.text}</p>
            {full.total > 0 && <progress max={full.total} value={full.done ?? 0} />}
          </div>
        )}
        {fullDone && (
          <div>
            <p className="ok-text">Downloaded {fullDone.file} ({(fullDone.summary.bytes / 1048576).toFixed(1)} MB).</p>
            <p className="hint">{fullDone.summary.tables} tables · {fullDone.summary.rows.toLocaleString('en-US')} rows · {fullDone.summary.files.toLocaleString('en-US')} photos and files</p>
            {fullDone.summary.changed.length > 0 && <p className="notice">Changed while it ran: {fullDone.summary.changed.join(', ')}. Take another backup when nobody is working for an exact copy.</p>}
            {fullDone.summary.filesMissing > 0 && <p className="error">{fullDone.summary.filesMissing} file(s) could not be downloaded; they are listed in the README and the Excel.</p>}
            {fullDone.summary.listNote && <p className="notice">{fullDone.summary.listNote}</p>}
            {!fullDone.summary.changed.length && !fullDone.summary.filesMissing && <p className="hint">Every table matched the database, and every file was downloaded.</p>}
          </div>
        )}
        {fullError && <p className="error">{fullError}</p>}
      </div>

      <div className="action">
        <h2>Quick backup: receipts (Excel)</h2>
        <p className="hint">Downloads <strong>AR Collections backup (date).xlsx</strong>: every receipt with its settlement and what is around it (cheques, deposits, cash, BC documents,
          history, bank lines, PayHere, merchant and AR follow-up notes and promises). No photos: those are in the full backup, or on <Link to="/photos">Photo storage</Link>.</p>
        <div className="row"><button className="btn" disabled={busy} onClick={go}>{busy && !full ? 'Taking the backup…' : 'Download backup (Excel)'}</button></div>
        {status && <p className="hint">{status}</p>}
        {done && (
          <div>
            <p className="ok-text">Downloaded {done.file}.</p>
            <p className="hint">{Object.entries(done.counts).filter(([k]) => k !== 'Receipts (all fields)').map(([k, n]) => `${k}: ${n}`).join(' · ')}</p>
            {done.problems.length > 0 && <p className="error">Some parts could not be read: {done.problems.join('; ')}</p>}
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>

      {log?.length > 0 && (
        <div className="facts">
          <h2>Backups taken</h2>
          <div className="table-wrap flat">
            <table className="table">
              <thead><tr><th>When</th><th>By</th><th>Kind</th><th className="num">Receipts / rows</th><th className="num">Settlement lines / files</th><th>File</th></tr></thead>
              <tbody>{log.map((b) => (
                <tr key={b.id}><td>{fmtDateTime(b.taken_at)}</td><td>{personName(b.by)}</td><td>{b.counts?.full ? 'Full (ZIP)' : 'Quick (Excel)'}</td>
                  <td className="num">{b.counts?.full ? Number(b.counts.Rows ?? 0).toLocaleString('en-US') : b.counts?.Receipts ?? ''}</td>
                  <td className="num">{b.counts?.full ? Number(b.counts.Files ?? 0).toLocaleString('en-US') : b.counts?.Settlement ?? ''}</td><td className="small">{b.file_name}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
