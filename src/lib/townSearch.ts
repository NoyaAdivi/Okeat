// Every city, town, moshav and kibbutz in Israel (the official list of localities), found by name
// even with typos, a missing letter, or words like "מושב" before the name.
// The list loads only when someone first types, so it never slows the page down.

import type { LatLng } from './geo';

/** [Hebrew name, English name, lat, lng, coordinates checked (1/0), size (2 city, 1 town, 0 village)] */
export type Row = [string, string, number | null, number | null, number, number];

export interface TownMatch {
  he: string;
  en: string;
  /** a spot on the map. Only `checked` spots are used without asking the map service first */
  point: LatLng | null;
  checked: boolean;
  /** exact: the name as typed (spelling aside). prefix: the start of a name. typo: a close name */
  kind: 'exact' | 'prefix' | 'typo';
  score: number;
  /** the form of the name that fit ("תל אביב" for "תל אביב - יפו") */
  alias: string;
  /** 2 a city, 0 any other town (from exactTown only) */
  size?: number;
}

/** Words people add before a name that are not part of it: "מושב גיאה", "בקיבוץ יטבתה", "moshav Ge'a". */
const SETTLEMENT_WORD = /^(?:ב|ל|מ)?(?:ה?מושב|ה?קיבוץ|ה?יישוב|ה?ישוב|העיר|moshav|kibbutz|kibutz|city of|town of|village of)\s+/i;

export function stripSettlementWord(text: string): string {
  let s = text.trim();
  for (let i = 0; i < 2 && SETTLEMENT_WORD.test(s); i++) s = s.replace(SETTLEMENT_WORD, '').trim();
  return s;
}

const SHORT: [string, string][] = [
  ['ת["״\'׳]{1,2}א', 'תל אביב'], ['ב["״\'׳]{1,2}ש', 'באר שבע'], ['פ["״\'׳]{1,2}ת', 'פתח תקווה'], ['ר["״\'׳]{1,2}ג', 'רמת גן'],
  ['כ["״\'׳]{1,2}ס', 'כפר סבא'], ['ראשל["״\'׳]{0,2}צ', 'ראשון לציון'], ['י(?:-|["״\'׳]{1,2})ם', 'ירושלים'],
];
/** 'סושי בת"א' → "סושי בתל אביב" */
export function expandShort(text: string): string {
  let s = text;
  for (const [short, full] of SHORT) s = s.replace(new RegExp(`(^|[\\s,])(ב?)${short}(?=[\\s,]|$)`, 'g'), `$1$2${full}`);
  return s;
}

/** Removes the settlement words wherever they are, for an address: "הזית 4 מושב גיאה" → "הזית 4 גיאה". */
export const withoutSettlementWords = (text: string) =>
  text.replace(/(^|[\s,])(?:ב|ל)?(?:ה?מושב|ה?קיבוץ|ה?יישוב|ה?ישוב|moshav|kibbutz)(?=\s)/gi, '$1').replace(/\s+/g, ' ').trim();

const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };

