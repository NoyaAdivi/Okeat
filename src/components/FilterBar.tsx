'use client';

import { needLabel, needLetter, type Need, type NeedFilter } from '@/lib/types';
import { useL } from './LangProvider';
import { useState } from 'react';
import { EXTRA_NEEDS, FAMILY_NEEDS, MAIN_NEEDS, NEED_CLASS, NEED_ORDER } from '@/lib/claims';
import { CUISINES, CUISINE_FILTERS, CUISINE_GROUPS } from '@/lib/cuisine';
import { NEED_EMOJI } from '@/lib/emoji';
import { FILTER_OPTIONS } from '@/lib/filters';

export { FILTER_OPTIONS };

interface Props {
  filter: NeedFilter;
  openNow: boolean;
  onFilter: (f: NeedFilter) => void;
  onOpenNow: (v: boolean) => void;
  cuisine: string[];
  onCuisine: (c: string[]) => void;
  /** Clears every filter at once. */
  onClear: () => void;
  /** Enough places have kids / pregnancy info to make those filters worth showing. */
  familyReady?: boolean;
  /** Kinds of food with enough places in the country. Null while loading: all are shown. */
  foods?: Set<string> | null;
}

export default function FilterBar({ filter, openNow, onFilter, onOpenNow, cuisine, onCuisine, onClear, familyReady = false, foods = null }: Props) {
  const L = useL();
  const lang = L.lang;
  const toggle = (n: Need) =>
    onFilter({ ...filter, [n]: (filter[n] ?? null) === null ? FILTER_OPTIONS[n][0].min : null });
  const extraOn = EXTRA_NEEDS.filter((n) => (filter[n] ?? null) !== null).length;
  const [more, setMore] = useState(extraOn > 0);
  const familyOn = FAMILY_NEEDS.filter((n) => (filter[n] ?? null) !== null).length;
  const [family, setFamily] = useState(familyOn > 0);
  const showFamily = familyReady || familyOn > 0;
  const anyOn = openNow || cuisine.length > 0 || Object.values(filter).some((v) => (v ?? null) !== null);
  const hidden = extraOn + familyOn + (openNow ? 1 : 0) + (cuisine.length > 0 ? 1 : 0);
  const [open, setOpen] = useState(hidden > 0);
  // the quick row holds the common kinds; "more kinds" opens all of them, in groups
  const [allFoods, setAllFoods] = useState(cuisine.some((c) => !CUISINE_FILTERS.includes(c)));
  // the full list shows one group at a time, so the panel stays short
  const has = (c: string) => !foods || foods.has(c) || cuisine.includes(c);
  const rare = (g: { items: string[] }) => g.items.filter((c) => !CUISINE_FILTERS.includes(c) && has(c));
  const foodGroups = CUISINE_GROUPS.filter((g) => rare(g).length > 0);
  const [foodTab, setFoodTab] = useState(() => (foodGroups.find((g) => g.items.some((c) => cuisine.includes(c) && !CUISINE_FILTERS.includes(c))) ?? foodGroups[0])?.id);
  const curGroup = foodGroups.find((g) => g.id === foodTab) ?? foodGroups[0];
  const foodChip = (c: string) => (
    <button key={c} type="button" aria-pressed={cuisine.includes(c)} className="cuisine" onClick={() => onCuisine(cuisine.includes(c) ? cuisine.filter((x) => x !== c) : [...cuisine, c])}>
      <span className="ce" aria-hidden="true">{CUISINES[c].emoji}</span>
      <span>{lang === 'en' ? CUISINES[c].en : CUISINES[c].label}</span>
    </button>
  );

  return (
    <div className="filters">
      <div className="filters-row">
        {MAIN_NEEDS.map((n) => (
          <button key={n} type="button" className={`chip ${NEED_CLASS[n]}`} aria-pressed={filter[n] !== null} onClick={() => toggle(n)}>
            <span className="mini" aria-hidden="true">{needLetter(n, lang)}</span>
            {needLabel(n, lang)}
          </button>
        ))}
      </div>
      <div className="filters-actions">
        <button type="button" className="more-filters" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span aria-hidden="true">🎛️</span> {L('עוד סינונים', 'More filters')}{hidden > 0 && <span className="count">{hidden}</span>}
          <span className="more-arrow" aria-hidden="true">⌄</span>
        </button>
        {anyOn && <button type="button" className="clear-filters" onClick={onClear}><span aria-hidden="true">✕</span> {L('ניקוי הכול', 'Clear all')}</button>}
      </div>
      {open && (
        <div className="filters-more">
      <div className="cuisines" role="group" aria-label={L('סוג אוכל, אפשר לבחור כמה', 'Type of food, choose as many as you like')}>
        <button type="button" aria-pressed={cuisine.length === 0} className="cuisine" onClick={() => onCuisine([])}>
          <span className="ce" aria-hidden="true">🍽️</span>
          <span>{L('הכול', 'All')}</span>
        </button>
        {CUISINE_FILTERS.filter(has).map(foodChip)}
        <button type="button" className="cuisine more-foods" aria-expanded={allFoods} onClick={() => setAllFoods((v) => !v)}>
          <span className="ce" aria-hidden="true">{allFoods ? '➖' : '➕'}</span>
          <span>{allFoods ? L('פחות', 'Less') : L('עוד סוגים', 'More kinds')}</span>
        </button>
      </div>
      {allFoods && curGroup && (
        <div className="food-groups">
          <div className="food-tabs" role="tablist" aria-label={L('קבוצות של סוגי אוכל', 'Food groups')}>
            {foodGroups.map((g) => {
              const n = g.items.filter((c) => cuisine.includes(c) && !CUISINE_FILTERS.includes(c)).length;
              return (
                <button key={g.id} type="button" role="tab" aria-selected={g.id === curGroup.id} onClick={() => setFoodTab(g.id)}>
                  {lang === 'en' ? g.en : g.label}{n > 0 && <b>{n}</b>}
                </button>
              );
            })}
          </div>
          <div key={curGroup.id} className="food-group" role="tabpanel">
            <div className="cuisines">{rare(curGroup).map(foodChip)}</div>
          </div>
        </div>
      )}
          <div className="chips">
        <button type="button" className="chip o" aria-pressed={openNow} onClick={() => onOpenNow(!openNow)}>
          <span className="dot" aria-hidden="true" />
          {L('פתוח עכשיו', 'Open now')} <span aria-hidden="true">🕐</span>
        </button>
        <button type="button" className="chip more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          <span aria-hidden="true">🥜</span> {L('אלרגיות', 'Allergies')}{extraOn > 0 && <span className="count">{extraOn}</span>}
        </button>
        {showFamily && (
          <button type="button" className="chip fam" aria-expanded={family} onClick={() => setFamily((m) => !m)}>
            <span aria-hidden="true">🧒</span> {L('ילדים והריון', 'Kids and pregnancy')}{familyOn > 0 && <span className="count">{familyOn}</span>}
          </button>
        )}
          </div>
      {more && (
        <>
        <p className="allergy-note">{L('המידע מגיע מהקהילה ואינו מהווה התחייבות. תמיד לוודא במקום, ובמיוחד באלרגיה.', 'The information comes from the community and is not a guarantee. Always check on site, especially with allergies.')}</p>
        <div className="chips extra-chips">
          {EXTRA_NEEDS.map((n) => (
            <button key={n} type="button" className={`chip ${NEED_CLASS[n]}`} aria-pressed={(filter[n] ?? null) !== null} onClick={() => toggle(n)}>
              <span aria-hidden="true">{NEED_EMOJI[n]}</span> {needLabel(n, lang)}
            </button>
          ))}
        </div>
        </>
      )}
      {showFamily && family && (
        <>
        <p className="allergy-note">{L('המידע מגיע מהקהילה ואינו מהווה התחייבות. תמיד לוודא במקום, ובמיוחד בהריון.', 'The information comes from the community and is not a guarantee. Always check on site, especially when pregnant.')}</p>
        <div className="chips extra-chips">
          {FAMILY_NEEDS.map((n) => (
            <button key={n} type="button" className={`chip ${NEED_CLASS[n]}`} aria-pressed={(filter[n] ?? null) !== null} onClick={() => toggle(n)}>
              <span aria-hidden="true">{NEED_EMOJI[n]}</span> {n === 'kids' ? L('מנות לילדים', "Kids' dishes") : L('מבושל היטב', 'Well-cooked')}
            </button>
          ))}
        </div>
        </>
      )}
        </div>
      )}

      {NEED_ORDER.filter((n) => (filter[n] ?? null) !== null && FILTER_OPTIONS[n].length > 1).map((n) => (
        <div className="seg-row" key={n}>
          <span className="lbl" id={`lvl-${n}`}>{needLabel(n, lang)}</span>
          <div className="seg" role="group" aria-labelledby={`lvl-${n}`}>
            {FILTER_OPTIONS[n].map((o) => (
              <button key={o.min} type="button" aria-pressed={filter[n] === o.min} onClick={() => onFilter({ ...filter, [n]: o.min })}>
                {lang === 'en' ? o.en : o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
