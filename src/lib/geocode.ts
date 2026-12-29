import type { LatLng } from './geo';
import { MAPBOX_TOKEN } from './mapboxToken';
import { knownArea } from './areas';
import { exactTown, bestTown, closeName, fixFinalLetters, fixTownInAddress, normalize, stripSettlementWord, type TownMatch } from './townSearch';

export interface GeoResult { name: string; detail: string; point: LatLng }

// Israel, as [west, south, east, north]
const IL_BBOX = '34.2,29.4,35.95,33.4';

/** things people don't mean when they type an address or a place name */
const NOISE = new Set(['bus_stop', 'platform', 'stop_position', 'station', 'motorway_link', 'trunk_link', 'service', 'track', 'path', 'footway', 'cycleway']);
/** Main roads: a real street people look for ("המלאכה" in Holon is one), so kept, after ordinary streets and addresses. */
const MAIN_ROAD = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'motorway']);

const meters = (a: LatLng, b: LatLng) => {
  const k = Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lng - b.lng) * 111320 * k, (a.lat - b.lat) * 110540);
};

/**
 * Photon is a free service and sometimes slow or down. Waiting on it froze the search,
 * so after a few seconds we give up on it and ask Mapbox instead.
 */
async function fetchSoon(url: string, signal: AbortSignal, ms = 2500): Promise<Response> {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  const t = setTimeout(stop, ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(t);
    signal.removeEventListener('abort', stop);
  }
}

/**
 * When Photon fails (down, slow, refusing), it is skipped for a minute and Mapbox answers at once,
 * instead of every search waiting on it again.
 */
let photonDownUntil = 0;
async function photonGet(url: string, signal: AbortSignal, ms = 1800): Promise<Response> {
  if (Date.now() < photonDownUntil) throw new Error('photon resting');
  try {
    const res = await fetchSoon(url, signal, ms);
    if (res.status >= 500 || res.status === 429) photonDownUntil = Date.now() + 60_000;
    return res;
  } catch (e) {
    if (!signal.aborted) photonDownUntil = Date.now() + 60_000;
    throw e;
  }
}

interface PhotonProps {
  name?: string; street?: string; housenumber?: string; city?: string; district?: string; locality?: string;
  county?: string; state?: string; type?: string; osm_key?: string; osm_value?: string;
}

/**
 * Photon (OpenStreetMap, made for search-as-you-type): much better than Mapbox for Israeli
 * street addresses in Hebrew, and it understands house numbers. Results are biased to `near`.
 */
