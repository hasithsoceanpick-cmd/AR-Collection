import { useCallback, useEffect, useState } from 'react';
import { supabase, rpcLive } from '../lib/supabase';
import { useAuth } from '../lib/auth';

const ROLES = [['sales', 'Sales'], ['driver', 'Driver'], ['finance', 'Finance'], ['executive', 'Management']];
// A temporary password to read out or send: no look-alike characters.
export function tempPassword() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const r = new Uint32Array(10); crypto.getRandomValues(r);
  return `${Array.from(r, (x) => a[x % a.length]).join('')}!`;
}

// Finance Admin: a new temporary password, or a new sign-in email, for someone.
function AdminTools({ u, onSaved }) {
  const [mode, setMode] = useState(null);   // 'pw' | 'email'
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  async function save(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'pw') { await rpcLive('cc_admin_set_password', { p_user: u.id, p_password: val }); setDone(`New temporary password for ${u.full_name}: ${val} (they choose their own at the next sign-in)`); }
      else { await rpcLive('cc_admin_set_email', { p_user: u.id, p_email: val }); setDone(`${u.full_name} now signs in with ${val.trim().toLowerCase()}`); await onSaved(); }
      setMode(null);
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  }
  return (
    <div className="user-admin">
      {!mode && <>
        <button type="button" className="link small" onClick={() => { setMode('pw'); setVal(tempPassword()); setDone(''); }}>Reset password</button>
        <button type="button" className="link small" onClick={() => { setMode('email'); setVal(u.email ?? ''); setDone(''); }}>Change email</button>
      </>}
      {mode && (
        <form className="user-admin-form" onSubmit={save}>
          <input value={val} onChange={(e) => setVal(e.target.value)} aria-label={mode === 'pw' ? 'Temporary password' : 'New email'} autoFocus
            type={mode === 'pw' ? 'text' : 'email'} />
          <button className="btn small primary" disabled={busy}>{busy ? 'Saving…' : mode === 'pw' ? 'Set password' : 'Change email'}</button>
          <button type="button" className="link small" onClick={() => setMode(null)}>Cancel</button>
        </form>
      )}
      {error && <div className="error small">{error}</div>}
      {done && <div className="ok small" role="status">{done}</div>}
    </div>
  );
}

