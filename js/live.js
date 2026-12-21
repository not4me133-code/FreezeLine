// Live mode: address -> route -> hourly forecast along the route. All free, no keys.
import { chunkRoute, gridKey, haversineMi, isBridgeName } from './geo.js';

const TIMEOUT_MS = 8000;

async function getJSON(url, what) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`${what} answered ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${what} took too long to answer`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function route(a, b) {
  const key = `fl:route:v2:${a.lat.toFixed(4)},${a.lon.toFixed(4)}:${b.lat.toFixed(4)},${b.lon.toFixed(4)}`;
  try { const hit = localStorage.getItem(key); if (hit) return JSON.parse(hit); } catch {}
  const d = await getJSON(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&steps=true`, 'Route service');
  const r = d.routes?.[0];
  if (!r) throw new Error('No driving route found between those places.');
  const coords = r.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  const miles = r.distance / 1609.34;
  const count = Math.max(12, Math.min(40, Math.round(miles / 0.4)));
  const out = { miles, minutes: r.duration / 60, segments: chunkRoute(coords, r.legs.flatMap((l) => l.steps), count) };
  try { localStorage.setItem(key, JSON.stringify(out)); } catch {}
  return out;
}

export async function forecast(segments) {
  const keys = new Map();
  for (const s of segments) {
    const k = gridKey(s.mid);
    if (!keys.has(k)) keys.set(k, keys.size);
    s.point = keys.get(k);
  }
  const pts = [...keys.keys()].map((k) => k.split(',').map(Number));
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p[0]).join(',')}&longitude=${pts.map((p) => p[1]).join(',')}`
    + '&hourly=temperature_2m,soil_temperature_0cm,dew_point_2m,precipitation,weather_code,shortwave_radiation,snow_depth,wind_speed_10m&past_days=1&forecast_days=3&timezone=auto&timeformat=unixtime';
  let w = await getJSON(url, 'Weather service');
  if (!Array.isArray(w)) w = [w];
  const base = w[0];
  const baseTimes = base.hourly.time;
  const tz = base.timezone || 'UTC';
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const toIso = (sec) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(sec * 1000)).map((x) => [x.type, x.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:00`;
  };
  const hours = baseTimes.map(toIso);
  const nowSec = Math.floor(Date.now() / 3600000) * 3600;
  let nowIndex = baseTimes.indexOf(nowSec);
  if (nowIndex < 0) nowIndex = Math.max(0, baseTimes.findIndex((t) => t >= nowSec));
  // Reindex every point by UTC unix timestamp so routes crossing timezone boundaries stay aligned.
  const align = (p) => {
    const idx = new Map(p.hourly.time.map((t, j) => [t, j]));
    const pick = (arr) => baseTimes.map((t) => { const j = idx.get(t); return j == null ? null : arr[j]; });
    return {
      air: pick(p.hourly.temperature_2m),
      soil: pick(p.hourly.soil_temperature_0cm),
      dew: pick(p.hourly.dew_point_2m),
      precip: pick(p.hourly.precipitation),
      code: pick(p.hourly.weather_code),
      rad: p.hourly.shortwave_radiation ? pick(p.hourly.shortwave_radiation) : null,
      snowDepth: p.hourly.snow_depth ? pick(p.hourly.snow_depth) : null,
      wind: p.hourly.wind_speed_10m ? pick(p.hourly.wind_speed_10m) : null,
    };
  };
  return { hours, nowIndex, tz, points: w.map(align) };
}

// Detect real bridges along a route using OSM Overpass (gracefully optional; falls back to road names).
export async function detectBridges(segments) {
  const hits = new Set();
  segments.forEach((s, i) => { if (isBridgeName(s.road)) hits.add(i); });
  if (!segments.length) return hits;
  let sMin = Infinity; let sMax = -Infinity; let wMin = Infinity; let wMax = -Infinity;
  for (const seg of segments) {
    for (const [lat, lon] of seg.coords) {
      if (lat < sMin) sMin = lat; if (lat > sMax) sMax = lat;
      if (lon < wMin) wMin = lon; if (lon > wMax) wMax = lon;
    }
  }
  const cacheKey = `fl:bridges:v1:${sMin.toFixed(3)},${wMin.toFixed(3)},${sMax.toFixed(3)},${wMax.toFixed(3)}`;
  let centers = null;
  try { const raw = localStorage.getItem(cacheKey); if (raw) centers = JSON.parse(raw); } catch {}
  if (!centers) {
    const pad = 0.005;
    // Skip Overpass query on huge multi-state bounding boxes to keep responses fast and polite.
    if (sMax - sMin > 1.5 || wMax - wMin > 1.5) return hits;
    const q = `[out:json][timeout:6];way["bridge"="yes"]["highway"](${(sMin - pad).toFixed(4)},${(wMin - pad).toFixed(4)},${(sMax + pad).toFixed(4)},${(wMax + pad).toFixed(4)});out tags center 120;`;
    const endpoints = ['https://overpass-api.de/api/interpreter'];
    for (const base of endpoints) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch(`${base}?data=${encodeURIComponent(q)}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
        clearTimeout(timer);
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.startsWith('{')) continue;
        const j = JSON.parse(text);
        centers = (j.elements || []).filter((e) => e.center).map((e) => [e.center.lat, e.center.lon, e.tags?.name || '']);
        try { localStorage.setItem(cacheKey, JSON.stringify(centers)); } catch {}
        break;
      } catch { /* try next mirror */ }
    }
  }
  if (!Array.isArray(centers)) return hits;
  segments.forEach((seg, i) => {
    if (hits.has(i)) return;
    for (const [blat, blon] of centers) {
      if (seg.coords.some((c) => haversineMi(c, [blat, blon]) <= 0.14)) {
        hits.add(i);
        break;
      }
    }
  });
  return hits;
}