async function photon(q: string, near: LatLng, lang: 'he' | 'en', signal: AbortSignal): Promise<GeoResult[]> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=12&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}&bbox=${IL_BBOX}&lang=${lang === 'en' ? 'en' : 'default'}`;
  const res = await photonGet(url, signal);
  if (!res.ok) throw new Error('photon ' + res.status);
  const json = (await res.json()) as { features?: { properties: PhotonProps; geometry: { coordinates: [number, number] } }[] };
  const wantsNumber = /\d/.test(q);
  return (json.features ?? [])
    .filter((f) => !NOISE.has(f.properties.osm_value ?? ''))
    .map((f) => {
      const p = f.properties;
      const street = p.street && p.housenumber ? `${p.street} ${p.housenumber}` : p.street;
      const name = p.name && p.type !== 'house' ? p.name : street || p.name || q;
      const city = p.city || p.locality || p.district || p.county || '';
      const detail = [p.name && p.type !== 'house' && street ? street : '', city].filter(Boolean).join(', ');
      return {
        result: { name, detail, point: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } },
        // an address with a number first when the person typed a number
        score: (wantsNumber && p.housenumber ? 0 : 1) + (MAIN_ROAD.has(p.osm_value ?? '') ? 0.5 : 0),
      };
    })
    .sort((a, b) => a.score - b.score)
    .map((x) => x.result);
}

/** Mapbox geocoding, used only when Photon is unreachable or finds nothing. */
async function mapbox(q: string, near: LatLng, lang: 'he' | 'en', signal: AbortSignal): Promise<GeoResult[]> {
  const url = `https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(q)}&country=il&language=${lang}&limit=6`
    + `&proximity=${near.lng.toFixed(4)},${near.lat.toFixed(4)}&types=address,street,neighborhood,locality,place&access_token=${MAPBOX_TOKEN}`;
  // never more than a few seconds, so a slow answer doesn't hold up the search
  const json = await (await fetchSoon(url, signal, 4000)).json();
  return (json.features ?? []).map((f: { properties: { name?: string; place_formatted?: string; full_address?: string }; geometry: { coordinates: [number, number] } }) => ({
    name: f.properties.name ?? q,
    detail: f.properties.place_formatted ?? f.properties.full_address ?? '',
    point: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] },
  }));
}

/** Addresses, streets, cities and named places in Israel, closest-to-you first among equals, no duplicates. */
/** The town at the end of an address, when it is surely one: "הרצל 5, חולון" → חולון. */
function townAtEnd(q: string): TownMatch | null {
  const words = q.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const tail = words.slice(-k).join(' ');
    const town = exactTown(tail) ?? (/^ב./.test(tail) ? exactTown(tail.slice(1)) : null);
    if (town) return town;
  }
  return null;
}

const STREET_WORD = /^(?:רחוב|רח['׳]?|street|st\.?)\s+/i;

export async function searchPlaces(typed: string, from: LatLng, pageLang: 'he' | 'en', signal: AbortSignal): Promise<GeoResult[]> {
  // results come in the language that was typed, whatever the page is in: they are compared with the text
  const lang = /[\u05D0-\u05EA]/.test(typed) ? 'he' : /[a-z]/i.test(typed) ? 'en' : pageLang;
  // "הזית 4 מושב גיאה" → "הזית 4 גיאה", and a misspelled town at the end is corrected
  let q = typed;
  try {
    q = await fixTownInAddress(fixFinalLetters(typed), lang);
    // just a town, misspelled: "גאיה" is searched as "גיאה"
    if (!/\d/.test(q)) {
      const town = await bestTown(q);
      if (town && town.kind === 'typo' && town.score >= 0.84) q = lang === 'en' ? town.en : town.he;
    }
  } catch { q = typed; }
  // with a town in the text, look around it and not around the person
  const town = townAtEnd(q);
  const near = town?.point ?? from;
  q = q.replace(STREET_WORD, '');
  let results: GeoResult[] = [];
  try { results = await photon(q, near, lang, signal); } catch (e) { if (signal.aborted) throw e; }
  // On Hebrew pages, a result without Hebrew letters is replaced by Mapbox's Hebrew one when there is one.
  const notHebrew = lang === 'he' && results.length > 0 && !/[\u0590-\u05FF]/.test(results[0].name);
  if (results.length === 0 || notHebrew) {
    try {
      const other = await mapbox(q, near, lang, signal);
      if (results.length === 0 || other.some((r) => /[\u0590-\u05FF]/.test(r.name))) results = other;
    } catch (e) { if (signal.aborted) throw e; }
  }
  // "street number city": a house number the map doesn't know (common in small towns).
  // Photon then offers the same number on other streets or in other cities ("אילת 21" in Tel Aviv).
  // Only results on the typed street, in the typed city, count; otherwise Mapbox is asked, and if no one
  // knows the number, the street itself is offered with the number, on the street's spot.
  const inTown = (r: GeoResult) => {
    const where = normalize(`${r.detail || r.name}`);
    return !town || [town.alias, town.he, town.en, ...town.he.split(' - ')].some((n) => where.includes(normalize(n)));
  };
  const parts = q.match(/^(.*?\D)\s*(\d+)\s*,?\s*(.*)$/);
  if (parts) {
    const streetPart = parts[1].replace(/[,\s]+$/, '').trim();
    const num = parts[2];
    const cityPart = parts[3].replace(/^[,\s]+/, '').replace(/^ב(?=.)/, (b) => (town && !exactTown(parts[3]) ? '' : b)).trim();
    const inCity = (r: GeoResult) => (town ? inTown(r) : !cityPart || (r.detail || r.name).includes(cityPart));
    // the street as typed; only when no result has it, a close name ("דיזינגוף" is "דיזנגוף")
    const strict = results.some((r) => r.name.includes(streetPart));
    const onStreet = (r: GeoResult) => r.name.includes(streetPart) || (!strict && closeName(streetPart, r.name));
    const hasNum = (r: GeoResult) => new RegExp(`(^|\\D)${num}(\\D|$)`).test(r.name);
    const exact = (r: GeoResult) => hasNum(r) && onStreet(r) && inCity(r);
    if (streetPart && !results.some(exact)) {
      let found: GeoResult[] = [];
      try { found = (await mapbox(q, near, lang, signal)).filter(exact); } catch (e) { if (signal.aborted) throw e; }
      if (!found.length) {
        try {
          const street = (await photon(`${streetPart} ${cityPart}`.trim(), near, lang, signal).catch((e) => { if (signal.aborted) throw e; return [] as GeoResult[]; }))
            .find((r) => !/\d/.test(r.name) && onStreet(r) && inCity(r))
            ?? (await mapbox(`${streetPart} ${cityPart}`.trim(), near, lang, signal)).find((r) => !/\d/.test(r.name) && onStreet(r) && inCity(r));
          if (street) {
            found = [{
              name: `${street.name} ${num}`,
              detail: [street.detail, lang === 'en' ? 'approximate spot on the street' : 'מיקום משוער ברחוב'].filter(Boolean).join(' · '),
              point: street.point,
            }];
          }
        } catch (e) { if (signal.aborted) throw e; }
      }
      // when a city was typed, results in other cities only confuse
      if (found.length || town) results = [...found, ...results.filter(inCity)];
    } else if (streetPart) {
      results = [...results.filter(exact), ...results.filter((r) => !exact(r) && inCity(r))];
    }
  }
  if (town && !parts) results = results.filter(inTown);
  // the street isn't on the map: the town that was typed, never the same street somewhere else
  if (town && !results.length && town.point) {
    results = [{ name: lang === 'en' ? town.en : town.he, detail: lang === 'en' ? 'the street was not found, showing the town' : 'הרחוב לא נמצא, מוצגת העיר', point: town.point }];
  }
  const unique: GeoResult[] = [];
  for (const r of results) {
    if (!unique.some((u) => meters(u.point, r.point) < 60)) unique.push(r);
    if (unique.length === 6) break;
  }
  return unique;
}

/** A city, town or village by name, to move the map there. */
export interface CityHit { name: string; point: LatLng; /** the text was this town's name, maybe with a typo */ matched?: boolean }

const PLACE_KINDS = ['city', 'town', 'village', 'hamlet'];

/** Photon's towns with this name, nearest to `near` first when given. */
async function photonTown(q: string, lang: 'he' | 'en', signal: AbortSignal, near?: LatLng | null): Promise<CityHit | null> {
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&bbox=${IL_BBOX}&lang=${lang === 'en' ? 'en' : 'default'}&osm_tag=place`;
  const res = await photonGet(url, signal, 1500);
  if (!res.ok) return null;
  const json = (await res.json()) as { features?: { properties: PhotonProps; geometry: { coordinates: [number, number] } }[] };
  const towns = (json.features ?? [])
    .filter((x) => PLACE_KINDS.includes(x.properties.osm_value ?? '') && x.properties.name)
    .map((f) => ({ name: f.properties.name!, point: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } }));
  // the town with exactly this name, not one that only contains it ("גיאה" and not "גיאה מזרח")
  const same = towns.filter((t) => normalize(t.name) === normalize(q));
  const pool = same.length ? same : towns;
  if (near) pool.sort((a, b) => meters(a.point, near) - meters(b.point, near));
  return pool[0] ?? null;
}

