# FreezeLine

**Will your drive ice over?** FreezeLine shows, hour by hour, where your route is likely to ice and when to leave to beat it. A second view gives plow and salt crews a treatment order: which roads ice first, and when to pre-treat them.

## Why

Icy pavement alone is linked to **151,944 crashes, 38,770 injuries, and 559 deaths** every year on US roads, alongside **210,341 snow/sleet crashes and 739 deaths** ([FHWA](https://ops.fhwa.dot.gov/weather/weather_events/snow_ice.htm)). Map apps tell you about traffic, not that the road ahead is about to flash-freeze.

## What it does

- **Drivers:** type where you're going. FreezeLine splits the route into short pieces, pulls the hourly forecast for each one, and colors the route green, orange or red. Drag the *Leave at* bars to see how the risk changes with your departure time.
- **Plow crews:** major roads ranked by the hour they're first likely to ice, with a pre-treat-by time. Bridges come first when times tie, because bridge decks freeze before the roads around them.

## How the risk is scored

Road surface temperature adjusts Open-Meteo’s hourly forecast (regional air e.g. ~3 km US HRRR + global `soil_temperature_0cm` e.g. ICON, which models natural soil) for daytime **solar shortwave warming** on bare asphalt (muted ~78% when snow-covered) and **−3°F (−1.67°C) underside cooling on bridges**. Non-bridge grades ≥ 5% (Open-Meteo Elevation) are tagged **Hill**. Missing forecast hours show gray **No data**, never green **Low ice risk**. In Plow crews view, **23.3% NaCl brine** anti-icing estimates follow Clear Roads / FHWA rates (30–80 gal/lane-mi, 2-lane baseline; 44 gal ≈ 100 lb dry salt) with 1-click **Export CSV**.

| Level | When |
|---|---|
| **Ice likely** | Freezing rain or drizzle (even if soil data is missing); or a frozen surface with fresh moisture in the last 3 h; or a flash freeze (wet roads, then the air drops below 32°F within 6 h) |
| **Watch for ice** | Wet roads between 28 and 36°F in the last 12 h; or a frozen road with rain or snow in the last 24 h (leftover snow/ice or refreeze); or frost (damp air over a frozen surface) |
| **Low ice risk** | Everything else. Low is not the same as safe. |

Sources for the rules: FHWA Anti-Icing Manual (FHWA-RD-95-202), Clear Roads material application guidance, Vaisala road-weather guidance on dew point and frost, Alaska DOT/AUTC black-ice research, and FHWA heated-bridge report (FHWA-RD-99-158, noting bridge decks cool earlier than ground roads).

FreezeLine is a forecast estimate, not a road sensor. Always check your state 511 road report.

## Data (all free, no API keys)

| What | Source |
|---|---|
| Hourly forecasts, archived forecasts, elevation | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) — incl. `shortwave_radiation`, `snow_depth`, `wind_speed_10m` & Elevation API |
| Driving routes and road names | [OSRM](https://project-osrm.org/) on [OpenStreetMap](https://www.openstreetmap.org/copyright) data |
| Place search | [Esri World Geocoding](https://developers.arcgis.com/rest/geocode/) suggest (towns, addresses, landmarks and businesses as you type, no key); backup: [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) and [Nominatim](https://nominatim.org/) / OpenStreetMap |
| Bridge detection | Road-name matching (`isBridgeName`) enriched asynchronously via OSM Overpass (`overpass-api.de`, `way["bridge"="yes"]["highway"]`) |
| Active winter alerts (US) | [NWS API](https://api.weather.gov/alerts/active) (free, no key) |
| Map | [OpenFreeMap](https://openfreemap.org/) / [OpenMapTiles](https://openmaptiles.org/), drawn with [MapLibre GL JS](https://maplibre.org/) |
| Font | Public Sans (SIL Open Font License, see `css/OFL.txt`) |

## Run it

No build step. Any static server works.

```
npm start                   # http://localhost:5173
npm test                    # risk-rule tests
node scripts/backtest.mjs   # historical Central NJ storm backtest (Open-Meteo ERA5)
```

Links: `?view=plow` opens the plow view; `?welcome=1` replays onboarding; `?hour=N` opens the 2022 Buffalo storm replay at hour `N`.

## Project layout

```
index.html               app shell
css/app.css              styles (mobile-first, bottom sheet; side panel on wide screens)
js/app.js                UI, onboarding, Storm Story, sheet, time bars, live search
js/map.js                MapLibre map and route drawing
js/risk.js               ice-risk rules
js/live.js               address search, routing, live forecast, bridges, NWS alerts
js/geo.js                route splitting & bridge-name check
data/buffalo-2022.json   Dec 23, 2022 Buffalo storm replay data
scripts/bake-buffalo.mjs regenerates the Buffalo replay data
scripts/backtest.mjs     historical Central NJ storm backtest
tests/risk.test.mjs      tests
```

## Built with AI

This project was built with Claude Code and Antigravity (AI coding assistants). See the submission documentation for what the team designed, validated, and tested.

## License

MIT
