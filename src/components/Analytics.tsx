'use client';

import { useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useUser } from '@/lib/useUser';
import { logVisit } from '@/lib/places';

const KEY = 'okeat-visit';
const FROM_KEY = 'okeat-visit-from';

/**
 * Where the visit came from: only the site's name ("mako.co.il"), or "direct". Never the full address.
 * A link with ?utm_source=instagram counts as instagram.
 */
function sourceOfVisit(): string {
  try {
    const utm = new URLSearchParams(location.search).get('utm_source');
    if (utm && /^[a-z0-9.-]{2,40}$/i.test(utm)) return utm.toLowerCase();
    if (!document.referrer) return 'direct';
    const host = new URL(document.referrer).hostname.toLowerCase().replace(/^(www|m|l|lm)\./, '');
    if (!host || host === location.hostname.replace(/^www\./, '')) return 'direct';
    return /^[a-z0-9.-]{2,40}$/.test(host) ? host : 'other';
  } catch {
    return 'direct';
  }
}

/** Phone, tablet or computer, from the screen alone. */
function deviceOfVisit(): 'phone' | 'tablet' | 'computer' {
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height);
  if (touch && small < 600) return 'phone';
  if (touch && small < 1100) return 'tablet';
  return 'computer';
}

/** Counts a visit and how long it lasted, under a random number that says nothing about the person. */
export default function Analytics() {
  const sb = useMemo(() => createClient(), []);
  const { user } = useUser(sb);
  const path = usePathname();
  const sid = useRef('');
  const seconds = useRef(0);
  const pages = useRef(0);
  const signed = useRef(false);
  signed.current = !!user && !user.is_anonymous;

  useEffect(() => { pages.current += 1; }, [path]);

  useEffect(() => {
    try {
      sid.current = sessionStorage.getItem(KEY) ?? crypto.randomUUID().replace(/-/g, '').slice(0, 24);
      sessionStorage.setItem(KEY, sid.current);
      // decided on the first page of the visit, so moving between pages doesn't change it
      if (!sessionStorage.getItem(FROM_KEY)) sessionStorage.setItem(FROM_KEY, sourceOfVisit());
    } catch { return; } // no storage, no count
    let source = 'direct';
    try { source = sessionStorage.getItem(FROM_KEY) ?? 'direct'; } catch { /* blocked storage */ }
    const device = deviceOfVisit();
    const send = () => {
      if (!seconds.current && !pages.current) return;
      logVisit(sb, sid.current, seconds.current, pages.current, signed.current, source, device);
      seconds.current = 0;
      pages.current = 0;
    };
    const tick = setInterval(() => { if (!document.hidden) seconds.current += 5; }, 5000);
    const report = setInterval(send, 120000); // every 2 minutes (and when the tab is hidden), light on the database
    const hidden = () => { if (document.hidden) send(); };
    document.addEventListener('visibilitychange', hidden);
    send();
    return () => { clearInterval(tick); clearInterval(report); document.removeEventListener('visibilitychange', hidden); };
  }, [sb]);

  return null;
}
