import type { SupabaseClient, User } from '@supabase/supabase-js';

const KEY = 'okeat-admin-seen';
/** kept on the account too, so a second phone or computer knows what this admin already saw */
const FIELD = 'admin_seen_at';

/** When this admin last opened the site's activity, on any device. The first time counts the last day. */
export function adminSeen(user?: User | null): string {
  let local: string | null = null;
  try { local = localStorage.getItem(KEY); } catch { /* private window */ }
  const saved = user?.user_metadata?.[FIELD];
  const account = typeof saved === 'string' ? saved : null;
  const latest = [local, account].filter((x): x is string => !!x && !Number.isNaN(Date.parse(x)))
    .sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
  return latest ?? new Date(Date.now() - 86400000).toISOString();
}

export function markAdminSeen(sb?: SupabaseClient) {
  const now = new Date().toISOString();
  try { localStorage.setItem(KEY, now); } catch { /* private window */ }
  // on the account as well; if it does not save, this device still remembers
  sb?.auth.updateUser({ data: { [FIELD]: now } }).then(() => undefined, () => undefined);
}
