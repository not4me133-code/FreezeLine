// Live mode: address -> route -> hourly forecast along the route. All free, no keys.
import { chunkRoute, gridKey } from './geo.js';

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
    + '&hourly=temperature_2m,soil_temperature_0cm,dew_point_2m,precipitation,weather_code&past_days=1&forecast_days=2&timezone=auto';
  let w = await getJSON(url, 'Weather service');
  if (!Array.isArray(w)) w = [w];
  const hours = w[0].hourly.time;
  const localNow = new Date(Date.now() + w[0].utc_offset_seconds * 1000).toISOString().slice(0, 13) + ':00';
  const nowIndex = Math.max(0, hours.indexOf(localNow));
  return {
    hours,
    nowIndex,
    points: w.map((p) => ({ air: p.hourly.temperature_2m, soil: p.hourly.soil_temperature_0cm, dew: p.hourly.dew_point_2m, precip: p.hourly.precipitation, code: p.hourly.weather_code })),
  };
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
