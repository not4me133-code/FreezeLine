// Black-ice risk rules. Plain, explainable, and conservative.
// Sources: FHWA Anti-Icing Manual (FHWA-RD-95-202): pavement temperature lags air temperature;
// Vaisala "Transportation and Moisture": frost/black ice forms when the surface drops below the dew point;
// Alaska DOT/AUTC: -2 to +2 C is the frost and black-ice window.
// Model "surface" temperature adjusts air/soil (Open-Meteo blends regional air e.g. HRRR with global
// soil_temperature_0cm e.g. ICON) for solar shortwave warming on bare asphalt (muted by snow albedo)
// and -3°F (-1.67°C) underside cooling on bridge decks. It is an estimate, not a pavement sensor.

export const UNKNOWN = -1;
export const LOW = 0;
export const ELEVATED = 1;
export const HIGH = 2;
export const LEVEL_NAMES = ['Low', 'Elevated', 'High'];

const FREEZING_PRECIP = new Set([56, 57, 66, 67]); // freezing drizzle / freezing rain (WMO codes)
const SNOW = new Set([71, 73, 75, 77, 85, 86]);
const WET = 0.1; // mm in an hour counts as moisture on the road
const BRIDGE_COOL_C = 1.67; // ~3°F colder bridge deck (exposed top + bottom, decoupled from roadbed soil)
const SNOW_COVER_M = 0.0127; // ~0.5 in snow depth on ground (Open-Meteo snow_depth is in meters)

const sumBack = (arr, i, hours) => {
  let s = 0;
  for (let k = Math.max(0, i - hours + 1); k <= i; k++) s += arr[k] || 0;
  return s;
};

/**
 * Estimate pavement surface temperature (°C).
 * Bridges cool ~3°F below air temperature (decoupled from soil warmth).
 * Roadbeds start from min(air, soil) and add solar shortwave warming on bare asphalt (muted by snow cover).
 */
export function estimateSurface(p, i, { bridge = false } = {}) {
  const air = p.air[i];
  const soil = p.soil[i];
  if (air == null || (!bridge && soil == null)) return null;
  const rad = p.rad?.[i];
  const snowCovered = (p.snowDepth?.[i] || 0) >= SNOW_COVER_M;
  if (bridge) {
    const solarC = snowCovered || !rad || rad <= 0 ? 0 : Math.min(1.1, rad * 0.0022);
    return air - BRIDGE_COOL_C + solarC;
  }
  const base = Math.min(air, soil);
  const albedoFactor = snowCovered ? 0.22 : 1.0; // snow reflects ~78% of shortwave sunlight
  const solarC = !rad || rad <= 0 ? 0 : Math.min(6.1, rad * 0.0122 * albedoFactor);
  return base + solarC;
}

/**
 * Score one weather point at hour index i.
 * p: { air[], soil[], dew[], precip[], code[], rad?[], snowDepth?[], wind?[] } (C, mm, W/m², m, km/h, WMO).
 * opts: { bridge?: boolean }.
 * Returns { level, reason, short, surface }.
 */
