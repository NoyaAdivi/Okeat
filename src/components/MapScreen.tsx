'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { cachedMapPoints, certificateUrl, clearPointsCache, fetchAllPlacesFallback, fetchMapPoints, fetchProfile, fixPlaceLocation, fetchMyVotes, fetchNearby, fetchPlace, fetchQueue, moderateClaim, vote } from '@/lib/places';
import { FAMILY_MIN, FAMILY_NEEDS, NEED_ORDER, placeToPoint, withoutPending } from '@/lib/claims';
import { foodsWithPlaces, matchesAnyCuisine } from '@/lib/cuisine';
import { FILTER_OPTIONS } from '@/lib/filters';
import type { MapPoint, Need, NeedFilter, PendingClaim, Place } from '@/lib/types';
import { isOpen } from '@/lib/hours';
import { snapToLine, RAMAT_GAN, distanceToLine, formatDuration, haversine, type LatLng } from '@/lib/geo';
import { fetchDirections, type Directions, type TravelMode } from '@/lib/directions';
import { friendly } from '@/lib/errors';
import { MAPBOX_TOKEN } from '@/lib/mapboxToken';
import { useUser } from '@/lib/useUser';
import { speak, speechSupported, stopSpeaking } from '@/lib/speech';
import { formatMeters } from '@/lib/geo';
import Logo from './Logo';
import Toast from './Toast';
import FilterBar from './FilterBar';
import LocationHelp from './LocationHelp';
import LocationAsk, { readAsked, saveAsked, takeRetry } from './LocationAsk';
import PlaceList from './PlaceList';
import PlaceDetail from './PlaceDetail';
import NavPanel, { NavBanner } from './NavPanel';
import CommunityQueue from './CommunityQueue';
import AccountButton from './AccountButton';
import AuthDialog from './AuthDialog';
import { logClientError } from '@/lib/errorLog';
import { OPEN_PLACE } from '@/lib/returnTo';
import AddPlaceDialog from './AddPlaceDialog';
import CertificateDialog from './CertificateDialog';
import AddInfoDialog from './AddInfoDialog';
import PlaceCommunity from './PlaceCommunity';
import LocationPicker from './LocationPicker';
import PlaceExtras from './PlaceExtras';
import { findAreas, findCity, searchPlaces, townSpot } from '@/lib/geocode';
import { knownArea } from '@/lib/areas';
import { closeName, exactTown, expandShort, normalize, matchTowns, townsReady, preloadTowns, splitStreetTown, stripSettlementWord, switchKeyboard, type TownMatch } from '@/lib/townSearch';
import { fetchMatching, forgetPoints, logCity, logFilter, logPlaceView, logSearch, logSearchMiss } from '@/lib/places';
import { isCityName, looksLikeAddress } from '@/lib/checks';
import { namesOf, parseSearch as parse, understood } from '@/lib/smartSearch';
import DisplayToggles from './DisplayToggles';
import { useL } from './LangProvider';
import type { FocusRequest, RouteLine } from './MapView';

// Mapbox touches `window`, so the map renders on the client only.
const MapView = dynamic(() => import('./MapView'), {
  ssr: false,
  loading: () => <MapLoading />,
});

function MapLoading() {
  const L = useL();
  return <div className="map-msg">{L('טוען מפה…', 'Loading the map…')}</div>;
}

const isFoodSearch = (s: ReturnType<typeof parse>) => s.needs.length > 0 || s.openNow || s.foods.length > 0 || s.orFoods.length > 0;
const NO_FILTER = Object.fromEntries(NEED_ORDER.map((n) => [n, null])) as NeedFilter;
const FILTER_KEY = 'okeat-my-filter';
/** The list grows outward until it has enough places: 3 km, 15 km, 60 km, then all of Israel. */
const RADII_M = [3000, 15_000, 60_000, 450_000];
const TOKEN = MAPBOX_TOKEN;
// how close counts as "reached" the next turn / the destination
const NEAR_M: Record<TravelMode, number> = { walking: 20, cycling: 30, driving: 45 };
/** How far from the line counts as "left the route" and triggers a new route. */
const OFF_ROUTE_M: Record<TravelMode, number> = { walking: 45, cycling: 60, driving: 90 };
/** Default way to get there, by straight-line distance. */
const MANUAL_KEY = 'okeat:my-location';
type SavedLocation = LatLng & { label: string };
function loadManual(): SavedLocation | null {
  try { const v = JSON.parse(localStorage.getItem(MANUAL_KEY) ?? 'null'); return v && typeof v.lat === 'number' ? v : null; } catch { return null; }
}
function saveManual(v: SavedLocation | null) {
  try { if (v) localStorage.setItem(MANUAL_KEY, JSON.stringify(v)); else localStorage.removeItem(MANUAL_KEY); } catch { /* blocked */ }
}
const modeFor = (meters: number): TravelMode => (meters > 2500 ? 'driving' : 'walking');
type Sheet = 'peek' | 'half' | 'full';
type Tab = 'near' | 'queue';

interface Props {
  /** From /?place=<id>: open this place on load. */
  initialPlaceId?: string | null;
  /** From /auth/callback when sign-in failed. */
  authError?: boolean;
  /** From /map?need=vegan: start with this filter on. */
  initialNeed?: Need | null;
  initialQuery?: string;
  /** ?food=pizza: open with this kind of food chosen */
  initialCuisine?: string | null;
  /** From /map?add=1: start by picking a spot for a new place. */
  addOnLoad?: boolean;
}

/** Places already counted as opened in this visit. */
const VIEWED_KEY = 'okeat-viewed';

/** Places picked from the search, kept on this device only, for next time. */
const RECENT_KEY = 'okeat-recent-spots';

