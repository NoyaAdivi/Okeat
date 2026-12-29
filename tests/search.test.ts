import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUISINES, matchesCuisine } from '../src/lib/cuisine.ts';
import { LOCALITIES } from '../src/lib/localities.ts';
import { knownArea } from '../src/lib/areas.ts';
import { nameAlmostFits, nameFits, namesOf, understood, parseSearch } from '../src/lib/smartSearch.ts';
import { exactTown, setTownList, type Row } from '../src/lib/townSearch.ts';

setTownList(LOCALITIES as Row[]);
const isTown = (n: string) => (knownArea(n) ? 2 : 1 + (exactTown(n)?.size ?? -1));
const read = (text: string) => {
  const s = parseSearch(text, isTown);
  return [s.needs.join(), s.foods.join(), s.city, s.rest];
};

const CASES: [string, string, string, string | null, string][] = [
  // text, needs, foods, city, name to look for
  ['מסעדה פרסית כשרה', 'kosher', 'persian', null, ''],
  ['מסעדה פרסית', '', 'persian', null, ''],
  ['אוכל פרסי', '', 'persian', null, ''],
  ['פרסיות', '', 'persian', null, ''],
  ['מסעדה פרסית כשרה בחולון', 'kosher', 'persian', 'חולון', ''],
  ['מסעדה לבנונית כשרה', 'kosher', 'lebanese', null, ''],
  ['אוכל דרוזי', '', 'druze', null, ''],
  ['מסעדה קווקזית', '', 'caucasian', null, ''],
  ['אוכל פולני כשר', 'kosher', 'ashkenazi', null, ''],
  ['מסעדה אוזבקית', '', 'bukharan', null, ''],
  ['מסעדה הודית כשרה', 'kosher', 'indian', null, ''],
  ['אוכל תימני כשר', 'kosher', 'yemeni', null, ''],
  ['מסעדה איטלקית כשרה בתל אביב', 'kosher', 'italian', 'תל אביב', ''],
  ['מסעדת בשר כשרה', 'kosher', 'meat', null, ''],
  ['מסעדה בשרית כשרה', 'kosher', 'meat', null, ''],
  ['בורגר טבעוני', 'vegan', 'burger', null, ''],
  ['בית קפה כשר', 'kosher', 'coffee_shop', null, ''],
  ['בורקס כשר', 'kosher', 'burekas', null, ''],
  ['בייגל טבעוני', 'vegan', 'bagel', null, ''],
  ["בראנץ' כשר", 'kosher', 'breakfast', null, ''],
  ['בר כשר', 'kosher', 'bar', null, ''],
  ['ארוחת בוקר כשרה', 'kosher', 'breakfast', null, ''],
  ['ארוחת בוקר בתל אביב', '', 'breakfast', 'תל אביב', ''],
  ['מסעדות כשרות', 'kosher', '', null, ''],
  ['מסעדות טבעוניות', 'vegan', '', null, ''],
  ['מסעדה כשרה', 'kosher', '', null, ''],
  ['מסעדות', '', '', null, ''],
  ['סושי בחולון', '', 'sushi', 'חולון', ''],
  ['סושי חולון', '', 'sushi', 'חולון', ''],
  ['פיצה באר שבע', '', 'pizza', 'באר שבע', ''],
  ['פיצה בבאר שבע', '', 'pizza', 'באר שבע', ''],
  ['פיצה בית שמש', '', 'pizza', 'בית שמש', ''],
  ['פיצה בתל אביב כשרה', 'kosher', 'pizza', 'תל אביב', ''],
  ['בתל אביב סושי', '', 'sushi', 'תל אביב', ''],
  ['פיצה כשרה וטבעונית', 'kosher,vegan', 'pizza', null, ''],
  ['פיצה לא כשרה', '', 'pizza', null, ''],
  ['פיצה, כשרה!', 'kosher', 'pizza', null, ''],
  ['פיצה ללא-גלוטן', 'gluten_free', 'pizza', null, ''],
  ['פיצה נטולת גלוטן', 'gluten_free', 'pizza', null, ''],
  ['פיצה לידי', '', 'pizza', null, ''],
  ['שווארמה קרוב אליי', '', 'shawarma', null, ''],
  ['פיצה הכי טובה', '', 'pizza', null, ''],
  ['משהו מתוק', '', 'dessert', null, ''],
  ['italian restaurant', '', 'italian', null, ''],
  ['kosher pizza in tel aviv', 'kosher', 'pizza', 'tel aviv', ''],
  ['vegan burger', 'vegan', 'burger', null, ''],
  ['בית קפה כשר בתל אביב', 'kosher', 'coffee_shop', 'תל אביב', ''],
  ['ארוחת בוקר כשרה בחיפה', 'kosher', 'breakfast', 'חיפה', ''],
  ['בית קפה ללא גלוטן ירושלים', 'gluten_free', 'coffee_shop', 'ירושלים', ''],
  ['פיצה או סושי', '', 'pizza,sushi', null, ''],
  ['איפה אפשר לאכול חומוס', '', 'hummus', null, ''],
  ['תביא לי פיצה', '', 'pizza', null, ''],
  ['מקום לארוחת בוקר', '', 'breakfast', null, ''],
  ['מקום לאכול', '', '', null, ''],
  ['מסעדה טובה', '', '', null, ''],
  ['סושי בר', '', 'sushi', null, ''],
  ['בשר גלאט', 'kosher', 'meat', null, ''],
  ['קפה קפה', '', '', null, 'קפה קפה'],
  ['קפה קפה חולון', '', '', 'חולון', 'קפה קפה'],
  ['אוכל רחוב', '', '', null, 'אוכל רחוב'],
  // names of places and towns stay as they are
  ['פיצה האט', '', '', null, 'פיצה האט'],
  ["קפה ג'ו", '', '', null, "קפה ג'ו"],
  ["קבב ג'ון", '', '', null, "קבב ג'ון"],
  ['מקום טוב', '', '', null, 'מקום טוב'],
  ['באר שבע', '', '', null, 'באר שבע'],
  ['בני ברק', '', '', null, 'בני ברק'],
  ['המלאכה חולון', '', '', 'חולון', 'המלאכה'],
  ['שניצל 20 טעמים', '', '', null, 'שניצל 20 טעמים'],
  ['פיצה האט כשרה', 'kosher', '', null, 'פיצה האט'],
  ['ארומה חולון', '', '', 'חולון', 'ארומה'],
  ['קפה לנדוור חולון', '', '', 'חולון', 'קפה לנדוור'],
  ['סושי ת"א', '', 'sushi', 'תל אביב', ''],
  ['סושי בת"א', '', 'sushi', 'תל אביב', ''],
  ['פיצה בראשון', '', 'pizza', 'ראשון', ''],
  ['סושי בהרצליה פיתוח', '', 'sushi', 'הרצליה פיתוח', ''],
  ['סושי ברמת אביב', '', 'sushi', 'רמת אביב', ''],
  ['פיצה בשרונה', '', 'pizza', 'שרונה', ''],
  ['מסעדה כשרה בצפון', 'kosher', '', 'צפון', ''],
  ['מסעדה כשרה בדיזנגוף 50', 'kosher', '', 'דיזנגוף 50', ''],
  ['פיצה בדיזנגוף תל אביב', '', 'pizza', 'דיזנגוף תל אביב', ''],
  ['פיצה ליד דיזנגוף 50 תל אביב', '', 'pizza', 'דיזנגוף 50 תל אביב', ''],
  ['מסעדה פרסית כשרה בתל אביב', 'kosher', 'persian', 'תל אביב', ''],
  // addresses are left for the map service
  ['דיזנגוף 50 תל אביב', '', '', null, 'דיזנגוף 50 תל אביב'],
  ['הרצל 5 בחולון', '', '', null, 'הרצל 5 בחולון'],
  ['בתל אביב', '', '', null, 'בתל אביב'],
  ['ארומה בחולון', '', '', 'חולון', 'ארומה'],
];
for (const [text, ...want] of CASES) test(`search: ${text}`, () => assert.deepEqual(read(text), want));