export function scoreHour(p, i, opts = {}) {
  const air = p.air[i];
  const soil = p.soil[i];
  const code = p.code[i];
  // Even if soil data is missing, active freezing rain/drizzle is always HIGH risk.
  if (FREEZING_PRECIP.has(code)) {
    const surface = estimateSurface(p, i, opts);
    return { level: HIGH, reason: 'Freezing rain or drizzle is falling', short: 'Freezing rain', surface };
  }
  if (air == null || (!opts.bridge && soil == null)) {
    return { level: UNKNOWN, reason: 'No forecast for this hour', short: 'No data', surface: null };
  }
  const surface = estimateSurface(p, i, opts);
  const wet3 = sumBack(p.precip, i, 3) >= WET;
  const wet12 = sumBack(p.precip, i, 12) >= WET;

  // Flash freeze: air was above 0 C with moisture in the last 6 h, and is now at or below 0 C.
  if (air <= 0) {
    for (let k = Math.max(0, i - 6); k < i; k++) {
      if (p.air[k] > 0 && (p.precip[k] || 0) >= WET) return { level: HIGH, reason: 'Flash freeze: wet roads, then the air dropped below 32°F', short: 'Flash freeze', surface };
    }
  }
  if (surface <= 0 && wet3) {
    // Name what actually fell (the last wet hour in the window), not the weather at this hour:
    // snow that stopped an hour ago is still snow on the road. Guard against sub-threshold hours summing >= WET.
    const floor = Math.max(0, i - 2);
    let k = i;
    while (k > floor && (p.precip[k] || 0) < WET) k--;
    let snow = SNOW.has(p.code[k]);
    if ((p.precip[k] || 0) < WET) {
      snow = false;
      for (let j = i; j >= floor; j--) if (SNOW.has(p.code[j])) { snow = true; break; }
    }
    return { level: HIGH, reason: snow ? 'Fresh snow on frozen pavement' : 'Fresh rain on frozen pavement', short: snow ? 'Snow on frozen road' : 'Wet frozen road', surface };
  }
  if (surface >= -2 && surface <= 2 && wet12) return { level: ELEVATED, reason: 'Wet roads near freezing (28 to 36°F)', short: 'Wet, near freezing', surface };
  // Leftovers: snow or rain from the last 24 h doesn't vanish when it stops. On a frozen road it stays as
  // packed snow or ice, and melt water refreezes when the air drops back below 0 C.
  if (surface <= 0 && sumBack(p.precip, i, 24) >= WET) {
    let refreeze = false;
    if (air <= 0) for (let k = Math.max(0, i - 6); k < i; k++) if (p.air[k] > 0) { refreeze = true; break; }
    return refreeze
      ? { level: ELEVATED, reason: 'Refreeze: melt from earlier freezing again', short: 'Refreeze', surface }
      : { level: ELEVATED, reason: 'Snow or ice from earlier may still be on the road', short: 'Leftover snow or ice', surface };
  }
  if (surface <= 0 && p.dew[i] != null && p.dew[i] >= surface - 1) return { level: ELEVATED, reason: 'Frost likely: damp air over frozen pavement', short: 'Frost likely', surface };
  if (surface <= 0) return { level: LOW, reason: 'Below freezing but dry', short: 'Frozen but dry', surface };
  return { level: LOW, reason: 'Above freezing', short: 'Above freezing', surface };
}

/**
 * Estimate single-pass pre-treatment 23.3% NaCl brine (Clear Roads / FHWA anti-icing guidance)
 * vs. typical reactive dry rock salt (250 lb/lane-mi midpoint; ~30% scatter loss per NJDOT).
 * 44 gal of 23.3% brine ≈ 100 lb dry NaCl equivalent.
 */
export function treatmentEstimate(miles, surfaceC, { lanes = 2 } = {}) {
  const surfF = surfaceC == null ? 28 : cToF(surfaceC);
  const brineRate = surfF > 30 ? 30 : surfF >= 25 ? 40 : surfF >= 20 ? 60 : 80;
  const laneMiles = Math.max(0, miles) * lanes;
  const brineGal = Math.round(laneMiles * brineRate);
  const brineSaltLb = Math.round((brineGal / 44) * 100);
  const drySaltLb = Math.round(laneMiles * 250);
  return {
    laneMiles,
    brineRate,
    brineGal,
    brineSaltLb,
    drySaltLb,
    coldCutoff: surfF < 15,
  };
}

/** Score every segment for one hour. Returns array aligned with segments. */
export function scoreSegments(segments, points, i) {
  return segments.map((s) => scoreHour(points[s.point], i));
}

/** Miles at each level for a scored route. */
export function milesByLevel(segments, scores) {
  const m = [0, 0, 0];
  segments.forEach((s, k) => { if (scores[k].level >= 0) m[scores[k].level] += s.miles; });
  return m;
}

/** First hour index (>= from) at which any segment reaches HIGH, or -1. */
export function firstHigh(segments, points, from, to) {
  for (let i = from; i <= to; i++) {
    if (segments.some((s) => scoreHour(points[s.point], i).level === HIGH)) return i;
  }
  return -1;
}

export const cToF = (c) => (c == null ? null : c * 9 / 5 + 32);
