'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAdminOverview, fetchDashboard, fetchRangeStats, fetchVisits, type AdminKind, type AdminOverview, type Dashboard, type RangeStats, type Visits, fetchVisitsBegan } from '@/lib/places';
import { formatDuration } from '@/lib/geo';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';
import AdminFeed, { KIND_LOOK } from './AdminFeed';
import StatDetails, { type StatKind } from './StatDetails';

const duration = (s: number, L: ReturnType<typeof useL>) => (
  s < 60 ? L(`${s} שניות`, `${s} sec`) : formatDuration(s / 60, L.lang)
);

/** The first moment of a range of days, counted in Israel's time: today starts at midnight. */
function rangeStart(days: number): string | null {
  if (!days) return null;
  const now = new Date();
  const il = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' }));
  const offset = now.getTime() - il.getTime();
  il.setHours(0, 0, 0, 0);
  il.setDate(il.getDate() - (days - 1));
  return new Date(il.getTime() + offset).toISOString();
}

/** For the admin: what needs attention, who visits, what people add, and what they look for. */
export default function DashboardPanel({ sb, onOpen, suspects, dupes }: { sb: SupabaseClient; onOpen: (tab: 'reports' | 'photos' | 'check' | 'dupes') => void; suspects: number; dupes: number }) {
  const L = useL();
  const [data, setData] = useState<Dashboard | null>(null);
  const [over, setOver] = useState<AdminOverview | null>(null);
  const [visits, setVisits] = useState<Visits | null>(null);
  const [range, setRange] = useState(7);
  // the number that was clicked: its details, day by day
  const [statOpen, setStatOpen] = useState<{ kind: StatKind; title: string } | null>(null);
  const openStat = (kind: StatKind, title: string) => setStatOpen((o) => (o?.kind === kind ? null : { kind, title }));
  const [stats, setStats] = useState<RangeStats | null>(null);
  const [began, setBegan] = useState<string | null>(null);
  const [kind, setKind] = useState<AdminKind | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchDashboard(sb).then(setData).catch((e) => setError(friendly(e, L.lang)));
    fetchAdminOverview(sb).then(setOver).catch(() => undefined);
    fetchVisitsBegan(sb).then(setBegan);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The range at the top applies to everything below it: visits, what people did, and who did the most.
  useEffect(() => {
    setVisits(null);
    setStats(null);
    fetchVisits(sb, range || 90).then(setVisits);
    fetchRangeStats(sb, range).then(setStats);
  }, [sb, range]);
  const since = rangeStart(range);
  const countFor = (k: AdminKind) => {
    if (stats) return stats.kinds[k] ?? 0;
    const c = over?.kinds[k];
    return (range === 1 ? c?.today : range === 7 ? c?.week : c?.all) ?? 0; // before migration 0051
  };
  const rangeName = { 1: L('היום', 'today'), 7: L('בשבוע האחרון', 'this week'), 30: L('בחודש האחרון', 'this month'), 0: L('מההתחלה', 'since the start') }[range as 1 | 7 | 30 | 0];
  const topUsers = stats?.topUsers ?? over?.topUsers ?? [];

  const names: Record<AdminKind, string> = {
    user: L('נרשמו', 'Signed up'),
    place: L('מקומות חדשים', 'New places'),
    claim: L('מידע', 'Information'),
    vote: L('אישורים', 'Confirmations'),
    review: L('ביקורות', 'Reviews'),
    photo: L('תמונות', 'Photos'),
    report: L('דיווחים', 'Reports'),
    suggestion: L('הצעות סיווג', 'Type suggestions'),
    list: L('רשימות', 'Lists'),
    message: L('הודעות', 'Messages'),
  };
  const a = over?.attention;
  const todo = a ? [
    { n: suspects, emoji: '🕵️', text: L('מקומות לבדיקה', 'Places to check'), go: () => onOpen('check') },
    { n: dupes, emoji: '🔁', text: L('כפילויות', 'Duplicates'), go: () => onOpen('dupes') },
    { n: a.reports, emoji: '🚩', text: L('מקומות שדווחו', 'Reported places'), go: () => onOpen('reports') },
    { n: a.disputed, emoji: '⚖️', text: L('מידע במחלוקת', 'Disputed details'), go: () => onOpen('reports') },
    { n: a.suggestions, emoji: '🏷️', text: L('הצעות סיווג', 'Type suggestions'), go: () => onOpen('reports') },
    { n: a.photos, emoji: '📷', text: L('תמונות לאישור', 'Photos to approve'), go: () => onOpen('photos') },
    { n: a.waiting, emoji: '⏳', text: L('מידע שמחכה לקהילה', 'Waiting for the community'), go: () => setKind('claim') },
    { n: a.expiring, emoji: '📜', text: L('תעודות שמסתיימות בחודש הקרוב', 'Certificates ending this month'), go: () => setKind('claim') },
  ].filter((t) => t.n > 0) : [];
  const peak = Math.max(1, ...(visits?.days ?? []).map((d) => d.visits));
  const few = [...(data?.cities ?? [])].sort((x, y) => x.places - y.places);

  return (
    <>
      <div className="dash-top">
        <h2>{L('לוח נתונים', 'Dashboard')}</h2>
        <div className="dash-range" role="group" aria-label={L('טווח זמן לכל הנתונים', 'Time range for everything')}>
          {[[1, L('היום', 'Today')], [7, L('שבוע', 'Week')], [30, L('חודש', 'Month')], [0, L('הכול', 'All')]].map(([d, label]) => (
            <button key={d} type="button" aria-pressed={range === d} onClick={() => setRange(d as number)}>{label}</button>
          ))}
        </div>
      </div>
      {error && <p className="warnbox">{error}</p>}

      {todo.length > 0 && (
        <section className="dash-block">
          <h3>{L('מה מחכה לך', 'Waiting for you')}</h3>
          <div className="dash-todo">
            {todo.map((t) => (
              <button key={t.text} type="button" onClick={t.go}>
                <span aria-hidden="true">{t.emoji}</span> <b>{t.n.toLocaleString()}</b> {t.text}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="dash-block">
        <div className="dash-head">
          <h3>{L('כניסות לאתר', 'Visits')} <small className="muted">{range ? rangeName : L('ב-90 הימים האחרונים', 'in the last 90 days')}</small></h3>
        </div>
        {began && since && new Date(began) > new Date(since) && <p className="muted small">{L(`הספירה התחילה ב-${new Date(began).toLocaleDateString('he-IL')}, אז עד שיעבור שבוע או חודש המספרים יהיו דומים.`, `Counting began on ${new Date(began).toLocaleDateString('en-GB')}, so the numbers will look alike until a week or a month has passed.`)}</p>}
        {!visits ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <>
            <ul className="dash-numbers">
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'visits'} onClick={() => openStat('visits', L('כניסות לפי יום', 'Visits by day'))}><b>{visits.visits.toLocaleString()}</b><span>{L('כניסות', 'Visits')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'avgSeconds'} onClick={() => openStat('avgSeconds', L('זמן ממוצע בכל יום', 'Average time by day'))}><b>{duration(visits.avgSeconds, L)}</b><span>{L('זמן ממוצע', 'Average time')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'totalSeconds'} onClick={() => openStat('totalSeconds', L('זמן כולל באתר בכל יום', 'Total time by day'))}><b>{duration(visits.totalSeconds, L)}</b><span>{L('זמן כולל באתר', 'Total time')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'avgPages'} onClick={() => openStat('avgPages', L('דפים לכניסה בכל יום', 'Pages per visit by day'))}><b>{visits.avgPages}</b><span>{L('דפים לכניסה', 'Pages per visit')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'signedIn'} onClick={() => openStat('signedIn', L('כניסות של מחוברים לפי יום', 'Signed-in visits by day'))}><b>{visits.signedIn.toLocaleString()}</b><span>{L('כניסות של מחוברים', 'Signed-in visits')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
              <li><button type="button" className="trust-card" aria-pressed={statOpen?.kind === 'signups'} onClick={() => openStat('signups', L('מי נרשם ומתי', 'Who signed up and when'))}><b>{visits.signups.toLocaleString()}</b><span>{L('נרשמו בטווח', 'Signed up')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
            </ul>
            {statOpen && <StatDetails sb={sb} days={range} kind={statOpen.kind} title={statOpen.title} onClose={() => setStatOpen(null)} />}
            {visits.days.length > 1 && (
              <div className="dash-bars" role="img" aria-label={L('כניסות לפי יום', 'Visits by day')}>
                {visits.days.map((d) => (
                  <span key={d.day} title={`${d.day}: ${d.visits}`} style={{ blockSize: `${Math.max(4, (d.visits / peak) * 100)}%` }} />
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <section className="dash-block">
        <h3>{L('מה קורה באתר', 'What people are doing')} <small className="muted">{rangeName}</small></h3>
        <div className="dash-kinds">
          <button type="button" aria-pressed={kind === null} onClick={() => setKind(null)}>
            <span className="feed-icon" aria-hidden="true">✨</span><b>{L('הכול', 'All')}</b>
          </button>
          {(Object.keys(names) as AdminKind[]).filter((k) => k !== 'message').map((k) => {
            const c = over?.kinds[k];
            return (
              <button key={k} type="button" className={KIND_LOOK[k].cls} aria-pressed={kind === k} onClick={() => setKind(k)}>
                <span className="feed-icon" aria-hidden="true">{KIND_LOOK[k].emoji}</span>
                <b>{countFor(k).toLocaleString()}</b>
                <span>{names[k]}</span>
                {range !== 1 && !!c?.today && <em>{L(`+${c.today} היום`, `+${c.today} today`)}</em>}
              </button>
            );
          })}
        </div>
        <AdminFeed key={`${kind}-${range}`} sb={sb} kind={kind} canDelete since={since} />
      </section>

      {topUsers.length > 0 && (
        <section className="dash-block">
          <h3>{L('הכי פעילים', 'Most active')} <small className="muted">{stats ? rangeName : L('בחודש האחרון', 'this month')}</small></h3>
          <ul className="dash-terms">
            {topUsers.map((u) => <li key={u.id}><Link href={`/u/${u.id}`}>{u.name ?? L('משתמש/ת', 'A user')} <b>{u.actions}</b></Link></li>)}
          </ul>
        </section>
      )}
      {over && over.topPlaces.length > 0 && (
        <section className="dash-block">
          <h3>{L('המקומות עם הכי הרבה ביקורות', 'Places with the most reviews')}</h3>
          <ul className="dash-terms">
            {over.topPlaces.map((p) => <li key={p.id}><Link href={`/map?place=${p.id}`}>{p.name} <b>★ {p.rating}</b></Link></li>)}
          </ul>
        </section>
      )}

      {data && (
        <>
          <section className="dash-block">
            <h3>{L('מה מחפשים', 'What people search for')}</h3>
            {data.searches.length === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
              <ul className="dash-terms">
                {data.searches.map((s) => <li key={s.term}><Link href={`/map?q=${encodeURIComponent(s.term)}`}>{s.term} <b>{s.times}</b></Link></li>)}
              </ul>
            )}
          </section>
          <section className="dash-block">
            <h3>{L('ערים שמחפשים, מהכי מעט מקומות', 'Cities people look for, fewest places first')}</h3>
            {few.length === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
              <ul className="profile-places">
                {few.map((c) => (
                  <li key={c.name}>
                    <Link href={`/map?q=${encodeURIComponent(c.name)}`} className="dash-city">
                      <span><b>{c.name}</b> <small>{L(`${c.places} מקומות, ${c.times} חיפושים`, `${c.places} places, ${c.times} searches`)}</small></span>
                      <i aria-hidden="true" style={{ inlineSize: `${Math.max(4, (c.places / Math.max(1, ...few.map((x) => x.places))) * 100)}%` }} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
