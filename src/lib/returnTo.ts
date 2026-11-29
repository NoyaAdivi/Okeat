/** Coming back to the same spot after signing in: the same page, and on the map the same open place. */

const KEY = 'okeat-return';
/** the place open on the map in this tab, kept by MapScreen */
export const OPEN_PLACE = 'okeat-open-place';

const safe = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.startsWith('/auth');

/** This page as a path to come back to, without sign-in leftovers. */
export function hereForReturn(): string {
  const url = new URL(window.location.href);
  for (const k of ['signed_in', 'auth_error', 'why']) url.searchParams.delete(k);
  try {
    const place = sessionStorage.getItem(OPEN_PLACE);
    if (url.pathname === '/map' && place) url.searchParams.set('place', place);
  } catch { /* private window */ }
  const path = url.pathname + url.search;
  return safe(path) ? path : '/map';
}

/** Before the sign-in email goes out: its link may open in a new tab, which then comes back here. */
export function rememberReturn() {
  try { localStorage.setItem(KEY, JSON.stringify({ path: hereForReturn(), at: Date.now() })); } catch { /* private window */ }
}

/** What rememberReturn left, read once, and only for an hour. */
export function takeReturn(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    const saved = raw ? (JSON.parse(raw) as { path?: unknown; at?: number }) : null;
    return saved && safe(saved.path) && Date.now() - (saved.at ?? 0) < 3_600_000 ? saved.path : null;
  } catch {
    return null;
  }
}
