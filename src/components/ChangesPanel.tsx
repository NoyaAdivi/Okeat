'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAdminChanges, placePhotoUrl, type ChangeGroup, type ChangeItem, type ChangeList } from '@/lib/places';
import { levelInfo, levelText, needLabel, placeTypeLabel, type Level, type Need } from '@/lib/types';
import { cuisineLabel } from '@/lib/cuisine';
import { friendly } from '@/lib/errors';
import { useL } from './LangProvider';

const GROUPS: { id: ChangeGroup; emoji: string; he: string; en: string }[] = [
  { id: 'place', emoji: '📍', he: 'פרטי מקום', en: 'Place details' },
  { id: 'claim', emoji: '📝', he: 'מידע וסיווגים', en: 'Info and labels' },
  { id: 'certificate', emoji: '📜', he: 'תעודות כשרות', en: 'Kosher certificates' },
  { id: 'suggestion', emoji: '🏷️', he: 'הצעות סוג מקום', en: 'Type suggestions' },
  { id: 'photo', emoji: '📷', he: 'תמונות', en: 'Photos' },
  { id: 'owner', emoji: '🏪', he: 'בעלי עסקים', en: 'Owners' },
];

const FIELD: Record<string, [string, string]> = {
  name: ['שם', 'Name'], place_type: ['סוג מקום', 'Place type'], cuisine: ['סוג אוכל', 'Food type'], address: ['כתובת', 'Address'],
  hours: ['שעות פתיחה', 'Opening hours'], phone: ['טלפון', 'Phone'], website: ['אתר', 'Website'], menu_url: ['תפריט', 'Menu'],
  removed: ['הסתרה', 'Hidden'], merged_into: ['מוזג לתוך', 'Merged into'],
};

