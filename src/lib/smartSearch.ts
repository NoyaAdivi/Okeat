// What a typed search means: "מסעדה פרסית כשרה בחולון" is Persian food, kosher, in Holon.
// Anything that isn't a known word stays a search by name.

import { matchesAnyCuisine } from './cuisine.ts';
import type { MapPoint } from './types';
import { editDistance, expandShort, normalize } from './townSearch.ts';

export interface SmartSearch {
  needs: string[];
  /** lowest kosher level asked for (0 any, 2 mehadrin, 3 badatz), or null */
  kosherMin: number | null;
  openNow: boolean;
  /** kinds of food, as in CUISINES */
  foods: string[];
  city: string | null;
  /** the city is surely a town, so the map can go there. Otherwise it is only offered. */
  cityKnown: boolean;
  /** food to show when nothing has the name: "פיצה בשכונה" */
  orFoods: string[];
  /** what is left, to look for in the names of places */
  rest: string;
  /** like rest, with the city still in it */
  whole: string;
}

/** פרסי → פרסי, פרסית, פרסיים, פרסיות */
const adj = (...stems: string[]) => stems.flatMap((s) => [s, `${s}ת`, `${s}ים`, `${s}ות`, `${s}ם`]);

const FOOD_WORDS: Record<string, string[]> = {
  pizza: ['פיצה', 'פיצות', 'פיצריה', 'פיצרייה', 'פיצריות', 'pizza', 'pizzeria', 'pizzas'],
  burger: ['המבורגר', 'המבורגרים', 'בורגר', 'בורגרים', 'המבורגריה', 'burger', 'burgers', 'hamburger', 'hamburgers'],
  schnitzel: ['שניצל', 'שניצלים', 'שניצלייה', 'schnitzel'],
  falafel: ['פלאפל', 'פלאפלים', 'falafel'],
  hummus: ['חומוס', 'חומוסיה', 'חומוסייה', 'חומוסיות', 'hummus', 'humus'],
  shawarma: ['דונר', 'דונר קבב', 'שווארמה', 'שוארמה', 'שוורמה', 'שווארמיה', 'shawarma', 'shwarma'],
  sabich: ['סביח', 'sabich'],
  skewers: ['שישליק', 'שיפודים', 'שיפוד', 'שיפודיה', 'שיפודייה', 'קבב', 'קבבים', 'skewers', 'kebab'],
  burekas: ['בורקס', 'בורקסים', 'burekas', 'bourekas'],
  shakshuka: ['שקשוקה', 'shakshuka'],
  sandwich: ['כריך', 'כריכים', 'סנדוויץ', 'סנדוויצים', 'סנדויץ', 'סנדויצים', 'סנדביץ', 'סנדביצים', 'טוסט', 'טוסטים', 'sandwich', 'sandwiches', 'toast'],
  bagel: ['בייגל', 'בייגלים', 'bagel', 'bagels'],
  salad: ['סלט', 'סלטים', 'salad', 'salads'],
  poke: ['פוקי', 'פוקה', 'poke', 'poke bowl'],
  sushi: ['סושי', 'sushi'],
  meat: ['בשר', 'בשרים', ...adj('בשרי'), 'גריל', 'על האש', 'meat', 'grill', 'bbq'],
  steak_house: ['סטייק', 'סטייקים', 'סטייקיה', 'סטייקייה', 'steak', 'steakhouse', 'steak house'],
  chicken: ['עוף', 'chicken'],
  fish: ['דג', 'דגים', 'fish'],
  seafood: ['פירות ים', 'seafood'],
  coffee_shop: ['קפה', 'בית קפה', 'בתי קפה', 'coffee', 'cafe', 'café', 'cafes', 'coffee shop'],
  breakfast: ['ארוחת בוקר', 'ארוחות בוקר', 'בראנץ', 'breakfast', 'brunch'],
  bakery: ['מאפה', 'מאפים', 'מאפיה', 'מאפייה', 'מאפיות', 'קונדיטוריה', 'לחם', 'bakery', 'bakeries'],
  dessert: ['קינוח', 'קינוחים', 'מתוק', 'מתוקים', 'עוגה', 'עוגות', 'dessert', 'desserts', 'cake', 'cakes'],
  ice_cream: ['גלידה', 'גלידות', 'גלידריה', 'גלידרייה', 'גלידריות', 'ice cream', 'gelato'],
  chocolate: ['שוקולד', 'שוקולטרי', 'שוקולטרייה', 'chocolate'],
  waffle: ['ופל', 'ופלים', 'וואפל', 'וופל', 'וופלים', 'קרפ', 'waffle', 'waffles', 'crepe', 'crepes'],
  juice: ['סמוזי', 'סמוטי', 'מיץ', 'מיצים', 'שייק', 'שייקים', 'juice', 'smoothie', 'smoothies'],
  bar: ['בר', 'ברים', 'פאב', 'פאבים', 'בירה', 'bar', 'pub', 'beer'],
  middle_eastern: [...adj('מזרחי'), 'מזרח תיכוני', 'middle eastern'],
  lebanese: [...adj('לבנוני'), 'lebanese'],
  druze: [...adj('דרוזי'), 'druze'],
  caucasian: [...adj('קווקזי', 'קוקזי'), 'caucasian'],
  moroccan: [...adj('מרוקאי', 'מרוקני'), 'moroccan'],
  iraqi: [...adj('עיראקי', 'עירקי'), 'קובה', 'iraqi', 'kubbeh'],
  kurdish: [...adj('כורדי'), 'kurdish'],
  persian: [...adj('פרסי', 'איראני'), 'persian', 'iranian'],
  yemeni: [...adj('תימני'), 'גחנון', 'מלאווח', 'מלוואח', 'מלווח', 'yemeni', 'yemenite', 'jachnun'],
  tripolitan: [...adj('טריפוליטאי', 'לובי'), 'libyan'],
  tunisian: [...adj('תוניסאי', 'טוניסאי'), 'tunisian'],
  ethiopian: [...adj('אתיופי'), 'אינגרה', 'ethiopian'],
  georgian: [...adj('גאורגי', 'גיאורגי', 'גרוזיני'), 'חינקלי', 'חצפורי', 'georgian', 'khachapuri'],
  bukharan: [...adj('בוכרי', 'אוזבקי'), 'bukharan', 'uzbek'],
  ashkenazi: [...adj('אשכנזי', 'פולני', 'הונגרי'), 'ashkenazi', 'polish', 'hungarian'],
  balkan: [...adj('בלקני', 'בולגרי', 'רומני'), 'balkan', 'bulgarian', 'romanian'],
  russian: [...adj('רוסי'), 'russian'],
  italian: [...adj('איטלקי'), 'פסטה', 'פסטות', 'italian', 'pasta'],
  french: [...adj('צרפתי'), 'ביסטרו', 'french', 'bistro'],
  spanish: [...adj('ספרדי'), 'טאפאס', 'spanish', 'tapas'],
  greek: [...adj('יווני'), 'greek'],
  turkish: [...adj('טורקי', 'תורכי'), 'לחמעגון', 'לחמגון', 'turkish'],
  american: [...adj('אמריקאי', 'אמריקני'), 'הוט דוג', 'נקניקיות', 'hot dog', 'american'],
  mexican: [...adj('מקסיקני', 'מקסיקאי'), 'טאקו', 'בוריטו', 'mexican', 'taco', 'tacos', 'burrito'],
  argentinian: [...adj('ארגנטינאי'), 'argentinian'],
  asian: [...adj('אסייתי', 'אסיאתי', 'אסיתי'), 'נודלס', 'asian', 'noodles'],
  japanese: [...adj('יפני'), 'ראמן', 'japanese', 'ramen'],
  chinese: [...adj('סיני'), 'chinese'],
  thai: [...adj('תאילנדי', 'תאי'), 'thai'],
  vietnamese: [...adj('וייטנאמי', 'ויאטנמי', 'וייטנמי'), 'vietnamese'],
  korean: [...adj('קוריאני'), 'korean'],
  indian: [...adj('הודי'), 'indian'],
  healthy: ['בריא', 'בריאה', 'בריאים', 'בריאות', 'healthy'],
};