async function mapboxTown(q: string, lang: 'he' | 'en', signal: AbortSignal): Promise<CityHit | null> {
  if (!MAPBOX_TOKEN) return null;
  const url = `https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(q)}&country=il&language=${lang}&limit=1&types=place,locality&access_token=${MAPBOX_TOKEN}`;
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  const json = await res.json() as { features?: { properties: { name?: string }; geometry: { coordinates: [number, number] } }[] };
  const f = json.features?.[0];
  return f?.properties.name ? { name: f.properties.name, point: { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } } : null;
}

/**
 * The spot of a town from the official list. A checked spot is used as is; otherwise the map service is
 * asked for that exact name (the list's spot only says which of two same-named towns is meant).
 */
export async function townSpot(town: TownMatch, lang: 'he' | 'en', signal: AbortSignal): Promise<CityHit | null> {
  const name = lang === 'en' ? town.en : town.he;
  if (town.checked && town.point) return { name, point: town.point, matched: true };
  let hit: CityHit | null = null;
  try { hit = await photonTown(town.he, 'he', signal, town.point); } catch (e) { if (signal.aborted) throw e; }
  // a town with the same name far from where the list puts it is a different town
  if (hit && town.point && normalize(hit.name) !== normalize(town.he) && meters(hit.point, town.point) > 15000) hit = null;
  if (!hit) {
    try { hit = await mapboxTown(town.he, 'he', signal); } catch (e) { if (signal.aborted) throw e; }
    if (hit && town.point && meters(hit.point, town.point) > 15000) hit = null;
  }
  const point = hit?.point ?? town.point;
  return point ? { name, point, matched: true } : null;
}

