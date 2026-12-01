// The pages visited in this browser tab, in order, so Back can return to the page you came from (with its filters
// and where you were on it), or, with nothing to go back to, to the main tab of the section the page belongs to.
const KEY = 'cc-nav';
let mem = { stack: [], idx: -1 };
let labeler = () => null;     // set by the layout: path -> { label, main, mainPath, mainLabel }

function load() {
  try { const v = JSON.parse(sessionStorage.getItem(KEY)); if (v && Array.isArray(v.stack)) mem = v; } catch { /* memory only */ }
  return mem;
}
function save() { try { sessionStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* memory only */ } }
const full = (loc) => `${loc.pathname}${loc.search ?? ''}`;

export function setLabeler(fn) { labeler = fn; }

// Called by the layout on every change of page. type: 'PUSH' | 'REPLACE' | 'POP' (react-router's navigation type).
export function trackNav(loc, type) {
  load();
  const entry = { key: loc.key, path: full(loc), y: 0 };
  if (type === 'PUSH' && mem.idx >= 0) {
    mem.stack = [...mem.stack.slice(0, mem.idx + 1), entry].slice(-60);
    mem.idx = mem.stack.length - 1;
  } else if (type === 'REPLACE' && mem.idx >= 0) {
    mem.stack[mem.idx] = { ...mem.stack[mem.idx], key: loc.key, path: entry.path };
  } else {
    const i = mem.stack.findIndex((e) => e.key === loc.key);
    if (i >= 0) mem.idx = i; else { mem.stack = [entry]; mem.idx = 0; }
  }
  save();
}

// Where the page was scrolled to, kept for when Back brings it up again.
export function keepScroll(key, y) {
  load();
  const e = mem.stack.find((x) => x.key === key);
  if (e) { e.y = y; save(); }
}
export function scrollFor(key) {
  load();
  return mem.stack.find((x) => x.key === key)?.y ?? 0;
}

const labelOf = (path) => labeler(path.split('?')[0])?.label ?? 'the previous page';

// Where Back goes from here: { path, label, steps } (steps: go back in the browser's history), or null on a main tab.
export function backTarget(loc, fallback) {
  load();
  const here = full(loc);
  const info = labeler(loc.pathname);
  if (info?.main) return null;
  const cur = mem.stack.findIndex((e) => e.key === loc.key);
  const prev = cur > 0 ? mem.stack[cur - 1] : null;
  if (prev && prev.path !== here) return { path: prev.path, label: labelOf(prev.path), steps: true };
  if (info?.mainPath && info.mainPath !== loc.pathname) return { path: info.mainPath, label: info.mainLabel, steps: false };
  if (fallback) return { path: fallback, label: labelOf(fallback), steps: false };
  return null;
}
