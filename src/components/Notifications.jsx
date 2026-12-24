import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase, rpc, db, SCHEMA } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';

// Smart, brief notifications (076):
//  To do    — what you have to act on, one line per kind with count and total; clears itself when done. Only this counts on the bell.
//  Summary  — one a day at 8:30 with the figures for your role (Mondays: your week first).
//  Updates  — everything else, folded away, no badge.
export const TOPICS = [
  ['review', 'Review', 'Transfers and card payments to review'],
  ['assign', 'Assign a driver', 'Cheques ready for a driver'],
  ['collect', 'Collect', 'Cheques you\'re sent to collect'],
  ['fix', 'Fix and send back', 'Receipts sent back to you'],
  ['split', 'Split cheques', 'Which invoices each cheque pays'],
  ['delete', 'Delete requests', 'Receipts someone asks to delete'],
  ['note', 'Notes and reminders', 'Notes and reminders sent to you'],
];
const SETTINGS = [
  ['daily', 'Daily summary at 8:30'],
  ['weekly', 'Monday: your week'],
  ...TOPICS.map(([k, l]) => [k, l]),
  ['updates', 'Updates (collected, received, in bank…)'],
];
const short = (n) => {
  const a = Math.abs(Number(n) || 0);
  return a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0));
};
const DAY = 86400000;
// the who of a message, for the one-line group summary: "Transfer to review: Kandoori, LKR 50,000.00 (CC-00431)" → "Kandoori"
const gist = (n) => {
  const m = String(n.message ?? '');
  const after = m.includes(':') ? m.slice(m.indexOf(':') + 1) : m;
  return after.split(/,| LKR|\(/)[0].trim() || m;
};

export default function Notifications() {
  const { session } = useAuth();
  const uid = session.user.id;
  const [items, setItems] = useState([]);
  const [muted, setMuted] = useState(new Set());
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('main');           // main | settings
  const [expanded, setExpanded] = useState(null);     // a To do group opened
  const [showUpdates, setShowUpdates] = useState(false);
  const nav = useNavigate();
  const boxRef = useRef(null);

  const load = useCallback(async () => {
    const { data } = await db.from('notifications').select('*').order('created_at', { ascending: false }).limit(200);
    setItems(data ?? []);
  }, []);
  const loadPrefs = useCallback(async () => {
    const { data } = await db.from('notification_prefs').select('topic');
    setMuted(new Set((data ?? []).map((p) => p.topic)));
  }, []);

  useEffect(() => {
    load();
    const ch = supabase.channel(`notes-${uid}`)
      .on('postgres_changes', { event: '*', schema: SCHEMA, table: 'notifications', filter: `user_id=eq.${uid}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [uid, load]);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const kindOf = (n) => n.kind ?? 'update';
  const todo = items.filter((n) => kindOf(n) === 'todo' && !n.resolved_at);
  const summary = items.find((n) => n.kind === 'summary');
  const since = Date.now() - 3 * DAY;
  const updates = items.filter((n) => kindOf(n) === 'update' && new Date(n.created_at).getTime() >= since);
  const newUpdates = updates.filter((n) => !n.read_at).length;
  const groups = TOPICS.map(([k, label]) => {
    const list = todo.filter((n) => n.topic === k);
    return { k, label, list, amount: list.reduce((a, n) => a + Number(n.amount ?? 0), 0) };
  }).filter((g) => g.list.length);
  const badge = todo.length;
  const summaryNew = summary && !summary.read_at;

  async function go(n, link) {
    setOpen(false);
    if (!n.read_at) { await rpc('cc_mark_read', { p_ids: [n.id] }).catch(() => {}); load(); }
    nav(link ?? n.link ?? (n.collection_id ? `/c/${n.collection_id}` : '/'));
  }
  async function readUpdates() {
    const ids = updates.filter((n) => !n.read_at).map((n) => n.id);
    if (ids.length) { await rpc('cc_mark_read', { p_ids: ids }).catch(() => {}); load(); }
  }
  async function toggle(topic) {
    const isMuted = muted.has(topic);
    await rpc('cc_note_prefs_set', { p_topic: topic, p_muted: !isMuted }).catch(() => {});
    loadPrefs();
  }
  const lines = Array.isArray(summary?.lines) ? summary.lines : [];
  const summaryDay = summary ? new Date(summary.created_at) : null;
  const today = summaryDay && new Date().toDateString() === summaryDay.toDateString();

  return (
    <div className="notes" ref={boxRef}>
      <button className="bell" onClick={() => { setOpen((o) => !o); setView('main'); }}
        aria-label={badge ? `${badge} to do` : 'Notifications'} aria-expanded={open}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0"
            fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        {badge > 0 ? <span className="badge">{badge}</span> : summaryNew ? <span className="badge dot" aria-hidden="true" /> : null}
      </button>
      {open && view === 'settings' && (
        <div className="note-panel" role="dialog" aria-label="Notification settings">
          <div className="note-head"><strong>Notification settings</strong><button type="button" className="link" onClick={() => setView('main')}>Done</button></div>
          <p className="muted small pad">Untick what you don&apos;t want. To do items you untick stop coming to you.</p>
          <ul className="np-list">{SETTINGS.map(([k, l]) => (
            <li key={k}><label><input type="checkbox" checked={!muted.has(k)} onChange={() => toggle(k)} /> {l}</label></li>
          ))}</ul>
        </div>
      )}
      {open && view === 'main' && (
        <div className="note-panel np" role="dialog" aria-label="Notifications">
          <div className="note-head"><strong>For you</strong>
            {badge > 0 && <span className="np-count">{badge} to do</span>}</div>

          {groups.length > 0 ? (
            <section className="np-sec">
              <h3 className="np-h">To do</h3>
              <ul>{groups.map((g) => {
                const one = g.list.length === 1 ? g.list[0] : null;
                return (
                  <li key={g.k}>
                    <button type="button" className={`np-row np-${g.k}`} title={one?.message}
                      aria-expanded={one ? undefined : expanded === g.k}
                      onClick={() => (one ? go(one) : setExpanded(expanded === g.k ? null : g.k))}>
                      <span className="np-label">{g.label}{g.list.length > 1 ? ` · ${g.list.length}` : ''}</span>
                      <span className="np-sub">{one ? one.message : g.list.slice(0, 3).map(gist).join(' · ') + (g.list.length > 3 ? ' …' : '')}</span>
                      {g.amount > 0 && <span className="np-amt">{short(g.amount)}</span>}
                    </button>
                    {!one && expanded === g.k && (
                      <ul className="np-items">{g.list.map((n) => (
                        <li key={n.id}><button type="button" onClick={() => go(n)} title={n.message}>
                          <span>{n.message}</span>{n.amount ? <span className="np-amt">{short(n.amount)}</span> : null}</button></li>
                      ))}</ul>
                    )}
                  </li>
                );
              })}</ul>
            </section>
          ) : <p className="muted pad small">Nothing to do right now.</p>}

          {summary && (
            <section className="np-sec np-summary">
              <h3 className="np-h">{summary.topic === 'weekly' ? 'Monday summary' : 'Daily summary'} · {today ? 'today' : fmtDateTime(summary.created_at)}</h3>
              <ul>{(lines.length ? lines : [{ text: summary.message, link: summary.link }]).map((l, i) => (
                <li key={i}><button type="button" className={l.weekly ? 'np-line np-week' : 'np-line'} onClick={() => go(summary, l.link)}>{l.text}</button></li>
              ))}</ul>
            </section>
          )}

          <section className="np-sec">
            <button type="button" className="np-upd" aria-expanded={showUpdates}
              onClick={() => { setShowUpdates((v) => !v); if (!showUpdates) readUpdates(); }}>
              {showUpdates ? '▾' : '▸'} Updates ({updates.length}){newUpdates ? ` · ${newUpdates} new` : ''} <span className="muted">no action needed</span>
            </button>
            {showUpdates && (
              <ul className="np-items">{updates.length === 0 ? <li className="muted small pad">No updates in the last 3 days.</li> : updates.map((n) => (
                <li key={n.id}><button type="button" onClick={() => go(n)}><span>{n.message}</span><small>{fmtDateTime(n.created_at)}</small></button></li>
              ))}</ul>
            )}
          </section>
          <div className="np-foot"><button type="button" className="link" onClick={() => { loadPrefs(); setView('settings'); }}>Notification settings</button></div>
        </div>
      )}
    </div>
  );
}