function UserRow({ u, self, onSaved, canAdmin }) {
  const [name, setName] = useState(u.full_name);
  const [role, setRole] = useState(u.role ?? '');
  const [active, setActive] = useState(u.active);
  const [admin, setAdmin] = useState(Boolean(u.is_admin));
  const drives0 = (u.extra_roles ?? []).includes('driver');
  const [drives, setDrives] = useState(drives0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = name !== u.full_name || role !== (u.role ?? '') || active !== u.active || admin !== Boolean(u.is_admin) || drives !== drives0;

  async function save() {
    setBusy(true); setError('');
    try {
      if (name !== u.full_name || role !== (u.role ?? '') || active !== u.active) {
        await rpcLive('cc_set_user', { p_user: u.id, p_name: name, p_role: role || null, p_active: active });
      }
      if (admin !== Boolean(u.is_admin)) await rpcLive('cc_set_admin', { p_user: u.id, p_admin: admin });
      if (drives !== drives0 || (role === 'driver' && drives0)) {
        const other = (u.extra_roles ?? []).filter((r) => r !== 'driver');
        await rpcLive('cc_set_extra_roles', { p_user: u.id, p_roles: drives && role !== 'driver' ? [...other, 'driver'] : other });
      }
      await onSaved();
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <tr className={!u.role ? 'needs-role' : ''}>
      <td><input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" /><div className="muted small">{u.email}</div>
        {u.must_change_password && <div className="muted small">Hasn&apos;t set their own password yet</div>}</td>
      <td>
        <select value={role} onChange={(e) => setRole(e.target.value)} disabled={self} aria-label="Role">
          <option value="">No access</option>
          {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {role && role !== 'driver' && (
          <label className="check small"><input type="checkbox" checked={drives} onChange={(e) => setDrives(e.target.checked)} /> Also drives</label>
        )}
      </td>
      <td>
        <label className="check"><input type="checkbox" checked={active} disabled={self} onChange={(e) => setActive(e.target.checked)} /> Active</label>
        {canAdmin && <label className="check"><input type="checkbox" checked={admin} disabled={self} onChange={(e) => setAdmin(e.target.checked)} /> Finance Admin</label>}
        {canAdmin && !self && <AdminTools u={u} onSaved={onSaved} />}
      </td>
      <td>
        <button className="btn" disabled={!changed || busy} onClick={save}>Save</button>
        {error && <div className="error small">{error}</div>}
      </td>
    </tr>
  );
}

// Finance Admin: add someone who can sign in straight away with a temporary password.
function AddPerson({ onAdded }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', email: '', role: 'driver', drives: false, pw: tempPassword() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function save(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await rpcLive('cc_admin_create_user', { p_email: f.email, p_name: f.name, p_password: f.pw, p_role: f.role,
        p_extra: f.drives && f.role !== 'driver' ? ['driver'] : [] });
      setDone({ ...f, email: f.email.trim().toLowerCase() });
      setF({ name: '', email: '', role: 'driver', drives: false, pw: tempPassword() });
      setOpen(false);
      await onAdded();
    } catch (x) { setError(x.message); } finally { setBusy(false); }
  }
  if (!open) return (
    <div className="row add-person-row">
      <button className="btn primary" onClick={() => { setOpen(true); setDone(null); }}>Add a person</button>
      {done && <p className="ok small" role="status">Added {done.name}. They sign in with <strong>{done.email}</strong> and the temporary password <strong className="mono">{done.pw}</strong>, then choose their own.</p>}
    </div>
  );
  return (
    <form className="facts add-person" onSubmit={save}>
      <h2>Add a person</h2>
      <div className="grid2">
        <label className="field"><span className="flabel">Name</span><input value={f.name} onChange={set('name')} required autoFocus /></label>
        <label className="field"><span className="flabel">Email (their sign-in)</span><input type="email" value={f.email} onChange={set('email')} required /></label>
        <label className="field"><span className="flabel">Role</span>
          <select value={f.role} onChange={set('role')}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field"><span className="flabel">Temporary password</span>
          <span className="row"><input value={f.pw} onChange={set('pw')} minLength={8} required className="mono" />
            <button type="button" className="link small" onClick={() => setF((x) => ({ ...x, pw: tempPassword() }))}>New one</button></span></label>
      </div>
      {f.role !== 'driver' && <label className="check"><input type="checkbox" checked={f.drives} onChange={set('drives')} /> Also drives (can be sent to collect cheques)</label>}
      <p className="hint">They can sign in at once with this email and the temporary password, and must choose their own password the first time. Give it to them yourself.</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

export default function Users() {
  const { session, reloadProfile, isAdmin } = useAuth();
  const [users, setUsers] = useState(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('*').order('created_at');
    setUsers(data ?? []);
    reloadProfile();
  }, [reloadProfile]);
  useEffect(() => { load(); }, [load]);

  return (
    <section>
      <div className="page-head"><h1>People</h1></div>
      <p className="lede">
        {isAdmin ? 'Add a person with Add a person: they sign in with their email and a temporary password, then choose their own. '
          : 'A Finance Admin adds people and resets passwords. '}
        Give each person a role; tick <strong>Also drives</strong> for someone in Sales or Finance who also collects cheques
        (they switch with <strong>Working as</strong> at the top).
      </p>
      {isAdmin && <AddPerson onAdded={load} />}
      {users === null ? <p className="muted">Loading…</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Role</th><th>Access</th><th /></tr></thead>
            <tbody>
              {users.map((u) => <UserRow key={`${u.id}-${u.role}-${u.active}-${u.full_name}-${u.is_admin}-${(u.extra_roles ?? []).join()}-${u.email}`} u={u} self={u.id === session.user.id} onSaved={load} canAdmin={isAdmin} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
