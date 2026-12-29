// Well-known areas that are not in the list of towns. Kept here so they are found at once,
// also when the map service is down.

import type { LatLng } from './geo';
import { normalize } from './townSearch.ts';

/** [names, lat, lng, zoom] */
const AREAS: [string[], number, number, number][] = [
  [['רמת אביב', 'ramat aviv'], 32.113, 34.797, 14],
  [['נווה צדק', 'נוה צדק', 'neve tzedek'], 32.0605, 34.7655, 15],
  [['פלורנטין', 'florentin'], 32.0565, 34.77, 15],
  [['שוק הכרמל', 'carmel market'], 32.0686, 34.7687, 16],
  [['נמל תל אביב', 'tel aviv port'], 32.0975, 34.7735, 15],
  [['שרונה', 'מתחם שרונה', 'שרונה מרקט', 'sarona'], 32.0718, 34.787, 16],
  [['קניון עזריאלי', 'עזריאלי תל אביב', 'azrieli'], 32.0745, 34.792, 16],
  [['דיזנגוף סנטר', 'dizengoff center'], 32.0755, 34.775, 16],
  [['יפו העתיקה', 'old jaffa'], 32.054, 34.7522, 15],
  [['הרצליה פיתוח', 'herzliya pituach'], 32.1625, 34.81, 14],
  [['שוק מחנה יהודה', 'מחנה יהודה', 'mahane yehuda'], 31.7853, 35.212, 16],
  // parts of the country
  [['צפון', 'הצפון', 'גליל'], 32.8, 35.3, 10],
  [['דרום', 'הדרום', 'נגב'], 31.25, 34.79, 10],
  [['מרכז', 'המרכז', 'גוש דן'], 32.07, 34.8, 11],
  [['שרון', 'השרון', 'אזור השרון'], 32.18, 34.89, 11],
];

const byName = new Map<string, { name: string; point: LatLng; zoom: number }>();
for (const [names, lat, lng, zoom] of AREAS) for (const n of names) byName.set(normalize(n), { name: names[0], point: { lat, lng }, zoom });

export const knownArea = (text: string) => byName.get(normalize(text)) ?? null;