/** The part of a name that was typed, in bold: "גי" in "גיאה". */
function Highlight({ text, typed }: { text: string; typed: string }) {
  const t = stripSettlementWord(typed).trim();
  const at = t.length >= 1 ? text.toLowerCase().indexOf(t.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return <>{text.slice(0, at)}<mark>{text.slice(at, at + t.length)}</mark>{text.slice(at + t.length)}</>;
}

export default function MapScreen({ initialPlaceId = null, authError = false, initialNeed = null, addOnLoad = false, initialQuery = '', initialCuisine = null }: Props) {
  const L = useL();
  const lang = L.lang;
  const sb = useMemo(() => createClient(), []);
  const { user, ready } = useUser(sb);

  // location
  const [me, setMe] = useState<LatLng | null>(null);
  const [located, setLocated] = useState<'pending' | 'ok' | 'fallback'>('pending');
  const [searchCenter, setSearchCenter] = useState<LatLng>(RAMAT_GAN);
  const [mapCenter, setMapCenter] = useState<LatLng>(RAMAT_GAN);

  // filters
  const [filter, setFilter] = useState<NeedFilter>(() =>
    initialNeed ? { ...NO_FILTER, [initialNeed]: initialNeed === 'kosher' ? 0 : 1 } : NO_FILTER,
  );
  const [openNow, setOpenNow] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [cuisine, setCuisine] = useState<string[]>(initialCuisine ? [initialCuisine] : []);
  const [viewCenter, setViewCenter] = useState<LatLng | null>(null);
  const centerGetter = useRef<(() => LatLng) | null>(null);

  // Phone: touching anywhere outside the search box closes the keyboard (iPhone keeps it open otherwise).
  useEffect(() => {
    const onTouch = (e: TouchEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (active?.matches('.panel-head input') && !(e.target as HTMLElement).closest('.panel-head input')) active.blur();
    };
    // iPhone pushes the page up for the keyboard and doesn't always bring it back.
    const onBlur = () => setTimeout(() => window.scrollTo(0, 0), 60);
    document.addEventListener('touchstart', onTouch, { passive: true });
    document.addEventListener('focusout', onBlur);
    return () => { document.removeEventListener('touchstart', onTouch); document.removeEventListener('focusout', onBlur); };
  }, []);
  /** The exact point under the pin at this moment. */
  const pinPoint = () => centerGetter.current?.() ?? viewCenter ?? mapCenter;

  // data
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [voted, setVoted] = useState<Map<string, 1 | -1>>(new Map());
  const [queue, setQueue] = useState<PendingClaim[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);

  // selection + map
  const [tab, setTab] = useState<Tab>('near');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFallback, setSelectedFallback] = useState<Place | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [turned, setTurned] = useState(false);
  const [strayed, setStrayed] = useState(false);
  const [sheet, setSheet] = useState<Sheet>('peek');

  // navigation
  const [mode, setMode] = useState<TravelMode>('walking');
  const [directions, setDirections] = useState<Directions | null>(null);
  const [straight, setStraight] = useState<RouteLine | null>(null);
  const [dirLoading, setDirLoading] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [stepIndex, setStepIndex] = useState(1);
  const [toNext, setToNext] = useState<number | null>(null);
  const watchId = useRef<number | null>(null);
  const [voice, setVoice] = useState(true);
  const spokenStep = useRef(-1);
  /** the person dragged the map during navigation: stop pulling the camera back */
  const [followPaused, setFollowPaused] = useState(false);
  const modeChosen = useRef(false);
  const lastReroute = useRef(0);
  const weakGpsWarned = useRef(false);

  // dialogs
  const [auth, setAuth] = useState<{ reason?: string; startWithCode?: boolean } | null>(null);
  const [picking, setPicking] = useState(false);
  /** "where am I" menu, and picking my own location on the map */
  const [locOpen, setLocOpen] = useState(false);
  const [pickingMe, setPickingMe] = useState(false);
  const [manualLabel, setManualLabel] = useState<string | null>(null);
  const [addAt, setAddAt] = useState<LatLng | null>(null);
  const [addAddress, setAddAddress] = useState('');
  const [addSearch, setAddSearch] = useState(false);
  const [locHelp, setLocHelp] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [ask, setAsk] = useState(false);
  const [certFor, setCertFor] = useState<Place | null>(null);
  const [infoFor, setInfoFor] = useState<{ place: Place; need: Need } | null>(null);

  const [toast, setToast] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3600);
  }, []);

  useEffect(() => {
    if (authError) {
      const failedGoogle = new URLSearchParams(window.location.search).get('why') === 'google';
      if (failedGoogle) {
        showToast(L('ההתחברות עם Google לא הושלמה. אפשר לנסות שוב, או להיכנס במייל.', "Signing in with Google didn't finish. Try again, or use your email."));
        setAuth({});
      } else {
        showToast(L('הקישור במייל כבר לא תקף. אפשר לכתוב את הקוד מהמייל, או לבקש חדש.', 'The link in the email no longer works. Enter the code from the email, or ask for a new one.'));
        setAuth({ startWithCode: true });
      }
      const url = new URL(window.location.href);
      const why = url.searchParams.get('why');
      if (why) logClientError(`sign-in link failed: ${why}`);
      // Otherwise the next email link brings this error back after a good sign-in.
      url.searchParams.delete('auth_error');
      url.searchParams.delete('why');
      window.history.replaceState(window.history.state, '', url);
    }
  }, [authError, showToast]);

  // Once the person searched a city or an address, a slow GPS answer must not pull the map away from it.
  const movedByUser = useRef(false);
  const [moved, setMoved] = useState(false);

  // 1. Find the person.
  useEffect(() => {
    const fallback = () => {
      setLocated('fallback');
      if (movedByUser.current) return;
      setSearchCenter(RAMAT_GAN);
      setMapCenter(RAMAT_GAN);
    };
    // a location the person chose by hand earlier wins over GPS
    const saved = loadManual();
    if (saved) {
      const loc = { lat: saved.lat, lng: saved.lng };
      setMe(loc);
      setSearchCenter(loc);
      setMapCenter(loc);
      setManualLabel(saved.label);
      setLocated('ok');
      return;
    }
    if (!('geolocation' in navigator)) return fallback();
    const askFirst = () => { fallback(); if (!authError) setAsk(true); };
    const go = () => navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        // The map covers Israel only; someone abroad starts in Ramat Gan.
        const inIsrael = loc.lat > 29.4 && loc.lat < 33.4 && loc.lng > 34.2 && loc.lng < 35.95;
        if (!inIsrael) return fallback();
        setMe(loc);
        setLocated('ok');
        if (movedByUser.current) return;
        setSearchCenter(loc);
        setMapCenter(loc);
        setLocated('ok');
      },
      (err) => {
        fallback();
        if (retried && err.code === err.PERMISSION_DENIED) setLocHelp(true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 },
    );
    const retried = takeRetry();
    const asked = readAsked();
    if (asked === 'yes') return go();
    if (asked === 'no') return fallback();
    const query = navigator.permissions?.query({ name: 'geolocation' });
    if (query) query.then((p) => (p.state === 'granted' ? go() : askFirst())).catch(askFirst);
    else askFirst();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Debounce typing.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  // What the search means: a sentence narrows the results right away, without pressing anything.
  // Areas that are not towns ("רמת אביב"), once the map service has found them.
  const [areaSpots, setAreaSpots] = useState<Record<string, LatLng>>({});
  const [townsLoaded, setTownsLoaded] = useState(false);
  const typing = query.trim().length > 1;
  useEffect(() => {
    if (typing && !townsLoaded) townsReady().then(() => setTownsLoaded(true)).catch(() => undefined);
  }, [typing, townsLoaded]);
  // Places by their exact name, so typing one always finds it.
  const [byName, setByName] = useState<Map<string, MapPoint[]>>(() => new Map());
  const parseSearch = useCallback(
    (text: string) => understood(text, parse(text, (name) => (areaSpots[name] || knownArea(name) ? 2 : townsLoaded ? 1 + (exactTown(name)?.size ?? -1) : 0)), byName),
    [townsLoaded, areaSpots, byName],
  );
  const heard = useMemo(() => parseSearch(debouncedQuery), [debouncedQuery, parseSearch]);
  const openFilter = openNow || heard.openNow;
  const wanted = useMemo(() => ({
    filter: heard.needs.length ? { ...filter, ...Object.fromEntries(heard.needs.map((n) => [n, n === 'kosher' ? Math.max(filter.kosher ?? 0, heard.kosherMin ?? 0) : filter[n as Need] ?? 1])) } as NeedFilter : filter,
    // a city nobody knows may be part of a name, so it stays in the search
    query: heard.city && !heard.cityKnown ? heard.whole : heard.rest,
    orFoods: heard.orFoods,
    cuisine: heard.foods.length && (!heard.city || heard.cityKnown) ? heard.foods : cuisine,
  }), [filter, cuisine, heard]);

  // Fast taps must not each load the whole country: wait for a short pause, and only the last choice counts.
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    const t = setTimeout(() => setSettled(wanted), 220);
    return () => clearTimeout(t);
  }, [wanted]);

  // the search the places on the screen belong to
  const shownFor = useRef<typeof settled | null>(null);
  const refreshed = useRef(0);
  // 3. Places around the search center.
  useEffect(() => {
    if (located === 'pending') return;
    let cancelled = false;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    // something was added or changed: the places in memory are old
    if (refreshed.current !== refreshKey) { refreshed.current = refreshKey; forgetPoints(); }
    // No fixed radius: start close by, and widen step by step until there is enough to show.
    // A food or a name: the nearest places in the country that fit.
    const searching = !!settled.query || settled.cuisine.length > 0;
    // Results of the search before this one must not stay on the screen as if they were the answer.
    const stale = shownFor.current !== settled ? setTimeout(() => { if (!cancelled) setPlaces([]); }, 350) : undefined;
    (async () => {
      if (searching) {
        const at = { ...searchCenter, filter: settled.filter, signal: ctrl.signal };
        const found = await fetchMatching(sb, { ...at, query: settled.query, cuisine: settled.cuisine }).catch(() => null);
        if (cancelled) return [];
        // no place has that name: the food that was asked for
        if (found && !found.length && settled.query && settled.orFoods.length) return fetchMatching(sb, { ...at, cuisine: settled.orFoods });
        if (found) return found;
      }
      let rows: Place[] = [];
      for (const radiusM of RADII_M) {
        rows = await fetchNearby(sb, { ...searchCenter, radiusM, ...settled, limit: radiusM > 50_000 ? 1000 : 500, signal: ctrl.signal });
        if (cancelled || rows.length >= 25) break;
      }
      return rows;
    })()
      .then((rows) => {
        if (cancelled) return;
        shownFor.current = settled;
        clearTimeout(stale);
        setPlaces(rows);
      })
      .catch(() => !cancelled && setError(L('לא הצלחנו לטעון מקומות. בדקו את החיבור ונסו שוב.', "We couldn't load places. Check your connection and try again.")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      clearTimeout(stale);
      ctrl.abort();
    };
  }, [sb, located, searchCenter, settled, refreshKey]);

  // 3b. Every matching place in the country, for the clustered map.
  // null = not available (e.g. migration 0004 not run yet): fall back to the nearby list
  const [points, setPoints] = useState<MapPoint[] | null>(null);
  // The kids / pregnancy filters appear once enough places across the country are confirmed for them.
  // Remembered as the highest count seen, so turning a filter on never makes the button vanish.
  // Kinds of food with at least two places in the whole country, whatever is filtered now.
  const [foods, setFoods] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!points) return;
    let cancelled = false;
    fetchMapPoints(sb, NO_FILTER).then((all) => { if (!cancelled && all.length) { setFoods(foodsWithPlaces(all)); setByName(namesOf(all)); } }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [sb, points === null, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [familyReady, setFamilyReady] = useState(false);
  useEffect(() => {
    if (familyReady || !points) return;
    const n = points.filter((p) => p.seals.some((s) => FAMILY_NEEDS.includes(s.need) && !s.imported)).length;
    if (n >= FAMILY_MIN) setFamilyReady(true);
  }, [points, familyReady]);
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const { filter: f, query: q, cuisine: c, orFoods } = settled;
    const cached = refreshKey === 0 ? cachedMapPoints(f, q, c) : null;
    if (cached) { setPoints(cached); return; }
    fetchMapPoints(sb, f, q, c, ctrl.signal)
      .then((rows) => (rows.length || !q || !orFoods.length ? rows : fetchMapPoints(sb, f, '', orFoods, ctrl.signal)))
      .then((rows) => !cancelled && setPoints(rows))
      // older database: still show the whole country, not just the area around you
      .catch(() => {
        if (cancelled) return;
        fetchAllPlacesFallback(sb, f, q)
          .then((rows) => {
            if (cancelled) return;
            const pts = rows.map(placeToPoint);
            setPoints(c.length ? pts.filter((p) => matchesAnyCuisine(p, c)) : pts);
          })
          .catch(() => !cancelled && setPoints(null));
      });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [sb, settled, refreshKey]);

  // The list follows the map: after the person pans, show what's near the new center.
  useEffect(() => {
    if (selectedId || haversine(mapCenter, searchCenter) < 400) return;
    const t = setTimeout(() => setSearchCenter(mapCenter), 450);
    return () => clearTimeout(t);
  }, [mapCenter, searchCenter, selectedId]);

  // 4. Community queue, for signed-in people.
  useEffect(() => {
    if (located === 'pending') return;
    if (!user || user.is_anonymous) { setQueue([]); setQueueLoading(false); return; }
    let cancelled = false;
    setQueueLoading(true);
    fetchQueue(sb, { ...(me ?? searchCenter) })
      .then((rows) => !cancelled && setQueue(rows))
      .catch(() => !cancelled && setQueue([]))
      .finally(() => !cancelled && setQueueLoading(false));
    return () => {
      cancelled = true;
    };
    // `me` changes while navigating; the queue doesn't need to follow every step
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb, located, user, searchCenter, refreshKey]);

  const signedIn = !!user && !user.is_anonymous;
  const visible = useMemo(() => {
    const open = openFilter ? places.filter((p) => isOpen(p.hours)) : places;
    const shown = signedIn ? open : open.map(withoutPending);
    // Minutes are from where you are, not from wherever the map happens to be. Unknown location: no minutes.
    if (!me) return shown.map((p) => ({ ...p, distance_m: null }));
    return shown.map((p) => ({ ...p, distance_m: Math.round(haversine(me, p)) })).sort((a, b) => a.distance_m - b.distance_m);
  }, [places, openFilter, signedIn, me]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return places.find((p) => p.id === selectedId) ?? (selectedFallback?.id === selectedId ? selectedFallback : null);
  }, [places, selectedId, selectedFallback]);

  // While navigating, only the destination stays on the map.
  const mapPlaces = useMemo(() => {
    if (navigating && selected) return [placeToPoint(selected)];
    // when "open now" is on, the map shows only what's open in the list
    const base = openFilter || !points ? visible.map(placeToPoint) : points;
    return selected && !base.some((p) => p.id === selected.id) ? [...base, placeToPoint(selected)] : base;
  }, [points, visible, selected, navigating, openFilter]);

  // 5. My earlier votes on what's on screen, so buttons show "אישרת".
  useEffect(() => {
    if (!user) {
      setVoted(new Map());
      return;
    }
    const ids = [...places, ...(selected ? [selected] : [])].flatMap((p) => p.claims.map((c) => c.id));
    fetchMyVotes(sb, [...new Set(ids)])
      .then((mine) => setVoted((prev) => new Map([...prev, ...mine])))
      .catch(() => {});
  }, [sb, user, places, selected]);

  // 6. Route to the selected place for the chosen mode.
  const routeRequest = useRef(0);
  const loadRoute = useCallback(
    async (place: Place, from: LatLng, m: TravelMode, keepOld = false) => {
      const req = ++routeRequest.current;
      if (!keepOld) {
        setStraight({ type: 'LineString', coordinates: [[from.lng, from.lat], [place.lng, place.lat]] });
        setDirections(null);
      }
      if (!TOKEN) return;
      setDirLoading(true);
      const d = await fetchDirections(TOKEN, m, from, place, lang).catch(() => null);
      if (req !== routeRequest.current) return; // a newer request won
      if (d || !keepOld) setDirections(d);
      setStraight(null); // the dashed guess is only shown while the real route loads
      setDirLoading(false);
    },
    [],
  );

  const stopNav = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setNavigating(false);
    setFollowPaused(false);
    setToNext(null);
    stopSpeaking();
  }, []);

  const select = useCallback(
    async (id: string) => {
      stopNav();
      let place = places.find((p) => p.id === id) ?? null;
      if (!place) place = await fetchPlace(sb, id, me ?? searchCenter).catch(() => null);
      if (!place) {
        showToast(L('לא מצאנו את המקום הזה. ייתכן שהוא נמחק.', "We couldn't find this place. It may have been removed."));
        return;
      }
      setSelectedFallback(place);
      setSelectedId(id);
      setTab('near');
      setSheet((s) => (s === 'full' ? 'full' : 'half'));
      bodyRef.current?.scrollTo({ top: 0 });

      if (!me || haversine(me, place) > 60000) {
        setStraight(null);
        setDirections(null);
        setFocus({ key: Date.now(), points: [place] });
        return;
      }
      setFocus({ key: Date.now(), points: [me, place] });
      const m = modeChosen.current ? mode : modeFor(haversine(me, place));
      setMode(m);
      loadRoute(place, me, m);
    },
    [sb, places, me, searchCenter, mode, loadRoute, stopNav, showToast],
  );

  const deselect = useCallback(() => {
    stopNav();
    routeRequest.current++;
    setSelectedId(null);
    setStraight(null);
    setDirections(null);
  }, [stopNav]);

  /** Hide the route line but keep the place open. */
  const clearRoute = () => {
    stopNav();
    routeRequest.current++;
    setStraight(null);
    setDirections(null);
    setDirLoading(false);
  };

  /** Ask for a fresh position and move the map there. */
  /** The person told us where they are (address search or the pin on the map). */
  const setMyLocation = (loc: LatLng, label: string) => {
    setLocOpen(false);
    setPickingMe(false);
    setMe(loc);
    setLocated('ok');
    setSearchCenter(loc);
    setMapCenter(loc); // or the list follows the old map position straight back
    setManualLabel(label);
    saveManual({ ...loc, label });
    setFocus({ key: Date.now(), points: selected ? [loc, selected] : [loc] });
    if (selected) loadRoute(selected, loc, modeChosen.current ? mode : modeFor(haversine(loc, selected)));
    showToast(L(`המיקום שלך עודכן: ${label}`, `Your location was updated: ${label}`));
  };

  const locateMe = () => {
    setLocOpen(false);
    setManualLabel(null);
    saveManual(null);
    if (!('geolocation' in navigator)) return showToast(L('הדפדפן הזה לא תומך במיקום.', "This browser doesn't support location."));
    showToast(L('מאתרים אותך…', 'Finding you…'));
    const found = (pos: GeolocationPosition) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setMe(loc);
        setLocated('ok');
        setSearchCenter(loc);
        setMapCenter(loc);
        setFocus({ key: Date.now(), points: [loc] });
        setFollowPaused(false);
        if (pos.coords.accuracy > 1500) showToast(L('המיקום לא מדויק (כנראה לפי האינטרנט). בטלפון הוא יהיה מדויק יותר.', 'The location is not accurate (probably from your internet connection). It will be more accurate on a phone.'));
        else setToast('');
      };
    const failed = (err: GeolocationPositionError) => {
      setToast('');
      if (err.code === err.PERMISSION_DENIED) setLocHelp(true);
      else showToast(L('לא הצלחנו למצוא את המיקום. נסו שוב, או בחרו מיקום בעצמכם.', "We couldn't find your location. Try again, or choose one yourself."));
    };
    // GPS first. Indoors it can time out, so the rougher answer from the network is the second try.
    navigator.geolocation.getCurrentPosition(found, (err) => {
      if (err.code === err.PERMISSION_DENIED) return failed(err);
      navigator.geolocation.getCurrentPosition(found, failed, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  };

  // Our question first. If the browser already allowed it, there is nothing to ask.
  const askForGps = () => {
    setLocOpen(false);
    const query = navigator.permissions?.query({ name: 'geolocation' });
    if (query) query.then((p) => (p.state === 'granted' ? locateMe() : setAsk(true))).catch(() => setAsk(true));
    else setAsk(true);
  };

  const changeMode = (m: TravelMode) => {
    modeChosen.current = true;
    setMode(m);
    if (selected && me) loadRoute(selected, me, m);
  };

  // The route waits for the location, and gets one more try if the network failed.
  const routeTried = useRef('');
  useEffect(() => {
    if (!selected || !me || directions || dirLoading || navigating) return;
    if (haversine(me, selected) > 60000) return;
    const m = modeChosen.current ? mode : modeFor(haversine(me, selected));
    const key = `${selected.id}-${m}`;
    if (routeTried.current === key) return;
    routeTried.current = key;
    loadRoute(selected, me, m);
  }, [selected, me, directions, dirLoading, navigating, mode, loadRoute]);

  // The dot stays live before navigation starts too. Small GPS wobble is ignored.
  const liveMe = useRef<LatLng | null>(null);
  liveMe.current = me;
  useEffect(() => {
    if (located !== 'ok' || manualLabel || navigating || !('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        if (pos.coords.accuracy > 100) return;
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!liveMe.current || haversine(liveMe.current, next) >= 12) setMe(next);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [located, manualLabel, navigating]);

  // A better fix can land away from the route preview: draw it again from there.
  useEffect(() => {
    if (navigating || !selected || !me || !directions || dirLoading || manualLabel) return;
    if (distanceToLine(me, directions.geometry.coordinates) <= OFF_ROUTE_M[mode]) return;
    if (Date.now() - lastReroute.current < 12000) return;
    lastReroute.current = Date.now();
    loadRoute(selected, me, mode, true);
  }, [me, navigating, selected, directions, dirLoading, manualLabel, mode, loadRoute]);

  // After moving the map by hand, the view returns to the person by itself.
  const followTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pauseFollow = () => {
    setFollowPaused(true);
    clearTimeout(followTimer.current);
    followTimer.current = setTimeout(() => setFollowPaused(false), 10000);
  };

  const startNav = () => {
    if (!directions || !selected) return;
    setNavigating(true);
    weakGpsWarned.current = false;
    setFollowPaused(false);
    // The first GPS fix on a phone is rough, so the next one may fix the route right away.
    lastReroute.current = 0;
    setStepIndex(1);
    spokenStep.current = -1;
    if (voice && speechSupported()) speak(L(`יוצאים לדרך ל${selected.name}. ${formatDuration(directions.minutes, 'he').replace(/ ו[-־]/g, ' ו')}. ${directions.steps[0]?.instruction ?? ''}`, `Starting the route to ${selected.name}. ${formatDuration(directions.minutes, 'en').replace(' hr', ' hours').replace(' min', ' minutes')}. ${directions.steps[0]?.instruction ?? ''}`));
    setSheet('peek');
    // A chosen location is not live GPS: the person moves through the turns with the buttons.
    if (manualLabel) {
      showToast(L('הניווט מתחיל מהמיקום שבחרת. לחצו "הבא" בכל פנייה.', 'Navigation starts from your chosen location. Press "Next" at each turn.'));
      return;
    }
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        // A rough fix (computers guess by internet address, kilometers off) would make the
        // route jump around or "arrive" by mistake, so only accurate readings move you.
        if (pos.coords.accuracy > 150) {
          if (!weakGpsWarned.current) { weakGpsWarned.current = true; showToast(L('המיקום במכשיר הזה לא מדויק. הניווט עובד הכי טוב בטלפון.', 'The location on this device is not accurate. Navigation works best on a phone.')); }
          return;
        }
        setMe({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => { if (!weakGpsWarned.current) { weakGpsWarned.current = true; showToast(L('אין גישה למיקום. אפשרו מיקום בהגדרות הדפדפן, או בחרו מיקום ידנית בכפתור "המיקום שלי".', 'No access to your location. Allow location in your browser settings, or choose it with the "My location" button.')); } },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
    );
  };

  /** With a chosen location: go to the next or previous turn by hand. */
  const moveStep = (delta: number) => {
    if (!directions) return;
    const steps = directions.steps;
    const i = Math.max(1, Math.min(steps.length - 1, stepIndex + delta));
    setStepIndex(i);
    setMe(steps[i - 1].location);
  };

  // Follow progress: distance to the next turn, advance steps, detect arrival.
  useEffect(() => {
    if (!navigating || !me || !directions || !selected) return;
    const steps = directions.steps;
    if (haversine(me, selected) < NEAR_M[mode] + 10) {
      stopNav();
      showToast(L(`הגעת ל${selected.name}! בתיאבון 🎉`, `You've arrived at ${selected.name}! Enjoy your meal 🎉`));
      if (voice) speak(L(`הגעת ל${selected.name}. בתיאבון!`, `You've arrived at ${selected.name}. Enjoy your meal!`));
      return;
    }
    // Left the route: ask for a new one from here (at most every 12 seconds).
    if (distanceToLine(me, directions.geometry.coordinates) > OFF_ROUTE_M[mode] && Date.now() - lastReroute.current > 12000) {
      lastReroute.current = Date.now();
      showToast(L('מחשבים מסלול חדש…', 'Finding a new route…'));
      loadRoute(selected, me, mode, true).then(() => setStepIndex(1));
      return;
    }
    // Move to the next turn once we're at this one, or already past it
    // (closer to the turn after it than this turn is), so a missed GPS fix can't get us stuck.
    let i = Math.min(stepIndex, steps.length - 1);
    while (i < steps.length - 1) {
      const here = haversine(me, steps[i].location);
      const passed = haversine(me, steps[i + 1].location) < haversine(steps[i].location, steps[i + 1].location);
      if (here < NEAR_M[mode] || passed) i++;
      else break;
    }
    if (i !== stepIndex) setStepIndex(i);
    setToNext(haversine(me, steps[i].location));
  }, [me, navigating, directions, selected, mode, stepIndex, stopNav, showToast, voice, loadRoute]);

  // Voice: announce each new turn once.
  useEffect(() => {
    if (!navigating || !voice || !directions || stepIndex === spokenStep.current) return;
    const step = directions.steps[stepIndex];
    if (!step || toNext === null) return;
    spokenStep.current = stepIndex;
    speak(toNext > 40
      ? (lang === 'en' ? `In ${formatMeters(toNext, 'en').replace(' km', ' kilometers').replace(' m', ' meters')}, ${step.instruction}` : `בעוד ${formatMeters(toNext).replace('מ׳', 'מטר').replace('ק״מ', 'קילומטר')}, ${step.instruction}`)
      : step.instruction, { interrupt: false });
  }, [navigating, voice, directions, stepIndex, toNext]);

  useEffect(() => () => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
  }, []);

  // The open place, so signing in comes back to it (see lib/returnTo).
  useEffect(() => {
    try {
      if (selectedId) sessionStorage.setItem(OPEN_PLACE, selectedId);
      else sessionStorage.removeItem(OPEN_PLACE);
    } catch { /* private window */ }
  }, [selectedId]);
  useEffect(() => () => { try { sessionStorage.removeItem(OPEN_PLACE); } catch { /* private window */ } }, []);

  // 7. Deep link: /?place=<id>
  const openedInitial = useRef(false);
  useEffect(() => {
    if (!initialPlaceId || openedInitial.current || located === 'pending') return;
    openedInitial.current = true;
    select(initialPlaceId);
  }, [initialPlaceId, located, select]);

  // /map?add=1
  const addedOnLoad = useRef(false);
  const askedToAdd = useRef(false);
  useEffect(() => {
    if (!addOnLoad || addedOnLoad.current || located === 'pending' || !ready) return;
    // Sign in comes first, so nobody fills in the whole form for nothing.
    if (!user || user.is_anonymous) {
      if (!askedToAdd.current) { askedToAdd.current = true; needAccount(); }
      return;
    }
    addedOnLoad.current = true;
    setPicking(true);
    setFocus({ key: Date.now(), points: [viewCenter ?? mapCenter], exact: true });
    // drop ?add=1 so a reload doesn't start adding again
    window.history.replaceState(null, '', '/map');
  }, [addOnLoad, located, ready, user]); // eslint-disable-line react-hooks/exhaustive-deps

  // A phone has no pointer to hover with. The first tap on a button shows its name, the second uses it.
  useEffect(() => {
    // What pressed the button decides: a finger shows the name first, a mouse acts at once.
    // (Some computers with a touch screen say they are touch devices, which made a mouse need two clicks.)
    let lastPointer = '';
    const onPointer = (e: PointerEvent) => { lastPointer = e.pointerType; };
    document.addEventListener('pointerdown', onPointer, true);
    const onClick = (e: MouseEvent) => {
      const touch = lastPointer ? lastPointer === 'touch' : window.matchMedia('(hover: none)').matches;
      if (!touch) return;
      const button = (e.target as HTMLElement).closest?.('.map-tool.wide, .fab');
      if (!button) return;
      if (button.classList.contains('show-name')) {
        button.classList.remove('show-name');
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      document.querySelectorAll('.show-name').forEach((b) => b.classList.remove('show-name'));
      button.classList.add('show-name');
      setTimeout(() => button.classList.remove('show-name'), 3500);
    };
    document.addEventListener('click', onClick, true);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('pointerdown', onPointer, true); };
  }, []);

  // Esc: cancel picking, else close the place.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pickingMe) setPickingMe(false);
      else if (picking) setPicking(false);
      else if (navigating) stopNav();
      else deselect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deselect, picking, pickingMe, navigating, stopNav]);

  const refreshSelected = useCallback(async () => {
    clearPointsCache();
    setRefreshKey((k) => k + 1);
    if (selectedId) {
      const fresh = await fetchPlace(sb, selectedId, me ?? searchCenter).catch(() => null);
      if (fresh) setSelectedFallback(fresh);
    }
  }, [sb, selectedId, me, searchCenter]);

  // Site admins can put a place at its real location.
  const [isAdmin, setIsAdmin] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [fixingPin, setFixingPin] = useState(false);
  // Desktop: the side panel can fold away. Opening a place brings it back.
  const [panelClosed, setPanelClosed] = useState(false);
  useEffect(() => { if (selectedId) setPanelClosed(false); }, [selectedId]);
  // Typing a city moves the map there. A close match, or an address, only offers to (Enter goes there).
  // Up to four suggestions show under the search: towns (even with typos or "מושב" before the name) and addresses.
  type Spot = {
    q: string; name: string; point: LatLng; zoom: number; city: boolean;
    /** extra line under the name (the town of an address) */
    detail?: string;
    /** a close name, not what was typed: shown as "did you mean" */
    guess?: boolean;
    /** surely what was typed, so Enter goes there even when places to eat fit the text too */
    sure?: boolean;
    /** the keyboard was on the wrong language: picking this types the text as meant instead of moving the map */
    retype?: string;
    /** found from the text as meant on the other keyboard; shown only when the text finds no places to eat */
    keyboard?: boolean;
    /** the spot still has to be asked for from the map service */
    town?: TownMatch;
  };
  const [spots, setSpots] = useState<Spot[]>([]);
  const cityHit = spots[0] ?? null;
  // The last places picked, shown when the empty search box is in use
  const [recent, setRecent] = useState<Spot[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      if (Array.isArray(saved)) {
        setRecent(saved.filter((x) => x && typeof x.name === 'string' && typeof x.point?.lat === 'number' && typeof x.point?.lng === 'number').slice(0, 3));
      }
    } catch { /* blocked storage */ }
  }, []);
  const remember = (spot: Spot) => {
    const keep: Spot = { q: '', name: spot.name, detail: spot.detail, point: spot.point, zoom: spot.zoom, city: spot.city, sure: true };
    setRecent((list) => {
      const next = [keep, ...list.filter((x) => x.name !== keep.name)].slice(0, 3);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* blocked storage */ }
      return next;
    });
  };
  const forgetRecent = () => {
    setRecent([]);
    try { localStorage.removeItem(RECENT_KEY); } catch { /* blocked storage */ }
  };
  const [searchFocus, setSearchFocus] = useState(false);
  // the suggestion chosen with the arrow keys (-1: none)
  const [active, setActive] = useState(-1);
  const goTo = async (spot: Spot) => {
    let target = spot;
    if (spot.town && !(spot.town.checked && spot.town.point)) {
      const found = await townSpot(spot.town, lang, new AbortController().signal).catch(() => null);
      if (!found) { showToast(L(`לא הצלחנו למצוא את ${spot.name} במפה`, `We couldn't find ${spot.name} on the map`)); return; }
      target = { ...spot, point: found.point };
    }
    movedByUser.current = true;
    setMoved(true);
    // the list loads right away there, without waiting for the location answer
    setLocated((l) => (l === 'pending' ? 'fallback' : l));
    setFocus({ key: Date.now(), points: [target.point], zoom: target.zoom });
    setMapCenter(target.point);
    setSearchCenter(target.point);
    if (target.city) logCity(sb, target.name, target.point.lat, target.point.lng);
    remember(target);
    setSpots([]);
    setQuery('');
    setSheet('peek');
    showToast(L(`עברנו ל${target.name}`, `Moved to ${target.name}`));
  };
  const townToSpot = (text: string, t: TownMatch): Spot => ({
    q: text,
    name: lang === 'en' ? t.en : t.he,
    point: t.point ?? searchCenter,
    zoom: 13,
    city: true,
    guess: t.kind === 'typo',
    sure: t.kind === 'exact',
    town: t,
  });
  /** Addresses and towns in the text, best first, and whether the first is surely what was meant. Never a restaurant name: those stay a search. */
  const addressSpot = (text: string, hit: { name: string; detail: string; point: LatLng }): Spot => ({
    q: text,
    // "המלאכה, חולון": the town only, without the district and the country Mapbox adds
    name: [hit.name, hit.detail.split(' · ')[0].split(',').map((x) => x.trim()).find((x) => x && x !== hit.name && !/^(ישראל|israel)$/i.test(x))].filter(Boolean).join(', '),
    detail: hit.detail.split(' · ')[1],
    point: hit.point,
    zoom: 16.5,
    city: false,
    sure: true,
  });
  /** Like findSpotsFor, and when nothing fits, the same text as if typed with the keyboard on the other language. */
  const findSpots = async (text: string, signal: AbortSignal): Promise<{ spots: Spot[]; exact: boolean }> => {
    const meant = switchKeyboard(text);
    if (!meant) return findSpotsFor(text, signal);
    // both at once, so the wrong keyboard costs no extra wait; the text as typed only from the local list of towns
    const [found, other] = await Promise.all([
      findSpotsFor(text, signal, true),
      findSpotsFor(meant, signal).catch(() => ({ spots: [] as Spot[], exact: false })),
    ]);
    // a sure match for the text as typed wins
    if (found.exact || found.spots.some((x) => x.sure)) return found;
    if (found.spots.length && !other.spots.length) return found;
    return {
      exact: false,
      spots: [
        { q: text, name: meant, retype: meant, point: searchCenter, zoom: 0, city: false, keyboard: true },
        ...other.spots.slice(0, 3).map((x) => ({ ...x, q: text, guess: false, sure: false, keyboard: true })),
      ],
    };
  };
  /** `local`: only the list of towns, no map service (for text that is probably on the wrong keyboard). */
  const findSpotsFor = async (typed: string, signal: AbortSignal, local = false): Promise<{ spots: Spot[]; exact: boolean }> => {
    const none = { spots: [], exact: false };
    let text = typed;
    text = expandShort(text);
    const parsed = parseSearch(text);
    if (parsed.needs.length || parsed.openNow || parsed.foods.length) return none;
    if (local) {
      const towns = await matchTowns(text, 4).catch(() => [] as TownMatch[]);
      return { spots: towns.filter((t) => t.kind === 'exact' && t.checked && t.point).map((t) => townToSpot(text, t)), exact: towns[0]?.kind === 'exact' && !!towns[0].checked };
    }
    if (looksLikeAddress(text)) {
      const hits = await searchPlaces(text, me ?? searchCenter, lang, signal);
      if (!hits.length) return none;
      // Enter goes there only when the result has the house number typed (so "שניצל 20 טעמים" stays a search)
      const num = text.match(/\d{1,4}/)?.[0];
      const exact = !!num && new RegExp(`(^|\\D)${num}(\\D|$)`).test(hits[0].name);
      return {
        exact,
        spots: hits.slice(0, 4).map((hit) => addressSpot(text, hit)),
      };
    }
    if (parsed.rest !== text && !parsed.city) return none; // a sentence, not the name of a city
    const area = knownArea(text);
    if (area) return { spots: [{ q: typed, name: lang === 'en' ? text : area.name, point: area.point, zoom: area.zoom, city: false, sure: true }], exact: false };
    // a street and a town without a house number ("המלאכה חולון"): the street first, then the town
    const st = await splitStreetTown(parsed.city && parsed.cityKnown ? `${parsed.rest} ${parsed.city}` : text).catch(() => null);
    if (st) {
      const hits = await searchPlaces(`${st.street} ${st.town}`, me ?? searchCenter, lang, signal).catch(() => []);
      const onStreet = hits.filter((h) => h.name.includes(st.street) || closeName(st.street, h.name));
      // in the town that was typed; the same street in other towns only when the town has none
      const inTown = onStreet.filter((h) => closeName(st.town, h.detail.split(' · ')[0] ?? '') || h.detail.includes(st.town));
      // one line per street and town, even when the map has the street in several pieces
      const streets = (inTown.length ? inTown : onStreet).filter((h, i, all) => all.findIndex((x) => x.name === h.name && x.detail.split(',')[0] === h.detail.split(',')[0]) === i);
      if (streets.length) {
        return { exact: false, spots: [...streets.slice(0, 3).map((h) => addressSpot(text, h)), townToSpot(text, st.match)] };
      }
    }
    const towns = await matchTowns(text, 4).catch(() => [] as TownMatch[]);
    const top = towns[0];
    if (top?.kind === 'exact') {
      // a checked spot can be used now; any other is asked for only if the town is surely the one meant
      const list = towns.map((t) => townToSpot(text, t));
      if (!(top.checked && top.point)) {
        const found = await townSpot(top, lang, signal).catch(() => null);
        if (found) list[0] = { ...list[0], point: found.point, town: { ...top, point: found.point, checked: true } };
        else return { spots: list.slice(1), exact: false };
      }
      return { spots: list, exact: true };
    }
    // neighborhoods ("רמת אביב", "נווה צדק") next to close town names; a neighborhood with this very name comes first
    const areas = await findAreas(text, me ?? searchCenter, lang, signal).catch(() => []);
    const areaSpot = (a: (typeof areas)[number]): Spot => ({ q: text, name: a.name, detail: a.detail || undefined, point: a.point, zoom: 15, city: false, sure: a.exact });
    const mixed = [
      ...areas.filter((a) => a.exact).map(areaSpot),
      ...towns.map((t) => townToSpot(text, t)),
      ...areas.filter((a) => !a.exact).map(areaSpot),
    ].slice(0, 4);
    if (mixed.length) return { spots: mixed, exact: false };
    // only a street ("דיזנגוף")
    if (text.split(' ').length <= 3) {
      const streets = (await searchPlaces(text, me ?? searchCenter, lang, signal).catch(() => []))
        .filter((h) => normalize(h.name) === normalize(text.replace(/^רחוב\s+/, ''))).slice(0, 2);
      if (streets.length) return { spots: streets.map((h) => ({ ...addressSpot(text, h), sure: false })), exact: false };
    }
    // not in the list of towns, and not a neighborhood: an area the map service knows
    const hit = await findCity(text, lang, signal);
    return hit ? { spots: [{ q: text, ...hit, zoom: 13, city: true, sure: true }], exact: isCityName(text, hit.name) } : none;
  };
  useEffect(() => {
    const text = debouncedQuery.trim();
    setSpots([]);
    if (text.length < 2) return;
    // the wrong keyboard is offered at once; places on the map join it when they are found
    const meant = switchKeyboard(text);
    if (meant) setSpots([{ q: text, name: meant, retype: meant, point: searchCenter, zoom: 0, city: false, keyboard: true }]);
    const ctrl = new AbortController();
    findSpots(text, ctrl.signal).then((found) => {
      if (!found.spots.length || ctrl.signal.aborted) return;
      if (found.exact && found.spots[0].city && !selectedId) goTo(found.spots[0]);
      else setSpots(found.spots);
    }).catch(() => undefined);
    return () => ctrl.abort();
  }, [debouncedQuery, lang]);
  // "סושי בחולון": the map goes to the town by itself, and the words stay in the search box.
  const wentTo = useRef<string | null>(null);
  useEffect(() => {
    const city = heard.city;
    if (!city) { wentTo.current = null; return; }
    if (wentTo.current === city) return;
    const ctrl = new AbortController();
    (async () => {
      if (!heard.cityKnown) {
        if (!townsLoaded) return;
        const area = (await findAreas(city, me ?? searchCenter, lang, ctrl.signal).catch(() => [])).find((a) => a.exact);
        // or a street, with every word of it as typed
        const words = (t: string) => normalize(t).split(' ');
        const street = area ? null : (await searchPlaces(city, me ?? searchCenter, lang, ctrl.signal).catch(() => []))
          .find((h) => { const has = words(`${h.name} ${h.detail}`); return words(city).every((w) => has.includes(w)); });
        const spot = area?.point ?? street?.point;
        if (spot && !ctrl.signal.aborted) setAreaSpots((all) => ({ ...all, [city]: spot }));
        return;
      }
      const town = exactTown(city);
      const point = areaSpots[city] ?? knownArea(city)?.point ?? (town?.checked ? town.point : null)
        ?? (town ? (await townSpot(town, lang, ctrl.signal).catch(() => null))?.point : null);
      if (!point || ctrl.signal.aborted) return;
      wentTo.current = city;
      movedByUser.current = true;
      setMoved(true);
      setLocated((l) => (l === 'pending' ? 'fallback' : l));
      setFocus({ key: Date.now(), points: [point], zoom: /\d/.test(city) ? 16 : knownArea(city)?.zoom ?? 13 });
      setMapCenter(point);
      setSearchCenter(point);
    })();
    return () => ctrl.abort();
  }, [heard, townsLoaded, areaSpots, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Enter with no smart words: go to the address or city typed, if it is one. */
  const goTyped = async () => {
    const text = query.trim();
    if (cityHit && cityHit.q === text) {
      if (cityHit.retype) { if (visible.length === 0) pickSpot(cityHit); return; }
      // a close or partial town name goes there too, unless the text also finds places to eat
      if (cityHit.sure || visible.length === 0) goTo(cityHit);
      return;
    }
    if (text.length < 2) return;
    const found = await findSpots(text, new AbortController().signal).catch(() => null);
    if (!found?.spots.length) return;
    if (found.spots[0].retype) setSpots(found.spots);
    else if (found.exact || visible.length === 0) goTo(found.spots[0]);
    else setSpots(found.spots);
  };
  /** A suggestion picked: move the map there, or type the text as it was meant. */
  const pickSpot = (spot: Spot) => {
    if (spot.retype) {
      setQuery(spot.retype);
      setSpots([]);
      document.getElementById('q')?.focus();
      return;
    }
    goTo(spot);
  };
  // What shows under the search: suggestions for the text, or the recent picks while the empty box is in use.
  const showingRecent = !query.trim() && searchFocus && recent.length > 0 && !selected;
  // what came from reading the text on the other keyboard shows only when the text itself finds no places to eat
  const shownSpots = spots.filter((x) => !x.keyboard || (!loading && visible.length === 0));
  const options: Spot[] = showingRecent ? recent : shownSpots.length > 0 && !selected && !isFoodSearch(parseSearch(query)) ? shownSpots : [];
  useEffect(() => { setActive(-1); }, [spots, showingRecent]);
  useEffect(() => {
    if (active >= 0) document.getElementById(`spot-option-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  /** How far a suggestion is from you, when both spots are known for sure. */
  const spotDistance = (spot: Spot) => {
    if (!me) return null;
    if (spot.town && !(spot.town.checked && spot.town.point)) return null;
    return formatMeters(haversine(me, spot.point), lang);
  };
  // Words the map understands, like a need, "open now" or a city. Used on Enter or by the button, never while typing.
  const smart = useMemo(() => {
    const parsed = parseSearch(query);
    // a name or a street with a town is a search as it is; the suggestions answer it
    return parsed.needs.length > 0 || parsed.openNow || (parsed.city && (parsed.foods.length || !parsed.rest)) ? parsed : null;
  }, [query, parseSearch]);
  const applySmart = async () => {
    if (!smart) return;
    setFilter((f) => ({ ...f, ...Object.fromEntries(smart.needs.map((n) => [n, n === 'kosher' ? Math.max(f.kosher ?? 0, smart.kosherMin ?? 0) : 1])) }));
    if (smart.openNow) setOpenNow(true);
    const known = smart.city && smart.cityKnown ? areaSpots[smart.city] ?? knownArea(smart.city)?.point ?? null : null;
    const hit = smart.city && !known ? await findCity(smart.city, lang, new AbortController().signal).catch(() => null) : known && { name: smart.city!, point: known, matched: true };
    const isCity = !!hit && (smart.cityKnown || !!hit.matched || isCityName(smart.city!, hit.name));
    const understood = !smart.city || isCity || smart.cityKnown;
    if (understood && smart.foods.length) setCuisine(smart.foods);
    setQuery(understood ? smart.rest : smart.whole);
    if (isCity) {
      setFocus({ key: Date.now(), points: [hit.point], zoom: 13 });
      setMapCenter(hit.point);
      setSearchCenter(hit.point);
      logCity(sb, hit.name, hit.point.lat, hit.point.lng);
    }
    setSheet('half');
  };

  const missRef = useRef({ loading: true, found: 0 });
  missRef.current = { loading, found: visible.length + spots.length };
  // Remember what people look for, without remembering who: the settled text only, after a pause.
  useEffect(() => {
    const term = debouncedQuery.trim();
    if (term.length < 2) return;
    const t = setTimeout(() => {
      logSearch(sb, term);
      // nothing to eat and no place on the map fit it: worth knowing, to add what people miss
      const now = missRef.current;
      if (!now.loading && now.found === 0) logSearchMiss(sb, term);
    }, 2500);
    return () => clearTimeout(t);
  }, [sb, debouncedQuery]);
  // Each place opened counts once per visit, never who opened it.
  useEffect(() => {
    if (!selectedId) return;
    try {
      const seen: string[] = JSON.parse(sessionStorage.getItem(VIEWED_KEY) ?? '[]');
      if (seen.includes(selectedId)) return;
      sessionStorage.setItem(VIEWED_KEY, JSON.stringify([...seen.slice(-200), selectedId]));
    } catch { /* blocked storage: count anyway */ }
    logPlaceView(sb, selectedId);
  }, [sb, selectedId]);

  // A filter someone always uses stays on this device, and nowhere else: dietary needs can be personal.
  const [myFilter, setMyFilter] = useState(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(FILTER_KEY);
      if (!saved) return;
      setMyFilter(true);
      if (!initialNeed) setFilter({ ...NO_FILTER, ...JSON.parse(saved) });
    } catch { /* blocked storage */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggleMyFilter = () => {
    try {
      if (myFilter) localStorage.removeItem(FILTER_KEY);
      else localStorage.setItem(FILTER_KEY, JSON.stringify(filter));
      setMyFilter(!myFilter);
      showToast(myFilter ? L('הסינון הקבוע בוטל', 'Your saved filter was removed') : L('שמרנו. הסינון יופעל כאן בכל כניסה', "Saved. This filter will be on every time you come back"));
    } catch { /* blocked storage */ }
  };
  // The community queue is for people who are signed in.
  useEffect(() => { if ((!user || user.is_anonymous) && tab === 'queue') setTab('near'); }, [user, tab]);
  const fixAddress = useRef<string | null>(null);
  useEffect(() => {
    if (!user || user.is_anonymous) { setIsAdmin(false); return; }
    fetchProfile(sb, user.id).then((p) => setIsAdmin(p?.role === 'admin')).catch(() => setIsAdmin(false));
  }, [sb, user]);
  const saveFix = async (point: LatLng, address: string | null) => {
    if (!selectedId) return;
    setFixOpen(false);
    setFixingPin(false);
    try {
      await fixPlaceLocation(sb, selectedId, point, address);
      await refreshSelected();
      setFocus({ key: Date.now(), points: [point] });
      showToast(L('המיקום של המקום עודכן', "The place's location was updated"));
    } catch {
      showToast(L('השינוי לא נשמר. נסו שוב.', "The change wasn't saved. Please try again."));
    }
  };

  // Looking is open to everyone. Changing what's on the site needs an account.
  const needAccount = () => {
    if (user && !user.is_anonymous) return false;
    setAuth({ reason: L('כדי להוסיף, לאשר או לתקן מידע צריך להתחבר. כך המידע באתר נשאר אמין.', 'To add, confirm or fix information, please sign in. This keeps the site reliable.') });
    return true;
  };

  const onVote = useCallback(
    async (claimId: string, value: 1 | -1) => {
      if (needAccount()) return;
      try {
        await vote(sb, claimId, value);
        setVoted((m) => new Map(m).set(claimId, value));
        setQueue((q) => q.filter((x) => x.claim_id !== claimId));
        showToast(value === 1 ? L('תודה, האישור נרשם', 'Thanks, your confirmation was saved') : L('תודה. הדיווח נשלח לבדיקה של הקהילה', 'Thanks. Your report was sent for the community to check'));
        refreshSelected();
      } catch (e) {
        showToast(friendly(e, lang));
      }
    },
    [sb, user, showToast, refreshSelected],
  );

  // An admin's approval counts like three people's.
  const adminApprove = useCallback(async (claimId: string) => {
    try {
      await moderateClaim(sb, claimId, true);
      setQueue((q) => q.filter((x) => x.claim_id !== claimId));
      showToast(L('אושר באישור מנהל ✓', 'Approved by an admin ✓'));
      refreshSelected();
      setRefreshKey((k) => k + 1);
    } catch (e) { showToast(friendly(e, lang)); }
  }, [sb, showToast, refreshSelected]); // eslint-disable-line react-hooks/exhaustive-deps

  const startAdd = () => {
    if (needAccount()) return;
    deselect();
    setPicking(true);
    setSheet('peek');
    // start the pin on the spot in the middle of what the person is looking at
    setFocus({ key: Date.now(), points: [viewCenter ?? mapCenter], exact: true });
  };

  const share = async (place: Place) => {
    const url = `${window.location.origin}/place/${place.id}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(L('הקישור הועתק', 'Link copied'));
    } catch {
      showToast(url);
    }
  };

  const clearFilters = () => {
    setFilter(NO_FILTER);
    setOpenNow(false);
    setCuisine([]);
  };
  const resetFilters = () => {
    clearFilters();
    setQuery('');
  };

  const snapped = useMemo(() => {
    if (!navigating || !me || !directions) return null;
    const s = snapToLine(me, directions.geometry.coordinates);
    return s && s.meters <= OFF_ROUTE_M[mode] ? s : null;
  }, [navigating, me, directions, mode]);

  // Roads rarely pass exactly through a point, so the line is joined to the person and to the place.
  const route = useMemo(() => {
    if (!directions) return dirLoading ? straight : null;
    const line = directions.geometry.coordinates;
    // On the way the dot rides the line and the part already walked disappears.
    const coordinates: [number, number][] = snapped
      ? [[snapped.point.lng, snapped.point.lat], ...line.slice(snapped.index + 1)]
      : me ? [[me.lng, me.lat], ...line] : [...line];
    if (selected) coordinates.push([selected.lng, selected.lat]);
    return { ...directions.geometry, coordinates };
  }, [directions, dirLoading, straight, me, snapped, selected]);
  const activeNeeds = Object.values(filter).filter((v) => v !== null && v !== undefined).length;
  const showSearchHere = false;
  const swipe = useRef<{ x: number; y: number; t: number; scrolled: boolean } | null>(null);
  const cycleSheet = () => {
    if (dragged.current) { dragged.current = false; return; }
    setSheet((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
  };

  // Phone: the list follows the finger on the handle and the header, then settles on the closest size.
  const appRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; h: number; t: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  // On a phone this sits at the top of the screen; beside the list it stays in the panel.
  const brandBar = (
      <div className="brand">
        <Link href="/" className="brand-home" aria-label={L('Okeat, לדף הבית', 'Okeat, home page')}>
          <Logo size={44} />
          <span className="brand-text">
            <span className="h1">okeat</span>
            <span className="tag">{L('איפה באמת אפשר לאכול', 'Where you can really eat')}</span>
          </span>
        </Link>
        <Link href="/" className="dt-btn map-home" aria-label={L('לדף הבית', 'To the home page')} title={L('לדף הבית', 'To the home page')}>
          <span aria-hidden="true">🏠</span>
        </Link>
        <DisplayToggles compact />
        <AccountButton
          sb={sb}
          user={user}
          ready={ready}
          onSignIn={() => setAuth({})}
          onSignedOut={() => showToast(L('התנתקת', 'You signed out'))}
        />
      </div>
  );

  // A sheet pulled all the way up stops under the top bar.
  const sheetMax = () => window.innerHeight - (document.querySelector('.map-top')?.getBoundingClientRect().height ?? 0);

  const sheetDrag = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const panel = e.currentTarget.closest('.panel') as HTMLElement | null;
      if (!panel || !panel.querySelector<HTMLElement>('.sheet-handle')?.offsetParent) return; // desktop
      if ((e.target as HTMLElement).closest('input, a, [role="tab"], button:not(.sheet-handle)')) return;
      drag.current = { y: e.clientY, h: panel.getBoundingClientRect().height, t: Date.now(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const dy = d.y - e.clientY;
      if (!d.moved && Math.abs(dy) < 6) return;
      d.moved = true;
      appRef.current?.classList.add('sheet-dragging');
      const h = Math.min(sheetMax(), Math.max(150, d.h + dy));
      appRef.current?.style.setProperty('--sheet-h', `${h}px`);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      drag.current = null;
      if (!d?.moved) return;
      dragged.current = true;
      setTimeout(() => { dragged.current = false; }, 300);
      const vh = window.innerHeight;
      const dy = d.y - e.clientY;
      const end = d.h + dy;
      const sizes: [Sheet, number][] = [['peek', 200], ['half', vh * 0.56], ['full', sheetMax()]];
      // a quick flick goes one size further in that direction
      const flick = Math.abs(dy) / Math.max(1, Date.now() - d.t) > 0.5;
      const aim = flick ? end + Math.sign(dy) * vh * 0.2 : end;
      const next = sizes.reduce((a, b) => (Math.abs(b[1] - aim) < Math.abs(a[1] - aim) ? b : a))[0];
      appRef.current?.classList.remove('sheet-dragging');
      appRef.current?.style.removeProperty('--sheet-h');
      setSheet(next);
    },
    onPointerCancel: () => {
      drag.current = null;
      appRef.current?.classList.remove('sheet-dragging');
      appRef.current?.style.removeProperty('--sheet-h');
    },
  };
  const currentStep = navigating && directions ? directions.steps[Math.min(stepIndex, directions.steps.length - 1)] : null;

  return (
    <div className="app" data-sheet={sheet} data-panel={panelClosed ? 'closed' : 'open'} data-place={selected ? 'open' : undefined} ref={appRef}>
      <button type="button" className="panel-toggle" aria-expanded={!panelClosed} aria-label={panelClosed ? L('פתיחת התפריט', 'Open the menu') : L('קיפול התפריט', 'Fold the menu')} onClick={() => setPanelClosed((v) => !v)}>
        <span aria-hidden="true">{panelClosed ? '☰' : '✕'}</span>
      </button>
      <div className="map-wrap">
        {!TOKEN ? (
          <div className="map-msg">{L('המפה לא זמינה כרגע. נסו שוב בעוד רגע.', 'The map is not available right now. Please try again soon.')}</div>
        ) : located === 'pending' ? (
          <div className="map-msg"><Logo size={64} /><span>{L('מאתרים את המיקום שלך…', 'Finding your location…')}</span></div>
        ) : (
          <MapView
            initialCenter={searchCenter}
            user={snapped?.point ?? me}
            places={mapPlaces}
            selectedId={selectedId}
            route={route}
            focus={focus}
            onSelect={select}
            onUserMove={setMapCenter}
            onTurned={setTurned}
            picking={picking || pickingMe || fixingPin}
            onCenter={setViewCenter}
            centerGetter={centerGetter}
            follow={navigating && !followPaused}
            onUserDrag={() => { setStrayed(true); if (navigating) pauseFollow(); }}
            lang={lang}
          />
        )}

        {currentStep ? (
          <NavBanner step={currentStep} toNext={toNext} onStop={stopNav} onPrev={manualLabel ? () => moveStep(-1) : undefined} onNext={manualLabel ? () => moveStep(1) : undefined} voice={voice} onVoice={speechSupported() ? () => { setVoice((v) => !v); stopSpeaking(); } : undefined} />
        ) : fixingPin ? (
          <>
            <PickPin emoji="🍴" />
            <div className="pickbar" role="dialog" aria-label={L('תיקון מיקום המקום', "Fix the place's location")}>
              <span>{L('הזיזו את המפה או לחצו עליה, עד שחוד הסיכה נמצא בדיוק על המקום', 'Move or click the map until the tip of the pin is exactly on the place')}</span>
              <span className="pick-acts">
                <button type="button" className="ok" onClick={() => saveFix(pinPoint(), fixAddress.current)}>{L('זה המקום', "That's the place")}</button>
                <button type="button" onClick={() => setFixingPin(false)}>{L('ביטול', 'Cancel')}</button>
              </span>
            </div>
          </>
        ) : pickingMe ? (
          <>
            <PickPin emoji="🧍" />
            <div className="pickbar" role="dialog" aria-label={L('בחירת המיקום שלי', 'Choose my location')}>
              <span>{L('הזיזו את המפה או לחצו עליה, עד שחוד הסיכה נמצא במקום שבו אתם נמצאים', 'Move or click the map until the tip of the pin is where you are')}</span>
              <span className="pick-acts">
                <button type="button" className="ok" onClick={() => setMyLocation(pinPoint(), L('נבחר על המפה', 'Picked on the map'))}>{L('אני כאן', "I'm here")}</button>
                <button type="button" onClick={() => setPickingMe(false)}>{L('ביטול', 'Cancel')}</button>
              </span>
            </div>
          </>
        ) : picking ? (
          <>
            <PickPin emoji="🍴" />
            <div className="pickbar" role="dialog" aria-label={L('בחירת מיקום למקום חדש', 'Choose the spot for a new place')}>
              <span>{L('הזיזו את המפה או לחצו עליה, עד שחוד הסיכה נמצא בדיוק על המקום', 'Move or click the map until the tip of the pin is exactly on the place')}</span>
              <span className="pick-acts">
                <button type="button" className="ok" onClick={() => { const p = pinPoint(); setPicking(false); setAddAddress(''); setAddAt(p); }}>{L('זה המקום', "That's the place")}</button>
                <button type="button" onClick={() => setAddSearch(true)}>{L('לפי כתובת', 'By address')}</button>
                <button type="button" onClick={() => { setPicking(false); setAddSearch(false); }}>{L('ביטול', 'Cancel')}</button>
              </span>
            </div>
          </>
        ) : showSearchHere ? (
          <button type="button" className="search-here" onClick={() => setSearchCenter(mapCenter)}>
            {L('חיפוש באזור הזה', 'Search this area')}
          </button>
        ) : located === 'fallback' && !selected && !moved ? (
          <div className="notice">{L('מוצגת רמת גן. אפשר להזיז את המפה.', 'Showing Ramat Gan. Move the map to look elsewhere.')}</div>
        ) : null}

        {addSearch && (
          <LocationPicker
            adding
            manualLabel={null}
            near={viewCenter ?? me ?? mapCenter}
            onGps={() => undefined}
            onPickOnMap={() => setAddSearch(false)}
            onChoose={(point, label) => { setAddSearch(false); setPicking(false); setAddAddress(label); setAddAt(point); }}
            onClose={() => setAddSearch(false)}
          />
        )}
        {fixOpen && selected && (
          <LocationPicker
            fixing
            manualLabel={null}
            near={selected}
            onGps={() => undefined}
            onPickOnMap={(typed) => { fixAddress.current = typed || null; setFixOpen(false); setFixingPin(true); setSheet('peek'); setFocus({ key: Date.now(), points: [selected], exact: true }); }}
            onChoose={(point, label) => saveFix(point, label)}
            onClose={() => setFixOpen(false)}
          />
        )}
        {locOpen && (
          <LocationPicker
            manualLabel={manualLabel}
            near={viewCenter ?? me ?? mapCenter}
            onGps={askForGps}
            onPickOnMap={() => { setLocOpen(false); stopNav(); setPickingMe(true); setSheet('peek'); setFocus({ key: Date.now(), points: [me ?? viewCenter ?? mapCenter], exact: true }); }}
            onChoose={setMyLocation}
            onClose={() => setLocOpen(false)}
          />
        )}

        {TOKEN && located !== 'pending' && !picking && !pickingMe && (
          <div className="map-tools">
            {!navigating && (turned || (strayed && me)) && (
              <button type="button" className="map-tool wide back" onClick={() => { setStrayed(false); setFocus({ key: Date.now(), points: [me ?? viewCenter ?? mapCenter], straight: true }); }}>
                <span aria-hidden="true">🧭</span> <span className="tool-label">{me ? L('חזרה אליי', 'Back to me') : L('יישור המפה', 'Straighten the map')}</span>
              </button>
            )}
            {navigating && followPaused ? (
              <button type="button" className="map-tool wide route-back" onClick={() => setFollowPaused(false)}>
                <svg viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 20c2-5 5-4 7-8s5-3 7-8" strokeDasharray="2.6 3.2" /><path d="M12 3l7 3-3 7" /></svg>
                <span className="tool-label">{L('חזרה למסלול', 'Back to the route')}</span>
              </button>
            ) : (
              <button type="button" className={`map-tool wide${manualLabel ? ' manual' : ''}`} onClick={() => setLocOpen((o) => !o)} aria-expanded={locOpen} aria-haspopup="dialog">
                <span aria-hidden="true">📍</span> <span className="tool-label">{manualLabel ? L('המיקום שבחרתי', 'My chosen location') : L('המיקום שלי', 'My location')}</span>
              </button>
            )}
            {route && !navigating && (
              <button
                type="button"
                className="map-tool wide route-off"
                // a mouse hides the route on press, so nothing that moves or redraws before the release can swallow the click
                onPointerDown={(e) => { if (e.pointerType === 'mouse' && e.button === 0) { e.preventDefault(); clearRoute(); } }}
                onClick={clearRoute}
              >
                <svg viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19c3-6 11-3 13-9" strokeDasharray="2.6 3.2" /><circle cx="5" cy="19" r="1.8" /><path d="m15 3 6 6M21 3l-6 6" /></svg>
                <span className="tool-label">{L('הסתרת המסלול', 'Hide the route')}</span>
              </button>
            )}
          </div>
        )}

        {!picking && !pickingMe && !navigating && TOKEN && located !== 'pending' && (
          <button type="button" className="fab" onClick={startAdd}>
            <svg viewBox="0 0 24 24" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            <span className="tool-label">{L('הוספת מקום', 'Add a place')}</span>
          </button>
        )}
      </div>

      <header className="map-top">{brandBar}</header>
      <aside className="panel" aria-label={L('מקומות', 'Places')} id="main" data-read-root
        onTouchStart={(e) => { if ((e.target as HTMLElement).closest('.sheet-handle, .panel-head')) return; swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), scrolled: (bodyRef.current?.scrollTop ?? 0) > 0 }; }}
        onTouchEnd={(e) => {
          const s0 = swipe.current;
          swipe.current = null;
          if (!s0 || Date.now() - s0.t > 700) return;
          const dy = e.changedTouches[0].clientY - s0.y;
          if (Math.abs(e.changedTouches[0].clientX - s0.x) > Math.abs(dy)) return; // sideways, like a row of filters
          // Scrolling the list must not resize the sheet. Only the smallest size grows from here.
          if (dy < -40) setSheet((v) => (v === 'peek' ? 'half' : v));
          else if (dy > 40 && !s0.scrolled) setSheet((v) => (v === 'full' ? 'half' : 'peek'));
        }}>
        <button type="button" className="sheet-handle" {...sheetDrag} onClick={cycleSheet} aria-label={L('הגדלה או הקטנה של הרשימה', 'Make the list bigger or smaller')}>
          <span />
        </button>
        <div className="panel-head" {...sheetDrag}>
          {brandBar}
          <div className="search">
            <svg viewBox="0 0 24 24" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <label className="vh" htmlFor="q">{L('חיפוש מקום', 'Search for a place')}</label>
            <input
              id="q"
              type="search"
              placeholder={L('מה בא לך לאכול?', 'What do you feel like eating?')}
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchFocus(true);
                setTab('near');
                if (selectedId) deselect();
              }}
              onFocus={() => { preloadTowns(); setSearchFocus(true); if (sheet === 'peek') setSheet('half'); }}
              // a moment later, so a tap on a suggestion still lands
              onBlur={() => { setTimeout(() => window.scrollTo(0, 0), 60); setTimeout(() => setSearchFocus(false), 250); }}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={options.length > 0}
              aria-controls="spot-options"
              aria-activedescendant={active >= 0 && active < options.length ? `spot-option-${active}` : undefined}
              enterKeyHint="search"
              onKeyDown={(e) => {
                // arrows move between the suggestions, Enter picks one, Esc closes them
                if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length > 0) {
                  e.preventDefault();
                  const step = e.key === 'ArrowDown' ? 1 : -1;
                  setActive((a) => { const next = a + step; return next < -1 ? options.length - 1 : next >= options.length ? -1 : next; });
                  return;
                }
                if (e.key === 'Escape' && options.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  setSpots([]);
                  setSearchFocus(false);
                  setActive(-1);
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const pick = active >= 0 ? options[active] : undefined;
                  if (!pick?.retype) e.currentTarget.blur();
                  if (pick) pickSpot(pick);
                  else if (smart) applySmart();
                  else goTyped();
                }
              }}
            />
            {query && (
              <button type="button" className="search-clear" aria-label={L('ניקוי החיפוש', 'Clear the search')} onClick={() => { setQuery(''); if (selectedId) deselect(); }}>
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </div>
          {user && !user.is_anonymous && <div className="tabs" role="tablist">
            <button type="button" role="tab" className="tab" aria-selected={tab === 'near'} onClick={() => { setTab('near'); if (sheet === 'peek') setSheet('half'); }}>
              {L('בסביבה', 'Nearby')}
            </button>
            <button type="button" role="tab" className="tab" aria-selected={tab === 'queue'} onClick={() => { setTab('queue'); deselect(); if (sheet === 'peek') setSheet('half'); }}>
              {L('לאישור הקהילה', 'For the community to confirm')} {queue.length > 0 && <span className="count">{queue.length}</span>}
            </button>
          </div>}
        </div>

        <button type="button" className="to-map" onClick={() => setSheet('peek')}>
          <span aria-hidden="true">🗺️</span> {L('למפה', 'To the map')}
        </button>
        <div className="panel-body" ref={bodyRef} onScroll={(e) => {
          const far = e.currentTarget.scrollTop > 320;
          if (far !== showTop) setShowTop(far);
        }}>
          {smart?.city && !smart.cityKnown && !selected && (
            <button type="button" className="city-jump" onClick={applySmart}>
              <span aria-hidden="true">✨</span> {L('הבנו! לחצו כדי לסנן לפי החיפוש', 'Got it! Tap to filter by your search')}
            </button>
          )}
          {!query.trim() && searchFocus && recent.length === 0 && !selected && (
            <p className="spot-hint"><span aria-hidden="true">🕘</span> {L('מקומות שתבחרו מתוך החיפוש יופיעו כאן בפעם הבאה', 'Places you pick from the search will show here next time')}</p>
          )}
          {options.length > 0 && (
            <div className="spot-list">
              {showingRecent
                ? (
                  <div className="spot-head">
                    <span>{L('חיפושים אחרונים', 'Recent searches')}</span>
                    <button type="button" className="spot-clear" onClick={forgetRecent}>{L('ניקוי', 'Clear')}</button>
                  </div>
                )
                : options[0].guess && <p className="spot-guess">{L('האם התכוונת ל...', 'Did you mean...')}</p>}
              <div id="spot-options" className="spot-options" role="listbox" aria-label={showingRecent ? L('חיפושים אחרונים', 'Recent searches') : L('מקומות במפה שמתאימים לחיפוש', 'Places on the map that fit your search')}>
                {options.map((spot, i) => {
                  const far = spot.retype ? null : spotDistance(spot);
                  const name = <Highlight text={spot.name} typed={showingRecent ? '' : spot.q} />;
                  return (
                    <button
                      key={`${spot.name}-${i}`}
                      id={`spot-option-${i}`}
                      type="button"
                      role="option"
                      aria-selected={i === active}
                      className={`city-jump spot-item${i === active ? ' active' : ''}`}
                      style={{ animationDelay: `${i * 55}ms` }}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pickSpot(spot)}
                    >
                      <span aria-hidden="true">{showingRecent ? '🕘' : spot.retype ? '⌨️' : '📍'}</span>
                      <span className="spot-text">
                        <span>{showingRecent
                          ? name
                          : spot.retype
                          ? (lang === 'en' ? <>Did you mean to type <b>{spot.retype}</b>?</> : <>התכוונת לכתוב <b>{spot.retype}</b>?</>)
                          : spot.city
                          ? (lang === 'en' ? <>Show {name} on the map</> : <>הצגת האזור של {name} במפה</>)
                          : (lang === 'en' ? <>Go to {name} on the map</> : <>מעבר ל{name} במפה</>)}</span>
                        {spot.detail && <small>{spot.detail}</small>}
                      </span>
                      {far && <span className="spot-far">{far}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {tab === 'queue' ? (
            <CommunityQueue
              signedIn
              items={queue}
              loading={queueLoading}
              onSignIn={() => setAuth({})}
              onVote={onVote}
              onAdminApprove={isAdmin ? adminApprove : undefined}
              onShow={select}
              onAdd={startAdd}
            />
          ) : selected ? (
            <PlaceDetail
              place={selected}
              signedIn={signedIn}
              onSignIn={() => setAuth({ reason: L('כדי להוסיף, לאשר או לתקן מידע צריך להתחבר. כך המידע באתר נשאר אמין.', 'To add, confirm or fix information, please sign in. It keeps the site reliable.') })}
              onFixLocation={isAdmin ? () => setFixOpen(true) : undefined}
              onAdminApprove={isAdmin ? adminApprove : undefined}
              onFood={(c) => { deselect(); setQuery(''); setCuisine([c]); if (sheet === 'peek') setSheet('half'); }}
              onNeed={(n) => { deselect(); setQuery(''); setFilter({ ...NO_FILTER, [n]: FILTER_OPTIONS[n][0].min }); if (sheet === 'peek') setSheet('half'); }}
              goPanel={
                <NavPanel
                  place={selected}
                  hasLocation={!!me || located === 'pending'}
                  mode={mode}
                  directions={directions}
                  loading={dirLoading || located === 'pending'}
                  navigating={navigating}
                  stepIndex={stepIndex}
                  toNext={toNext}
                  onMode={changeMode}
                  onStart={startNav}
                  onStop={stopNav}
                  onSetLocation={() => setLocOpen(true)}
                />
              }
              voted={voted}
              certificateUrl={(path) => certificateUrl(sb, path)}
              onBack={() => {
                deselect();
                // one result means they looked up that place, so the list opens again; several stay to compare
                if (visible.length <= 1) setQuery('');
              }}
              onVote={onVote}
              onAddCertificate={() => { if (!needAccount()) setCertFor(selected); }}
              onAddInfo={(need) => { if (!needAccount()) setInfoFor({ place: selected, need }); }}
              onShare={() => share(selected)}
              extra={
                <>
                <PlaceExtras
                  key={`extras-${selected.id}`}
                  sb={sb}
                  place={selected}
                  userId={user && !user.is_anonymous ? user.id : null}
                  isAdmin={isAdmin}
                  onSignIn={(reason) => setAuth({ reason })}
                  onToast={showToast}
                  onChanged={() => { setRefreshKey((k) => k + 1); refreshSelected(); }}
                />
                <PlaceCommunity
                  key={selected.id}
                  sb={sb}
                  place={selected}
                  isAdmin={isAdmin} signedIn={!!user && !user.is_anonymous}
                  onSignIn={(reason) => setAuth({ reason })}
                  onToast={showToast}
                  onChanged={() => { setRefreshKey((k) => k + 1); refreshSelected(); }}
                />
                <div id="place-similar" />
                </>
              }
            />
          ) : (
            <>
              <FilterBar
                familyReady={familyReady}
                foods={foods}
                filter={filter}
                openNow={openNow}
                // a filter turned on is counted (which one, not who), for the admin to see what people need
                onFilter={(f) => {
                  (Object.keys(f) as Need[]).forEach((n) => { if ((f[n] ?? null) !== null && (filter[n] ?? null) === null) logFilter(sb, n); });
                  setFilter(f);
                }}
                onOpenNow={(v) => { if (v) logFilter(sb, 'open_now'); setOpenNow(v); }}
                cuisine={cuisine}
                onCuisine={(c) => { c.filter((x) => !cuisine.includes(x)).forEach((x) => logFilter(sb, `cuisine:${x}`)); setCuisine(c); }}
                onClear={clearFilters}
              />
              {(myFilter || activeNeeds > 0) && (
                <button type="button" className="link more-needs" onClick={toggleMyFilter}>
                  {myFilter ? L('⭐ הסינון הקבוע שלך פעיל. לביטול', '⭐ Your saved filter is on. Remove it') : L('⭐ לזכור את הסינון הזה במכשיר הזה', '⭐ Remember this filter on this device')}
                </button>
              )}
              <PlaceList
                fromLabel={manualLabel}
                nothingClose={(places[0]?.distance_m ?? 0) > 5000}
                places={visible}
                loading={loading || located === 'pending'}
                error={error}
                activeNeeds={activeNeeds}
                onSelect={select}
                onReset={resetFilters}
              />
            </>
          )}
        </div>
        {showTop && (
          <button type="button" className="to-top" aria-label={L('חזרה למעלה', 'Back to top')} title={L('חזרה למעלה', 'Back to top')} onClick={() => bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}>
            <span aria-hidden="true">↑</span>
          </button>
        )}
      </aside>

      {ask && <LocationAsk onNo={() => { saveAsked('no'); setAsk(false); }} onYes={() => { saveAsked('yes'); setAsk(false); locateMe(); }} />}
      {locHelp && <LocationHelp onClose={() => setLocHelp(false)} onPick={() => { setLocHelp(false); setLocOpen(true); }} onRetry={() => { setLocHelp(false); locateMe(); }} />}
      {auth && <AuthDialog sb={sb} reason={auth.reason} startWithCode={auth.startWithCode} onClose={() => setAuth(null)} />}

      {addAt && (
        <AddPlaceDialog
          sb={sb}
          location={addAt}
          initialAddress={addAddress}
          onClose={() => setAddAt(null)}
          onDone={(id, warning) => {
            setAddAt(null);
            showToast(warning ?? L('תודה! המקום כבר במפה, ומסומן "ממתין לאישור" עד ששלושה אנשים יאשרו', 'Thanks! The place is on the map now, marked "waiting" until three people confirm it'));
            setRefreshKey((k) => k + 1);
            select(id);
          }}
        />
      )}

      {infoFor && (
        <AddInfoDialog
          sb={sb}
          place={infoFor.place}
          need={infoFor.need}
          onClose={() => setInfoFor(null)}
          onDone={() => {
            setInfoFor(null);
            showToast(L('תודה! זה יופיע אחרי ששלושה אנשים יאשרו', 'Thanks! This will appear after three people confirm it'));
            refreshSelected();
          }}
        />
      )}

      {certFor && (
        <CertificateDialog
          sb={sb}
          place={certFor}
          onClose={() => setCertFor(null)}
          onDone={() => {
            setCertFor(null);
            showToast(L('התעודה נשלחה לאישור הקהילה', 'The certificate was sent for the community to confirm'));
            refreshSelected();
          }}
        />
      )}

      <Toast text={toast} />
    </div>
  );
}

/** The tip of the pin is exactly the middle of the map, the point that gets saved. */
function PickPin({ emoji }: { emoji: string }) {
  return (
    <>
      <div className="pick-pin" aria-hidden="true">
        <svg viewBox="0 0 40 52" width="40" height="52">
          <path className="pin-body" d="M20 52C20 52 2 31 2 19a18 18 0 1 1 36 0c0 12-18 33-18 33Z" />
          <circle className="pin-face" cx="20" cy="19" r="13" />
          <text x="20" y="25" textAnchor="middle" fontSize="16">{emoji}</text>
        </svg>
      </div>
      <span className="pick-dot" aria-hidden="true" />
    </>
  );
}
