// Route geometry helpers (no DOM use).

const R_MI = 3958.8;

export function haversineMi([lat1, lon1], [lat2, lon2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MI * Math.asin(Math.sqrt(a));
}

// Name each vertex of the route with the OSRM step it belongs to.
function namesPerVertex(coords, steps) {
  const names = new Array(coords.length).fill('');
  if (!steps?.length) return names;
  const key = ([lat, lon]) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const index = new Map();
  for (const step of steps) {
    // Interstate refs come as "I 94" or "I 39; I 90": show them the way road signs do.
    const ref = step.ref ? step.ref.replace(/\b(I|US) (\d+)/g, (_, p, n) => (p === 'I' ? `I-${n}` : `US ${n}`)).replace(/; /g, ' / ') : '';
    const label = ref ? `${step.name || ref}${step.name ? ` (${ref})` : ''}` : step.name;
    for (const [lon, lat] of step.geometry?.coordinates || []) {
      if (!index.has(key([lat, lon]))) index.set(key([lat, lon]), label || '');
    }
  }
  let last = '';
  coords.forEach((c, i) => {
    const n = index.get(key(c));
    if (n) last = n;
    names[i] = n || last;
  });
  return names;
}

/**
 * Split a route into `count` segments of roughly equal length.
 * coords: [[lat, lon], ...]. steps: OSRM steps (geojson geometry) for road names.
 * Returns [{ coords, miles, road, mid: [lat, lon], startMi }]
 */
export function chunkRoute(coords, steps, count) {
  const names = namesPerVertex(coords, steps);
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineMi(coords[i - 1], coords[i]));
  const total = cum[cum.length - 1];
  const segments = [];
  let i = 0;
  for (let k = 0; k < count; k++) {
    const end = (total * (k + 1)) / count;
    const start = i;
    const seg = [coords[i]];
    while (i < coords.length - 1 && cum[i + 1] <= end + 1e-9) seg.push(coords[++i]);
    if (seg.length < 2 && i < coords.length - 1) seg.push(coords[++i]);
    const miles = cum[i] - cum[start];
    // Road name: the name covering most of this segment's vertices.
    const tally = {};
    for (let v = start; v <= i; v++) if (names[v]) tally[names[v]] = (tally[names[v]] || 0) + 1;
    const road = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unnamed road';
    segments.push({ coords: seg, miles, road, mid: seg[Math.floor(seg.length / 2)], startMi: cum[start] });
  }
  return segments.filter((s) => s.coords.length >= 2 && s.miles > 0);
}

// Round a point to the weather grid we query (~1 km), so nearby segments share one forecast.
export const gridKey = ([lat, lon]) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

// Match named bridge corridors immediately without waiting on network lookups.
export const isBridgeName = (name) => /\b(bridge|overpass|viaduct|causeway|skyway|river\s+xing)\b/i.test(name || '');
