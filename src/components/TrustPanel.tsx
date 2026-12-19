'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchClaimHistory, moderateClaim, type AdminPendingClaim, type ClaimHistory, type ClaimHistoryItem, type ClaimHow, type ClaimVote,
} from '@/lib/places';
import { levelInfo, levelText, needLabel, type Level, type Need } from '@/lib/types';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';
import GoogleLink from './GoogleLink';

type L = ReturnType<typeof useL>;

const when = (iso: string | null | undefined, L: L) => (iso
  ? new Date(iso).toLocaleString(L.lang === 'en' ? 'en-GB' : 'he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' })
  : '');

const what = (need: Need, level: string, L: L) => {
  const info = levelInfo(need, level as Level);
  return `${needLabel(need, L.lang)}: ${info ? levelText(info, L.lang) : level}`;
};

/** Who confirmed and who said no, with the date of each. */
function Votes({ votes }: { votes: ClaimVote[] }) {
  const L = useL();
  if (!votes.length) return <p className="muted small">{L('אף אחד עוד לא הצביע.', 'Nobody voted yet.')}</p>;
  return (
    <ul className="trust-votes">
      {votes.map((v, i) => (
        <li key={i} className={v.vote === 1 ? 'yes' : 'no'}>
          <span aria-hidden="true">{v.vote === 1 ? '✓' : '✗'}</span>
          <b>{v.name ?? L('משתמש שנמחק', 'Deleted user')}</b>
          <span>{v.vote === 1 ? L('אישר/ה', 'confirmed') : L('אמר/ה שלא נכון', 'said it is wrong')}</span>
          <time>{when(v.at, L)}</time>
        </li>
      ))}
    </ul>
  );
}

/**
 * Admin: everything waiting for the community, also what you already voted on or added yourself.
 * Each line says how many confirmations are missing, and can be approved or rejected at once.
 */
export function PendingClaimsPanel({ sb, items, onChanged }: { sb: SupabaseClient; items: AdminPendingClaim[]; onChanged: () => void }) {
  const L = useL();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'voted' | 'notVoted'>('all');
  const decide = async (id: string, ok: boolean) => {
    setBusy(id);
    setError('');
    try { await moderateClaim(sb, id, ok); onChanged(); } catch (e) { setError(friendly(e, L.lang)); } finally { setBusy(null); }
  };
  const shown = items.filter((c) => filter === 'all' || (filter === 'voted' ? c.myVote !== null || c.mine : c.myVote === null && !c.mine));
  const counts = { all: items.length, voted: items.filter((c) => c.myVote !== null || c.mine).length, notVoted: items.filter((c) => c.myVote === null && !c.mine).length };

  return (
    <>
      <h2>{L('מחכה לאישור הקהילה', 'Waiting for the community')} ({items.length})</h2>
      <p className="muted">{L('כל מידע חדש צריך שלושה אישורים של אנשים שהיו במקום. כאן רואים הכל, גם מה שכבר אישרת או הוספת בעצמך.', 'New information needs three confirmations from people who were there. Here you see all of it, also what you already confirmed or added yourself.')}</p>
      <div className="dash-range trust-filter" role="group" aria-label={L('סינון', 'Filter')}>
        {([['all', L('הכל', 'All')], ['notVoted', L('עוד לא הצבעתי', 'Not voted yet')], ['voted', L('כבר הצבעתי או הוספתי', 'Voted or added')]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label} ({counts[k]})</button>
        ))}
      </div>
      {error && <p className="warnbox" role="alert">{error}</p>}
      {shown.length === 0 && <p className="muted">{L('אין כרגע.', 'Nothing right now.')}</p>}
      {shown.map((c) => (
        <div key={c.id} className="admin-row trust-row">
          <div className="trust-main">
            <Link href={`/map?place=${c.placeId}`}><b>{c.placeName}</b></Link> {c.address && <small className="muted">{c.address}</small>}
            <div className="small">{what(c.need, c.level, L)} {c.certificate && <span className="trust-tag">📜 {L('יש תעודה', 'Certificate')}</span>} {c.status === 'disputed' && <span className="trust-tag warn">⚖️ {L('במחלוקת', 'Disputed')}</span>}</div>
            <div className="trust-progress" aria-label={L(`${c.confirms} מתוך 3 אישורים`, `${c.confirms} of 3 confirmations`)}>
              {[0, 1, 2].map((i) => <i key={i} className={i < c.confirms ? 'on' : ''} />)}
              <span>{c.missing === 1 ? L('חסר עוד אישור אחד', 'One more needed') : c.missing > 0 ? L(`חסרים ${c.missing} אישורים`, `${c.missing} more needed`) : L('יש מספיק אישורים', 'Enough confirmations')}{c.rejects === 1 ? L(' · אחד אמר שלא נכון', ' · one said wrong') : c.rejects > 1 ? L(` · ${c.rejects} אמרו שלא נכון`, ` · ${c.rejects} said wrong`) : null}</span>
            </div>
            <div className="muted small">
              {L('הוסיף/ה', 'Added by')} {c.proposedBy ?? L('לא ידוע', 'unknown')} · {when(c.proposed_at, L)} · {c.mine ? L('הוספת בעצמך', 'You added it') : c.myVote === 1 ? L('אישרת ✓', 'You confirmed ✓') : c.myVote === -1 ? L('אמרת שלא נכון', 'You said wrong') : L('עוד לא הצבעת', 'You have not voted')}
            </div>
            <details className="trust-details">
              <summary>{L(`מי הצביע (${c.votes.length})`, `Who voted (${c.votes.length})`)}</summary>
              <Votes votes={c.votes} />
            </details>
          </div>
          <div className="acts">
            <GoogleLink name={c.placeName} address={c.address} />
            <button type="button" className="btn small" disabled={busy === c.id} onClick={() => decide(c.id, true)}>{L('✓ אישור מנהל', '✓ Admin approve')}</button>
            <button type="button" className="btn small ghost danger" disabled={busy === c.id} onClick={() => decide(c.id, false)}>{L('לא נכון, להסיר', 'Wrong, remove')}</button>
          </div>
        </div>
      ))}
    </>
  );
}

