import { useState } from 'react';
import { supabase, rpcLive } from '../lib/supabase';
import { useAuth } from '../lib/auth';

// After signing in with a temporary password (set by a Finance Admin): choose your own before anything else.
export default function SetPassword() {
  const { profile, signOut, reloadProfile } = useAuth();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault(); setError('');
    if (pw.length < 8) { setError('Use at least 8 characters.'); return; }
    if (pw !== pw2) { setError('The two passwords are not the same.'); return; }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password: pw });
      if (err) throw err;
      await rpcLive('cc_password_changed');
      await reloadProfile();
    } catch (x) { setError(x.message ?? String(x)); } finally { setBusy(false); }
  }
  return (
    <div className="login">
      <form className="login-card" onSubmit={save}>
        <span className="brand-bars big" aria-hidden="true"><i /><i /><i /></span>
        <h1>Choose your password</h1>
        <p>{profile?.full_name ? `Welcome, ${profile.full_name.split(' ')[0]}. ` : ''}You signed in with a temporary password. Choose your own to carry on; only you will know it.</p>
        <label className="field"><span className="flabel">New password</span>
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></label>
        <label className="field"><span className="flabel">Type it again</span>
          <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Set my password'}</button>
          <button className="btn ghost" type="button" onClick={signOut}>Sign out</button>
        </div>
      </form>
    </div>
  );
}
