'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import StatDetails, { type StatKind } from './StatDetails';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchInsights, type Insights } from '@/lib/places';
import { NEED_LABELS, needLabel, type Need } from '@/lib/types';
import { cuisineLabel } from '@/lib/cuisine';
import { useL } from './LangProvider';
import GoogleLink from './GoogleLink';

/** Friendly names for the sites people come from. Anything else is shown by its own name. */
const SOURCES: [RegExp, string, string][] = [
  [/^direct$/, 'ישירות, מאפליקציה או מוואטסאפ', 'Direct, an app or WhatsApp'],
  [/(^|\.)google\./, 'גוגל', 'Google'],
  [/(^|\.)mako\.co\.il$/, 'mako', 'mako'],
  [/(^|\.)israelhayom\.co\.il$/, 'ישראל היום', 'Israel Hayom'],
  [/(^|\.)kan\.org\.il$/, 'כאן', 'Kan'],
  [/(^|\.)13tv\.co\.il$/, 'רשת 13', 'Reshet 13'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'פייסבוק', 'Facebook'],
  [/(^|\.)instagram\.com$|^instagram$|^ig$/, 'אינסטגרם', 'Instagram'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$|^linkedin$/, 'לינקדאין', 'LinkedIn'],
  [/^t\.co$|(^|\.)(x|twitter)\.com$/, 'X (טוויטר)', 'X (Twitter)'],
  [/(^|\.)whatsapp\.com$|^wa\.me$|^whatsapp$/, 'וואטסאפ', 'WhatsApp'],
  [/(^|\.)tiktok\.com$|^tiktok$/, 'טיקטוק', 'TikTok'],
  [/(^|\.)bing\.com$/, 'בינג', 'Bing'],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, 'ChatGPT', 'ChatGPT'],
  [/(^|\.)github\.(com|io)$/, 'GitHub', 'GitHub'],
  [/^other$/, 'אחר', 'Other'],
];
const sourceName = (s: string, en: boolean) => {
  const hit = SOURCES.find(([re]) => re.test(s));
  return hit ? (en ? hit[2] : hit[1]) : s;
};

const DAYS_HE = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "+25%" next to a number, against the same days just before. */
function Change({ now, before }: { now: number; before: number }) {
  const L = useL();
  if (!before) return now ? <em className="ins-change up">{L('חדש', 'new')}</em> : null;
  const p = Math.round(((now - before) / before) * 100);
  if (p === 0) return <em className="ins-change">{L('כמו קודם', 'same as before')}</em>;
  return <em className={`ins-change ${p > 0 ? 'up' : 'down'}`}>{p > 0 ? `+${p}%` : `${p}%`}</em>;
}