// Fetch segment elevations from Open-Meteo Elevation API and flag non-bridge steep grades (>= 5%).
export async function fetchSteepGrades(segments) {
  const steepMap = new Map();
  if (segments.length < 2) return steepMap;
  try {
    const lats = segments.map((s) => s.mid[0].toFixed(4)).join(',');
    const lons = segments.map((s) => s.mid[1].toFixed(4)).join(',');
    const d = await getJSON(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, 'Elevation service');
    const elev = d.elevation;
    if (!Array.isArray(elev) || elev.length !== segments.length) return steepMap;
    for (let i = 1; i < segments.length; i++) {
      // Skip bridges so river/canyon DEM drops beneath decks never trigger false steep-hill flags.
      if (segments[i].bridge || segments[i - 1].bridge) continue;
      if (elev[i] == null || elev[i - 1] == null) continue;
      const distM = haversineMi(segments[i - 1].mid, segments[i].mid) * 1609.34;
      if (distM < 150) continue;
      const gradePct = Math.abs(elev[i] - elev[i - 1]) / distM * 100;
      if (gradePct >= 5) steepMap.set(i, +gradePct.toFixed(1));
    }
  } catch { /* optional enrichment */ }
  return steepMap;
}

const WINTER_ALERT_RE = /\b(ice storm|freezing rain|freezing drizzle|freezing fog|winter storm|winter weather|blizzard|snow squall|lake effect snow|wind chill|extreme cold|cold weather)\b/i;
// Official NWS active alerts (US only, free, no API key). Fails silently outside US or on timeout.
export async function fetchNwsAlerts(segments) {
  if (!segments.length) return [];
  const samplePts = segments.length >= 3
    ? [segments[0].mid, segments[Math.floor(segments.length / 2)].mid, segments.at(-1).mid]
    : [segments[0].mid, segments.at(-1).mid];
  const seen = new Set();
  const alerts = [];
  for (const [lat, lon] of samplePts) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/geo+json', 'User-Agent': 'FreezeLine (freezeline-app)' },
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const d = await res.json();
      for (const f of d.features || []) {
        const p = f.properties || {};
        if (!WINTER_ALERT_RE.test(p.event || '') || seen.has(f.id || p.id)) continue;
        seen.add(f.id || p.id);
        alerts.push({ event: p.event, area: p.areaDesc || '', headline: p.headline || p.event, expires: p.expires || null, severity: p.severity || '' });
      }
    } catch { /* non-US or NWS unreachable */ }
  }
  return alerts;
}

// ---- Place search ----
// As you type: Esri's World Geocoding suggest (free for searches that aren't stored, no key, built for
// autocomplete): towns, street addresses, landmarks, schools and businesses, nearest first.
// Coordinates are looked up only for the place the user picks (locate).
// Backup if Esri is down: Open-Meteo towns as you type, plus a Nominatim search row (one search per tap,
// since Nominatim's policy forbids search-as-you-type).