/** Same letters, no punctuation, no niqqud: "קרית-אונו" → "קרית אונו". */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .replace(/["'`׳״’.]/g, '')
    .replace(/[-–—_/,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Spelling with or without ו and י ("קריית"/"קרית", "תקוה"/"תקווה"), and no spaces. */
const plain = (s: string) => s.replace(/[וי]/g, '').replace(/(.)\1+/g, '$1').replace(/ /g, '');

/** Letters that sound alike and are easy to swap: ט/ת, כ/ח/ק, ס/ש, א/ע/ה. For English: vowels and doubled letters. */
const sound = (s: string) => /[a-z]/.test(s)
  ? s.replace(/[^a-z]/g, '').replace(/q/g, 'k').replace(/ph/g, 'f').replace(/(ts|tz)/g, 'z').replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1')
  : plain(s).replace(/ט/g, 'ת').replace(/[חק]/g, 'כ').replace(/ש/g, 'ס').replace(/[עה]/g, 'א').replace(/(.)\1+/g, '$1');

/** How many letters to add, remove, change or swap to get from one word to the other. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      // two letters the wrong way round ("גאיה" for "גיאה") count as one mistake
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** One pair of neighbouring letters swapped, nothing else. */
function isSwap(a: string, b: string): boolean {
  const diff = [...a].map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0);
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
}

interface Entry { row: Row; names: { raw: string; n: string; p: string; s: string; weight: number }[] }

/** Names people use that differ from the official ones. */
const EXTRA_NAMES: Record<string, string[]> = {
  'ראשון לציון': ['ראשון', 'rishon lezion', 'rishon'],
  'פתח תקווה': ['petah tikva', 'petach tikva'],
  'הרצליה': ['herzliya'],
  'תל אביב - יפו': ['תל אביב', 'יפו', 'tel aviv', 'jaffa', 'tel aviv yafo'],
  'מודיעין-מכבים-רעות': ['מודיעין', 'מכבים', 'רעות', 'modiin'],
  'ירושלים': ['jerusalem'],
  'באר שבע': ['beer sheva', 'beersheba'],
  'נצרת עילית': ['נוף הגליל'],
  'נוף הגליל': ['נצרת עילית'],
  'חיפה': ['haifa'],
};

/** Words people search for food that are also the name of a town ("מסעדה" is a village in the Golan). */
const EVERYDAY_WORDS = new Set(['שרונה', 'רחוב', 'שחר', 'ענב', 'גפן', 'דגן', 'אורות', 'ברק', 'מסעדה', 'שקד', 'עוף', 'תמר', 'רימון', 'שוק']);

/** Cities, for text like "ארומה חולון". The sizes in the list itself are partial. */
const CITIES = new Set(('תל אביב - יפו,ירושלים,חיפה,ראשון לציון,פתח תקווה,אשדוד,נתניה,באר שבע,חולון,בני ברק,רמת גן,אשקלון,רחובות,בת ים,בית שמש,כפר סבא,הרצליה,חדרה,' +
  'מודיעין-מכבים-רעות,רעננה,לוד,רמלה,נצרת,הוד השרון,רמת השרון,גבעתיים,נהריה,קרית גת,קרית אתא,קרית ביאליק,קרית ים,קרית מוצקין,קרית אונו,קרית שמונה,קרית מלאכי,קרית טבעון,' +
  'עפולה,יבנה,אילת,נס ציונה,עכו,אלעד,ראש העין,כרמיאל,טבריה,נוף הגליל,נתיבות,שדרות,אופקים,ערד,דימונה,צפת,מגדל העמק,טירת כרמל,נשר,אור יהודה,יהוד-מונוסון,גבעת שמואל,' +
  'גדרה,זכרון יעקב,מבשרת ציון,אריאל,מעלה אדומים').split(','));

let entries: Entry[] | null = null;
let loading: Promise<Entry[]> | null = null;

/** Use this list of towns instead of loading the official one (for the tests). */
export function setTownList(rows: Row[]) { entries = buildEntries(rows); }

function makeName(raw: string, weight: number) {
  const n = normalize(raw);
  return { raw, n, p: plain(n), s: sound(n), weight };
}

async function load(): Promise<Entry[]> {
  if (entries) return entries;
  loading ??= import('./localities').then((m) => {
    entries = buildEntries(m.LOCALITIES as Row[]);
    return entries;
  });
  return loading;
}

function buildEntries(rows: Row[]): Entry[] {
  return rows.map((row) => {
    const [he, en] = row;
    const list = [makeName(he, 1), makeName(en, 1)];
    // "טמרה (יזרעאל)" is also "טמרה"; "תל אביב - יפו" is also "תל אביב"
    const bare = he.replace(/\s*\(.*?\)\s*/g, ' ').trim();
    if (bare !== he) list.push(makeName(bare, 0.96));
    if (he.includes(' - ')) he.split(' - ').forEach((part) => list.push(makeName(part, 0.98)));
    for (const extra of EXTRA_NAMES[he] ?? []) list.push(makeName(extra, 0.99));
    return { row, names: list.filter((x) => x.n.length > 1) };
  });
}

/** The town with exactly this name, once the list has loaded. Never a guess, and never an everyday word. */
export function exactTown(text: string): TownMatch | null {
  const n = normalize(stripSettlementWord(text));
  if (!entries || n.length < 2 || EVERYDAY_WORDS.has(n)) return null;
  const p = plain(n);
  let best: TownMatch | null = null;
  for (const { row, names } of entries) {
    const hit = names.find((x) => x.n === n) ?? (n.length >= 6 ? names.find((x) => x.p === p) : undefined);
    if (!hit) continue;
    const [he, en, lat, lng, checked, size] = row;
    const score = (hit.n === n ? 1 : 0.99) * hit.weight + size * 0.004;
    if (best && best.score >= score) continue;
    best = { he, en, point: lat != null && lng != null ? { lat, lng } : null, checked: !!checked && lat != null, kind: 'exact', alias: hit.raw, score, size: CITIES.has(he) ? 2 : 0 };
  }
  return best;
}

/** Resolves when the list of towns is ready for exactTown. */
export const townsReady = () => load().then(() => undefined);

/** Start loading the list early, e.g. when the search box gets focus. */
export const preloadTowns = () => { load().catch(() => undefined); };

function rate(q: { n: string; p: string; s: string }, name: Entry['names'][number]): { kind: TownMatch['kind']; score: number; alias: string } | null {
  const r = rateOnly(q, name);
  return r && { ...r, alias: name.raw };
}

function rateOnly(q: { n: string; p: string; s: string }, name: Entry['names'][number]): { kind: TownMatch['kind']; score: number } | null {
  if (q.n === name.n) return { kind: 'exact', score: 1 * name.weight };
  // the same name spelled with or without ו and י. Short words are left out: "פסטה" is not "פסוטה".
  if (q.p === name.p && q.n.length >= 5) return q.n.length >= 6 ? { kind: 'exact', score: 0.99 * name.weight } : { kind: 'typo', score: 0.83 * name.weight };
  // two letters the wrong way round in a short name: "גאיה" → "גיאה"
  if (q.n.length === 4 && name.n.length === 4 && isSwap(q.n, name.n)) return { kind: 'typo', score: 0.84 * name.weight };
  // the start of a name, while typing: "גיא" → "גיאה", "קרית ש" → "קרית שמונה"
  if (q.n.length >= 3 && name.n.startsWith(q.n)) return { kind: 'prefix', score: (0.78 + 0.12 * (q.n.length / name.n.length)) * name.weight };
  // a typo. Short names allow one mistake, long names two; letters that sound alike count as no mistake.
  const len = q.p.length;
  // (Hebrew words are short, and many food words are one letter away from a village name: "גלידה", "חולדה")
  const allowed = len >= 8 ? 2 : len >= 5 ? 1 : 0;
  if (!allowed) return q.s === name.s && len >= 4 ? { kind: 'typo', score: 0.76 * name.weight } : null;
  if (Math.abs(name.p.length - len) > allowed + 1) return null;
  // in names of a few words, the same number of words, and a short word must be the same word ("בית קפה" is not "בית חנניה")
  const qw = q.n.split(' ');
  const nw = name.n.split(' ');
  if (qw.length > 1 || nw.length > 1) {
    if (qw.length !== nw.length) return null;
    for (let i = 0; i < qw.length; i++) {
      if (qw[i].length <= 3 && plain(qw[i]) !== plain(nw[i]) && sound(qw[i]) !== sound(nw[i])) return null;
    }
  }
  const e = Math.min(editDistance(q.p, name.p), editDistance(q.s, name.s) + (q.s === name.s ? 0.3 : 0));
  if (e <= allowed) return { kind: 'typo', score: (0.92 - 0.12 * e) * name.weight };
  return null;
}

/** Below this, a name is too far from what was typed to offer. */
const SURE = 0.78;

/** The towns whose name fits what was typed, best first. Empty when nothing is close. */
export async function matchTowns(text: string, limit = 4): Promise<TownMatch[]> {
  let cleaned = normalize(stripSettlementWord(expandShort(text)));
  if (cleaned.length < 2 || /\d/.test(cleaned) || cleaned.split(' ').length > 4) return [];
  const list = await load();
  // "בתל אביב" is the town after "ב"
  if (/^ב./.test(cleaned) && !exactTown(cleaned) && exactTown(cleaned.slice(1))) cleaned = cleaned.slice(1);
  const q = { n: cleaned, p: plain(cleaned), s: sound(cleaned) };
  const found: TownMatch[] = [];
  for (const { row, names } of list) {
    let best: { kind: TownMatch['kind']; score: number; alias: string } | null = null;
    for (const name of names) {
      const r = rate(q, name);
      if (r && (!best || r.score > best.score)) best = r;
    }
    if (!best) continue;
    const [he, en, lat, lng, checked, size] = row;
    found.push({
      he, en,
      point: lat != null && lng != null ? { lat, lng } : null,
      checked: !!checked && lat != null,
      kind: best.kind,
      alias: best.alias,
      // bigger places first among equals
      score: best.score + size * 0.004,
    });
  }
  // a town whose name is also an everyday word is offered, never jumped to
  if (EVERYDAY_WORDS.has(cleaned)) return found.filter((f) => f.kind === 'exact').map((f) => ({ ...f, kind: 'prefix' as const })).slice(0, 1);
  found.sort((a, b) => b.score - a.score);
  // when the exact name is there, the rest are noise; far-off guesses too, and at most two guesses
  if (found[0]?.kind === 'exact') return found.filter((f) => f.kind === 'exact').slice(0, limit);
  const close = found.filter((f) => f.score >= SURE);
  const guesses = close.filter((f) => f.kind === 'typo').slice(0, 2);
  return close.filter((f) => f.kind !== 'typo' || guesses.includes(f)).slice(0, limit);
}

/** The one town meant by the text, or null when it isn't clearly a town. */
export async function bestTown(text: string): Promise<TownMatch | null> {
  const [top] = await matchTowns(text, 2);
  return top && (top.kind === 'exact' || top.kind === 'typo') ? top : null;
}

/**
 * An address with the town misspelled: "דיזנגוף 50 תל אבב" → "דיזנגוף 50 תל אביב".
 * Only the last words are tried (where the town is written), and only a clear typo is changed.
 */
export async function fixTownInAddress(text: string, lang: 'he' | 'en'): Promise<string> {
  const base = withoutSettlementWords(text);
  const comma = base.lastIndexOf(',');
  const tries: [string, string][] = [];
  if (comma > 0) tries.push([base.slice(0, comma + 1), base.slice(comma + 1).trim()]);
  else {
    const words = base.split(' ');
    for (let k = Math.min(3, words.length - 1); k >= 1; k--) tries.push([words.slice(0, -k).join(' ') + ' ', words.slice(-k).join(' ')]);
  }
  for (const [head, tail] of tries) {
    if (!tail || /\d/.test(tail) || !/\d/.test(head) && comma < 0) continue;
    const top = await bestTown(tail);
    if (!top) continue;
    if (normalize(tail) === normalize(top.alias)) return base; // already right
    const right = lang === 'en' ? top.en : /[a-z]/i.test(top.alias) ? top.he : top.alias;
    return `${head}${right}`;
  }
  return base;
}

const TO_FINAL: Record<string, string> = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };

/** Final letters where they belong: "דיזנגופ" → "דיזנגוף", "ךפר" → "כפר". */
export function fixFinalLetters(text: string): string {
  return text.replace(/[\u05D0-\u05EA]+/g, (word) => {
    if (word.length < 2) return word;
    const middle = word.slice(0, -1).replace(/[ךםןףץ]/g, (c) => FINALS[c]);
    const last = word.slice(-1);
    return middle + (TO_FINAL[last] ?? last);
  });
}

/** Words before a street name that are not part of it. */
const STREET_WORD = /^(?:רחוב|רח|שדרות|שד|דרך|סמטת|סמ|כיכר|ככר|street|st|road|rd|avenue|ave|blvd)\s+/i;

/**
 * Is `found` the name that was typed, allowing a typo or two?
 * "דיזינגוף" fits "דיזנגוף", "רחוב הרצל" fits "הרצל 5", "פיצה" does not fit "פיצריה".
 */
export function closeName(typed: string, found: string): boolean {
  const a = normalize(typed).replace(STREET_WORD, '').replace(/\d+/g, '').trim();
  const b = normalize(found).replace(STREET_WORD, '').replace(/\d+/g, '').trim();
  if (a.length < 2 || !b) return false;
  if (b.includes(a) || (a.length >= 3 && a.includes(b) && b.length >= a.length - 2)) return true;
  const pa = plain(a);
  const pb = plain(b);
  if (pa === pb) return true;
  // short names must match closely: "הרצל" is not "הרצוג"
  const allowed = pa.length >= 8 ? 2 : pa.length >= 5 ? 1 : 0;
  if (!allowed) return sound(a) === sound(b) && pa.length >= 4;
  return editDistance(pa, pb) <= allowed || editDistance(sound(a), sound(b)) <= allowed - 1;
}

// ---------- typed with the keyboard in the wrong language ----------
const EN_TO_HE: Record<string, string> = {
  q: '/', w: "'", e: 'ק', r: 'ר', t: 'א', y: 'ט', u: 'ו', i: 'ן', o: 'ם', p: 'פ',
  a: 'ש', s: 'ד', d: 'ג', f: 'כ', g: 'ע', h: 'י', j: 'ח', k: 'ל', l: 'ך', ';': 'ף', "'": ',',
  z: 'ז', x: 'ס', c: 'ב', v: 'ה', b: 'נ', n: 'מ', m: 'צ', ',': 'ת', '.': 'ץ', '/': '.',
};
const HE_TO_EN: Record<string, string> = Object.fromEntries(
  Object.entries(EN_TO_HE).filter(([, he]) => /[\u05D0-\u05EA]/.test(he)).map(([en, he]) => [he, en]),
);

/** A Hebrew text with final letters only at the end of words, as a person would type it. */
const looksHebrew = (s: string) => /[\u05D0-\u05EA]{2}/.test(s) && !/[ךםןףץ](?=[\u05D0-\u05EA])/.test(s) && !/[a-z]/i.test(s);

/**
 * The text as it was meant, when the keyboard was on the wrong language:
 * "jukui" → "חולון", "vnkthv jukui" → "המלאכה חולון", "שרםצש" → "aroma". Null when it reads fine as it is.
 */
export function switchKeyboard(text: string): string | null {
  const t = text.trim();
  if (t.length < 2) return null;
  // English letters only (and the keys that are Hebrew letters): typed on an English keyboard
  if (/^[a-z;,.'/\s\d-]+$/i.test(t) && /[a-z]/i.test(t)) {
    const he = t.toLowerCase().replace(/[a-z;,.'/]/g, (c) => EN_TO_HE[c] ?? c).replace(/\s+/g, ' ');
    return looksHebrew(he) ? he : null;
  }
  // Hebrew that cannot be a Hebrew word (a final letter in the middle, like "שרםצש"): typed on a Hebrew keyboard
  if (/^[\u05D0-\u05EA\s\d-]+$/.test(t) && /[ךםןףץ](?=[\u05D0-\u05EA])/.test(t)) {
    const en = t.replace(/[\u05D0-\u05EA]/g, (c) => HE_TO_EN[c] ?? c);
    return /^[a-z;,.'/\s\d-]+$/.test(en) && /[aeiouy]/.test(en) ? en.replace(/[;,.'/]/g, '') : null;
  }
  return null;
}

// ---------- a street and a town, without a house number ----------
/**
 * "המלאכה חולון" → { street: "המלאכה", town: "חולון" }: the last words are a town (a typo is fine) and
 * something comes before them. Null when the text does not end with a town.
 */
export async function splitStreetTown(text: string): Promise<{ street: string; town: string; match: TownMatch } | null> {
  const base = withoutSettlementWords(fixFinalLetters(text.trim()));
  if (/\d/.test(base)) return null;
  const comma = base.lastIndexOf(',');
  const tries: [string, string][] = [];
  if (comma > 0) tries.push([base.slice(0, comma), base.slice(comma + 1)]);
  const words = base.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) tries.push([words.slice(0, -k).join(' '), words.slice(-k).join(' ')]);
  for (const [head, tail] of tries) {
    const street = head.trim();
    if (street.length < 2 || !tail.trim()) continue;
    const match = await bestTown(tail);
    if (!match) continue;
    return { street, town: /[a-z]/i.test(match.alias) ? match.he : match.alias, match };
  }
  return null;
}
