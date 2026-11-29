'use client';

import { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { needLabel, needLetter, type MapPoint } from '@/lib/types';
import type { Lang } from '@/lib/lang';
import type { LatLng } from '@/lib/geo';
import { MAPBOX_TOKEN } from '@/lib/mapboxToken';
import { isDarkNow, motionAllowed } from '@/lib/prefs';
import { NEED_CLASS, isMainNeed } from '@/lib/claims';
import { placeIcon } from '@/lib/emoji';

export type RouteLine = { type: 'LineString'; coordinates: [number, number][] };
/** Change `key` to make the map frame these points. */
/** zoom: how close to go. exact: put the point in the very middle of the map box (under the pick pin), ignoring the panels. */
export type FocusRequest = { key: number; points: LatLng[]; exact?: boolean; zoom?: number; straight?: boolean };

interface Props {
  initialCenter: LatLng;
  user: LatLng | null;
  /** every place to draw (clustered) */
  places: MapPoint[];
  selectedId: string | null;
  route: RouteLine | null;
  focus: FocusRequest | null;
  onSelect: (id: string) => void;
  /** Fired only after the person pans or zooms, not after programmatic moves. */
  onUserMove: (center: LatLng) => void;
  /** The map was turned or tilted away from straight. */
  onTurned?: (turned: boolean) => void;
  /** When true, a click on the map picks a location instead of doing nothing. */
  picking?: boolean;
  onPick?: (point: LatLng) => void;
  /** Filled with a function that answers the exact point under the pin, right now. */
  centerGetter?: { current: (() => LatLng) | null };
  /** Keep the camera on the person (turn-by-turn navigation). */
  follow?: boolean;
  /** Center of the map after any move (used to place a new spot under the center pin). */
  onCenter?: (center: LatLng) => void;
  /** The person started dragging the map by hand. */
  onUserDrag?: () => void;
  /** page language, for map labels and marker texts */
  lang?: Lang;
}

const STYLES = {
  light: 'mapbox://styles/mapbox/light-v11',
  dark: 'mapbox://styles/mapbox/dark-v11',
};
const RTL_PLUGIN = 'https://api.mapbox.com/mapbox-gl-js/plugins/mapbox-gl-rtl-text/v0.2.3/mapbox-gl-rtl-text.js';
const EMPTY = { type: 'FeatureCollection' as const, features: [] };

// The map only covers Israel: from Eilat to the Golan, with a little margin. [west, south], [east, north]
export const ISRAEL_BOUNDS: [[number, number], [number, number]] = [[34.05, 29.35], [36.05, 33.5]];

// Pastel map palette, matched to the logo. Applied over Mapbox's light/dark styles.
const MAP_COLORS = {
  light: { land: '#FFF7F3', water: '#C7E4F4', park: '#D6F2E1', building: '#F7E7EC', road: '#FFFFFF', label: '#6E5C7E' },
  dark: { land: '#1D1729', water: '#24324A', park: '#1F3329', building: '#2A2238', road: '#3A3150', label: '#B8A9CC' },
};

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
const reducedMotion = () => !motionAllowed();

function safe(fn: () => void) {
  try { fn(); } catch { /* layer may not have this property in every style version */ }
}

const HIDDEN_LAYERS = /(rail|transit|path|steps|pedestrian|ferry|aeroway|admin|boundary|shield|poi-label|construction|golf|ski|aerialway|gate|turning)/;

// Map labels in Hebrew only: the Hebrew name if the map has one, else the local name when it's
// written in Hebrew. Names in Arabic, English or anything else are left blank.
const HEB_LETTERS = 'אבגדהוזחטיכךלמםנןסעפףצץקרשת';
const HEBREW_ONLY: mapboxgl.ExpressionSpecification = [
  'case',
  ['has', 'name_he'], ['get', 'name_he'],
  ['==', ['get', 'name_script'], 'Hebrew'], ['get', 'name'],
  ['in', ['slice', ['to-string', ['get', 'name']], 0, 1], HEB_LETTERS], ['get', 'name'],
  '',
];
// English pages: the English name when the map has one, else the local name.
const ENGLISH_FIRST: mapboxgl.ExpressionSpecification = ['coalesce', ['get', 'name_en'], ['get', 'name']];

// Markers are plain DOM built outside React; they read the language from here (set on every render).
let markerLang: Lang = 'he';

/** Labels in the page language and the pastel palette. */
function styleMap(map: mapboxgl.Map, dark: boolean, lang: Lang = markerLang) {
  const c = dark ? MAP_COLORS.dark : MAP_COLORS.light;
  for (const layer of map.getStyle()?.layers ?? []) {
    const id: string = layer.id;
    // Clutter that doesn't help find food: rail and light-rail lines, paths and steps,
    // ferries, runways, boundaries, transit stops, road shields and other businesses' labels.
    if (HIDDEN_LAYERS.test(id)) {
      safe(() => map.setLayoutProperty(id, 'visibility', 'none'));
      continue;
    }
    if (layer.type === 'symbol' && /country-label/.test(id)) {
      safe(() => map.setFilter(id, ['==', ['get', 'iso_3166_1'], 'IL']));
    }
    if (layer.type === 'symbol') {
      const field = map.getLayoutProperty(id, 'text-field');
      if (field && JSON.stringify(field).includes('name')) {
        safe(() => map.setLayoutProperty(id, 'text-field', lang === 'en' ? ENGLISH_FIRST : HEBREW_ONLY));
      }
      if (/(road|street|place|settlement|poi)/.test(id)) safe(() => map.setPaintProperty(id, 'text-color', c.label));
      // City and town names: clear enough to see where you are on the map.
      if (/settlement-(major|minor)-label/.test(id)) {
        safe(() => map.setPaintProperty(id, 'text-color', dark ? '#F4ECFA' : '#2B2140'));
        safe(() => map.setPaintProperty(id, 'text-halo-color', dark ? '#1D1729' : '#FFFFFF'));
        safe(() => map.setPaintProperty(id, 'text-halo-width', 1.8));
        safe(() => map.setLayoutProperty(id, 'text-size', ['interpolate', ['linear'], ['zoom'], 6, 13, 9, 16, 12, 19, 15, 22]));
      }
      continue;
    }
    if (layer.type === 'background') safe(() => map.setPaintProperty(id, 'background-color', c.land));
    if (layer.type === 'fill') {
      if (/water/.test(id)) safe(() => map.setPaintProperty(id, 'fill-color', c.water));
      else if (/(park|landuse|landcover|national)/.test(id)) safe(() => map.setPaintProperty(id, 'fill-color', c.park));
      else if (/building/.test(id)) safe(() => map.setPaintProperty(id, 'fill-color', c.building));
      else if (/^land/.test(id)) safe(() => map.setPaintProperty(id, 'fill-color', c.land));
    }
    if (layer.type === 'line' && /^(road|bridge|tunnel)-(street|minor|secondary|primary|major|motorway|trunk)/.test(id) && !/case/.test(id)) {
      safe(() => map.setPaintProperty(id, 'line-color', c.road));
    }
  }
}

function addRouteLayers(map: mapboxgl.Map) {
  if (!map.getSource('route')) map.addSource('route', { type: 'geojson', data: EMPTY, lineMetrics: true });
  if (!map.getLayer('route-case')) {
    map.addLayer({
      id: 'route-case', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': cssVar('--surface') || '#fff', 'line-width': 13 },
    });
  }
  if (!map.getLayer('route-line')) {
    map.addLayer({
      id: 'route-line', type: 'line', source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': cssVar('--route') || '#8C7BFF', 'line-width': 7 },
    });
  }
}

const CLUSTER_COLORS = {
  light: { text: '#2B2140' },
  dark: { text: '#F4ECFA' },
};

/** Places as a clustered GeoJSON source. The selected place is drawn as its own marker instead. */
function placesGeoJSON(places: MapPoint[], selectedId: string | null) {
  return {
    type: 'FeatureCollection' as const,
    features: places
      .filter((p) => p.id !== selectedId)
      .map((p) => ({
        type: 'Feature' as const,
        properties: { pid: p.id },
        geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
      })),
  };
}

/** Soft round counts, drawn as images so that city names move out of their way. */
function addClusterImages(map: mapboxgl.Map, dark: boolean) {
  const tiers: [string, number, string][] = dark
    ? [['cluster-1', 34, '#5A3F4A'], ['cluster-2', 42, '#463C73'], ['cluster-3', 50, '#1E3C30'], ['cluster-4', 58, '#6B4A56']]
    : [['cluster-1', 34, '#FFE0D6'], ['cluster-2', 42, '#E8E4FF'], ['cluster-3', 50, '#D4F4E3'], ['cluster-4', 58, '#FFD3C7']];
  const scale = 2;
  for (const [name, size, fill] of tiers) {
    if (map.hasImage(name)) map.removeImage(name);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = dark ? '#271F36' : '#FFFFFF';
    ctx.stroke();
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    map.addImage(name, { data: new Uint8Array(data), width, height }, { pixelRatio: scale });
  }
}

function addPlaceLayers(map: mapboxgl.Map, dark: boolean) {
  const c = dark ? CLUSTER_COLORS.dark : CLUSTER_COLORS.light;
  if (!map.getSource('places')) {
    map.addSource('places', { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 62, clusterMaxZoom: 17 });
  }
  addClusterImages(map, dark);
  if (!map.getLayer('clusters')) {
    map.addLayer({
      id: 'clusters', type: 'symbol', source: 'places', filter: ['has', 'point_count'],
      layout: {
        'icon-image': ['step', ['get', 'point_count'], 'cluster-1', 10, 'cluster-2', 50, 'cluster-3', 200, 'cluster-4'],
        // always shown, and they claim their space, so a city name never sits on top of one
        'icon-allow-overlap': true,
        'text-allow-overlap': true,
        'text-field': ['get', 'point_count_abbreviated'],
        'text-size': 13,
        'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
      },
      paint: { 'text-color': c.text },
    });
  }
}

// Small scalloped seal, same shape as the logo.
const SCALLOP = (() => {
  let d = '';
  for (let i = 0; i < 12; i++) {
    const a = (2 * Math.PI * i) / 12;
    d += `<circle cx="${(18 + 14 * Math.cos(a)).toFixed(2)}" cy="${(18 + 14 * Math.sin(a)).toFixed(2)}" r="4.2"/>`;
  }
  return `${d}<circle cx="18" cy="18" r="14"/>`;
})();

function sealHTML(cls: string, letter: string) {
  return `<span class="mk-seal ${cls}"><svg viewBox="0 0 36 36" aria-hidden="true"><g class="sc">${SCALLOP}</g><circle class="face" cx="18" cy="18" r="11"/></svg><b>${letter}</b></span>`;
}

/**
 * Mapbox positions a marker by setting `transform` on the element it is given, so our own
 * animations (pop-in, hover, selected) must live on an inner element or they would move the marker away.
 */
/** Pixels between full markers, and the room a name takes. */
const MARKER_GAP = 46;
const PHONE_GAP = 64;
const NAME_WIDTH = 120;
const NAME_HEIGHT = 30;

function markerElement(p: MapPoint, selected: boolean, onClick: () => void): HTMLElement {
  const outer = document.createElement('div');
  outer.className = 'mk-anchor';
  outer.append(markerButton(p, selected, onClick));
  return outer;
}

function markerButton(p: MapPoint, selected: boolean, onClick: () => void): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'mk' + (selected ? ' sel' : '');

  const verified = p.seals;
  el.setAttribute(
    'aria-label',
    `${p.name}${verified.length ? ', ' + verified.map((c) => needLabel(c.need, markerLang)).join(', ') : markerLang === 'en' ? ', waiting for confirmation' : ', ממתין לאישור'}`,
  );

  if (verified.length === 0) {
    // No confirmed info yet: a small emoji dot. The name shows on hover / when selected.
    el.className = 'mk plain' + (selected ? ' sel' : '') + (p.pending ? ' has-pending' : '');
    el.innerHTML = `<span class="mk-dot" aria-hidden="true">${placeIcon(p)}</span>`;
    const label = document.createElement('span');
    label.className = 'mk-label';
    label.textContent = p.name;
    el.append(label);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return el;
  }

  // the marker shows up to two seals: the main needs first
  const shown = [...verified].sort((a, b) => Number(!isMainNeed(a.need)) - Number(!isMainNeed(b.need))).slice(0, 2);
  const seals = shown.length
    ? shown
        .map((c) => {
          const cls = [
            (c.need === 'kosher' && (c.level === 'pikuach' || c.level === 'tzohar' || c.level === 'unknown' || c.expired)) ? 'x' : NEED_CLASS[c.need],
            c.expired ? 'expired' : '',
            c.imported || c.level === 'marked' ? 'soft' : '',
          ].join(' ');
          return sealHTML(cls, needLetter(c.need, markerLang));
        })
        .join('')
    : sealHTML('x pending', '?');

  const label = document.createElement('span');
  label.className = 'mk-label';
  label.textContent = p.name;

  const wrap = document.createElement('span');
  wrap.className = 'mk-seals';
  wrap.innerHTML = seals;

  el.append(wrap, label);
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}

