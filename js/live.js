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

export async function geocode(query) {
  const d = await getJSON(`https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=1&lang=en`, 'Address search');
  const f = d.features?.[0];
  if (!f) throw new Error(`Couldn't find "${query}". Try adding the town and state.`);
  const p = f.properties;
  const label = [p.name || [p.housenumber, p.street].filter(Boolean).join(' '), p.city || p.county, p.state].filter(Boolean).join(', ');
  return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label };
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
// Towns and cities as you type: Open-Meteo geocoding (free, no key, made for this).
// Street addresses, schools and businesses on request: OpenStreetMap Nominatim, one search per tap.
// (Nominatim's policy forbids search-as-you-type, so it only runs when the user asks.)

const near2 = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

export async function suggest(query, near, signal) {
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