const STATUS: Record<ClaimHistoryItem['status'], { he: string; en: string; cls: string; emoji: string }> = {
  verified: { he: 'אושר', en: 'Confirmed', cls: 'ok', emoji: '✅' },
  rejected: { he: 'נדחה', en: 'Rejected', cls: 'no', emoji: '🚫' },
  disputed: { he: 'במחלוקת', en: 'Disputed', cls: 'warn', emoji: '⚖️' },
  superseded: { he: 'הוחלף במידע חדש', en: 'Replaced by newer info', cls: 'old', emoji: '🔄' },
};

function howText(c: ClaimHistoryItem, L: L) {
  const how: ClaimHow = c.how;
  if (how === 'votes') {
    const n = c.votes.filter((v) => v.vote === (c.status === 'rejected' || c.status === 'disputed' ? -1 : 1)).length;
    if (c.status === 'verified') return n === 1 ? L('אדם אחד אישר', 'One person confirmed') : L(`${n} אנשים אישרו`, `${n} people confirmed`);
    return n === 1 ? L('אדם אחד אמר שלא נכון', 'One person said it is wrong') : L(`${n} אנשים אמרו שלא נכון`, `${n} people said it is wrong`);
  }
  if (how === 'admin') return L(`החלטת מנהל${c.decidedBy ? `: ${c.decidedBy}` : ''}`, `Admin decision${c.decidedBy ? `: ${c.decidedBy}` : ''}`);
  if (c.source === 'osm') return L('יובא מ-OpenStreetMap', 'Imported from OpenStreetMap');
  if (c.source === 'auto') return L('סיווג אוטומטי', 'Automatic guess');
  return c.status === 'superseded' ? L('הוחלף אוטומטית כשמידע חדש אושר', 'Replaced automatically when newer info was confirmed') : L('אוטומטי', 'Automatic');
}

const EVENT: Record<string, [string, string]> = {
  proposed: ['נוסף', 'Added'], verified: ['אושר', 'Confirmed'], rejected: ['נדחה', 'Rejected'],
  disputed: ['סומן במחלוקת', 'Marked disputed'], superseded: ['הוחלף', 'Replaced'], pending: ['חזר להמתנה', 'Back to waiting'],
};
const HOW: Record<ClaimHow, [string, string]> = { user: ['על ידי', 'by'], votes: ['בהצבעות', 'by votes'], admin: ['על ידי מנהל', 'by admin'], system: ['אוטומטית', 'automatically'] };

