# FreezeLine

**Will your drive ice over?** FreezeLine shows, hour by hour, where your route is likely to ice and when to leave to beat it. A second view gives plow and salt crews a treatment order: which roads ice first, and when to pre-treat them.

Built for **Hackstead: Winterfest 2026** (theme: Winter Emergency Services).

## Why

Snowy, slushy and icy pavement is linked to about 1,300 deaths and 116,800 injuries on US roads every year ([FHWA](https://ops.fhwa.dot.gov/weather/weather_events/snow_ice.htm)). Map apps tell you about traffic, but not that the road ahead is about to flash-freeze.

## What it does

- **Drivers:** type where you're going. FreezeLine splits the route into short pieces, pulls the hourly forecast for each one, and colors the route green, orange or red. Drag the *Leave at* bars to see how the risk changes with your departure time.
- **Plow crews:** major roads ranked by the hour they're first likely to ice, with a pre-treat-by time. Bridges come first when times tie, because bridge decks freeze before the roads around them.
- **Storm replay:** the real Buffalo flash freeze of Dec 23, 2022, using archived forecasts. The route turns red at 8 to 9 AM, when rain turned to ice.

## How the risk is scored

Road surface temperature is estimated as the colder of the air and ground temperature from the weather model.

| Level | When |
|---|---|
| **Ice likely** | Freezing rain or drizzle; or a frozen surface with fresh moisture in the last 3 h; or a flash freeze (wet roads, then the air drops below 32°F within 6 h) |
| **Watch for ice** | Wet roads between 28 and 36°F in the last 12 h; or frost (damp air over a frozen surface) |
| **Low ice risk** | Everything else. Low is not the same as safe. |

Sources for the rules: FHWA Anti-Icing Manual (FHWA-RD-95-202), Vaisala road-weather guidance on dew point and frost, Alaska DOT/AUTC black-ice research, FHWA bridge deck research (FHWA-RD-99-158).

FreezeLine is a forecast estimate, not a road sensor. Always check your state 511 road report.

## Data (all free, no API keys)

| What | Source |
|---|---|
| Hourly forecasts, archived forecasts | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) |
| Driving routes and road names | [OSRM](https://project-osrm.org/) on [OpenStreetMap](https://www.openstreetmap.org/copyright) data |
| Place search | [Esri World Geocoding](https://developers.arcgis.com/rest/geocode/) suggest (towns, addresses, landmarks and businesses as you type, no key); backup: [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) and [Nominatim](https://nominatim.org/) / OpenStreetMap |
| Map | [OpenFreeMap](https://openfreemap.org/) / [OpenMapTiles](https://openmaptiles.org/), drawn with [MapLibre GL JS](https://maplibre.org/) |
| Font | Public Sans (SIL Open Font License, see `css/OFL.txt`) |

## Run it

No build step. Any static server works.

```
npm start        # http://localhost:5173
npm test         # risk-rule tests, including the Buffalo replay
npm run bake     # re-download the Buffalo 2022 replay data
```

Demo links: `?hour=9` jumps to 9 AM on Dec 23, 2022; `?view=plow` opens the plow view.

## Project layout

```
index.html            app shell
css/app.css           styles (mobile-first, bottom sheet; side panel on wide screens)
js/app.js             UI, sheet, time bars, live search
js/map.js             MapLibre map and route drawing
js/risk.js            ice-risk rules
js/live.js            address search, routing, live forecast
js/geo.js             route splitting (shared with the bake script)
scripts/bake-buffalo.mjs   builds data/buffalo-2022.json
tests/risk.test.mjs   tests
```

## Built with AI

This project was built with Claude Code (an AI coding assistant). See the Devpost description for what the team did and what the AI did.

## License

MIT
