import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { IS_DEMO, switchMode, openAnalysis, rpc } from '../lib/supabase';
import Notifications from './Notifications';
import InstallButton from './InstallButton';
import GlobalSearch from './GlobalSearch';
import UploadMenu from './UploadMenu';
import Icon from './Icon';
import { useChatUnread } from '../lib/chat';
import { financeSections, salesSections, executiveSections, sectionFor, countOf, SETTINGS_PATHS } from '../lib/sections';
import { setLabeler, trackNav, keepScroll, scrollFor } from '../lib/navstack';
import BackLink from './BackLink';

const ROLE_LABEL = { sales: 'Sales', driver: 'Driver', finance: 'Finance', executive: 'Management' };

// The menu for every role but finance (finance has sections: lib/sections.js).
export function navLinks(role, isAdmin = false) {
  const s = role === 'sales', f = role === 'finance', d = role === 'driver';
  if (role === 'executive') return [
    { to: '/dashboard', label: 'Dashboard', main: true },
    { to: '/', label: 'Overview', end: true, main: true },
    { to: '/collections', label: 'Collections', main: true },
    { to: '/reports', label: 'Reports', main: true },
    { to: '/customer-list', label: 'Customers', section: 'customers' },
    { to: '/followup/review', label: 'AR follow-up', section: 'followup' },
    { to: '/deposits', label: 'Deposits' },
    { to: '/cash', label: 'Cash' },
    { to: '/merchant', label: 'Merchant statements' },
    { to: '/payhere', label: 'PayHere' },
    { to: '/not-in-bc', label: 'Not in BC yet' },
    { to: '/bc-check', label: 'BC check' },
    { to: '/chat', label: 'Team chat', chat: true },
    { to: '/account', label: 'Account' },
  ];
  return [
    ...(s ? [{ to: '/dashboard', label: 'Dashboard', main: true }] : []),
    { to: '/', label: 'Collections', end: true, main: true },
    ...(f && isAdmin ? [{ to: '/admin', label: 'Admin overview' }] : []),
    ...(s || f ? [{ to: '/new', label: 'New collection', main: true }, { to: '/transfer', label: 'Record transfer' }, { to: '/card', label: 'Record card payment' },
      { to: '/cash', label: s ? 'Cash handover' : 'Cash' }, { to: '/merchant', label: 'Merchant statements' },
      { to: '/payhere', label: s ? 'PayHere web payments' : 'PayHere' }, { to: '/not-in-bc', label: 'Not in BC yet' }] : []),
    ...(d || f ? [{ to: '/deposits', label: 'Deposits', main: true }] : []),
    ...(d ? [{ to: '/pins', label: 'Customer pins', main: true }] : []),
    { to: '/reports', label: 'Reports', main: true },
    ...(s ? [{ to: '/customer-list', label: 'Customers', section: 'customers' }, { to: '/followup', label: 'AR follow-up', section: 'followup', count: ['ar_due', 'notes_due'] }] : []),
    ...(f ? [{ to: '/customer-list', label: 'Customers' }, { to: '/aging', label: 'Customer aging' }] : []),
    ...(f ? [{ to: '/overview', label: 'Overview' }, { to: '/bank', label: 'Bank' }, { to: '/bc-export', label: 'Export to BC' },
      { to: '/bc-check', label: 'BC check' }] : []),
    ...(f ? [{ to: '/customers', label: 'Customer data' }] : []),
    ...(f ? [{ to: '/photos', label: 'Photo storage' }, { to: '/users', label: 'People' }] : []),
    ...(f && isAdmin ? [{ to: '/backup', label: 'Data backup' }] : []),
    { to: '/chat', label: 'Team chat', chat: true },
    { to: '/account', label: 'Account' },
  ];
}

const VIEWS = [
  { value: '', label: 'Finance Admin' }, { value: 'executive', label: 'Management' },
  { value: 'finance', label: 'Finance' }, { value: 'sales', label: 'Sales' }, { value: 'driver', label: 'Driver' },
];

