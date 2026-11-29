'use client';

import { useEffect, useRef, useState } from 'react';
import { CUISINES, CUISINE_GROUPS } from '@/lib/cuisine';
import { useL } from './LangProvider';

interface Props {
  value: string[];
  onChange: (v: string[]) => void;
  /** most kinds one place can have */
  max?: number;
}

/**
 * Picking the kind of food without thinking twice: the groups people know (dishes, meat, sweets,
 * community kitchens, world kitchens), big emoji chips, and a search box for the one you have in mind.
 */
export default function CuisinePicker({ value, onChange, max = 6 }: Props) {
  const L = useL();
  const lang = L.lang;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>('dishes');
  // the group row scrolls sideways: arrows, a visible line and the mouse wheel all move it
  const row = useRef<HTMLDivElement>(null);
  const [can, setCan] = useState({ back: false, next: false, size: 1, at: 0 });
  const measure = () => {
    const el = row.current;
    if (!el) return;
    const room = el.scrollWidth - el.clientWidth;
    const at = Math.abs(el.scrollLeft); // right-to-left pages count this as negative
    const next = { back: at > 4, next: room - at > 4, size: el.clientWidth / el.scrollWidth, at: room > 0 ? at / room : 0 };
    // only a real change renders again
    setCan((was) => (was.back === next.back && was.next === next.next && Math.abs(was.at - next.at) < 0.01 && Math.abs(was.size - next.size) < 0.01 ? was : next));
  };
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [q.trim() === '']); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (way: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === 'rtl';
    el.scrollBy({ left: way * (rtl ? -1 : 1) * Math.max(120, el.clientWidth * 0.6), behavior: 'smooth' });
  };
  // a group half hidden at the edge slides fully into view; only the row moves, never the dialog
  const showWhole = (tab: HTMLElement) => {
    const el = row.current;
    if (!el) return;
    const box = el.getBoundingClientRect(), t = tab.getBoundingClientRect();
    if (t.left < box.left) el.scrollBy({ left: t.left - box.left - 36, behavior: 'smooth' });
    else if (t.right > box.right) el.scrollBy({ left: t.right - box.right + 36, behavior: 'smooth' });
  };
  // a mouse wheel scrolls the row sideways instead of the dialog
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += getComputedStyle(el).direction === 'rtl' ? -e.deltaY : e.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [q.trim() === '']);
  const label = (c: string) => (lang === 'en' ? CUISINES[c].en : CUISINES[c].label);
  const toggle = (c: string) => onChange(value.includes(c) ? value.filter((x) => x !== c) : value.length < max ? [...value, c] : value);
  const term = q.trim().toLowerCase();
  const found = term ? Object.keys(CUISINES).filter((c) => CUISINES[c].label.includes(term) || CUISINES[c].en.toLowerCase().includes(term)) : [];

  const chip = (c: string) => (
    <button key={c} type="button" className="cz-chip" aria-pressed={value.includes(c)} onClick={() => toggle(c)} disabled={!value.includes(c) && value.length >= max}>
      <span className="cz-emoji" aria-hidden="true">{CUISINES[c].emoji}</span>
      <span>{label(c)}</span>
    </button>
  );

  return (
    <fieldset className="cz">
      <legend>{L(`סוג האוכל, אפשר לבחור עד ${max}`, `Kind of food, up to ${max}`)}</legend>
      {value.length > 0 && (
        <div className="cz-picked" aria-label={L('נבחרו', 'Chosen')}>
          {value.map((c) => CUISINES[c] && (
            <button key={c} type="button" className="cz-tag" onClick={() => toggle(c)} aria-label={L(`הסרת ${label(c)}`, `Remove ${label(c)}`)}>
              <span aria-hidden="true">{CUISINES[c].emoji}</span> {label(c)} <span aria-hidden="true">✕</span>
            </button>
          ))}
        </div>
      )}
      <input type="search" className="cz-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L('חיפוש: שניצל, תימני, סושי…', 'Search: schnitzel, Yemeni, sushi…')} aria-label={L('חיפוש סוג אוכל', 'Search a kind of food')} />
      {term ? (
        <div className="cz-chips">{found.length ? found.map(chip) : <p className="muted small">{L('לא מצאנו. נסו מילה אחרת.', 'Nothing found. Try another word.')}</p>}</div>
      ) : (
        <>
          <div className={`cz-groups-wrap${can.back ? ' at-back' : ''}${can.next ? ' at-next' : ''}`}>
            {can.back && <button type="button" className="cz-arrow back" onClick={() => move(-1)} aria-label={L('הקבוצות הקודמות', 'Previous groups')}>›</button>}
            <div ref={row} className="cz-groups" role="tablist" aria-label={L('קבוצות', 'Groups')} onScroll={measure}>
              {CUISINE_GROUPS.map((g) => {
                const n = g.items.filter((c) => value.includes(c)).length;
                return (
                  <button key={g.id} type="button" role="tab" aria-selected={open === g.id}
                    onClick={(e) => { setOpen(g.id); showWhole(e.currentTarget); }}>
                    {lang === 'en' ? g.en : g.label}{n > 0 && <b>{n}</b>}
                  </button>
                );
              })}
            </div>
            {can.next && <button type="button" className="cz-arrow next" onClick={() => move(1)} aria-label={L('עוד קבוצות', 'More groups')}>‹</button>}
          </div>
          {can.size < 0.99 && (
            <span className="cz-line" aria-hidden="true">
              <i style={{ inlineSize: `${can.size * 100}%`, marginInlineStart: `${can.at * (1 - can.size) * 100}%` }} />
            </span>
          )}
          <div className="cz-chips" role="tabpanel">{CUISINE_GROUPS.find((g) => g.id === open)!.items.map(chip)}</div>
        </>
      )}
    </fieldset>
  );
}