const near2 = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));
const ESRI = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';
const DEPT = /\b(Pharmacy|Photo|Vision|Optical|Auto Care|Tire|Bakery|Deli|Garden Center|Fuel|Gas Station|Pickup|Entrance)\b/i;
const POSTCODE = /^(\d{4,6}(-\d{4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d)$/; // ZIP and other number-only postcodes, Canadian postcodes

// "Empire State Building, 350 5th Ave, New York, NY, 10001, USA" -> title, subtitle and a short label.
export function esriPlace(text) {
  const parts = text.split(', ').filter((x) => !POSTCODE.test(x));
  if (parts.length > 1 && parts.at(-1) === 'USA') parts.pop();
  const [title, ...rest] = parts;
  const core = rest.length > 1 && /^[A-Z]{3}$/.test(rest.at(-1)) ? rest.slice(0, -1) : rest; // drop "CAN", "FRA"...
  const town = core.length >= 2 ? core.at(-2) : core[0];
  return { title, town, subtitle: rest.join(', '), label: [title, town].filter(Boolean).join(', '), rest };
}

export async function suggest(query, near, signal) {
  try {
    return await placeSuggest(query, near, signal);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return { items: await townSuggest(query, near, signal), fallback: true };
  }
}

async function placeSuggest(query, near, signal) {
  const at = near ? `&location=${near.lon.toFixed(4)},${near.lat.toFixed(4)}` : '';
  // Give up after 5 s (a TimeoutError, not AbortError) so the backup search takes over.
  const limited = AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : signal;
  const res = await fetch(`${ESRI}/suggest?text=${encodeURIComponent(query)}&f=json&maxSuggestions=10${at}`, { signal: limited });
  if (!res.ok) throw new Error('Place search is busy.');
  const d = await res.json();
  if (!Array.isArray(d.suggestions)) throw new Error('Place search is busy.');
  const seen = new Set();
  const items = [];
  for (const s of d.suggestions) {
    if (s.isCollection) continue; // "Walmart" as a category, not one place
    const p = esriPlace(s.text);
    if (!p.title) continue;
    // One row per place: stores list each counter (pharmacy, photo...) at one address, and big places
    // list each entrance. A block apart doesn't change an ice forecast, so keep the first of each.
    const brand = `${p.title.split(" ")[0]}|${p.town}`;
    const keys = [p.label, brand, /^\d/.test(p.rest[0] || '') ? p.subtitle : ''].filter(Boolean);
    if (seen.has(p.label) || seen.has(keys[2]) || (DEPT.test(p.title) && seen.has(brand))) continue;
    keys.forEach((k) => seen.add(k));
    items.push({ key: s.magicKey, text: s.text, title: p.title, subtitle: p.subtitle, label: p.label });
  }
  return { items: items.slice(0, 5) };
}

const located = new Map();
export async function locate(p) {
  if (located.has(p.key)) return located.get(p.key);
  const d = await getJSON(`${ESRI}/findAddressCandidates?SingleLine=${encodeURIComponent(p.text)}&magicKey=${encodeURIComponent(p.key)}&f=json&maxLocations=1`, 'Place search');
  const c = d.candidates?.[0]?.location;
  if (!c) throw new Error('Couldn’t find that place on the map. Try another search.');
  const out = { lat: c.y, lon: c.x };
  located.set(p.key, out);
  return out;
}

async function townSuggest(query, near, signal) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=10&language=en&format=json`, { signal });
  if (!res.ok) throw new Error('Place search is busy. Try again in a moment.');
  const d = await res.json();
  let list = (d.results || []).map((p) => ({
    lat: p.latitude,
    lon: p.longitude,
    title: p.name,
    subtitle: [p.admin1 !== p.name ? p.admin1 : '', p.country_code !== 'US' ? p.country : ''].filter(Boolean).join(', '),
    label: [p.name, p.admin1].filter(Boolean).join(', '),
    pop: p.population || 0,
  }));
  // Prefer places near where the user is (or the other picked place), then bigger places.
  if (near) list.sort((a, b) => (near2(a, near) < 3 ? 0 : 1) - (near2(b, near) < 3 ? 0 : 1) || b.pop - a.pop);
  return list.slice(0, 5);
}

let lastNominatim = 0;
export async function searchAddress(query, near, signal) {
  // Nominatim asks for at most one request per second.
  const wait = 1100 - (Date.now() - lastNominatim);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const box = near ? `&viewbox=${near.lon - 1.5},${near.lat + 1},${near.lon + 1.5},${near.lat - 1}` : '';
  const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=jsonv2&limit=6&addressdetails=1&accept-language=en${box}`, { signal });
  if (!res.ok) throw new Error('Address search is busy. Try again in a moment.');
  const seen = new Set();
  const out = [];
  for (const p of await res.json()) {
    const a = p.address || {};
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const town = a.city || a.town || a.village || a.hamlet || a.suburb || a.county;
    const title = p.name || street || town;
    if (!title) continue;
    const subtitle = [p.name && street ? street : '', town !== title ? town : '', a.state, a.country_code && a.country_code !== 'us' ? a.country : ''].filter(Boolean).join(', ');
    const key = `${title}|${subtitle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ lat: +p.lat, lon: +p.lon, title, subtitle, label: [title, town].filter(Boolean).join(', ') });
  }
  return out;
}

export async function reverse({ lat, lon }) {
  const d = await getJSON(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=16&accept-language=en`, 'Address search');
  const a = d.address || {};
  return [d.name || [a.house_number, a.road].filter(Boolean).join(' '), a.city || a.town || a.village].filter(Boolean).join(', ') || 'Your location';
}
