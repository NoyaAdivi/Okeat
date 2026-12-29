import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCALITIES } from '../src/lib/localities.ts';
import { bestTown, closeName, editDistance, exactTown, expandShort, fixFinalLetters, fixTownInAddress, matchTowns, setTownList, stripSettlementWord, type Row } from '../src/lib/townSearch.ts';

setTownList(LOCALITIES as Row[]);

test('words like "מושב" before a town name are not part of it', () => {
  assert.equal(stripSettlementWord('מושב גיאה'), 'גיאה');
  assert.equal(stripSettlementWord('בקיבוץ יטבתה'), 'יטבתה');
  assert.equal(stripSettlementWord('עיר אובות'), 'עיר אובות');
  assert.equal(stripSettlementWord('כפר סבא'), 'כפר סבא');
});

test('a moshav is found by its name, with or without "מושב"', async () => {
  assert.equal((await bestTown('מושב גיאה'))?.he, 'גיאה');
  assert.equal((await bestTown('גיאה'))?.kind, 'exact');
  assert.equal((await bestTown('קיבוץ יטבתה'))?.he, 'יטבתה');
});

test('typos still find the town', async () => {
  assert.equal((await bestTown('גאיה'))?.he, 'גיאה');
  assert.equal((await bestTown('תל אבב'))?.he, 'תל אביב - יפו');
  assert.equal((await bestTown('ירושליים'))?.he, 'ירושלים');
  assert.equal((await bestTown('קריית שמונה'))?.he, 'קרית שמונה');
  assert.equal((await bestTown('פתח תקוה'))?.he, 'פתח תקווה');
  assert.equal((await bestTown('הרצלייה'))?.he, 'הרצליה');
  assert.equal((await bestTown('ge\'a'))?.he, 'גיאה');
});

test('the start of a name is suggested while typing', async () => {
  const list = await matchTowns('קרית ש');
  assert.ok(list.some((t) => t.he === 'קרית שמונה'));
});

test('food and restaurant words never move the map to a town', async () => {
  for (const word of ['פיצה', 'בורגר', 'סושי', 'שווארמה', 'חומוס', 'פלאפל', 'גלידה', 'קפה', 'פסטה', 'סלט', 'שניצל', 'מאפייה', 'בייגל', 'טאקו', 'ראמן', 'נודלס', 'קינוחים', 'שקשוקה', 'ג׳חנון', 'מלוואח', 'קבב', 'סטייק', 'דגים', 'אסייתי', 'איטלקי', 'מקסיקני', 'יפני', 'תאילנדי', 'הודי', 'בראנץ׳', 'ארוחת בוקר', 'גריל', 'בשרים', 'חלבי', 'בשרי', 'טבעוני', 'מאפים', 'עוגות', 'קונדיטוריה', 'פיצריה', 'המבורגר', 'מקדונלדס', 'ארומה', 'קפה גרג', 'לנדוור', 'רולדין', 'דומינוס', 'שיפודים', 'מזרחי', 'אתיופי', 'בורקס', 'חומוסיה', 'פלאפליה', 'גלידריה', 'קרפ', 'וופל', 'סביח', 'טוסט', 'כריך', 'מרק']) {
    assert.ok(!(await matchTowns(word)).some((t) => t.kind === 'exact'), word);
  }
});

test('a town named like an everyday word is only offered', async () => {
  const list = await matchTowns('מסעדה');
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'prefix');
});

test('a misspelled town in an address is corrected', async () => {
  assert.equal(await fixTownInAddress('דיזנגוף 50 תל אבב', 'he'), 'דיזנגוף 50 תל אביב');
  assert.equal(await fixTownInAddress('הזית 4, מושב גיאה', 'he'), 'הזית 4, גיאה');
  assert.equal(await fixTownInAddress('הרצל 10 חולון', 'he'), 'הרצל 10 חולון');
});

test('two swapped letters are one mistake', () => {
  assert.equal(editDistance('גאיה', 'גיאה'), 1);
  assert.equal(editDistance('חולון', 'חולון'), 0);
});

test('final letters are put where they belong', () => {
  assert.equal(fixFinalLetters('דיזנגופ 50 תל אביב'), 'דיזנגוף 50 תל אביב');
  assert.equal(fixFinalLetters('ךפר סבא'), 'כפר סבא');
  assert.equal(fixFinalLetters('הרצל 5'), 'הרצל 5');
});

test('a street or area name with a typo still fits', () => {
  assert.equal(closeName('דיזינגוף', 'דיזנגוף 50'), true);
  assert.equal(closeName('רחוב הרצל', 'הרצל 5'), true);
  assert.equal(closeName('רמת אביב', 'רמת אביב ג'), true);
  assert.equal(closeName('נווה צדק', 'נוה צדק'), true);
  assert.equal(closeName('ביאליק', 'הרצל'), false);
  assert.equal(closeName('הרצל', 'הרצוג 5'), false);
  assert.equal(closeName('פיצה', 'פיצריה'), false);
});

test('text typed with the keyboard in the wrong language is read as meant', async () => {
  const { switchKeyboard } = await import('../src/lib/townSearch.ts');
  assert.equal(switchKeyboard('jukui'), 'חולון');
  assert.equal(switchKeyboard('vnktfv jukui'), 'המלאכה חולון');
  assert.equal(switchKeyboard('ctr acg'), 'באר שבע');
  assert.equal(switchKeyboard('שרםצש'), 'aroma');
  // real words in either language are left alone
  assert.equal(switchKeyboard('pizza'), null);
  assert.equal(switchKeyboard('is'), null);
  assert.equal(switchKeyboard('חולון'), null);
  assert.equal(switchKeyboard('פיצה'), null);
});

test('a street and a town without a house number are told apart', async () => {
  const { splitStreetTown } = await import('../src/lib/townSearch.ts');
  assert.deepEqual(Object.values((await splitStreetTown('המלאכה חולון'))!).slice(0, 2), ['המלאכה', 'חולון']);
  assert.deepEqual(Object.values((await splitStreetTown('רחוב הרצל, ראשון לציון'))!).slice(0, 2), ['רחוב הרצל', 'ראשון לציון']);
  assert.deepEqual(Object.values((await splitStreetTown('דיזנגוף תל אבב'))!).slice(0, 2), ['דיזנגוף', 'תל אביב']);
  assert.equal(await splitStreetTown('חולון'), null);
  assert.equal(await splitStreetTown('הרצל 5 חולון'), null);
});

test('the cities people name most are known as cities, and short forms are read', async () => {
  for (const c of ['תל אביב', 'חולון', 'קריית אונו', 'ראשון לציון', 'מודיעין', 'באר שבע']) assert.equal(exactTown(c)?.size, 2, c);
  assert.equal((await matchTowns('ת"א'))[0]?.he, 'תל אביב - יפו');
  assert.equal((await matchTowns('בתל אביב'))[0]?.kind, 'exact');
  assert.equal(expandShort('הרצל 5 ראשל"צ'), 'הרצל 5 ראשון לציון');
});
