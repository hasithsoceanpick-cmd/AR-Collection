import { useCallback, useEffect, useState } from 'react';
import { db, rpc } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fmtDate, todayISO } from '../lib/format';

const when = (ts) => (ts ? fmtDate(String(ts).slice(0, 10)) : '');

// Notes to drivers: finance and Sales write one (which cheques, which day, what to watch for); the driver sees
// theirs at the top of Collections, is notified, and ticks it done.
export default function DriverNotes() {
  const { role, session } = useAuth();
  const uid = session?.user?.id;
  const driver = role === 'driver';
  const [list, setList] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ driver: '', date: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    try { setList(await rpc('cc_driver_notes')); } catch (e) { setError(e.message); setList([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (driver) return;
    db.from('profiles').select('id, full_name, email, role').or('role.eq.driver,extra_roles.cs.{driver}').eq('active', true)
      .order('full_name').then(({ data }) => setDrivers(data ?? []));
  }, [driver]);

  async function act(fn) {
    setBusy(true); setError('');
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function send(e) {
    e.preventDefault();
    await act(async () => {
      await rpc('cc_driver_note_add', { p_driver: f.driver, p_note: f.note, p_for_date: f.date || null });
      setF({ driver: f.driver, date: '', note: '' }); setOpen(false);
    });
  }

  if (list === null) return null;
  const openNotes = list.filter((n) => !n.done_at);
  const doneNotes = list.filter((n) => n.done_at);
  if (driver && list.length === 0) return null;
  const item = (n) => (
    <li key={n.id} className={`dn-item${n.done_at ? ' done' : ''}${n.for_date && n.for_date <= todayISO() && !n.done_at ? ' due' : ''}`}>
      <div className="dn-text">
        {!driver && <strong>{n.driver}: </strong>}{n.note}
        <div className="muted small">{n.for_date ? <>For <strong>{fmtDate(n.for_date)}</strong> · </> : ''}from {n.by}, {when(n.at)}
          {n.done_at ? ` · done ${when(n.done_at)}${n.done_by && n.done_by !== n.driver ? ` (${n.done_by})` : ''}` : ''}</div>
      </div>
      <div className="dn-act">
        {!n.done_at && (driver || n.created_by === uid || role === 'finance') && <button type="button" className="btn small" disabled={busy} onClick={() => act(() => rpc('cc_driver_note_done', { p_id: n.id }))}>Done</button>}
        {n.done_at && driver && <button type="button" className="link small" disabled={busy} onClick={() => act(() => rpc('cc_driver_note_done', { p_id: n.id, p_undo: true }))}>Not done</button>}
        {!driver && !n.done_at && (n.created_by === uid || role === 'finance') && <button type="button" className="link small" disabled={busy} onClick={() => act(() => rpc('cc_driver_note_cancel', { p_id: n.id }))}>Take back</button>}
      </div>
    </li>
  );
  return (
    <div className={`facts driver-notes${driver ? ' for-driver' : ''}`}>
      <div className="dn-head">
        <h2>{driver ? 'Notes from the office' : 'Notes to drivers'}{openNotes.length ? <span className="count">{openNotes.length}</span> : ''}</h2>
        {!driver && !open && <button type="button" className="btn small" onClick={() => setOpen(true)}>Write to a driver</button>}
      </div>
      {open && (
        <form className="dn-form" onSubmit={send}>
          <div className="grid2">
            <label className="field"><span className="flabel">Driver</span>
              <select required value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })}>
                <option value="">Choose a driver</option>
                {drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name || d.email}{d.role !== 'driver' ? ' (also drives)' : ''}</option>)}
              </select></label>
            <label className="field"><span className="flabel">For the day (optional)</span>
              <input type="date" value={f.date} min={todayISO()} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          </div>
          <label className="field"><span className="flabel">Note</span>
            <textarea rows="3" required maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })}
              placeholder="e.g. Collect the Taru and Kandoori cheques on Thursday after 2 pm; ask for Mr Perera at accounts." /></label>
          <div className="row">
            <button className="btn primary" disabled={busy || !f.driver || !f.note.trim()}>{busy ? 'Sending…' : 'Send to the driver'}</button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
            <span className="hint">The driver is notified and sees it at the top of Collections.</span>
          </div>
        </form>
      )}
      {error && <p className="error small">{error}</p>}
      {openNotes.length > 0 ? <ul className="dn-list">{openNotes.map(item)}</ul> : !open && <p className="muted small">{driver ? 'Nothing open.' : 'No open notes to drivers.'}</p>}
      {doneNotes.length > 0 && (
        <>
          <button type="button" className="link small" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} done ({doneNotes.length})</button>
          {showDone && <ul className="dn-list">{doneNotes.map(item)}</ul>}
        </>
      )}
    </div>
  );
}