/**
 * Some devices report WebGL but their graphics card can't really draw (for example "UBO size exceeds device limit 0").
 * Check before starting the map, so those people get the kind message instead of an empty map.
 * Only clear failures count: if the check itself can't tell, let the map try as before.
 */
function canDrawMap(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl2) {
      const limit = gl2.getParameter(gl2.MAX_UNIFORM_BLOCK_SIZE);
      gl2.getExtension('WEBGL_lose_context')?.loseContext();
      return typeof limit !== 'number' || limit >= 16384;
    }
    const gl1 = canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl');
    (gl1 as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl1;
  } catch {
    return true;
  }
}

export default function MapView({
  initialCenter, user, places, selectedId, route, focus, onSelect, onUserMove, onTurned, picking = false, onPick, centerGetter, follow = false, onCenter, onUserDrag, lang = 'he',
}: Props) {
  markerLang = lang;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const userMarker = useRef<mapboxgl.Marker | null>(null);
  const routeRef = useRef<RouteLine | null>(route);
  const onSelectRef = useRef(onSelect);
  const onUserMoveRef = useRef(onUserMove);
  const onTurnedRef = useRef(onTurned);
  const pickingRef = useRef(picking);
  const onPickRef = useRef(onPick);
  const onCenterRef = useRef(onCenter);
  onCenterRef.current = onCenter;
  const onUserDragRef = useRef(onUserDrag);
  onUserDragRef.current = onUserDrag;
  onSelectRef.current = onSelect;
  onUserMoveRef.current = onUserMove;
  onTurnedRef.current = onTurned;
  pickingRef.current = picking;
  onPickRef.current = onPick;

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    // Older mapbox-gl needs the right-to-left plugin for Hebrew; newer versions removed
    // these functions and handle it themselves, so call them only if they exist.
    const rtl = mapboxgl as unknown as {
      getRTLTextPluginStatus?: () => string;
      setRTLTextPlugin?: (url: string, callback?: unknown, lazy?: boolean) => void;
    };
    if (rtl.getRTLTextPluginStatus?.() === 'unavailable') rtl.setRTLTextPlugin?.(RTL_PLUGIN, undefined, true);

    let map: mapboxgl.Map;
    try {
      if (!canDrawMap()) throw new Error('graphics card cannot draw the map');
      map = new mapboxgl.Map({
        container: container.current,
        style: isDarkNow() ? STYLES.dark : STYLES.light,
        center: [initialCenter.lng, initialCenter.lat],
        zoom: 14.5,
        minZoom: 7,
        maxBounds: ISRAEL_BOUNDS,
        attributionControl: true,
      });
    } catch (e) {
      // Old phones or browsers without WebGL can't draw the map. Show a kind message instead of a broken page.
      console.error('map failed to start', e);
      const box = document.createElement('div');
      box.className = 'map-fallback';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;padding:24px;text-align:center;';
      const he = lang !== 'en';
      box.innerHTML = `<div><p style="font-weight:600;margin:0 0 8px">${he ? 'המפה לא נטענת בדפדפן הזה' : "The map can't load in this browser"}</p>`
        + `<p style="margin:0 0 14px">${he ? 'אפשר לעדכן את הדפדפן, או לחפש מקומות לפי עיר.' : 'Try updating your browser, or browse places by city.'}</p>`
        + `<a class="btn primary" href="/cities">${he ? 'מקומות לפי עיר' : 'Places by city'}</a></div>`;
      container.current.appendChild(box);
      return;
    }
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-left');
    mapRef.current = map;
    // handy for debugging in the browser console (development only)
    if (process.env.NODE_ENV !== 'production') (window as unknown as { __okeatMap?: unknown }).__okeatMap = map;

    // style.load fires on first load and after every setStyle (theme switch).
    map.on('style.load', () => {
      styleMap(map, isDarkNow());
      addRouteLayers(map);
      drawRoute(map, routeRef.current, false);
    });
    map.on('dragstart', () => onUserDragRef.current?.());
    const reportTurn = () => onTurnedRef.current?.(Math.abs(map.getBearing()) > 3 || map.getPitch() > 3);
    map.on('rotateend', reportTurn);
    map.on('pitchend', reportTurn);
    map.on('moveend', reportTurn);
    // The point under the middle of the map box, where the pick pin is drawn.
    // (map.getCenter() is NOT that point: easeTo/fitBounds leave padding behind for the side panel and the
    // bottom sheet, and getCenter() then answers the middle of the padded area, up to hundreds of meters away.)
    const boxCenter = () => {
      const el = map.getContainer();
      const ll = map.unproject([el.clientWidth / 2, el.clientHeight / 2]);
      return { lat: ll.lat, lng: ll.lng };
    };
    // stop any glide first, so the answer is where the pin will stay
    if (centerGetter) centerGetter.current = () => { map.stop(); return boxCenter(); };
    map.on('load', () => onCenterRef.current?.(boxCenter()));
    // While picking, a click brings that spot under the pin.
    map.on('click', (e) => {
      if (!pickingRef.current) return;
      map.easeTo({ center: e.lngLat, padding: { top: 0, left: 0, right: 0, bottom: 0 }, duration: reducedMotion() ? 0 : 250 });
    });
    map.on('moveend', (e) => {
      const c = boxCenter();
      onCenterRef.current?.(c);
      if (!('originalEvent' in e) || !e.originalEvent) return;
      onUserMoveRef.current(c);
    });

    // Follow the theme: the system setting, or the choice in the accessibility menu.
    let dark = isDarkNow();
    const onTheme = () => {
      if (isDarkNow() === dark) return;
      dark = isDarkNow();
      map.setStyle(dark ? STYLES.dark : STYLES.light);
    };
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', onTheme);
    window.addEventListener('okeat-prefs', onTheme);

    return () => {
      mq.removeEventListener('change', onTheme);
      window.removeEventListener('okeat-prefs', onTheme);
      map.remove();
      mapRef.current = null;
    };
    // initialCenter is only the starting point; later moves go through `focus`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Place markers: clusters are drawn by Mapbox; single places get HTML seal markers.
  const placesRef = useRef<MapPoint[]>(places);
  const selectedRef = useRef<string | null>(selectedId);
  const live = useRef(new Map<string, mapboxgl.Marker>());
  const syncQueued = useRef(false);

  const syncMarkers = () => {
    const map = mapRef.current;
    if (!map || !map.getSource('places')) return;
    const byId = new Map(placesRef.current.map((p) => [p.id, p]));
    const want = new Set<string>();
    for (const f of map.querySourceFeatures('places', { filter: ['!', ['has', 'point_count']] })) {
      const pid = (f as unknown as { properties?: { pid?: string } }).properties?.pid;
      if (pid && byId.has(pid)) want.add(pid);
    }
    if (selectedRef.current && byId.has(selectedRef.current)) want.add(selectedRef.current);
    for (const [id, m] of live.current) {
      if (!want.has(id)) {
        m.remove();
        live.current.delete(id);
      }
    }
    for (const id of want) {
      if (live.current.has(id)) continue;
      const p = byId.get(id)!;
      const sel = id === selectedRef.current;
      const m = new mapboxgl.Marker({ element: markerElement(p, sel, () => onSelectRef.current(p.id)), anchor: p.seals.length ? 'bottom' : 'center' })
        .setLngLat([p.lng, p.lat])
        .addTo(map);
      if (sel) m.getElement().style.zIndex = '3';
      live.current.set(id, m);
    }
    declutter(map, byId);
  };

  // Up close only places with room get a full marker and a name; the rest shrink to small dots.
  const declutter = (map: mapboxgl.Map, byId: Map<string, MapPoint>) => {
    const rank = (id: string) => (id === selectedRef.current ? 100 : byId.get(id)?.seals.length ?? 0);
    const order = [...live.current.keys()].sort((a, b) => rank(b) - rank(a));
    const gap = isPhone() ? PHONE_GAP : MARKER_GAP;
    const full: mapboxgl.Point[] = [];
    const named: mapboxgl.Point[] = [];
    for (const id of order) {
      const marker = live.current.get(id)!;
      const at = map.project(marker.getLngLat());
      const selected = id === selectedRef.current;
      const crowded = !selected && full.some((q) => Math.hypot(q.x - at.x, q.y - at.y) < gap);
      if (!crowded) full.push(at);
      const roomForName = selected || (!crowded && map.getZoom() >= 16 && !named.some((q) => Math.abs(q.x - at.x) < NAME_WIDTH && Math.abs(q.y - at.y) < NAME_HEIGHT));
      if (roomForName) named.push(at);
      const el = marker.getElement();
      el.classList.toggle('tiny', crowded);
      el.classList.toggle('no-name', !roomForName);
    }
  };

  const queueSync = () => {
    // The map renders every frame while moving; looking through the tiles that often stalls a phone.
    if (syncQueued.current) return;
    syncQueued.current = true;
    setTimeout(() => {
      syncQueued.current = false;
      syncMarkers();
    }, 180);
  };

  // Wire the cluster layers once the map exists (and again after a theme switch).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const setup = () => {
      addPlaceLayers(map, isDarkNow());
      (map.getSource('places') as mapboxgl.GeoJSONSource).setData(placesGeoJSON(placesRef.current, selectedRef.current));
      queueSync();
    };
    if (map.isStyleLoaded()) setup();
    map.on('style.load', setup);
    map.on('render', queueSync);
    const onCluster = (e: mapboxgl.MapMouseEvent) => {
      if (pickingRef.current) return;
      const f = map.queryRenderedFeatures(e.point, { layers: ['clusters'] })[0];
      if (!f) return;
      const src = map.getSource('places') as mapboxgl.GeoJSONSource;
      const center = (f.geometry as unknown as { coordinates: [number, number] }).coordinates;
      src.getClusterExpansionZoom((f as unknown as { properties?: { cluster_id?: number } }).properties?.cluster_id as number, (err: unknown, zoom?: number | null) => {
        if (err || zoom == null) return;
        map.easeTo({ center, zoom: zoom + 0.3, duration: reducedMotion() ? 0 : 600 });
      });
    };
    const pointer = () => { map.getCanvas().style.cursor = 'pointer'; };
    const unpointer = () => { map.getCanvas().style.cursor = pickingRef.current ? 'crosshair' : ''; };
    map.on('click', 'clusters', onCluster);
    map.on('mouseenter', 'clusters', pointer);
    map.on('mouseleave', 'clusters', unpointer);
    return () => {
      map.off('style.load', setup);
      map.off('render', queueSync);
      map.off('click', 'clusters', onCluster);
      map.off('mouseenter', 'clusters', pointer);
      map.off('mouseleave', 'clusters', unpointer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New data or a new selection: rebuild markers.
  useEffect(() => {
    placesRef.current = places;
    selectedRef.current = selectedId;
    for (const m of live.current.values()) m.remove();
    live.current.clear();
    const map = mapRef.current;
    const src = map?.getSource('places') as mapboxgl.GeoJSONSource | undefined;
    if (src) src.setData(placesGeoJSON(places, selectedId));
    queueSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, selectedId, lang]);

  // Switch the map labels when the page language changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.isStyleLoaded()) styleMap(map, isDarkNow(), lang);
    else map.once('idle', () => styleMap(map, isDarkNow(), lang));
  }, [lang]);

  // "You are here".
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !user) return;
    if (!userMarker.current) {
      const el = document.createElement('div');
      el.dataset.label = lang === 'en' ? 'My location' : 'המיקום שלי';
      el.className = 'me-dot';
      el.setAttribute('aria-label', markerLang === 'en' ? 'Your location' : 'המיקום שלך');
      userMarker.current = new mapboxgl.Marker({ element: el }).setLngLat([user.lng, user.lat]).addTo(map);
    } else {
      userMarker.current.setLngLat([user.lng, user.lat]);
    }
    if (follow) {
      map.easeTo({
        center: [user.lng, user.lat],
        zoom: Math.max(map.getZoom(), 16.5),
        padding: { top: 140, bottom: isPhone() ? Math.round(window.innerHeight * 0.4) : 60, left: 40, right: 40 },
        duration: reducedMotion() ? 0 : 600,
      });
    }
  }, [user, follow]);

  // Route.
  useEffect(() => {
    // Only a new route is revealed; a GPS step just moves the start of the line.
    const end = (r: RouteLine | null) => r?.coordinates[r.coordinates.length - 1]?.join();
    const fresh = !routeRef.current || end(routeRef.current) !== end(route);
    routeRef.current = route;
    const map = mapRef.current;
    // not isStyleLoaded(): it is false while tiles load, which is when the real route tends to arrive
    if (map) safe(() => { if (map.getSource('route')) drawRoute(map, route, fresh); });
  }, [route]);

  // Crosshair while picking a location; markers stop taking clicks so the map gets them.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = picking ? 'crosshair' : '';
    container.current?.classList.toggle('picking', picking);
  }, [picking]);

  // Frame requested points.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus || focus.points.length === 0) return;
    const padding = focus.exact ? { top: 0, left: 0, right: 0, bottom: 0 } : {
      top: 90,
      // desktop: keep clear of the floating panel (right side in Hebrew, left side in English)
      left: !isPhone() && document.documentElement.dir === 'ltr' ? 470 : 70,
      right: !isPhone() && document.documentElement.dir !== 'ltr' ? 470 : 70,
      bottom: isPhone() ? Math.round(window.innerHeight * 0.56) : 90,
    };
    if (focus.points.length === 1) {
      const [p] = focus.points;
      // picking needs street level: at a low zoom one pixel is many meters
      map.easeTo({ ...(focus.straight ? { bearing: 0, pitch: 0 } : {}), center: [p.lng, p.lat], zoom: focus.zoom ?? Math.max(map.getZoom(), focus.exact ? 17.5 : 15.5), padding, duration: reducedMotion() ? 0 : 700 });
      return;
    }
    const b = new mapboxgl.LngLatBounds();
    focus.points.forEach((p) => b.extend([p.lng, p.lat]));
    map.fitBounds(b, { padding, maxZoom: 17, duration: reducedMotion() ? 0 : 800 });
  }, [focus]);

  // Inline position: mapbox-gl.css gives .mapboxgl-map `position: relative`, which would collapse the map to 0 height.
  return <div ref={container} className="map" style={{ position: 'absolute', inset: 0 }} />;
}

/** Sets the route data and reveals it from start to end. */
function drawRoute(map: mapboxgl.Map, route: RouteLine | null, animate: boolean) {
  const src = map.getSource('route') as mapboxgl.GeoJSONSource | undefined;
  if (!src) return;
  src.setData(route ? { type: 'Feature', properties: {}, geometry: route } : EMPTY);
  if (!route || !animate || reducedMotion()) {
    safe(() => map.setPaintProperty('route-line', 'line-trim-offset', [0, 0]));
    return;
  }
  const start = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / 900);
    const eased = 1 - Math.pow(1 - k, 3);
    safe(() => map.setPaintProperty('route-line', 'line-trim-offset', [eased, 1]));
    if (k < 1) requestAnimationFrame(step);
    else safe(() => map.setPaintProperty('route-line', 'line-trim-offset', [0, 0]));
  };
  requestAnimationFrame(step);
}
