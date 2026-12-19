'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchStatDays, type StatDay, type StatDays } from '@/lib/places';
import { formatDuration } from '@/lib/geo';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';

export type StatKind =
  | 'visits' | 'avgSeconds' | 'totalSeconds' | 'avgPages' | 'signedIn' | 'signups' | 'conversion'
  | 'device:phone' | 'device:computer' | 'device:tablet' | `source:${string}`;

/**
 * The details behind one number of the admin's overview or insights:
 * the same number day by day, and for sign-ups also who signed up and when.
 */
export default function StatDetails({ sb, days, kind, title, onClose }: { sb: SupabaseClient; days: number; kind: StatKind; title: string; onClose: () => void }) {
  const L = useL();
  const lang = L.lang;
  const locale = lang === 'he' ? 'he-IL' : 'en-GB';
  const [data, setData] = useState<StatDays | null | undefined>(undefined);
  const [error, setError] = useState('');
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    setData(undefined);
    setError('');
    fetchStatDays(sb, days).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(friendly(e, lang)); });
    return () => { live = false; };
  }, [sb, days, lang]);
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [kind]);

  const secs = (s: number) => (s < 60 ? L(`${s} שניות`, `${s} sec`) : formatDuration(s / 60, lang));
  const dayName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'numeric' });

  // the number of one day, and how it is written
  const value = (d: StatDay): number => {
    if (kind.startsWith('source:')) return data?.sources.filter((s) => s.day === d.day && s.source === kind.slice(7)).reduce((n, s) => n + s.visits, 0) ?? 0;
    if (kind.startsWith('device:')) return d[kind.slice(7) as 'phone' | 'computer' | 'tablet'];
    if (kind === 'conversion') return d.visits ? (d.signups / d.visits) * 100 : 0;
    return d[kind as 'visits' | 'avgSeconds' | 'totalSeconds' | 'avgPages' | 'signedIn' | 'signups'];
  };
  const show = (n: number) => (kind === 'avgSeconds' || kind === 'totalSeconds' ? secs(n)
    : kind === 'conversion' ? `${Math.round(n * 10) / 10}%` : n.toLocaleString());

  let rows = data?.days ?? [];
  // long ranges: only the days that had something
  if (rows.length > 31) rows = rows.filter((d) => value(d) > 0 || (kind === 'conversion' && d.visits > 0));
  const top = Math.max(1, ...rows.map(value));

  return (
    <section ref={box} className="stat-details" aria-label={title}>
      <div className="stat-details-head">
        <h3>{title}</h3>
        <button type="button" className="chip-act" onClick={onClose}>{L('✕ סגירה', '✕ Close')}</button>
      </div>
      {error && <p className="warnbox">{error}</p>}
      {data === null && <p className="warnbox">{L('כדי לראות את הפירוט צריך להריץ פעם אחת את 0066_stat_details.sql ב-Supabase.', 'To see the details, run 0066_stat_details.sql once in Supabase.')}</p>}
      {data === undefined && !error && <div className="skeleton" />}
      {data && (
        <>
          {kind === 'signups' && (
            data.users.length === 0 ? <p className="muted">{L('אף אחד לא נרשם בטווח הזה.', 'Nobody signed up in this range.')}</p> : (
              <ul className="stat-users">
                {data.users.map((u) => (
                  <li key={u.id}>
                    <Link href={`/u/${u.id}`}>{u.name || L('משתמש/ת', 'A user')}</Link>
                    <time dateTime={u.at}>{new Date(u.at).toLocaleString(locale, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
                  </li>
                ))}
              </ul>
            )
          )}
          {rows.length === 0 ? <p className="muted">{L('אין נתונים בטווח הזה.', 'No data in this range.')}</p> : (
            <table className="stat-table">
              <thead>
                <tr>
                  <th scope="col">{L('יום', 'Day')}</th>
                  {kind === 'conversion' && <><th scope="col">{L('כניסות', 'Visits')}</th><th scope="col">{L('נרשמו', 'Signed up')}</th></>}
                  <th scope="col">{kind === 'conversion' ? L('אחוז', 'Rate') : title}</th>
                  <th scope="col"><span className="vh">{L('גרף', 'Bar')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const n = value(d);
                  return (
                    <tr key={d.day}>
                      <th scope="row">{dayName(d.day)}</th>
                      {kind === 'conversion' && <><td>{d.visits.toLocaleString()}</td><td>{d.signups.toLocaleString()}</td></>}
                      <td><b>{show(n)}</b></td>
                      <td className="stat-bar"><i style={{ inlineSize: `${(n / top) * 100}%` }} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
