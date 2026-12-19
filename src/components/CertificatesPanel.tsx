'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { certificateUrl, fetchAdminCertificates, type AdminCertificate } from '@/lib/places';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';
import GoogleLink from './GoogleLink';

type Show = 'all' | 'valid' | 'soon' | 'expired' | 'pending';
const DAY = 86400000;

/** Admin: every kosher certificate on the site: which place, who added it, until when it is valid, and which end soon. */
export default function CertificatesPanel({ sb }: { sb: SupabaseClient }) {
  const L = useL();
  const lang = L.lang;
  const [rows, setRows] = useState<AdminCertificate[] | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { fetchAdminCertificates(sb).then(setRows).catch((e) => setError(friendly(e, lang))); }, [sb, lang]);

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }, []);
  const daysLeft = (c: AdminCertificate) => Math.round((new Date(c.validUntil).getTime() - today) / DAY);
  const state = (c: AdminCertificate): Exclude<Show, 'all'> => {
    if (c.claimStatus === 'pending') return 'pending';
    const n = daysLeft(c);
    return n < 0 ? 'expired' : n <= 30 ? 'soon' : 'valid';
  };
  const date = (d: string) => new Date(d).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB');

  const LABEL: Record<Exclude<Show, 'all'>, { text: string; cls: string }> = {
    valid: { text: L('✓ בתוקף', '✓ Valid'), cls: 'done' },
    soon: { text: L('⏰ מסתיימת בחודש הקרוב', '⏰ Ends within a month'), cls: 'open' },
    expired: { text: L('✕ פג תוקף', '✕ Expired'), cls: 'open' },
    pending: { text: L('● מחכה לאישור', '● Waiting for approval'), cls: 'open' },
  };

  if (error) return <><h2>{L('תעודות כשרות', 'Kosher certificates')}</h2><p className="warnbox">{error}</p></>;
  if (rows === null) {
    return (
      <>
        <h2>{L('תעודות כשרות', 'Kosher certificates')}</h2>
        <p className="warnbox">{L('כדי לראות את התעודות צריך להריץ פעם אחת ב-Supabase את 0065_admin_changes.sql.', 'To see the certificates, run 0065_admin_changes.sql once in Supabase.')}</p>
      </>
    );
  }
  if (rows === undefined) return <><h2>{L('תעודות כשרות', 'Kosher certificates')}</h2><div className="skeleton" /><div className="skeleton" /></>;

  const q = typed.trim().toLowerCase();
  const searched = q ? rows.filter((c) => `${c.placeName} ${c.address ?? ''} ${c.body}`.toLowerCase().includes(q)) : rows;
  const count = (s: Exclude<Show, 'all'>) => searched.filter((c) => state(c) === s).length;
  const shown = show === 'all' ? searched : searched.filter((c) => state(c) === show);

  return (
    <>
      <h2>{L('תעודות כשרות', 'Kosher certificates')} ({rows.length})</h2>
      <p className="muted">{L('כל תעודות הכשרות שהועלו לאתר, מזו שמסתיימת ראשונה. לחיצה על התמונה מגדילה אותה.', 'Every kosher certificate on the site, the one that ends first at the top. Click a photo to enlarge it.')}</p>
      <div className="trust-tools">
        <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={L('חיפוש לפי מקום, כתובת או גוף משגיח', 'Search by place, address or supervising body')} aria-label={L('חיפוש בתעודות', 'Search the certificates')} />
        <div className="handled-filter" role="group" aria-label={L('מצב התעודה', 'Certificate status')}>
          <button type="button" aria-pressed={show === 'all'} onClick={() => setShow('all')}>{L('הכול', 'All')} <b>{searched.length}</b></button>
          {(['soon', 'expired', 'valid', 'pending'] as const).map((s) => (
            <button key={s} type="button" className={LABEL[s].cls} aria-pressed={show === s} onClick={() => setShow(s)}>{LABEL[s].text} <b>{count(s)}</b></button>
          ))}
        </div>
      </div>
      {shown.length === 0 && <p className="muted">{L('אין כאן כלום.', 'Nothing here.')}</p>}
      {shown.map((c) => {
        const st = state(c);
        const n = daysLeft(c);
        return (
          <div key={c.claimId} className="admin-row history-row">
            <button type="button" className="cert-thumb-btn" onClick={() => setOpen(open === c.claimId ? null : c.claimId)} aria-expanded={open === c.claimId} aria-label={L(`תעודת הכשרות של ${c.placeName}`, `Kosher certificate of ${c.placeName}`)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="history-thumb" src={certificateUrl(sb, c.imagePath)} alt="" loading="lazy" />
            </button>
            <div className="history-body">
              <p>
                <Link href={`/map?place=${c.placeId}`}><b>{c.placeName}</b></Link>
                <span className={`handled-tag ${LABEL[st].cls}`}>{LABEL[st].text}</span>
                {c.removed && <span className="handled-tag open">{L('המקום מוסתר', 'Place hidden')}</span>}
              </p>
              {c.address && <small className="muted">{c.address}</small>}
              <small><b>{c.body}</b>{c.nameOnCert && <> · {L('שם על התעודה', 'Name on certificate')}: {c.nameOnCert}</>}</small>
              <small>
                {L('בתוקף עד', 'Valid until')} <b>{date(c.validUntil)}</b>
                {' · '}{n < 0 ? L(`פג לפני ${-n} ימים`, `expired ${-n} days ago`) : n === 0 ? L('מסתיימת היום', 'ends today') : L(`עוד ${n} ימים`, `${n} days left`)}
              </small>
              <small className="muted">
                {L('הועלתה', 'Added')} {date(c.photographedAt)}
                {c.byId ? <> {L('על ידי', 'by')} <Link href={`/u/${c.byId}`}>{c.by || L('משתמש/ת', 'a user')}</Link></> : <> · {L('לא ידוע מי העלה', 'uploader unknown')}</>}
                {c.confidence != null && <> · {L(`קריאה אוטומטית ${Math.round(c.confidence * 100)}%`, `auto-read ${Math.round(c.confidence * 100)}%`)}</>}
              </small>
              <div className="acts"><GoogleLink name={c.placeName} address={c.address} /></div>
              {open === c.claimId && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img className="cert-big" src={certificateUrl(sb, c.imagePath)} alt={L(`תעודת הכשרות של ${c.placeName}`, `Kosher certificate of ${c.placeName}`)} />
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}