// Dishes: first the places with the word in their name, and when there are none, the kind of kitchen that makes them.
const DISHES: Record<string, string[]> = {
  italian: ['לזניה', 'ניוקי', 'ריזוטו', 'רביולי', 'lasagna', 'gnocchi', 'risotto', 'ravioli'],
  thai: ['פאד', 'pad'], indian: ['קארי', 'סמוסה', 'curry'], chinese: ['דים סאם', 'באן', 'dim sum'],
  japanese: ['אודון', 'סשימי', 'udon', 'sashimi'], mexican: ['נאצוס', 'קסדייה', 'nachos', 'quesadilla'],
  chicken: ['כנפיים', 'פרגית', 'פרגיות', 'wings'], fish: ['סלמון', 'טונה', 'salmon'], meat: ['אסאדו', 'אנטריקוט', 'פילה', 'asado'],
  tripolitan: ['חריימה', 'מפרום'], moroccan: ['קוסקוס', 'טאגין', 'couscous'], greek: ['סובלקי', 'גירוס', 'souvlaki', 'gyros'],
  dessert: ['סופגניה', 'סופגניות', 'דונאטס', 'דונאט', 'טירמיסו', 'פנקייק', 'פנקייקים', 'עוגיות', 'עוגת', 'מלבי', 'pancakes', 'donuts', 'cookies'],
  bakery: ['קרואסון', 'קרואסונים', 'בגט', 'חלה', 'חלות', 'croissant'], ice_cream: ['יוגורט', 'סורבה', 'yogurt'],
  bar: ['קוקטייל', 'קוקטיילים', 'יינות', 'cocktails'],
};
const DISH_FOOD = new Map<string, string>();
for (const [food, words] of Object.entries(DISHES)) for (const w of words) DISH_FOOD.set(normalize(w), food);

