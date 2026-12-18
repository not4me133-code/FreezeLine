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

export async function reverse({ lat, lon }) {
  const d = await getJSON(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&limit=1&lang=en`, 'Address search');
  const p = d.features?.[0]?.properties;
  if (!p) return 'Your location';
  return [p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || p.city, p.city].filter(Boolean).join(', ');
}

// Search-as-you-type suggestions, ranked toward `near` ({ lat, lon }). Returns up to 6 places.
export async function suggest(query, near, signal) {
  // Rank toward a known spot; with none, keep results inside the US (incl. Alaska and Hawaii).
  const bias = near ? `&lat=${near.lat.toFixed(3)}&lon=${near.lon.toFixed(3)}&location_bias_scale=0.4` : '&bbox=-170,18,-65,72';
  const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8&lang=en${bias}`, { signal });
  if (!res.ok) throw new Error('Address search is busy. Try again in a moment.');
  const d = await res.json();
  const seen = new Set();
  const out = [];
  for (const f of d.features || []) {
    const p = f.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const title = p.name || street || p.city || p.county;
    if (!title) continue;
    const town = p.city || p.town || p.village || p.district || p.county;
    const subtitle = [p.name ? street : '', town !== title ? town : '', p.state, p.countrycode && p.countrycode !== 'US' ? p.country : ''].filter(Boolean).join(', ');
    const key = `${title}|${subtitle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], title, subtitle, label: [title, town].filter(Boolean).join(', ') });
    if (out.length === 6) break;
  }
  return out;
}