/** Admin: how much the information on the site can be trusted, and the story of every decision since the site began. */
export default function TrustPanel({ sb }: { sb: SupabaseClient }) {
  const L = useL();
  const [status, setStatus] = useState<string | null>(null);
  const [source, setSource] = useState<'community' | 'imported' | null>('community');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ClaimHistory | null | undefined>(undefined);
  const [more, setMore] = useState(false);
  const summary = useRef<ClaimHistory['summary']>(null);

  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  useEffect(() => {
    let live = true;
    setData(undefined);
    fetchClaimHistory(sb, { search, status, source }).then((d) => {
      if (!live) return;
      if (d?.summary) summary.current = d.summary;
      setData(d);
    });
    return () => { live = false; };
  }, [sb, search, status, source]);

  const loadMore = async () => {
    if (!data) return;
    setMore(true);
    const next = await fetchClaimHistory(sb, { search, status, source, offset: data.items.length });
    if (next) setData({ ...data, items: [...data.items, ...next.items] });
    setMore(false);
  };

  if (data === null) {
    return (
      <>
        <h2>{L('אמינות המידע', 'Information trust')}</h2>
        <p className="warnbox">{L('כדי לראות את ההיסטוריה צריך להריץ פעם אחת את הקובץ 0060_claim_history.sql ב-Supabase (SQL Editor → Run).', 'To see the history, run 0060_claim_history.sql once in Supabase (SQL Editor → Run).')}</p>
      </>
    );
  }
  const s = summary.current;
  const pct = (n: number) => (s && s.verified ? `${Math.round((n / s.verified) * 100)}%` : '');

  return (
    <>
      <h2>{L('אמינות המידע', 'Information trust')}</h2>
      <p className="muted">{L('כל מידע שאושר, נדחה או הוחלף מאז שהאתר התחיל: מי הוסיף, מי אישר, מתי, ואיך הוחלט.', 'Everything confirmed, rejected or replaced since the site began: who added it, who confirmed, when, and how it was decided.')}</p>
      {s && (
        <ul className="dash-numbers trust-summary">
          <li><b>{s.verified.toLocaleString()}</b><span>{L('פרטי מידע מאומתים', 'Confirmed details')}</span></li>
          <li><b>{s.byVotes.toLocaleString()}</b><span>{L('אושרו בשלושה אישורים', 'Confirmed by three people')}</span><em className="ins-change">{pct(s.byVotes)}</em></li>
          <li><b>{s.byAdmin.toLocaleString()}</b><span>{L('אושרו על ידי מנהל', 'Approved by an admin')}</span><em className="ins-change">{pct(s.byAdmin)}</em></li>
          <li><b>{s.imported.toLocaleString()}</b><span>{L('יובאו אוטומטית', 'Imported automatically')}</span><em className="ins-change">{pct(s.imported)}</em></li>
          <li><b>{s.pending.toLocaleString()}</b><span>{L('מחכים לקהילה', 'Waiting')}</span></li>
          <li><b>{s.rejected.toLocaleString()}</b><span>{L('נדחו', 'Rejected')}</span></li>
          <li><b>{s.disputed.toLocaleString()}</b><span>{L('במחלוקת', 'Disputed')}</span></li>
          <li><b>{s.certificates.toLocaleString()}</b><span>{L('תעודות כשרות מאומתות', 'Confirmed kosher certificates')}</span></li>
          <li><b>{s.stale.toLocaleString()}</b><span>{L('לא אושרו מחדש מעל שנה', 'Not reconfirmed in over a year')}</span></li>
          <li><b>{s.avgHours == null ? '—' : s.avgHours < 48 ? L(`${s.avgHours} שעות`, `${s.avgHours} h`) : L(`${Math.round(s.avgHours / 24)} ימים`, `${Math.round(s.avgHours / 24)} days`)}</b><span>{L('זמן ממוצע עד אישור', 'Average time to confirm')}</span></li>
          <li><b>{s.votes.toLocaleString()}</b><span>{L(`הצבעות של ${s.voters} אנשים`, `votes by ${s.voters} people`)}</span></li>
        </ul>
      )}

      <div className="trust-tools">
        <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={L('חיפוש לפי שם מקום או כתובת', 'Search by place name or address')} aria-label={L('חיפוש בהיסטוריה', 'Search the history')} />
        <div className="dash-range" role="group" aria-label={L('מה להציג', 'What to show')}>
          {([[null, L('הכל', 'All')], ['verified', L('אושר', 'Confirmed')], ['rejected', L('נדחה', 'Rejected')], ['disputed', L('במחלוקת', 'Disputed')], ['superseded', L('הוחלף', 'Replaced')]] as const).map(([k, label]) => (
            <button key={k ?? 'all'} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>
          ))}
        </div>
        <div className="dash-range" role="group" aria-label={L('מקור המידע', 'Source')}>
          {([['community', L('מהקהילה', 'Community')], ['imported', L('יובא אוטומטית', 'Imported')], [null, L('שניהם', 'Both')]] as const).map(([k, label]) => (
            <button key={k ?? 'both'} type="button" aria-pressed={source === k} onClick={() => setSource(k)}>{label}</button>
          ))}
        </div>
      </div>

      {data === undefined ? <><div className="skeleton" /><div className="skeleton" /></> : (
        <>
          <p className="muted small">{L(`${data.total.toLocaleString()} תוצאות`, `${data.total.toLocaleString()} results`)}</p>
          {data.items.length === 0 && <p className="muted">{L('לא נמצא כלום.', 'Nothing found.')}</p>}
          <ul className="trust-list">
            {data.items.map((c) => {
              const st = STATUS[c.status];
              return (
                <li key={c.id} className="admin-row trust-row">
                  <div className="trust-main">
                    <div className="trust-title">
                      <span className={`trust-status ${st.cls}`}>{st.emoji} {L(st.he, st.en)}</span>
                      <Link href={`/map?place=${c.placeId}`}><b>{c.placeName}</b></Link>
                      {c.address && <small className="muted">{c.address}</small>}
                      <GoogleLink name={c.placeName} address={c.address} />
                    </div>
                    <div className="small">{what(c.need, c.level, L)} {c.certificate && <span className="trust-tag">📜 {L('יש תעודה', 'Certificate')}</span>}</div>
                    <div className="small"><b>{howText(c, L)}</b>{c.decidedAt && <> · {when(c.decidedAt, L)}</>}</div>
                    <div className="muted small">
                      {c.proposedBy ? L(`הוסיף/ה ${c.proposedBy}`, `Added by ${c.proposedBy}`) : L('נוסף אוטומטית', 'Added automatically')} · {when(c.proposedAt, L)}
                      {c.lastConfirmedAt && c.lastConfirmedAt !== c.verifiedAt && <> · {L('אושר שוב לאחרונה', 'Last reconfirmed')} {when(c.lastConfirmedAt, L)}</>}
                    </div>
                    {(c.votes.length > 0 || c.events.length > 0) && (
                      <details className="trust-details">
                        <summary>{L('כל הפרטים', 'All the details')}</summary>
                        {c.votes.length > 0 && <><h4>{L('הצבעות', 'Votes')}</h4><Votes votes={c.votes} /></>}
                        {c.events.length > 0 && (
                          <>
                            <h4>{L('מה קרה, לפי הסדר', 'What happened, in order')}</h4>
                            <ol className="trust-events">
                              {c.events.map((e, i) => (
                                <li key={i}>
                                  <b>{L(...(EVENT[e.kind] ?? [e.kind, e.kind]))}</b> {L(...HOW[e.how])}{e.by ? ` ${e.by}` : ''} <time>{when(e.at, L)}</time>
                                </li>
                              ))}
                            </ol>
                          </>
                        )}
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {data.items.length < data.total && (
            <button type="button" className="btn ghost trust-more" disabled={more} onClick={loadMore}>
              {more ? L('טוען…', 'Loading…') : L(`להציג עוד (${(data.total - data.items.length).toLocaleString()} נותרו)`, `Show more (${(data.total - data.items.length).toLocaleString()} left)`)}
            </button>
          )}
          <p className="muted small">{L('החל מעכשיו כל שלב נרשם במדויק. לגבי מידע ישן, מי החליט ואיך נקבע לפי מה שנשמר אז (הצבעות, תאריכים ויומן המנהלים).', 'From now on every step is recorded exactly. For older information, who decided and how comes from what was saved then (votes, dates and the admin log).')}</p>
        </>
      )}
    </>
  );
}