export interface AreaHit { name: string; detail: string; point: LatLng; exact: boolean }

/**
 * Neighborhoods and areas ("רמת אביב", "נווה צדק"), which are not in the list of towns.
 * Only names close to what was typed count, so a dish or a restaurant name finds nothing.
 */
export async function findAreas(q: string, near: LatLng, lang: 'he' | 'en', signal: AbortSignal): Promise<AreaHit[]> {
  const text = fixFinalLetters(q.trim());
  if (text.length < 3) return [];
  const known = knownArea(text);
  if (known) return [{ name: lang === 'en' ? text : known.name, detail: '', point: known.point, exact: true }];
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=8&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}&bbox=${IL_BBOX}`
    + `&lang=${lang === 'en' ? 'en' : 'default'}&osm_tag=place:suburb&osm_tag=place:neighbourhood&osm_tag=place:quarter`;
  let json: { features?: { properties: PhotonProps; geometry: { coordinates: [number, number] } }[] };
  try {
    const res = await photonGet(url, signal, 2000);
    if (!res.ok) throw new Error('photon ' + res.status);
    json = await res.json();
  } catch (e) {
    if (signal.aborted) throw e;
    // Photon unreachable: Mapbox's neighborhoods instead
    if (!MAPBOX_TOKEN) return [];
    try {
      const res = await fetch(`https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(text)}&country=il&language=${lang}&limit=6`
        + `&proximity=${near.lng.toFixed(4)},${near.lat.toFixed(4)}&types=neighborhood,locality&access_token=${MAPBOX_TOKEN}`, { signal });
      const mb = await res.json() as { features?: { properties: { name?: string; place_formatted?: string }; geometry: { coordinates: [number, number] } }[] };
      json = { features: (mb.features ?? []).map((f) => ({ properties: { name: f.properties.name, city: (f.properties.place_formatted ?? '').split(',')[0] }, geometry: f.geometry })) };
    } catch (err) {
      if (signal.aborted) throw err;
      return [];
    }
  }
  const out: AreaHit[] = [];
  for (const f of json.features ?? []) {
    const p = f.properties;
    if (!p.name || !closeName(text, p.name)) continue;
    const point = { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
    if (out.some((o) => meters(o.point, point) < 300)) continue;
    out.push({ name: p.name, detail: p.city || p.locality || p.county || '', point, exact: normalize(p.name) === normalize(text) });
  }
  return out.sort((a, b) => Number(b.exact) - Number(a.exact)).slice(0, 4);
}

/**
 * A city, town or village by name, to move the map there. Typos and words like "מושב" are fine:
 * the official list of towns finds the name, then Photon, then Mapbox.
 */
export async function findCity(q: string, lang: 'he' | 'en', signal: AbortSignal): Promise<CityHit | null> {
  try {
    const town = await bestTown(q);
    if (town) {
      const spot = await townSpot(town, lang, signal);
      if (spot) return spot;
    }
  } catch (e) { if (signal.aborted) throw e; }
  const bare = stripSettlementWord(q);
  try {
    const hit = await photonTown(bare, lang, signal);
    if (hit) return hit;
  } catch (e) { if (signal.aborted) throw e; }
  return mapboxTown(bare, lang, signal);
}

/**
 * The best street address among the nearest results: one with a house number, then any street.
 * A street itself has its name in `name`, not in `street`.
 */
/** Photon "streets" that are not streets a person can find: steps, paths, bus stops... */
const NOT_STREET = new Set([...NOISE, 'steps', 'pedestrian_area', 'bridleway', 'corridor', 'elevator', 'crossing', 'traffic_signals', 'turning_circle', 'proposed', 'construction']);

function bestStreet(list: PhotonProps[]): { street: string | null; city: string | null } {
  // A shop or a bus stop nearby has its own name in `name`; only a real street feature gives its name as a street.
  // (Before this, a bus stop called "מרכז משטרה" or steps named in Russian were shown as the street.)
  const streetOf = (p: PhotonProps) => p.street
    ?? (p.type === 'street' && p.osm_key === 'highway' && !NOT_STREET.has(p.osm_value ?? '') ? p.name : undefined);
  const withNumber = list.find((p) => streetOf(p) && p.housenumber);
  const p = withNumber ?? list.find((x) => streetOf(x));
  const st = p ? streetOf(p) : undefined;
  const street = st && p?.housenumber ? `${st} ${p.housenumber}` : st ?? null;
  const city = list.map((x) => x.city).find(Boolean) ?? list.map((x) => x.locality || x.district).find(Boolean) ?? null;
  return { street, city };
}

/** The nearest results around a point, from Photon. */
async function photonNear(point: LatLng, lang: 'he' | 'en'): Promise<PhotonProps[]> {
  const res = await fetch(`https://photon.komoot.io/reverse?lat=${point.lat}&lon=${point.lng}&limit=10&radius=0.15&lang=${lang === 'en' ? 'en' : 'default'}`);
  if (!res.ok) return [];
  const json = (await res.json()) as { features?: { properties: PhotonProps }[] };
  return (json.features ?? []).map((f) => f.properties);
}