test('open now, and the kosher level', () => {
  const s = parseSearch('פיצה כשרה פתוחה עכשיו');
  assert.equal(s.openNow, true);
  assert.deepEqual(s.foods, ['pizza']);
  assert.equal(s.kosherMin, 0);
  assert.equal(parseSearch('בא לי מסעדה שפתוחה עכשיו').rest, '');
  assert.equal(parseSearch('סושי כשר למהדרין').kosherMin, 2);
  assert.equal(parseSearch('בשר בד"ץ').kosherMin, 3);
  assert.equal(parseSearch('פתוח בשבת').openNow, false);
});

test('a neighborhood is offered, not assumed', () => {
  const s = parseSearch('סושי ברמת פולג', isTown);
  assert.deepEqual([s.city, s.cityKnown, s.foods.join()], ['רמת פולג', false, 'sushi']);
});

test('every category is understood by its own name, in both languages', () => {
  for (const [key, c] of Object.entries(CUISINES)) {
    if (['vegan', 'vegetarian'].includes(key)) continue; // those are needs
    for (const label of [c.label, c.en]) {
      const first = label.split(/ & | ו(?=[א-ת]{3,}$)/)[0];
      assert.ok(parseSearch(first).foods.includes(key), `${key}: ${first}`);
    }
  }
});