/** Admin: every change on the site, newest first, with what it was before and after, who did it and when. */
export default function ChangesPanel({ sb }: { sb: SupabaseClient }) {
  const L = useL();
  const lang = L.lang;
  const [group, setGroup] = useState<ChangeGroup | null>(null);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ChangeList | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);

  useEffect(() => { const t = setTimeout(() => setSearch(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
  useEffect(() => {
    let live = true;
    setData(undefined);
    setError('');
    fetchAdminChanges(sb, { group, search }).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(friendly(e, lang)); });
    return () => { live = false; };
  }, [sb, group, search, lang]);

  const loadMore = async () => {
    if (!data) return;
    setMore(true);
    try {
      const next = await fetchAdminChanges(sb, { group, search, offset: data.items.length });
      if (next) setData({ ...data, items: [...data.items, ...next.items] });
    } catch (e) { setError(friendly(e, lang)); }
    setMore(false);
  };

  const locale = lang === 'he' ? 'he-IL' : 'en-GB';
  const time = (at: string) => new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  // the list split by day: today, yesterday, then the date
  const days = (items: ChangeItem[]) => {
    const key = (d: Date) => d.toDateString();
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    const out: [string, ChangeItem[]][] = [];
    for (const c of items) {
      const d = new Date(c.at);
      const label = key(d) === key(today) ? L('היום', 'Today') : key(d) === key(yesterday) ? L('אתמול', 'Yesterday')
        : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      const last = out[out.length - 1];
      if (last && last[0] === label) last[1].push(c); else out.push([label, [c]]);
    }
    return out;
  };
  const date = (d: string | null) => (d ? new Date(d).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB') : '');
  const level = (need: string | null, lvl: string | null) => {
    if (!need) return '';
    const info = lvl ? levelInfo(need as Need, lvl as Level) : null;
    return info ? levelText(info, lang) : needLabel(need as Need, lang);
  };
  // a value as people read it: food types by name, place types by name, yes / no for hidden
  const value = (field: string | null, v: string | null) => {
    if (v == null || v === '') return L('ריק', 'empty');
    if (field === 'place_type') return placeTypeLabel(v, lang);
    if (field === 'cuisine') {
      try { const list = JSON.parse(v) as string[]; return list.length ? list.map((c) => cuisineLabel(c, lang)).join(', ') : L('ריק', 'empty'); } catch { return v; }
    }
    if (field === 'removed') return v === 'true' ? L('מוסתר', 'Hidden') : L('מוצג', 'Shown');
    return v;
  };

  const describe = (c: ChangeItem) => {
    switch (c.kind) {
      case 'place_added': return { emoji: '➕', text: L('הוסיף/ה מקום חדש', 'Added a new place'), extra: c.detail };
      case 'place_changed': {
        const f = FIELD[c.field ?? ''] ?? [c.field ?? '', c.field ?? ''];
        if (c.field === 'hours') return { emoji: '🕒', text: L('עדכן/ה שעות פתיחה', 'Updated opening hours'), extra: null };
        if (c.field === 'removed') return { emoji: c.newValue === 'true' ? '🙈' : '👀', text: c.newValue === 'true' ? L('הסתיר/ה את המקום', 'Hid the place') : L('החזיר/ה את המקום', 'Showed the place again'), extra: null };
        if (c.field === 'merged_into') return { emoji: '🔁', text: L(`מיזג/ה לתוך: ${c.newValue ?? ''}`, `Merged into: ${c.newValue ?? ''}`), extra: null };
        return { emoji: '✏️', text: L(`שינה/תה ${f[0]}`, `Changed ${f[1].toLowerCase()}`), extra: null, from: value(c.field, c.oldValue), to: value(c.field, c.newValue) };
      }
      case 'certificate_added': return { emoji: '📜', text: L('העלה/תה תעודת כשרות', 'Added a kosher certificate'), extra: L(`${c.detail ?? ''} · בתוקף עד ${date(c.newValue)}`, `${c.detail ?? ''} · valid until ${date(c.newValue)}`) };
      case 'certificate_changed': return { emoji: '📜', text: L('עדכן/ה תעודת כשרות', 'Updated a kosher certificate'), extra: null, from: c.oldValue ?? '', to: c.newValue ?? '' };
      case 'certificate_removed': return { emoji: '🗑️', text: L('תעודת כשרות הוסרה', 'A kosher certificate was removed'), extra: L(`${c.detail ?? ''} · הייתה בתוקף עד ${date(c.oldValue)}`, `${c.detail ?? ''} · was valid until ${date(c.oldValue)}`) };
      case 'suggestion_approved':
      case 'suggestion_rejected': {
        const [type, foods] = (c.newValue ?? '').split(' · ');
        const what = `${placeTypeLabel(type, lang)}${foods ? `, ${foods.split(', ').map((x) => cuisineLabel(x, lang)).join(', ')}` : ''}`;
        return { emoji: '🏷️', text: c.kind === 'suggestion_approved' ? L(`אישר/ה הצעת סיווג: ${what}`, `Approved a type suggestion: ${what}`) : L(`דחה/תה הצעת סיווג: ${what}`, `Rejected a type suggestion: ${what}`), extra: c.detail ? L(`הוצע על ידי ${c.detail}`, `Suggested by ${c.detail}`) : null };
      }
      case 'photo_approved': return { emoji: '📷', text: L('אישר/ה תמונה', 'Approved a photo'), extra: c.detail ? L(`הועלתה על ידי ${c.detail}`, `Added by ${c.detail}`) : null, photo: c.newValue };
      case 'photo_removed': return { emoji: '🗑️', text: L('הסיר/ה תמונה', 'Removed a photo'), extra: c.detail ? L(`הועלתה על ידי ${c.detail}`, `Added by ${c.detail}`) : null };
      case 'owner_requested': return { emoji: '🏪', text: L('ביקש/ה להירשם כבעל/ת העסק', 'Asked to be listed as the owner'), extra: `${L('קוד', 'Code')}: ${c.detail ?? ''}`, link: c.newValue };
      case 'owner_approved': return { emoji: '✅', text: L(`אישר/ה בעלות על העסק ל${c.detail ?? ''}`, `Approved ${c.detail ?? ''} as the owner`), extra: null };
      case 'owner_rejected': return { emoji: '🚫', text: L(`דחה/תה בקשת בעלות של ${c.detail ?? ''}`, `Rejected the owner request of ${c.detail ?? ''}`), extra: null };
      default: {
        if (c.kind.startsWith('claim_')) {
          const k = c.kind.slice(6);
          const how = c.detail === 'votes' ? L(' (בהצבעות)', ' (by votes)') : c.detail === 'system' ? L(' (אוטומטית)', ' (automatically)') : c.detail === 'admin' ? L(' (החלטת מנהל)', ' (admin decision)') : '';
          const verb = ({ proposed: ['הוסיף/ה מידע', 'Added info'], verified: ['אושר', 'Confirmed'], rejected: ['נדחה', 'Rejected'], disputed: ['סומן במחלוקת', 'Marked disputed'], superseded: ['הוחלף במידע חדש', 'Replaced by newer info'], pending: ['חזר להמתנה', 'Back to waiting'] } as Record<string, [string, string]>)[k] ?? [k, k];
          return { emoji: k === 'verified' ? '✅' : k === 'rejected' ? '🚫' : k === 'disputed' ? '⚖️' : '📝', text: `${L(...verb)}: ${level(c.field, c.newValue)}${how}`, extra: null };
        }
        return { emoji: '•', text: c.kind, extra: null };
      }
    }
  };

  if (data === null) {
    return (
      <>
        <h2>{L('כל השינויים', 'All changes')}</h2>
        <p className="warnbox">{L('כדי לראות את השינויים צריך להריץ פעם אחת ב-Supabase את 0063_admin_history.sql ואחריו את 0065_admin_changes.sql.', 'To see the changes, run 0063_admin_history.sql and then 0065_admin_changes.sql once in Supabase.')}</p>
      </>
    );
  }

  return (
    <>
      <h2>{L('כל השינויים', 'All changes')}</h2>
      <p className="muted">{L('כל מה שהשתנה באתר, מהחדש לישן: מה היה ומה נהיה, מי שינה ומתי. לחיצה על שם מקום פותחת אותו.', 'Everything that changed on the site, newest first: before and after, who and when. Click a place to open it.')}</p>

      <div className="trust-tools">
        <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={L('חיפוש לפי שם מקום', 'Search by place name')} aria-label={L('חיפוש בשינויים', 'Search the changes')} />
        <div className="handled-filter" role="group" aria-label={L('סוג השינוי', 'Kind of change')}>
          <button type="button" aria-pressed={group === null} onClick={() => setGroup(null)}>{L('הכול', 'All')}</button>
          {GROUPS.map((g) => (
            <button key={g.id} type="button" aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
              <span aria-hidden="true">{g.emoji}</span> {L(g.he, g.en)} {data?.counts[g.id] != null && <b>{data.counts[g.id]!.toLocaleString()}</b>}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="warnbox">{error}</p>}
      {data === undefined && !error ? <><div className="skeleton" /><div className="skeleton" /></> : data && (
        <>
          <p className="muted small">{L(`${data.total.toLocaleString()} שינויים`, `${data.total.toLocaleString()} changes`)}</p>
          {data.items.length === 0 && <p className="muted">{L('לא נמצא כלום.', 'Nothing found.')}</p>}
          {days(data.items).map(([day, items]) => (
            <section key={day} className="change-day" aria-label={day}>
              <h3 className="change-day-title">{day}</h3>
              <ul className="change-list">
                {items.map((c) => {
                  const d = describe(c) as { emoji: string; text: string; extra: string | null; from?: string; to?: string; photo?: string | null; link?: string | null };
                  return (
                    <li key={c.id} className={`change-item g-${c.group}`}>
                      <span className="change-icon" aria-hidden="true">{d.emoji}</span>
                      <div className="change-body">
                        <p className="change-line">
                          {c.placeId ? <Link href={`/map?place=${c.placeId}`} className="change-place">{c.placeName}</Link> : <b className="change-place">{c.placeName || L('מקום שנמחק', 'A deleted place')}</b>}
                          <span className="change-what">{d.text}</span>
                        </p>
                        {d.from !== undefined && (
                          <p className="change-diff"><span className="change-old">{d.from}</span><span aria-hidden="true">←</span><span className="vh">{L('השתנה ל', 'changed to')}</span><span className="change-new">{d.to}</span></p>
                        )}
                        {d.extra && <p className="change-extra">{d.extra}</p>}
                        {d.link && <p className="change-extra"><a href={d.link} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">{d.link}</a></p>}
                      </div>
                      {d.photo && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img className="change-photo" src={placePhotoUrl(sb, d.photo)} alt="" loading="lazy" />
                      )}
                      <p className="change-meta">
                        <time dateTime={c.at}>{time(c.at)}</time>
                        <span>{c.by ?? L('אוטומטית', 'Automatic')}</span>
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {data.items.length < data.total && (
            <button type="button" className="btn ghost trust-more" disabled={more} onClick={loadMore}>
              {more ? L('טוען…', 'Loading…') : L(`להציג עוד (${(data.total - data.items.length).toLocaleString()} נותרו)`, `Show more (${(data.total - data.items.length).toLocaleString()} left)`)}
            </button>
          )}
          <p className="muted small">{L('שינויים בפרטי מקום, בתעודות ובהצעות סיווג נרשמים מרגע שהרצת את 0065. מידע וסיווגים נרשמים מאז 0060.', 'Changes to place details, certificates and type suggestions are recorded from when 0065 was run. Info and labels since 0060.')}</p>
        </>
      )}
    </>
  );
}