/** The street and city nearest to a point, for places saved without a full address. */
export async function addressAt(point: LatLng, lang: 'he' | 'en'): Promise<string | null> {
  const { street, city } = bestStreet(await photonNear(point, lang));
  return [street, city].filter(Boolean).join(', ') || null;
}

/** The nearest street and city from Mapbox, in Hebrew when it has a Hebrew name. */
async function mapboxAddressAt(point: LatLng, lang: 'he' | 'en'): Promise<{ address: string | null; city: string | null }> {
  if (!MAPBOX_TOKEN) return { address: null, city: null };
  const res = await fetch(`https://api.mapbox.com/search/geocode/v6/reverse?longitude=${point.lng}&latitude=${point.lat}&language=${lang}&types=address,street&limit=1&access_token=${MAPBOX_TOKEN}`);
  if (!res.ok) return { address: null, city: null };
  const json = await res.json() as { features?: { properties: { name?: string; context?: { place?: { name?: string }; locality?: { name?: string } } } }[] };
  const f = json.features?.[0]?.properties;
  const city = f?.context?.place?.name ?? f?.context?.locality?.name ?? null;
  return { address: [f?.name, city].filter(Boolean).join(', ') || null, city };
}

/**
 * The address and town of a point, in Hebrew. Streets that only have an Arabic name stay in Arabic,
 * because that is what is written on the sign.
 */
export async function hebrewAddressAt(point: LatLng): Promise<{ address: string | null; city: string | null }> {
  const heb = (s: string | null | undefined) => !!s && /[֐-׿]/.test(s);
  // a street in Hebrew or Arabic (what is on the sign); never one in Russian or English on a Hebrew page
  const readable = (s: string | null | undefined) => !!s && /[֐-׿؀-ۿ]/.test(s);
  let street: string | null = null;
  let city: string | null = null;
  try {
    ({ street, city } = bestStreet(await photonNear(point, 'he')));
  } catch { /* try Mapbox */ }
  const join = (st: string | null, c: string | null) => [st, c].filter(Boolean).join(', ') || null;
  if (heb(street) && heb(city)) return { address: join(street, city), city };
  try {
    const mb = await mapboxAddressAt(point, 'he');
    const town = heb(city) ? city : heb(mb.city) ? mb.city : city ?? mb.city;
    // Mapbox's Hebrew street wins over Photon's street in another language
    if (heb(mb.address) && !heb(street)) return { address: mb.address, city: town };
    return { address: join(readable(street) ? street : null, town), city: town };
  } catch {
    return { address: join(readable(street) ? street : null, city), city };
  }
}