/** For the admin: where visits come from, on which device, at what hours, and what people look for. */
export default function InsightsPanel({ sb }: { sb: SupabaseClient }) {
  const L = useL();
  const en = L.lang === 'en';
  const [range, setRange] = useState(7);
  // the number that was clicked: its details open right under its own block
  const [open, setOpen] = useState<{ kind: StatKind; title: string; where: 'cards' | 'sources' | 'devices' } | null>(null);
  const toggle = (kind: StatKind, title: string, where: 'cards' | 'sources' | 'devices') => setOpen((o) => (o?.kind === kind ? null : { kind, title, where }));
  const details = (where: 'cards' | 'sources' | 'devices') => open?.where === where && <StatDetails sb={sb} days={range} kind={open.kind} title={open.title} onClose={() => setOpen(null)} />;
  const [data, setData] = useState<Insights | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setData(undefined);
    fetchInsights(sb, range).then((d) => { if (live) setData(d); });
    return () => { live = false; };
  }, [sb, range]);

  const filterName = (n: string) => n === 'open_now' ? L('פתוח עכשיו', 'Open now')
    : n.startsWith('cuisine:') ? cuisineLabel(n.slice(8), L.lang)
    : n in NEED_LABELS ? needLabel(n as Need, L.lang) : n;

  const ranges: [number, string][] = [[1, L('היום', 'Today')], [7, L('שבוע', 'Week')], [30, L('חודש', 'Month')], [90, L('3 חודשים', '3 months')]];
  const head = (
    <div className="dash-top">
      <h2>{L('תובנות', 'Insights')}</h2>
      <div className="dash-range" role="group" aria-label={L('טווח זמן', 'Time range')}>
        {ranges.map(([d, label]) => (
          <button key={d} type="button" aria-pressed={range === d} onClick={() => setRange(d)}>{label}</button>
        ))}
      </div>
    </div>
  );

  if (data === undefined) return <>{head}<div className="skeleton" /><div className="skeleton" /></>;
  if (data === null) {
    return (
      <>
        {head}
        <p className="warnbox">{L('כדי לראות תובנות צריך להריץ פעם אחת את הקובץ 0059_admin_insights.sql ב-Supabase (SQL Editor → Run).', 'To see insights, run 0059_admin_insights.sql once in Supabase (SQL Editor → Run).')}</p>
      </>
    );
  }

  const deviceTotal = data.devices.reduce((s, d) => s + d.visits, 0);
  const sourceTop = Math.max(1, ...data.sources.map((s) => s.visits));
  const filterTop = Math.max(1, ...data.filters.map((f) => f.uses));
  const hourTop = Math.max(1, ...data.hours.map((h) => h.visits));
  const cell = (dow: number, hour: number) => data.hours.find((h) => h.dow === dow && h.hour === hour)?.visits ?? 0;
  const best = data.hours.length ? data.hours.reduce((a, b) => (b.visits > a.visits ? b : a)) : null;
  const deviceLook = { phone: ['📱', L('טלפון', 'Phone')], tablet: ['📲', L('טאבלט', 'Tablet')], computer: ['💻', L('מחשב', 'Computer')] } as const;

  return (
    <>
      {head}
      {!data.counted && <p className="muted small">{L('מקורות ומכשירים נספרים מעכשיו, אחרי שהאתר המעודכן עלה. בעוד יום יומיים יהיו כאן נתונים.', 'Sources and devices are counted from now on, once the updated site is live. Data will show up within a day or two.')}</p>}

      <ul className="dash-numbers ins-compare">
        <li><button type="button" className="trust-card" aria-pressed={open?.kind === 'visits'} onClick={() => toggle('visits', L('כניסות לפי יום', 'Visits by day'), 'cards')}><b>{data.visits.toLocaleString()}</b><span>{L('כניסות', 'Visits')}</span><Change now={data.visits} before={data.prevVisits} /><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
        <li><button type="button" className="trust-card" aria-pressed={open?.kind === 'signups'} onClick={() => toggle('signups', L('מי נרשם ומתי', 'Who signed up and when'), 'cards')}><b>{data.signups.toLocaleString()}</b><span>{L('נרשמו', 'Signed up')}</span><Change now={data.signups} before={data.prevSignups} /><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
        <li><button type="button" className="trust-card" aria-pressed={open?.kind === 'conversion'} onClick={() => toggle('conversion', L('כמה מהכניסות נרשמו, לפי יום', 'Sign-up rate by day'), 'cards')}><b>{data.visits ? `${Math.round((data.signups / data.visits) * 1000) / 10}%` : '0%'}</b><span>{L('מהכניסות נרשמו', 'of visits signed up')}</span><small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small></button></li>
      </ul>
      {details('cards')}

      <section className="dash-block">
        <h3>{L('מאיפה הגיעו', 'Where visits came from')}</h3>
        {data.sources.length === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <ul className="ins-bars">
            {data.sources.map((s) => (
              <li key={s.source}>
                <button type="button" className="ins-bar-btn" aria-pressed={open?.kind === `source:${s.source}`} onClick={() => toggle(`source:${s.source}`, L(`כניסות מ${sourceName(s.source, en)}, לפי יום`, `Visits from ${sourceName(s.source, en)} by day`), 'sources')}>
                  <span className="ins-label">{sourceName(s.source, en)}</span>
                  <span className="ins-track"><i style={{ inlineSize: `${(s.visits / sourceTop) * 100}%` }} /></span>
                  <b>{s.visits.toLocaleString()}</b>
                </button>
              </li>
            ))}
          </ul>
        )}
        {details('sources')}
      </section>

      <section className="dash-block">
        <h3>{L('טלפון או מחשב', 'Phone or computer')}</h3>
        {deviceTotal === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <ul className="ins-devices">
            {(['phone', 'computer', 'tablet'] as const).map((k) => {
              const n = data.devices.find((d) => d.device === k)?.visits ?? 0;
              return (
                <li key={k}>
                  <button type="button" className="ins-device-btn" aria-pressed={open?.kind === `device:${k}`} onClick={() => toggle(`device:${k}`, L(`כניסות מ${deviceLook[k][1]}, לפי יום`, `${deviceLook[k][1]} visits by day`), 'devices')}>
                    <span aria-hidden="true">{deviceLook[k][0]}</span>
                    <b>{Math.round((n / deviceTotal) * 100)}%</b>
                    <span>{deviceLook[k][1]} · {n.toLocaleString()}</span>
                    <small className="trust-card-more">{L('לפירוט ←', 'Details ←')}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {details('devices')}
      </section>

      <section className="dash-block">
        <h3>{L('מתי נכנסים', 'When people visit')}</h3>
        {!best ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <>
            <p className="muted small">{L(`הכי עמוס: יום ${DAYS_HE[best.dow]} בשעה ${best.hour}:00`, `Busiest: ${DAYS_EN[best.dow]} at ${best.hour}:00`)}</p>
            <div className="ins-heat-wrap">
              <table className="ins-heat" aria-label={L('כניסות לפי יום ושעה', 'Visits by day and hour')}>
                <thead>
                  <tr><th scope="col"><span className="vh">{L('יום', 'Day')}</span></th>{Array.from({ length: 24 }, (_, h) => <th key={h} scope="col">{h % 3 === 0 ? h : ''}</th>)}</tr>
                </thead>
                <tbody>
                  {DAYS_HE.map((d, dow) => (
                    <tr key={dow}>
                      <th scope="row">{en ? DAYS_EN[dow] : d}</th>
                      {Array.from({ length: 24 }, (_, h) => {
                        const n = cell(dow, h);
                        return <td key={h} title={`${en ? DAYS_EN[dow] : d} ${h}:00 · ${n}`} style={{ opacity: n ? 0.18 + 0.82 * (n / hourTop) : 1 }} className={n ? 'on' : ''}><span className="vh">{n}</span></td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="dash-block">
        <h3>{L('חיפשו ולא מצאו', 'Searched and found nothing')}</h3>
        <p className="muted small">{L('רמז טוב למקומות או לסוגי אוכל שכדאי להוסיף. לחיצה פותחת את החיפוש במפה.', 'A good hint for places or foods worth adding. Tap to open the search on the map.')}</p>
        {data.misses.length === 0 ? <p className="muted">{L('אין כרגע. כל החיפושים מצאו משהו.', 'Nothing yet. Every search found something.')}</p> : (
          <ul className="dash-terms">
            {data.misses.map((m) => (
              <li key={m.term}><Link href={`/map?q=${encodeURIComponent(m.term)}`}>{m.term} <b>{m.times}</b></Link></li>
            ))}
          </ul>
        )}
      </section>

      <section className="dash-block">
        <h3>{L('המקומות הכי נצפים', 'Most opened places')}</h3>
        {data.places.length === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <ol className="ins-places">
            {data.places.map((p) => (
              <li key={p.id}>
                <Link href={`/map?place=${p.id}`}><b>{p.name}</b>{p.address && <small>{p.address}</small>}</Link>
                <GoogleLink name={p.name} address={p.address} />
                <span>{L(`${p.views.toLocaleString()} צפיות`, `${p.views.toLocaleString()} views`)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="dash-block">
        <h3>{L('סינונים בשימוש', 'Filters in use')}</h3>
        {data.filters.length === 0 ? <p className="muted">{L('עוד אין נתונים.', 'No data yet.')}</p> : (
          <ul className="ins-bars">
            {data.filters.map((f) => (
              <li key={f.name}>
                <span className="ins-label">{filterName(f.name)}</span>
                <span className="ins-track"><i style={{ inlineSize: `${(f.uses / filterTop) * 100}%` }} /></span>
                <b>{f.uses.toLocaleString()}</b>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="muted small">{L('כל הנתונים כאן אנונימיים: נספר מה קרה, אף פעם לא מי.', 'Everything here is anonymous: what happened is counted, never who.')}</p>
    </>
  );
}
