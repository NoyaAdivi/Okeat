// Okeat: checks the spot of every town in src/lib/localities.ts that is not checked yet, against OpenStreetMap
// (Photon), and saves what it finds. Run it once from tools/CHECK-LOCALITIES.bat; it takes about 20 minutes
// (one question a second, as the free service asks) and can be stopped and run again: checked towns are skipped.
//   node scripts/check-localities.mjs           checks and saves
//   node scripts/check-localities.mjs --dry     checks and only prints what it would change

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = process.env.LOCALITIES_FILE ?? fileURLToPath(new URL('../src/lib/localities.ts', import.meta.url));
const BBOX = '34.2,29.4,35.95,33.4';
const KINDS = ['city', 'town', 'village', 'hamlet'];
/** Within this many km of the list's spot, the list was right. */
const SAME_KM = 3;

const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
export const norm = (s) => String(s ?? '').toLowerCase().replace(/[\u0591-\u05C7]/g, '').replace(/[ךםןףץ]/g, (c) => FINALS[c])
  .replace(/["'`׳״’.]/g, '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/[-–—_/,]/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (s) => norm(s).replace(/[וי]/g, '').replace(/ /g, '');
export const km = (a, b) => Math.hypot((a.lng - b.lng) * 111.32 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 110.54);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The rows of the file, each with the line it sits on. */
export function readRows(text) {
  const lines = text.split('\n');
  const rows = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t.startsWith('["')) return;
    rows.push({ line: i, row: JSON.parse(t.replace(/,$/, '')), comma: t.endsWith(',') });
  });
  return { lines, rows };
}

/** What to do with one town, from Photon's answer: null to leave it as it is. */
export function decide(row, features) {
  const [he, , lat, lng] = row;
  const listed = lat != null && lng != null ? { lat, lng } : null;
  const same = (features ?? [])
    .filter((f) => KINDS.includes(f.properties?.osm_value) && f.properties?.name && plain(f.properties.name) === plain(he))
    .map((f) => ({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
  if (!same.length) return { status: 'missing' };
  if (listed) {
    same.sort((a, b) => km(a, listed) - km(b, listed));
    if (km(same[0], listed) <= SAME_KM) return { status: 'ok', point: same[0] };
    // far from the list's spot: trust the map only when it knows one town by this name
    if (same.length === 1) return { status: 'moved', point: same[0], km: Math.round(km(same[0], listed)) };
    return { status: 'unsure' };
  }
  return same.length === 1 ? { status: 'found', point: same[0] } : { status: 'unsure' };
}

async function ask(name, fetchImpl, retryMs) {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(name)}&limit=10&bbox=${BBOX}&osm_tag=place`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': 'okeat-localities-check (okeat.site@gmail.com)' } });
      if (res.ok) return (await res.json()).features ?? [];
      if (res.status === 429) await sleep(retryMs * 3);
    } catch { /* try again */ }
    await sleep(retryMs * (attempt + 1));
  }
  return null;
}

const round = (x) => Math.round(x * 1e5) / 1e5;

export async function run({ fetchImpl = fetch, dry = false, delay = 1100, retryMs = 1500, log = console.log } = {}) {
  const text = readFileSync(FILE, 'utf8');
  const { lines, rows } = readRows(text);
  const todo = rows.filter((r) => !r.row[4]);
  log(`\n  ${rows.length} ישובים ברשימה, ${todo.length} עוד לא נבדקו.\n`);
  const counts = { ok: 0, moved: 0, found: 0, missing: 0, unsure: 0, error: 0 };
  const save = () => { if (!dry) writeFileSync(FILE, lines.join('\n')); };
  let n = 0;
  for (const item of todo) {
    n++;
    const features = await ask(item.row[0], fetchImpl, retryMs);
    if (!features) { counts.error++; log(`  ⚠️  ${item.row[0]}: השירות לא ענה, נדלג`); continue; }
    const d = decide(item.row, features);
    counts[d.status]++;
    if (d.point) {
      const next = [item.row[0], item.row[1], round(d.point.lat), round(d.point.lng), 1, item.row[5]];
      const indent = lines[item.line].match(/^\s*/)[0];
      lines[item.line] = indent + JSON.stringify(next) + (item.comma ? ',' : '');
      if (d.status === 'moved') log(`  📍 ${item.row[0]}: המיקום תוקן (היה רחוק ${d.km} ק״מ)`);
      if (d.status === 'found') log(`  ✨ ${item.row[0]}: נמצא מיקום`);
    }
    if (n % 25 === 0) { save(); log(`  ...${n}/${todo.length}`); }
    if (delay) await sleep(delay);
  }
  save();
  log(`\n  סיום! אושרו ${counts.ok}, תוקנו ${counts.moved}, נמצאו ${counts.found}.`);
  log(`  לא נמצאו במפה ${counts.missing}, לא ברור ${counts.unsure}, תקלות ${counts.error} (אלה נשארים כמו שהם, והאתר שואל עליהם את שירות המפות).`);
  if (dry) log('  (בדיקה בלבד, שום דבר לא נשמר)');
  return counts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run({ dry: process.argv.includes('--dry') }).catch((e) => { console.error('\n  משהו השתבש:', e.message); process.exit(1); });
}
