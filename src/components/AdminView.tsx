'use client';

import Link from 'next/link';
import { decideSuggestion, fetchPendingSuggestions, type PlaceSuggestion, fetchDuplicatePairs, fetchSuspects, fetchQueue, vote, fetchAdminOverview, type AdminOverview, fetchAdminPendingClaims, type AdminPendingClaim } from '@/lib/places';
import TrustPanel, { PendingClaimsPanel } from './TrustPanel';
import GoogleLink from './GoogleLink';
import { useRouter } from 'next/navigation';
import { RAMAT_GAN } from '@/lib/geo';
import type { PendingClaim } from '@/lib/types';
import CommunityQueue from './CommunityQueue';
import InsightsPanel from './InsightsPanel';
import { placeTypeLabel } from '@/lib/types';
import { cuisineLabel } from '@/lib/cuisine';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useUser } from '@/lib/useUser';
import {
  decideOwnership, fetchModerationQueue, moderateClaim, moderatePlace, type ModerationQueue, fetchPendingPhotos, moderatePhoto, placePhotoUrl, type PendingPhoto,
  clearClientError, deleteReview, fetchAdminMessages, dismissReviewReports, fetchClientErrors, fetchReportedReviews, type ClientError, type ReportedReview,
} from '@/lib/places';
import { levelInfo, levelText, needLabel } from '@/lib/types';
import { friendly } from '@/lib/errors';
import { SiteFooter, SiteHeader } from './SiteChrome';
import { useL } from './LangProvider';
import DuplicatesPanel from './DuplicatesPanel';
import ScrollRow from './ScrollRow';
import UsersPanel from './UsersPanel';
import AdminFeed from './AdminFeed';
import SuspectsPanel from './SuspectsPanel';
import MessagesPanel from './MessagesPanel';
import DashboardPanel from './DashboardPanel';
import LimitsPanel from './LimitsPanel';
import LogPanel from './LogPanel';
import PlacesPanel from './PlacesPanel';
import AdminPlaceTools from './AdminPlaceTools';
import { OwnerHistory, PhotoHistory } from './AdminHistory';
import ChangesPanel from './ChangesPanel';
import CertificatesPanel from './CertificatesPanel';

type TabId = 'inbox' | 'home' | 'changes' | 'certs' | 'insights' | 'community' | 'trust' | 'check' | 'hidden' | 'places' | 'limits' | 'log' | 'messages' | 'reports' | 'photos' | 'owners' | 'users' | 'dupes' | 'errors';
type GroupId = 'inbox' | 'data' | 'content' | 'people';

/** Four areas at the top, each with its own few tabs, instead of one long list. */
const ADMIN_GROUPS: { id: GroupId; emoji: string; he: string; en: string; tabs: TabId[] }[] = [
  { id: 'inbox', emoji: '📥', he: 'מחכה לי', en: 'To do', tabs: ['inbox'] },
  { id: 'data', emoji: '📊', he: 'נתונים', en: 'Data', tabs: ['home', 'changes', 'insights', 'log'] },
  { id: 'content', emoji: '🍽️', he: 'תוכן', en: 'Content', tabs: ['reports', 'community', 'trust', 'certs', 'photos', 'owners', 'check', 'dupes', 'places', 'hidden'] },
  { id: 'people', emoji: '👥', he: 'אנשים', en: 'People', tabs: ['users', 'messages', 'limits', 'errors'] },
];
const MODERATOR_GROUPS: typeof ADMIN_GROUPS = [
  ADMIN_GROUPS[0],
  { ...ADMIN_GROUPS[2], tabs: ['reports', 'community', 'photos', 'owners'] },
];

