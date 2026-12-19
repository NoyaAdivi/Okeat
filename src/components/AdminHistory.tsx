'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchOwnerHistory, fetchPhotoHistory, placePhotoUrl, type OwnerHistoryRow, type PhotoHistoryRow } from '@/lib/places';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';

type Status = 'pending' | 'approved' | 'removed' | 'rejected';

/** Date and time, short: "19.12, 17:40". */
function useWhen() {
  const L = useL();
  const locale = L.lang === 'he' ? 'he-IL' : 'en-GB';
  return (at: string | null) => {
    if (!at) return '';
    const d = new Date(at);
    return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'numeric', year: '2-digit' })}, ${d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;
  };
}

/** The filter row above a history: all, and one button per status, each with its count. */
function StatusFilter({ rows, show, onShow, labels }: { rows: { status: Status }[]; show: Status | 'all'; onShow: (s: Status | 'all') => void; labels: Partial<Record<Status, string>> }) {
  const L = useL();
  const kinds = (Object.keys(labels) as Status[]).filter((s) => rows.some((r) => r.status === s));
  return (
    <div className="handled-filter" role="group" aria-label={L('סינון לפי מצב', 'Filter by status')}>
      <button type="button" aria-pressed={show === 'all'} onClick={() => onShow('all')}>{L('הכול', 'All')} <b>{rows.length}</b></button>
      {kinds.map((s) => (
        <button key={s} type="button" className={s === 'approved' ? 'done' : 'open'} aria-pressed={show === s} onClick={() => onShow(s)}>
          {labels[s]} <b>{rows.filter((r) => r.status === s).length}</b>
        </button>
      ))}
    </div>
  );
}

function Missing() {
  const L = useL();
  return <p className="warnbox">{L('כדי לראות את ההיסטוריה צריך להריץ פעם אחת את הקובץ 0063_admin_history.sql ב-Supabase.', 'To see the history, run 0063_admin_history.sql once in Supabase.')}</p>;
}

/** Every photo: waiting, approved (by whom and when) and removed (by whom and when). */
export function PhotoHistory({ sb, refresh }: { sb: SupabaseClient; refresh: number }) {
  const L = useL();
  const when = useWhen();
  const [rows, setRows] = useState<PhotoHistoryRow[] | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Status | 'all'>('all');
  useEffect(() => { fetchPhotoHistory(sb).then(setRows).catch((e) => setError(friendly(e, L.lang))); }, [sb, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const labels = { pending: L('● ממתינה', '● Waiting'), approved: L('✓ אושרה', '✓ Approved'), removed: L('✕ הוסרה', '✕ Removed') };
  const shown = rows ? (show === 'all' ? rows : rows.filter((r) => r.status === show)) : [];
  return (
    <section className="admin-history" aria-labelledby="photo-history-h">
      <h2 id="photo-history-h">{L('היסטוריית תמונות', 'Photo history')}</h2>
      {error && <p className="warnbox">{error}</p>}
      {rows === null && <Missing />}
      {rows === undefined && !error && <p className="muted">{L('טוען…', 'Loading…')}</p>}
      {rows?.length === 0 && <p className="muted">{L('עוד לא הועלו תמונות.', 'No photos yet.')}</p>}
      {rows && rows.length > 0 && <StatusFilter rows={rows} show={show} onShow={setShow} labels={labels} />}
      {shown.map((r) => (
        <div key={r.id} className="admin-row history-row">
          {r.path
            ? /* eslint-disable-next-line @next/next/no-img-element */ <img className="history-thumb" src={placePhotoUrl(sb, r.path)} alt="" loading="lazy" />
            : <span className="history-thumb gone" aria-hidden="true">📷</span>}
          <div className="history-body">
            <p>
              {r.place_id && r.place_name ? <Link href={`/map?place=${r.place_id}`}><b>{r.place_name}</b></Link> : <b>{r.place_name || L('מקום שנמחק', 'A deleted place')}</b>}
              <span className={`handled-tag ${r.status === 'approved' ? 'done' : 'open'}`}>{labels[r.status as keyof typeof labels]}</span>
            </p>
            <small className="muted">
              {L('הועלתה על ידי', 'Added by')} {r.user_id ? <Link href={`/u/${r.user_id}`}>{r.user_name || L('משתמש/ת', 'a user')}</Link> : L('משתמש/ת שנמחק/ה', 'a deleted user')}
              {r.uploaded_at && <> · {when(r.uploaded_at)}</>}
            </small>
            {r.status !== 'pending' && (
              <small className="muted">
                {r.status === 'approved' ? L('אושרה', 'Approved') : L('הוסרה', 'Removed')}
                {r.decided_by && <> {L('על ידי', 'by')} {r.decided_by}</>}
                {r.decided_at ? <> · {when(r.decided_at)}</> : <> · {L('לפני שהתחלנו לשמור היסטוריה', 'before history was kept')}</>}
              </small>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

/** Every business owner request: waiting, approved and rejected, with the proof and who decided. */
export function OwnerHistory({ sb, refresh }: { sb: SupabaseClient; refresh: number }) {
  const L = useL();
  const when = useWhen();
  const [rows, setRows] = useState<OwnerHistoryRow[] | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Status | 'all'>('all');
  useEffect(() => { fetchOwnerHistory(sb).then(setRows).catch((e) => setError(friendly(e, L.lang))); }, [sb, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const labels = { pending: L('● ממתינה', '● Waiting'), approved: L('✓ אושרה', '✓ Approved'), rejected: L('✕ נדחתה', '✕ Rejected') };
  const shown = rows ? (show === 'all' ? rows : rows.filter((r) => r.status === show)) : [];
  return (
    <section className="admin-history" aria-labelledby="owner-history-h">
      <h2 id="owner-history-h">{L('היסטוריית בעלי עסקים', 'Business owner history')}</h2>
      {error && <p className="warnbox">{error}</p>}
      {rows === null && <Missing />}
      {rows === undefined && !error && <p className="muted">{L('טוען…', 'Loading…')}</p>}
      {rows?.length === 0 && <p className="muted">{L('עוד לא היו בקשות של בעלי עסקים.', 'No business owner requests yet.')}</p>}
      {rows && rows.length > 0 && <StatusFilter rows={rows} show={show} onShow={setShow} labels={labels} />}
      {shown.map((r) => (
        <div key={r.id} className="admin-row history-row">
          <span className="history-thumb gone" aria-hidden="true">🏪</span>
          <div className="history-body">
            <p>
              {r.place_name ? <Link href={`/map?place=${r.place_id}`}><b>{r.place_name}</b></Link> : <b>{L('מקום שנמחק', 'A deleted place')}</b>}
              <span className={`handled-tag ${r.status === 'approved' ? 'done' : 'open'}`}>{labels[r.status]}</span>
            </p>
            <small className="muted">
              {L('ביקש/ה', 'Requested by')} <Link href={`/u/${r.user_id}`}>{r.user_name || L('משתמש/ת', 'a user')}</Link> · {when(r.created_at)}
            </small>
            <small className="muted">
              {L('קוד', 'Code')}: <code dir="ltr">{r.code}</code>
              {r.proof_url && <> · <a href={r.proof_url} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">{r.proof_url}</a></>}
            </small>
            {r.note && <small className="muted">{r.note}</small>}
            {r.status !== 'pending' && (
              <small className="muted">
                {r.status === 'approved' ? L('אושרה', 'Approved') : L('נדחתה', 'Rejected')}
                {r.decided_by && <> {L('על ידי', 'by')} {r.decided_by}</>}
                {r.decided_at && <> · {when(r.decided_at)}</>}
              </small>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