function ViewAs() {
  const { actingRole, setView } = useAuth();
  return (
    <label className="viewas" title="Finance Admins can work in any role's view">
      <span>View as</span>
      <select value={actingRole ?? ''} onChange={(e) => setView(e.target.value)} aria-label="View as">
        {VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
      </select>
    </label>
  );
}

// People with a second role (e.g. Sales who also drive) switch between them here.
function WorkingAs() {
  const { profile, actingRole, extraRoles, setView } = useAuth();
  const own = profile?.role;
  return (
    <label className="viewas" title="You have more than one role: choose which you're working in">
      <span>Working as</span>
      <select value={actingRole ?? ''} onChange={(e) => setView(e.target.value)} aria-label="Working as">
        <option value="">{ROLE_LABEL[own] ?? own}</option>
        {extraRoles.filter((r) => r !== own).map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
      </select>
    </label>
  );
}

// The Analysis workspace's menu (finance and management).
const ANALYSIS = [
  { to: '/analysis', label: 'Overview', short: 'Overview', icon: 'chart', end: true },
  { to: '/analysis/customers', label: 'Customers', short: 'Customers', icon: 'people', also: ['/analysis/customer/'] },
  { to: '/analysis/skus', label: 'SKUs', short: 'SKUs', icon: 'box', also: ['/analysis/sku/'] },
  { to: '/analysis/forecast', label: 'Cash forecast', short: 'Cash', icon: 'bank' },
  { to: '/analysis/watchlists', label: 'Watchlists', short: 'Watch', icon: 'today' },
  { to: '/analysis/uploads', label: 'Uploads', short: 'Uploads', icon: 'upload' },
];
const anOn = (l, path) => (l.end ? path === l.to || path === `${l.to}/` : path === l.to || path.startsWith(`${l.to}/`) || (l.also ?? []).some((a) => path.startsWith(a)));

const badge = (n) => (n > 0 ? <span className="nav-badge" aria-label={`${n} waiting`}>{n > 99 ? '99+' : n}</span> : null);

// A section's tabs, and its "New" menu where it has one.
function SectionTabs({ section, path, today }) {
  const menu = useRef(null);
  if (section.tabs.length < 2 && !section.actions) return null;
  return (
    <div className="sec-bar">
      {section.tabs.length > 1 && (
        <nav className="sec-tabs" aria-label={section.label}>
          {section.tabs.map((t) => {
            const on = sectionFor(path, [{ ...section, tabs: [t] }]) !== null;
            return <Link key={t.to} to={t.to} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}>{t.label}{badge(countOf(t.count, today))}</Link>;
          })}
        </nav>
      )}
      {section.actions && (
        <details className="sec-new" ref={menu}>
          <summary className="btn primary"><Icon name="plus" size={18} />New receipt</summary>
          <ul>{section.actions.map((a) => <li key={a.to}><Link to={a.to} onClick={() => { if (menu.current) menu.current.open = false; }}>{a.label}</Link></li>)}</ul>
        </details>
      )}
    </div>
  );
}

export default function Layout() {
  const { profile, role, isAdmin, actingRole, extraRoles } = useAuth();
  const fin = role === 'finance';
  const sales = role === 'sales';
  const unread = useChatUnread();
  const loc = useLocation();
  const navigate = useNavigate();
  const canAnalysis = fin || role === 'executive';
  const inAnalysis = canAnalysis && (loc.pathname === '/analysis' || loc.pathname.startsWith('/analysis/'));
  const [today, setToday] = useState(null);
  const last = useRef(0);

  // finance: everything waiting (Today page, menu counts); Sales: follow-ups due today.
  // Refreshed every 2 minutes and when moving between pages.
  const counted = fin || sales;
  const loadToday = useCallback(async () => {
    if (!counted) return;
    last.current = Date.now();
    try {
      if (!fin) {
        const ar = await rpc('cc_ar_tick').catch(() => null);
        setToday(ar ? { ar, queue: { ar_due: { count: ar.due }, notes_due: { count: ar.notes_due ?? 0 } } } : null);
        return;
      }
      const [t, ar] = await Promise.all([rpc('cc_finance_today'), rpc('cc_ar_tick').catch(() => null)]);
      setToday(ar ? { ...t, ar, queue: { ...(t?.queue ?? {}), ar_due: { count: ar.due }, notes_due: { count: ar.notes_due ?? 0 } } } : t);
    } catch { /* keep the last counts */ }
  }, [fin, counted]);
  useEffect(() => {
    if (!counted) { setToday(null); return undefined; }
    loadToday();
    const t = setInterval(loadToday, 120000);
    return () => clearInterval(t);
  }, [counted, loadToday]);
  useEffect(() => { if (counted && Date.now() - last.current > 20000) loadToday(); }, [loc.pathname, counted, loadToday]);

  // 076: the 8:30 daily summary. The database sends it once a day (a scheduled job at 8:30 where available);
  // this asks too, for everyone, in case the job isn't there. It's a no-op once today's summaries are out.
  useEffect(() => {
    const tick = () => rpc('cc_notify_tick').catch(() => null);
    tick();
    const t = setInterval(tick, 300000);
    return () => clearInterval(t);
  }, []);

  // Pages visited, for Back; back on a page, it scrolls to where you were; a new page opens at the top.
  const navType = useNavigationType();
  useEffect(() => {
    trackNav(loc, navType);
    if (navType === 'POP') {
      const y = scrollFor(loc.key);
      const tries = [0, 120, 350, 800, 1500];
      const timers = tries.map((ms) => setTimeout(() => { if (Math.abs(window.scrollY - y) > 4 && document.documentElement.scrollHeight >= y) window.scrollTo(0, y); }, ms));
      return () => timers.forEach(clearTimeout);
    }
    if (navType === 'PUSH' && !loc.hash) window.scrollTo(0, 0);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.key]);
  useLayoutEffect(() => {
    let f = 0;
    const onScroll = () => { if (!f) f = requestAnimationFrame(() => { f = 0; keepScroll(loc.key, window.scrollY); }); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { if (f) cancelAnimationFrame(f); window.removeEventListener('scroll', onScroll); };
  }, [loc.key]);

  const exec = role === 'executive';
  const sections = fin ? financeSections(isAdmin) : [];
  const roleSections = fin ? sections : sales ? salesSections() : exec ? executiveSections() : [];
  const here = roleSections.length ? sectionFor(loc.pathname, roleSections) : null;
  const inSettings = fin && SETTINGS_PATHS.some((p) => loc.pathname === p || loc.pathname.startsWith(`${p}/`));
  const links = fin ? [] : navLinks(role, isAdmin);

  // Back: what each page is called, which pages are a section's main tab, and where Back goes with no page to return to.
  setLabeler((p) => {
    if (canAnalysis && (p === '/analysis' || p.startsWith('/analysis/'))) {
      const a = ANALYSIS.find((l) => anOn(l, p));
      if (!a) return null;
      return a.to === p || (a.end && p === `${a.to}/`) ? { label: a.label, main: true } : { label: a.label, main: false, mainPath: a.to, mainLabel: a.label };
    }
    const hit = roleSections.length ? sectionFor(p, roleSections) : null;
    if (hit) {
      const first = hit.section.tabs[0];
      if (p === hit.tab.to) return hit.tab === first ? { label: first.label, main: true } : { label: hit.tab.label, main: false, mainPath: first.to, mainLabel: first.label };
      return { label: hit.tab.label, main: false, mainPath: hit.tab.to, mainLabel: hit.tab.label };
    }
    if (SETTINGS_PATHS.some((x) => p === x || p.startsWith(`${x}/`))) return p === '/settings' ? { label: 'Settings', main: true } : { label: 'Settings', main: false, mainPath: fin ? '/settings' : null, mainLabel: 'Settings' };
    // detail pages outside a section: back to their list
    const lists = [['/c/', fin || exec ? '/collections' : '/', fin ? 'Receipts' : 'Collections'], ['/cash/', '/cash', 'Cash handovers'],
      ['/merchant/', '/merchant', 'Merchant statements'], ['/customer/', '/customer-list', 'Customers'], ['/new', '/', 'Collections'],
      ['/transfer', '/', 'Collections'], ['/card', '/', 'Collections']];
    const dl = lists.find(([pre]) => p.startsWith(pre));
    if (dl) return { label: dl[2], main: false, mainPath: dl[1], mainLabel: dl[2] };
    const l = links.find((x) => x.to === p);
    if (l) return { label: l.label, main: true };
    if (p === '/') return { label: fin ? 'Today' : 'Collections', main: true };
    return null;
  });

  return (
    <div className={`shell${fin || inAnalysis ? ' fin' : ''}${IS_DEMO ? ' is-demo' : ''}${inAnalysis ? ' is-analysis' : ''}`}>
      <header className="topbar">
        <Link className="brand" to="/" aria-label="Collections, Round Island: home">
          <span className="brand-bars" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">Collections<small>Round Island</small></span>
        </Link>
        {fin && <GlobalSearch />}
        {fin && <UploadMenu files={today?.files} />}
        <InstallButton />
        <div className="modeswitch" role="group" aria-label="Section">
          <button className={IS_DEMO || inAnalysis ? '' : 'on'} aria-pressed={!IS_DEMO && !inAnalysis}
            onClick={() => { if (IS_DEMO) switchMode(false); else if (inAnalysis) navigate('/'); }}>Live</button>
          <button className={IS_DEMO ? 'on' : ''} aria-pressed={IS_DEMO} onClick={() => !IS_DEMO && switchMode(true)}>Demo</button>
          {canAnalysis && (
            <button className={inAnalysis && !IS_DEMO ? 'on' : ''} aria-pressed={inAnalysis && !IS_DEMO}
              onClick={() => { if (IS_DEMO) openAnalysis(); else if (!inAnalysis) navigate('/analysis'); }}>Analysis</button>
          )}
        </div>
        {isAdmin && <ViewAs />}
        {!isAdmin && extraRoles?.length > 0 && <WorkingAs />}
        {fin && (
          <Link className="icon-btn" to="/chat" aria-label={unread > 0 ? `Team chat, ${unread} unread` : 'Team chat'}>
            <Icon name="chat" size={22} />{unread > 0 && <span className="icon-dot">{unread > 99 ? '99+' : unread}</span>}
          </Link>
        )}
        <div className="who">
          <span className="who-name">{profile?.full_name}</span>
          <span className="who-role">{isAdmin && !actingRole ? 'Finance Admin' : ROLE_LABEL[role]}{isAdmin && actingRole ? ' view' : ''}</span>
        </div>
        <Notifications />
        {fin && <Link className="icon-btn top-settings" to="/settings" aria-label="Settings"><Icon name="gear" size={22} /></Link>}
      </header>
      {isAdmin && actingRole && (
        <div className="view-banner" role="status">
          You're working in the <strong>{ROLE_LABEL[actingRole]}</strong> view, with that role's screens and permissions. As an admin you can act on any
          {actingRole === 'driver' ? " driver's jobs" : actingRole === 'sales' ? " sales person's items" : ' item'}.
          <button className="link" onClick={() => document.querySelector('.viewas select')?.focus()}>Change view</button>
        </div>
      )}
      {IS_DEMO && (
        <div className="demo-banner" role="status">
          <strong>Demo</strong> September 2026 data and practice scenarios. Anything you do here stays in the demo; live is never touched.
        </div>
      )}
      <nav className="sidenav" aria-label={inAnalysis ? 'Analysis' : 'Main'}>
        {inAnalysis ? ANALYSIS.map((l) => {
          const on = anOn(l, loc.pathname);
          return (
            <Link key={l.to} to={l.to} className={`${on ? 'active ' : ''}nav-main nav-sec`} aria-current={on ? 'page' : undefined}>
              <Icon name={l.icon} /><span className="nav-label"><span className="nav-long">{l.label}</span><span className="nav-short">{l.short}</span></span>
            </Link>
          );
        }) : fin ? (<>
          {sections.map((s, i) => {
            const on = here?.section.key === s.key;
            return (
              <Link key={s.key} to={s.to} className={`${on ? 'active ' : ''}${i < 4 ? 'nav-main' : 'nav-extra'} nav-sec`} aria-current={on ? 'page' : undefined}>
                <Icon name={s.icon} /><span className="nav-label"><span className="nav-long">{s.label}</span><span className="nav-short">{s.short}</span></span>{badge(countOf(s.count, today))}
              </Link>
            );
          })}
          <Link to="/settings" className={`${inSettings ? 'active ' : ''}nav-extra nav-sec nav-settings`}><Icon name="gear" /><span className="nav-label">Settings</span></Link>
          <NavLink to="/more" className="nav-more nav-sec"><Icon name="menu" /><span className="nav-label">More</span>{unread > 0 && <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>}</NavLink>
        </>) : (<>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              className={({ isActive }) => `${l.main ? 'nav-main' : 'nav-extra'}${(l.section ? here?.section.key === l.section : isActive) ? ' active' : ''}`}>
              {l.label}{l.chat && unread > 0 && <span className="nav-badge" aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</span>}
              {l.count && badge(countOf(l.count, today))}
            </NavLink>
          ))}
          <NavLink to="/more" className="nav-more">More{unread > 0 && <span className="nav-badge" aria-label={`${unread} unread in Team chat`}>{unread > 99 ? '99+' : unread}</span>}</NavLink>
        </>)}
      </nav>
      <main className="content">
        <BackLink className="back backbar" />
        {here && !inAnalysis && <SectionTabs section={here.section} path={loc.pathname} today={today} />}
        <Outlet context={{ today, reloadToday: loadToday }} />
      </main>
    </div>
  );
}
