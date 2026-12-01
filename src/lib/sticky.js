import { useCallback, useState } from 'react';
import { useLocation } from 'react-router-dom';

// A filter or choice that survives leaving the page and coming back (Back, a tab, a detail page), for this browser tab.
// Kept per page in sessionStorage; falls back to plain state where storage isn't available.
const keyOf = (path, name) => `cc-sticky:${path}:${name}`;
export function readSticky(path, name, initial) {
  try {
    const v = sessionStorage.getItem(keyOf(path, name));
    return v == null ? initial : JSON.parse(v);
  } catch { return initial; }
}
export function useSticky(name, initial) {
  const { pathname } = useLocation();
  const [v, setV] = useState(() => readSticky(pathname, name, typeof initial === 'function' ? initial() : initial));
  const set = useCallback((next) => {
    setV((cur) => {
      const n = typeof next === 'function' ? next(cur) : next;
      try { sessionStorage.setItem(keyOf(pathname, name), JSON.stringify(n)); } catch { /* not kept */ }
      return n;
    });
  }, [pathname, name]);
  return [v, set];
}
