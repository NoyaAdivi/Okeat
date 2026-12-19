import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCALITIES } from '../src/lib/localities.ts';
import { bestTown, editDistance, fixTownInAddress, matchTowns, setTownList, stripSettlementWord, type Row } from '../src/lib/townSearch.ts';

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