test('names fit whatever the quotes, hyphens and word order', () => {
  assert.equal(nameFits('קבב ג׳ון', "קבב ג'ון"), true);
  assert.equal(nameFits('קבב ג׳ון', 'קבב גון'), true);
  assert.equal(nameFits("מקדונלד'ס", 'מקדונלדס'), true);
  assert.equal(nameFits('חומוס אליהו - בני ברק', 'אליהו בני ברק'), true);
  assert.equal(nameFits('פיצה רומא', 'פיצה האט'), false);
  assert.equal(matchesCuisine({ name: 'קבב ג׳ון', cuisine: ['meat', 'persian'] }, 'persian'), true);
});

test('a typo in a name still finds it, a different name does not', () => {
  assert.equal(nameAlmostFits("מקדונלד'ס חולון", 'מקדולנדס'), true);
  assert.equal(nameAlmostFits('פיצה דומינוס', 'דומינו'), true);
  assert.equal(nameAlmostFits('לנדוור קפה', 'קפה לנדור'), true);
  assert.equal(nameAlmostFits('ארומה', 'רומא'), false);
  assert.equal(nameAlmostFits('פיצה האט', 'פיצה רומא'), false);
});

test('a dish nobody has in the name leads to the kitchen that makes it', () => {
  assert.deepEqual(parseSearch('לזניה').orFoods, ['italian']);
  assert.deepEqual(parseSearch('מסעדה עם לזניה').orFoods, ['italian']);
  assert.equal(parseSearch('לזניה').rest, 'לזניה');
});

test('a short word fits only the start of a word', () => {
  assert.equal(nameFits('בניין הקפה', 'יין'), false);
  assert.equal(nameFits('בר היין', 'יין'), true);
  assert.equal(nameFits('BBB', 'bbb'), true);
  assert.equal(nameFits('קפה נחת', 'קפה קפה'), false);
  assert.equal(nameFits('קפה קפה חולון', 'קפה קפה'), true);
  assert.equal(nameFits('אבולעפיה ת"א', 'אבולעפיה תל אביב'), true);
});

test('the exact name of a place always finds it', () => {
  const p = { id: '1', name: 'Atza Sushi Mehadrin', place_type: 'sushi', lat: 0, lng: 0, cuisine: ['sushi'], seals: [], pending: false };
  const s = understood(p.name, parseSearch(p.name), namesOf([p]));
  assert.deepEqual([s.needs, s.foods, s.rest], [[], [], p.name]);
  // other searches keep their meaning
  assert.deepEqual(understood('סושי כשר', parseSearch('סושי כשר'), namesOf([p])).needs, ['kosher']);
});
