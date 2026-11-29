'use client';

import { useEffect } from 'react';
import { logClientError, reloadIfStaleVersion as staleVersion } from '@/lib/errorLog';

/**
 * Not problems in the site: a request cancelled on purpose (some browsers word it this way and not as
 * an AbortError), and a phone or computer whose graphics can't draw the 3D map (Mapbox's "UBO size").
 */
const NOISE = /signal is aborted|aborted without reason|UBO size .* exceeds device limit/i;

/** Notices errors in the browser, so problems are known before someone has to report them. */
export default function ErrorWatcher() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => { if (!NOISE.test(e.message ?? '') && !staleVersion(e.message)) logClientError(e.message); };
    const onRejection = (e: PromiseRejectionEvent) => {
      // A failed image or script load (often an ad blocker) rejects with a bare Event, which says nothing useful.
      if (typeof Event !== 'undefined' && e.reason instanceof Event) return;
      // A request cancelled on purpose (the person moved the map or left the page) is not a problem.
      if (e.reason?.name === 'AbortError') return;
      const msg = String(e.reason?.message ?? e.reason ?? '');
      if (!NOISE.test(msg) && !staleVersion(msg)) logClientError(msg);
    };
    try { setTimeout(() => sessionStorage.removeItem('okeat-reloaded'), 10000); } catch { /* ignore */ }
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}
