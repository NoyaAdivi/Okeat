import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foodsWithPlaces, matchesCuisine, placeFoods } from '../src/lib/cuisine.ts';

const named = (name: string) => ({ name });

test('a word that only looks like food does not match', () => {
  for (const [name, type] of [["צ'אפו בורגר", 'asian'], ['קפה יפו ', 'asian'], ['שבתאי', 'asian'], ['מבשרת ציון', 'meat'], ['פיצוחי בועז', 'pizza'], ['המסעדה היהודית', 'indian'], ['דגנית', 'fish'], ['Meital sweet boutique', 'italian']]) {
    assert.equal(matchesCuisine(named(name), type), false, name);
  }
});

test('real names still match', () => {
  for (const [name, type] of [['וואו סושי', 'asian'], ['פו בכיכר', 'asian'], ['Wok up', 'asian'], ['הבשר של דני', 'meat'], ['פיצה רומא', 'pizza'], ['דהבה אוכל הודי', 'indian'], ['דגי הים', 'fish'], ['Trattoria Roma', 'italian']]) {
    assert.equal(matchesCuisine(named(name), type), true, name);
  }
});

test('a place shows its food, the exact type before the broad one', () => {
  assert.deepEqual(placeFoods({ name: 'וואו סושי', cuisine: ['sushi', 'asian'] }), ['sushi']);
  assert.deepEqual(placeFoods({ name: 'פיצה רומא', place_type: 'pizza' }), ['pizza']);
  assert.deepEqual(placeFoods({ name: 'מקום', place_type: 'restaurant' }), []);
});

test('every kind of food has its own emoji, and falafel is not hummus', async () => {
  const { CUISINES, CUISINE_GROUPS } = await import('../src/lib/cuisine.ts');
  const emojis = Object.values(CUISINES).map((c) => c.emoji);
  assert.equal(new Set(emojis).size, emojis.length);
  assert.notEqual(CUISINES.falafel.emoji, CUISINES.hummus.emoji);
  const grouped = CUISINE_GROUPS.flatMap((g) => g.items);
  assert.deepEqual([...grouped].sort(), Object.keys(CUISINES).sort());
});

test('new kinds of food are found by name', () => {
  for (const [name, type] of [['שניצל של סבתא', 'schnitzel'], ['סביח עובד', 'sabich'], ['השיפודייה', 'skewers'], ['מסעדה כורדית', 'kurdish'], ["ג'חנון בר", 'yemeni'], ['Thai House', 'thai']]) {
    assert.equal(matchesCuisine(named(name), type), true, name);
  }
  assert.equal(matchesCuisine(named('Turkey Sandwich'), 'turkish'), false);
});

test('a hummus place is not a falafel or shawarma place by its type alone', () => {
  assert.equal(matchesCuisine({ name: 'חומוס אליהו', place_type: 'hummus' }, 'falafel'), false);
  assert.equal(matchesCuisine({ name: 'חומוס אליהו', place_type: 'hummus' }, 'shawarma'), false);
  assert.equal(matchesCuisine({ name: 'פלאפל ושווארמה', place_type: 'hummus' }, 'falafel'), true);
});

test('Caucasian food is not Asian food', () => {
  const p = { name: 'פנינת הקווקז', cuisine: ['asian'] };
  assert.equal(matchesCuisine(p, 'asian'), false);
  assert.equal(matchesCuisine(p, 'caucasian'), true);
  assert.deepEqual(placeFoods(p), ['caucasian']);
  assert.equal(matchesCuisine({ name: 'וואו סושי', cuisine: ['asian'] }, 'asian'), true);
});

test('Lebanese and Druze places are found by name', () => {
  assert.deepEqual(placeFoods({ name: 'הלבנונית', cuisine: ['middle_eastern'] }), ['lebanese']);
  assert.deepEqual(placeFoods(named('פיתה דרוזית')), ['druze']);
  assert.equal(matchesCuisine(named('מסעדת אוזבקיסטן'), 'bukharan'), true);
});

test('a kind of food needs two places to be offered', () => {
  const found = foodsWithPlaces([named('פיצה א'), named('פיצה ב'), named('מסעדה כורדית')]);
  assert.equal(found.has('pizza'), true);
  assert.equal(found.has('kurdish'), false);
});

test('names that only sound like a kitchen', () => {
  assert.equal(matchesCuisine({ name: 'מאפיית אריאל-כורדני', cuisine: ['bakery', 'kurdish'] }, 'kurdish'), false);
  assert.equal(matchesCuisine({ name: 'מסעדה כורדית', cuisine: ['kurdish'] }, 'kurdish'), true);
  assert.equal(matchesCuisine(named('הלובי'), 'tripolitan'), false);
  assert.equal(matchesCuisine(named('מסעדה לובית'), 'tripolitan'), true);
});

test('spellings and vowel points', () => {
  for (const [name, type] of [['סנדביץ שמוליק', 'sandwich'], ["סנדוויצ'ים", 'sandwich'], ['הטוניסאי של אלי', 'tunisian'], ['פלאפל התורכי', 'turkish'], ['מסעדה עירקית', 'iraqi'], ['תאי-ווק חולון', 'thai'], ['פִּיצָה קָדוֹשׁ', 'pizza'], ['Tsunami B.B.Q', 'meat'], ['מאנקי בר', 'bar']]) {
    assert.equal(matchesCuisine(named(name), type), true, name);
  }
  for (const name of ['סושי בר', 'בר כוכבא', 'טורטיה בר']) assert.equal(matchesCuisine(named(name), 'bar'), false, name);
});

test('"ופלאפל" is not a waffle', () => {
  assert.equal(matchesCuisine(named('שווארמה ופלאפל האחים'), 'waffle'), false);
  assert.equal(matchesCuisine(named('בית ופל בלגי'), 'waffle'), true);
});