const FOODS = new Map<string, string>();
for (const [food, words] of Object.entries(FOOD_WORDS)) for (const w of words) FOODS.set(normalize(w), food);

/** The kind of food a word (or a few) names. "והודית" and "הפרסית" count too. */
function foodOf(words: string[]): string | null {
  const w = normalize(words.join(' '));
  // "הלובי" is a lobby, not Libyan food
  if (w === 'הלובי') return null;
  return FOODS.get(w) ?? (/^[הול]/.test(w) ? FOODS.get(w.slice(1)) : undefined) ?? null;
}

const NEED_WORDS: [RegExp, string, number?][] = [
  [/(?:גלוטן פרי|[הו]?(?:ללא|בלי|נטול|נטולת|נטולי)[ -]גלוטן|ו?ל?צליאק(?:ים|ית)?|gluten[ -]free|celiac|coeliac)/i, 'gluten_free'],
  [/(?:[הו]?(?:כשר|כשרה|כשרים|כשרות) )?(?:בד["״']{0,2}[צץ]|badatz)/i, 'kosher', 3],
  [/(?:[הו]?(?:כשר|כשרה|כשרים|כשרות) )?(?:ל?מהדרין|גלאט|mehadrin|glatt)(?: (?:כשר|כשרה|kosher))?/i, 'kosher', 2],
  [/(?:[הוש]?(?:כשר|כשרה|כשרים|כשרות)|kosher)/i, 'kosher', 0],
  [/(?:[הוש]?(?:טבעוני|טבעונית|טבעוניים|טבעונים|טבעוניות)|vegan)/i, 'vegan'],
  [/(?:[הוש]?(?:צמחוני|צמחונית|צמחוניים|צמחונים|צמחוניות)|vegetarian|veggie)/i, 'vegetarian'],
];
const asWord = (r: RegExp) => new RegExp(`(^|\\s)${r.source}(?=\\s|$)`, 'i');
/** "לא כשר" is not a request for kosher food. */
const NOT_KOSHER = /(^|\s)(?:לא כשר(?:ה|ים|ות)?|(?:non|not)[ -]kosher)(?=\s|$)/i;
const OPEN = /(^|\s)(?:ש?פתוח(?:ה|ים|ות)?(?: עכשיו| כרגע| היום)?|open(?: now)?)(?=\s|$)(?!\s+ב)/i;

/** Words that say nothing about which place is meant. */
const FILLER = new Set(('בא לי לנו באלי רוצה רוצים מחפש מחפשת מחפשים אני אנחנו איפה יש מקום מקומות מסעדה מסעדת מסעדות לאכול אוכל מטבח משהו ' +
  'הכי טוב טובה טובים טובות מומלץ מומלצת מומלצות טעים טעימה טעימים קרוב קרובה קרובים קרובות ליד לידי אליי אלי בסביבה באזור כאן פה עם של ' +
  'או אפשר מה תביא תביאי תראה תראי תן תני תמצא תמצאי רעב רעבה רעבים המלצה המלצות מומלצים כל בבקשה ' +
  'i want or show me find looking for a the best good restaurant restaurants place places somewhere to eat food near me nearby in').split(' ').map(normalize));
/** Alone, these mean "show me everything". */
const EVERYTHING = new Set(['מסעדה', 'מסעדות', 'אוכל', 'לאכול', 'רעב', 'רעבה', 'המלצות', 'restaurant', 'restaurants', 'food'].map(normalize));

/** The kinds of food in these words, or null when some word is not about food. */
function onlyFood(words: string[]): string[] | null {
  // "קפה קפה" is the name of a chain
  if (words.some((w, i) => i > 0 && w === words[i - 1])) return null;
  const foods: string[] = [];
  for (let i = 0; i < words.length;) {
    let step = 0;
    for (let k = Math.min(2, words.length - i); k >= 1; k--) {
      const f = foodOf(words.slice(i, i + k));
      if (f) { if (!foods.includes(f)) foods.push(f); step = k; break; }
    }
    if (!step && FILLER.has(normalize(words[i]))) step = 1;
    if (!step) return null;
    i += step;
  }
  // "סושי בר", "בר בורגר": the food, not every bar
  return foods.length > 1 ? foods.filter((f) => f !== 'bar') : foods;
}

/** How sure a name is a town: 0 not one, 1 a village, 2 a town, a city or a known area. */
export type IsTown = (name: string) => number;

/** "פיצה בדיזנגוף 50 תל אביב", "סושי בדיזנגוף תל אביב": food, and then a street. */
function findAddress(words: string[], heard: boolean, isTown: IsTown) {
  // as many words as are about food ("בית" alone is not, "בית קפה" is)
  let i = words.length;
  while (i > 0 && !onlyFood(words.slice(0, i))) i--;
  const tail = words.slice(i);
  if (tail.length < 2 || (!heard && !onlyFood(words.slice(0, i))?.length)) return null;
  const near = /^ב[א-ת]/.test(tail[0]);
  const rest = near ? [tail[0].slice(1), ...tail.slice(1)] : tail;
  const text = rest.join(' ');
  if (isTown(tail.join(' ')) || isTown(text)) return null;
  const number = rest.findIndex((w) => /^\d{1,4}[א-ת]?$/.test(w));
  let town = false;
  for (let k = 1; k < rest.length && k <= 3; k++) {
    const end = rest.slice(-k);
    if (isTown(end.join(' '))) town = true;
    else if (/^ב./.test(end[0]) && isTown(end.join(' ').slice(1))) { town = true; rest[rest.length - k] = end[0].slice(1); }
    if (town) break;
  }
  if (!(number > 0 && (near || town || number === rest.length - 1)) && !(near && town)) return null;
  return { city: rest.join(' '), left: words.slice(0, i), sure: false };
}

/** Where the town is in the words. `sure` is false when no list of towns knows it. */
function findTown(words: string[], alone: boolean, isTown: IsTown) {
  const cut = (i: number, k: number) => [...words.slice(0, i), ...words.slice(i + k)];
  for (let k = Math.min(6, words.length); k >= 1; k--) {
    for (let i = words.length - k; i >= 0; i--) {
      const part = words.slice(i, i + k);
      const before = cut(i, k);
      if (alone && !before.length) continue;
      if (foodOf(part)) continue;
      const text = part.join(' ');
      if (/^in$/i.test(part[0]) && k > 1 && isTown(part.slice(1).join(' '))) return { city: part.slice(1).join(' '), left: before, sure: true };
      if (/^ב./.test(text) && isTown(text.slice(1))) return { city: text.slice(1), left: before, sure: true };
      // without "ב" it must be at the edge, next to words that are surely food: "סושי חולון"
      if ((i === 0 || i + k === words.length) && (isTown(text) > 1 || (isTown(text) && onlyFood(before)))) return { city: text, left: before, sure: true };
    }
  }
  // "סושי ברמת אביב": maybe a neighborhood
  for (let i = 1; i < words.length; i++) {
    const hebrew = /^ב[א-ת"'׳״-]{2,}$/.test(words[i]) && !FILLER.has(normalize(words[i]));
    const english = /^in$/i.test(words[i]) && i + 1 < words.length;
    if (!(hebrew || english) || foodOf([words[i]]) || foodOf(words.slice(i - 1, i + 1))) continue;
    if (!onlyFood(words.slice(0, i))?.length) continue;
    const city = english ? words.slice(i + 1).join(' ') : words.slice(i).join(' ').slice(1);
    return { city, left: words.slice(0, i), sure: false };
  }
  return null;
}

export function parseSearch(text: string, isTown: IsTown = () => 0): SmartSearch {
  const typed = expandShort(text.trim()).replace(/\s+/g, ' ');
  const out: SmartSearch = { needs: [], kosherMin: null, openNow: false, foods: [], orFoods: [], city: null, cityKnown: false, rest: typed, whole: typed };
  if (!typed || isTown(typed) || (/^ב./.test(typed) && isTown(typed.slice(1)))) return out;

  let s = typed.replace(/[!?,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(NOT_KOSHER, ' ');
  for (const [pattern, need, min] of NEED_WORDS) {
    const r = asWord(pattern);
    if (!r.test(s)) continue;
    s = s.replace(r, ' ').replace(/\s+/g, ' ');
    if (!out.needs.includes(need)) out.needs.push(need);
    if (min !== undefined && out.kosherMin === null) out.kosherMin = min;
  }
  if (OPEN.test(s)) {
    out.openNow = true;
    s = s.replace(OPEN, ' ');
  }
  let words = s.split(/\s+/).filter(Boolean);
  const long = typed.split(' ').length >= 3;
  const heard = out.needs.length > 0 || out.openNow;
  const withoutFiller = (list: string[]) => (long || heard ? list.filter((w) => !FILLER.has(normalize(w))) : list);
  out.whole = withoutFiller(words).join(' ');

  // "הרצל 5 חולון" is an address: the map service answers it
  const address = !heard && /[א-תa-z]\s*\d/i.test(typed) && !onlyFood(words.slice(0, 1))?.length;
  const town = address || onlyFood(words) ? null : findAddress(words, heard, isTown) ?? findTown(words, !heard, isTown);
  if (town) {
    out.city = town.city;
    out.cityKnown = town.sure;
    words = town.left;
  }
  const foods = onlyFood(words);
  if (foods?.length) {
    out.foods = foods;
    out.rest = '';
  } else if (foods && (heard || town || words.some((w) => EVERYTHING.has(normalize(w))))) {
    out.rest = '';
  } else {
    out.rest = withoutFiller(words).join(' ');
  }
  if (out.city) {
    let n = words.length;
    while (n > 0 && !onlyFood(words.slice(0, n))) n--;
    out.orFoods = onlyFood(words.slice(0, n)) ?? [];
  }
  if (!out.city) out.whole = out.rest;
  if (!out.foods.length && !out.orFoods.length && out.rest) {
    const left = out.rest.split(' ').filter((w) => !FILLER.has(normalize(w)));
    const dish = DISH_FOOD.get(normalize(left.join(' '))) ?? DISH_FOOD.get(normalize(left[0] ?? ''));
    if (dish && left.length <= 3) out.orFoods = [dish];
  }
  return out;
}

/** Is this the place that was typed? Quotes, hyphens and final letters don't matter: "קבב ג'ון" fits "קבב ג׳ון". */
export function nameFits(name: string, text: string): boolean {
  const q = normalize(text);
  if (!q) return true;
  const n = normalize(/["״'׳-]/.test(name) ? expandShort(name) : name);
  // a short text only from the start of a word: "יין" is not "בניין"
  if (q.length <= 3 ? new RegExp(`(?:^|\\s)[הוב]?${q.replace(/[^\p{L}\p{N} ]/gu, '.')}`, 'u').test(n) : n.includes(q)) return true;
  const words = q.split(' ');
  // "קפה קפה" needs the word twice
  if (words.length < 2 || new Set(words).size < words.length) return false;
  const parts = n.split(' ');
  return words.every((w) => parts.some((p) => p.startsWith(w) || (p.length > 3 && /^[הו]/.test(p) && p.slice(1) === w)));
}

/** Like nameFits, allowing a typo in the longer words: "מקדולנדס" is "מקדונלד'ס". Used only when nothing fits exactly. */
export function nameAlmostFits(name: string, text: string): boolean {
  const words = normalize(text).split(' ');
  if (!words.some((w) => w.length >= 5)) return false;
  const parts = normalize(name).split(' ');
  return words.every((w) => parts.some((p) => {
    if (p === w) return true;
    if (w.length < 5 || p[0] !== w[0]) return false;
    const allowed = w.length >= 7 ? 2 : 1;
    return Math.abs(p.length - w.length) <= allowed && editDistance(w, p) <= allowed;
  }));
}

export function namesOf(points: MapPoint[]): Map<string, MapPoint[]> {
  const out = new Map<string, MapPoint[]>();
  for (const p of points) {
    const n = normalize(p.name);
    const list = out.get(n);
    if (list) list.push(p); else out.set(n, [p]);
  }
  return out;
}

/** When the text is exactly the name of a place that this reading would leave out, it is a search for that name. */
export function understood(text: string, s: SmartSearch, byName: Map<string, MapPoint[]>): SmartSearch {
  if (!s.needs.length && !s.city && !s.foods.length) return s;
  const own = byName.get(normalize(text));
  if (!own) return s;
  const name = s.city && !s.cityKnown ? s.whole : s.rest;
  const foods = !s.city || s.cityKnown ? s.foods : [];
  const kept = own.some((p) => (!foods.length || matchesAnyCuisine(p, foods)) && (!name || nameFits(p.name, name))
    && s.needs.every((n) => p.seals?.some((x) => x.need === n)));
  return kept ? s : { needs: [], kosherMin: null, openNow: false, foods: [], orFoods: s.foods, city: null, cityKnown: false, rest: text.trim(), whole: text.trim() };
}