/** For community moderators and admins: reported places, disputed info, business owners. */
export default function AdminView() {
  const L = useL();
  const lang = L.lang;
  const sb = useMemo(() => createClient(), []);
  const { user, ready } = useUser(sb);
  const [q, setQ] = useState<ModerationQueue | null>(null);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [badReviews, setBadReviews] = useState<ReportedReview[]>([]);
  const [siteErrors, setSiteErrors] = useState<ClientError[]>([]);
  const [admin, setAdmin] = useState(false);
  const [openMessages, setOpenMessages] = useState(0);
  const [suspects, setSuspects] = useState(0);
  const [dupes, setDupes] = useState(0);
  const [tab, setTab] = useState<TabId>('inbox');
  const [community, setCommunity] = useState<PendingClaim[]>([]);
  const [communityLoading, setCommunityLoading] = useState(true);
  const [over, setOver] = useState<AdminOverview | null>(null);
  // admins: the full list, also what they already voted on (undefined: not loaded, null: before migration 0060)
  const [adminPending, setAdminPending] = useState<AdminPendingClaim[] | null | undefined>(undefined);
  const router = useRouter();
  // bumps after every approve / remove, so the history lists show the new line at once
  const [historyTick, setHistoryTick] = useState(0);

  const opened = useRef(false);
  const counted = useRef(false);
  const load = useCallback(() => {
    fetchModerationQueue(sb).then(setQ).catch((e) => setError(friendly(e, lang)));
    fetchPendingPhotos(sb).then(setPhotos);
    fetchPendingSuggestions(sb).then(setSuggestions);
    fetchReportedReviews(sb).then(setBadReviews);
    fetchClientErrors(sb).then(setSiteErrors);
    // everything waiting for people's confirmations, all over the country
    fetchQueue(sb, { ...RAMAT_GAN, radiusM: null }).then(setCommunity).catch(() => undefined).finally(() => setCommunityLoading(false));
    fetchAdminMessages(sb).then((m) => {
      setAdmin(true);
      setOpenMessages(m.filter((x) => !x.handled).length);
      if (!counted.current) { // both go over every place on the site, so once is enough
        counted.current = true;
        fetchSuspects(sb).then((s) => setSuspects(s.length)).catch(() => undefined);
        fetchDuplicatePairs(sb).then((d) => setDupes(d.length)).catch(() => undefined);
      }
      fetchAdminOverview(sb).then(setOver).catch(() => undefined);
      fetchAdminPendingClaims(sb).then(setAdminPending);
    }).catch(() => setAdmin(false));
  }, [sb, lang]);
  useEffect(() => { if (ready && user && !user.is_anonymous) load(); }, [ready, user, load]);

  const act = (fn: () => Promise<void>) => fn().then(() => { opened.current = true; load(); setHistoryTick((n) => n + 1); }).catch((e) => setError(friendly(e, lang)));

  const reports = (q?.reported.length ?? 0) + (q?.claims.length ?? 0) + badReviews.length + suggestions.length;
  const owners = q?.owners.length ?? 0;
  const waitingCommunity = admin && adminPending ? adminPending.length : community.length;
  const TAB: Record<TabId, { cls: string; emoji: string; label: string; count: number }> = {
    inbox: { cls: 'h', emoji: '📥', label: L('מחכה לי', 'To do'), count: 0 },
    home: { cls: 'h', emoji: '📊', label: L('סקירה', 'Overview'), count: 0 },
    changes: { cls: 'g', emoji: '🗂️', label: L('כל השינויים', 'All changes'), count: 0 },
    certs: { cls: 'k', emoji: '📜', label: L('תעודות כשרות', 'Kosher certificates'), count: 0 },
    insights: { cls: 'v', emoji: '💡', label: L('תובנות', 'Insights'), count: 0 },
    log: { cls: 'h', emoji: '📜', label: L('יומן', 'Log'), count: 0 },
    reports: { cls: 'k', emoji: '🚩', label: L('דיווחים', 'Reports'), count: reports },
    community: { cls: 'g', emoji: '⏳', label: L('מחכה לקהילה', 'Waiting for the community'), count: waitingCommunity },
    trust: { cls: 'v', emoji: '🛡️', label: L('אמינות המידע', 'Information trust'), count: 0 },
    photos: { cls: 'v', emoji: '📷', label: L('תמונות', 'Photos'), count: photos.length },
    owners: { cls: 'g', emoji: '🏪', label: L('בעלי עסקים', 'Owners'), count: owners },
    check: { cls: 'k', emoji: '🕵️', label: L('לבדיקה', 'To check'), count: suspects },
    dupes: { cls: 'g', emoji: '🔁', label: L('כפילויות', 'Duplicates'), count: dupes },
    places: { cls: 'g', emoji: '🍽️', label: L('מקומות', 'Places'), count: 0 },
    hidden: { cls: 'x', emoji: '🙈', label: L('מוסתרים', 'Hidden'), count: 0 },
    users: { cls: 'v', emoji: '👥', label: L('משתמשים', 'Users'), count: 0 },
    messages: { cls: 'e', emoji: '💌', label: L('הודעות', 'Messages'), count: openMessages },
    limits: { cls: 'k', emoji: '⏳', label: L('מכסות', 'Limits'), count: 0 },
    errors: { cls: 'x', emoji: '🛠️', label: L('שגיאות', 'Errors'), count: siteErrors.length },
  };
  const groups = admin ? ADMIN_GROUPS : MODERATOR_GROUPS;
  const group = groups.find((g) => g.tabs.includes(tab)) ?? groups[0];
  // the last tab opened in each area, so going back to an area returns to it
  const lastTab = useRef<Partial<Record<GroupId, TabId>>>({});
  const openTab = (t: TabId) => {
    const g = groups.find((x) => x.tabs.includes(t));
    if (g) lastTab.current[g.id] = t;
    setTab(t);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // A tab that is half hidden at the edge of the row slides fully into view when clicked (only the row moves, not the page)
  const showWhole = (tabEl: HTMLElement) => {
    const row = tabEl.parentElement;
    if (!row) return;
    const t = tabEl.getBoundingClientRect(), r = row.getBoundingClientRect();
    if (t.left < r.left) row.scrollBy({ left: t.left - r.left - 12, behavior: 'smooth' });
    else if (t.right > r.right) row.scrollBy({ left: t.right - r.right + 12, behavior: 'smooth' });
  };
  const groupCount = (g: (typeof groups)[number]) => (g.id === 'inbox' ? 0 : g.tabs.reduce((n, t) => n + TAB[t].count, 0));

  // Everything that waits for a person, most pressing first. Each line opens the place to handle it.
  const inbox = [
    { n: openMessages, emoji: '💌', text: L('הודעות שלא טופלו', 'Unanswered messages'), hint: L('פניות מטופס יצירת הקשר', 'From the contact form'), to: 'messages' as TabId, admin: true },
    { n: q?.reported.length ?? 0, emoji: '🚩', text: L('מקומות שדווחו', 'Reported places'), hint: L('משתמשים חושבים שמשהו לא נכון', 'People think something is wrong'), to: 'reports' as TabId, admin: false },
    { n: q?.claims.length ?? 0, emoji: '⚖️', text: L('מידע במחלוקת', 'Disputed details'), hint: L('אנשים לא מסכימים אם זה נכון', 'People disagree whether it is right'), to: 'reports' as TabId, admin: false },
    { n: badReviews.length, emoji: '💬', text: L('ביקורות שדווחו', 'Reported reviews'), hint: L('למחוק או להשאיר', 'Delete or keep'), to: 'reports' as TabId, admin: false },
    { n: suggestions.length, emoji: '🏷️', text: L('הצעות סיווג', 'Type suggestions'), hint: L('מישהו הציע סוג אוכל אחר למקום', 'Someone suggested another food type'), to: 'reports' as TabId, admin: false },
    { n: owners, emoji: '🏪', text: L('בקשות של בעלי עסקים', 'Business owner requests'), hint: L('לבדוק את הקוד בעמוד של העסק', "Check the code on the business's page"), to: 'owners' as TabId, admin: false },
    { n: photos.length, emoji: '📷', text: L('תמונות לאישור', 'Photos to approve'), hint: L('לפני שהן מופיעות באתר', 'Before they show on the site'), to: 'photos' as TabId, admin: false },
    { n: waitingCommunity, emoji: '⏳', text: L('מחכה לאישור הקהילה', 'Waiting for the community'), hint: admin ? L('מידע חדש שעוד לא קיבל שלושה אישורים. אפשר לאשר באישור מנהל', 'New info without three confirmations yet. You can approve as admin') : L('מידע חדש שעוד לא קיבל שלושה אישורים', 'New info without three confirmations yet'), to: 'community' as TabId, admin: false },
    { n: suspects, emoji: '🕵️', text: L('מקומות לבדיקה', 'Places to check'), hint: L('נראים חשודים: לא אוכל, כתובת מוזרה', 'Look odd: not food, strange address'), to: 'check' as TabId, admin: true },
    { n: dupes, emoji: '🔁', text: L('כפילויות', 'Duplicates'), hint: L('אותו מקום פעמיים', 'The same place twice'), to: 'dupes' as TabId, admin: true },
    { n: over?.attention.expiring ?? 0, emoji: '📜', text: L('תעודות כשרות שמסתיימות החודש', 'Kosher certificates ending this month'), hint: L('ברשימת תעודות הכשרות', 'In the kosher certificates list'), to: 'certs' as TabId, admin: true },
    { n: siteErrors.length, emoji: '🛠️', text: L('שגיאות באתר', 'Site errors'), hint: L('משהו נשבר למישהו', 'Something broke for someone'), to: 'errors' as TabId, admin: true },
  ].filter((x) => x.n > 0 && (admin || !x.admin));
  const inboxTotal = inbox.reduce((n, x) => n + x.n, 0);

  return (
    <div className="page">
      <SiteHeader />
      <main id="main" className="admin-page">
        <header className="admin-hero">
          <span className="admin-hero-mark" aria-hidden="true">{inboxTotal > 0 ? '🌿' : '🌸'}</span>
          <div>
            <h1>{L('ניהול הקהילה', 'Community moderation')}</h1>
            <p>{q ? (inboxTotal === 1 ? L('דבר אחד מחכה לך היום', 'One thing is waiting for you today') : inboxTotal > 0 ? L(`${inboxTotal} דברים מחכים לך היום`, `${inboxTotal} things are waiting for you today`) : L('הכל מטופל. אפשר לנוח', "You're all caught up")) : L('רגע, בודקים מה חדש…', 'Checking what is new…')}</p>
          </div>
        </header>
        {ready && (!user || user.is_anonymous) && <p>{L('צריך להתחבר עם חשבון של מנהל.', 'Sign in with a moderator account.')}</p>}
        {error && <div className="err admin-error" role="alert">{error.includes('Moderators only') ? L('הדף הזה רק למאשרי קהילה ולמנהלים.', 'This page is only for moderators and admins.') : error}</div>}

        {q && (
          <div className="admin-layout">
            <nav className="admin-groups" aria-label={L('אזורי הניהול', 'Admin areas')}>
              {groups.map((g) => (
                <button key={g.id} type="button" className="admin-group" aria-current={group.id === g.id ? 'page' : undefined} onClick={() => openTab(lastTab.current[g.id] ?? g.tabs[0])}>
                  <span className="admin-group-emoji" aria-hidden="true">{g.emoji}</span>
                  <span className="admin-group-name">{L(g.he, g.en)}</span>
                  {(g.id === 'inbox' ? inboxTotal : groupCount(g)) > 0 && <span className="admin-count">{(g.id === 'inbox' ? inboxTotal : groupCount(g)).toLocaleString()}</span>}
                </button>
              ))}
            </nav>
            {group.tabs.length > 1 && (
              <ScrollRow className="admin-tabs admin-subtabs" role="tablist" aria-label={L(group.he, group.en)}>
                {group.tabs.map((id) => {
                  const t = TAB[id];
                  return (
                    <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="admin-panel" className={`admin-tab ${t.cls}`} onClick={(e) => { showWhole(e.currentTarget); openTab(id); }}>
                      <span aria-hidden="true">{t.emoji}</span>
                      <span className="admin-tab-name">{t.label}</span>
                      {t.count > 0 && <span className="admin-count">{t.count.toLocaleString()}</span>}
                    </button>
                  );
                })}
              </ScrollRow>
            )}
            <div id="admin-panel" key={tab} className="admin-panel" role={group.tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={group.tabs.length > 1 ? `tab-${tab}` : undefined} tabIndex={0}>
            {tab === 'inbox' && (<>
              <h2>{L('מה מחכה לי', 'What is waiting for me')}</h2>
              {inbox.length === 0 ? (
                <div className="inbox-empty">
                  <span aria-hidden="true">🌸</span>
                  <p>{L('הכל מטופל. אין כרגע שום דבר שמחכה לך.', 'All done. Nothing is waiting for you right now.')}</p>
                  {admin && <button type="button" className="btn small" onClick={() => openTab('insights')}>{L('לתובנות על האתר', 'See site insights')}</button>}
                </div>
              ) : (
                <ul className="inbox-list">
                  {inbox.map((x, i) => (
                    <li key={x.text} style={{ animationDelay: `${i * 45}ms` }}>
                      <button type="button" onClick={() => openTab(x.to)}>
                        <span className="inbox-emoji" aria-hidden="true">{x.emoji}</span>
                        <span className="inbox-text"><b>{x.text}</b><small>{x.hint}</small></span>
                        <span className="inbox-n">{x.n.toLocaleString()}</span>
                        <span className="inbox-go" aria-hidden="true">{L('←', '→')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>)}
            {tab === 'insights' && admin && <InsightsPanel sb={sb} />}
            {tab === 'trust' && admin && <TrustPanel sb={sb} onOpenPending={() => openTab('community')} />}
            {tab === 'community' && admin && adminPending && <PendingClaimsPanel sb={sb} items={adminPending} onChanged={load} />}
            {tab === 'community' && admin && adminPending === null && <p className="warnbox">{L('כדי לראות גם מה שכבר אישרת, צריך להריץ פעם אחת את 0060_claim_history.sql ב-Supabase. בינתיים מוצג רק מה שעוד לא הצבעת עליו:', 'To also see what you already confirmed, run 0060_claim_history.sql once in Supabase. Until then, only what you have not voted on is shown:')}</p>}
            {tab === 'community' && !(admin && adminPending) && (
              <CommunityQueue
                signedIn
                items={community}
                loading={communityLoading}
                onSignIn={() => undefined}
                onVote={(id, value) => act(async () => { await vote(sb, id, value); setCommunity((c) => c.filter((x) => x.claim_id !== id)); })}
                onAdminApprove={admin ? (id) => act(async () => { await moderateClaim(sb, id, true); setCommunity((c) => c.filter((x) => x.claim_id !== id)); }) : undefined}
                onShow={(placeId) => router.push(`/map?place=${placeId}`)}
                onAdd={() => router.push('/map?add=1')}
                showGoogle
              />
            )}
            {tab === 'home' && admin && <DashboardPanel sb={sb} onOpen={openTab} suspects={suspects} dupes={dupes} />}
            {tab === 'check' && admin && <SuspectsPanel sb={sb} onCount={setSuspects} />}
            {tab === 'hidden' && admin && <PlacesPanel sb={sb} hiddenTab />}
            {tab === 'messages' && admin && <MessagesPanel sb={sb} onChange={setOpenMessages} />}
            {tab === 'places' && admin && <PlacesPanel sb={sb} />}
            {tab === 'users' && admin && user && <UsersPanel sb={sb} meId={user.id} />}
            {tab === 'dupes' && admin && <DuplicatesPanel sb={sb} />}
            {tab === 'limits' && admin && <LimitsPanel sb={sb} />}
            {tab === 'log' && admin && <LogPanel sb={sb} />}
            {tab === 'changes' && admin && <ChangesPanel sb={sb} />}
            {tab === 'certs' && admin && <CertificatesPanel sb={sb} />}
            {tab === 'photos' && (<>
            <h2>{L('תמונות לאישור', 'Photos to approve')} ({photos.length})</h2>
            {photos.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {photos.map((p) => (
              <div key={p.id} className="admin-row">
                <div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="admin-photo" src={placePhotoUrl(sb, p.path)} alt="" />
                  <Link href={`/map?place=${p.place_id}`}><b>{p.place_name}</b></Link>
                </div>
                <div className="acts">
                  <GoogleLink name={p.place_name} />
                  <button type="button" className="btn small" onClick={() => act(() => moderatePhoto(sb, p, true))}>{L('אישור', 'Approve')}</button>
                  <button type="button" className="btn small ghost danger" onClick={() => act(() => moderatePhoto(sb, p, false))}>{L('הסרה', 'Remove')}</button>
                </div>
              </div>
            ))}
            <PhotoHistory sb={sb} refresh={historyTick} />

            </>)}
            {tab === 'reports' && (<>
            <h2>{L('כל הדיווחים של המשתמשים', 'Everything users reported')}</h2>
            <AdminFeed sb={sb} kind="report" canDelete={admin} canHandle />

            <h2>{L('ביקורות שדווחו', 'Reported reviews')} ({badReviews.length})</h2>
            {badReviews.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {badReviews.map((r) => (
              <div key={`${r.place_id}-${r.user_id}`} className="admin-row">
                <div>
                  <Link href={`/map?place=${r.place_id}`}><b>{r.place_name}</b></Link>
                  <p>{'★'.repeat(r.rating)} {r.author}: {r.comment ?? L('(בלי תגובה)', '(no comment)')}</p>
                  <small className="muted">{L(`${r.reports} דיווחים`, `${r.reports} reports`)}</small>
                </div>
                <div className="acts">
                  <GoogleLink name={r.place_name} />
                  <button type="button" className="btn small ghost danger" onClick={() => act(() => deleteReview(sb, r.place_id, r.user_id))}>{L('מחיקת הביקורת', 'Delete review')}</button>
                  <button type="button" className="btn small" onClick={() => act(() => dismissReviewReports(sb, r))}>{L('הביקורת בסדר', 'Review is fine')}</button>
                </div>
              </div>
            ))}

            <h2>{L('הצעות לסיווג', 'Suggested types')} ({suggestions.length})</h2>
            {suggestions.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {suggestions.map((s) => (
              <div key={s.id} className="admin-row">
                <div>
                  <Link href={`/map?place=${s.placeId}`}><b>{s.name}</b></Link>
                  <div className="muted small">
                    {placeTypeLabel(s.oldType, lang)} ← {placeTypeLabel(s.newType, lang)}
                    {s.newCuisine.length > 0 && `, ${s.newCuisine.map((c) => cuisineLabel(c, lang)).join(', ')}`}
                    {s.by && ` (${s.by})`}
                  </div>
                </div>
                <div className="acts">
                  <button type="button" className="btn small" onClick={() => act(() => decideSuggestion(sb, s.id, true))}>{L('אישור', 'Approve')}</button>
                  <button type="button" className="btn small ghost danger" onClick={() => act(() => decideSuggestion(sb, s.id, false))}>{L('דחייה', 'Reject')}</button>
                  {admin ? <AdminPlaceTools sb={sb} id={s.placeId} name={s.name} onChanged={load} onError={setError} /> : <GoogleLink name={s.name} />}
                </div>
              </div>
            ))}
            <h3>{L('היסטוריית הצעות סיווג', 'Type suggestion history')}</h3>
            <AdminFeed key={`suggestions-${historyTick}`} sb={sb} kind="suggestion" canDelete={false} canHandle={false} />

            <h2>{L('מקומות שדווחו', 'Reported places')} ({q.reported.length})</h2>
            {q.reported.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {q.reported.map((p) => (
              <div key={p.id} className="admin-row">
                <div>
                  <Link href={`/map?place=${p.id}`}><b>{p.name}</b></Link> <small>{p.address}</small>
                  <div className="muted small">{p.reports === 0 ? L('מי שהוסיף/ה את המקום ערך/ה אותו', 'Edited by the person who added it') : L(`${p.reports} דיווחים`, `${p.reports} reports`)}{p.reasons?.length ? ': ' + p.reasons.join(' · ') : ''}</div>
                </div>
                <div className="acts">
                  {admin ? <AdminPlaceTools sb={sb} id={p.id} name={p.name} address={p.address} onChanged={load} onError={setError} /> : <GoogleLink name={p.name} address={p.address} />}
                  <button type="button" className="btn small" onClick={() => act(() => moderatePlace(sb, p.id, false))}>{L('✓ המקום בסדר, טופל', '✓ Fine, handled')}</button>
                  {!admin && <button type="button" className="btn small ghost danger" onClick={() => act(() => moderatePlace(sb, p.id, true))}>{L('הסרה', 'Remove')}</button>}
                </div>
              </div>
            ))}

            <h2>{L('מידע שנוי במחלוקת וסיווגים אוטומטיים שדווחו', 'Disputed info and reported automatic guesses')} ({q.claims.length})</h2>
            {q.claims.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {q.claims.map((c) => {
              const info = levelInfo(c.need, c.level);
              return (
                <div key={c.id} className="admin-row">
                  <div>
                    <Link href={`/map?place=${c.placeId}`}><b>{c.placeName}</b></Link>
                    <div className="small">{needLabel(c.need, lang)}: {info ? levelText(info, lang) : c.level}
                      <span className="muted"> · {c.source === 'auto' ? L('סיווג אוטומטי', 'automatic guess') : c.source === 'osm' ? 'OpenStreetMap' : L('קהילה', 'community')} · ✓{c.confirm} ✗{c.reject}</span>
                    </div>
                  </div>
                  <div className="acts">
                    <GoogleLink name={c.placeName} />
                    <button type="button" className="btn small" onClick={() => act(() => moderateClaim(sb, c.id, true))}>{L('נכון', 'Correct')}</button>
                    <button type="button" className="btn small ghost danger" onClick={() => act(() => moderateClaim(sb, c.id, false))}>{L('לא נכון, להסיר', 'Wrong, remove')}</button>
                  </div>
                </div>
              );
            })}

            </>)}
            {tab === 'owners' && (<>
            {q.owners.length === 0 && <p className="muted">{L('אין כרגע בקשות של בעלי עסקים.', 'No business owner requests right now.')}</p>}
            {q.owners.length > 0 && <h2>{L('בקשות של בעלי עסקים', 'Business owner requests')} ({q.owners.length})</h2>}
            {q.owners.map((o) => (
              <div key={o.id} className="admin-row">
                <div>
                  <Link href={`/map?place=${o.placeId}`}><b>{o.placeName}</b></Link> · {o.user}
                  <div className="small">{L('קוד', 'Code')}: <code dir="ltr">{o.code}</code> · <a href={o.proofUrl} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">{o.proofUrl}</a></div>
                  {o.note && <div className="muted small">{o.note}</div>}
                  <div className="muted small">{L('בדקו שהקוד באמת מופיע בקישור, ושזה העמוד הרשמי של העסק.', 'Check that the code really appears at the link, and that it is the business’s official page.')}</div>
                </div>
                <div className="acts">
                  <GoogleLink name={o.placeName} />
                  <button type="button" className="btn small" onClick={() => act(() => decideOwnership(sb, o.id, true))}>{L('אישור', 'Approve')}</button>
                  <button type="button" className="btn small ghost danger" onClick={() => act(() => decideOwnership(sb, o.id, false))}>{L('דחייה', 'Reject')}</button>
                </div>
              </div>
            ))}
            {admin && <OwnerHistory sb={sb} refresh={historyTick} />}

            </>)}
            {tab === 'errors' && (<>
            <h2>{L('שגיאות באתר', 'Site errors')} ({siteErrors.length})</h2>
            {siteErrors.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
            {siteErrors.map((e) => (
              <div key={e.message} className="admin-row">
                <div>
                  <code dir="ltr">{e.message}</code>
                  <div className="muted small">{e.path} · {e.times}×</div>
                </div>
                <div className="acts">
                  <button type="button" className="btn small" onClick={() => act(() => clearClientError(sb, e.message))}>{L('טופל', 'Handled')}</button>
                </div>
              </div>
            ))}
            </>)}
            </div>
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
