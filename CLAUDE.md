# FreezeLine

Static web app (no build step, no backend) that forecasts black-ice risk along a route, hour by hour.
Hackstead: Winterfest 2026 entry. Deadline Dec 20 2026, 4:00pm EST.

## Data (all free, no keys)
- Place picker: Esri World Geocoding `suggest` as you type (geocode.arcgis.com, no key, CORS allowed; towns, addresses, landmarks, businesses; biased to the other place / your location; debounced, stale requests aborted). Coordinates come from `findAddressCandidates` with the magicKey only for the picked place. If Esri fails: Open-Meteo towns as you type plus a Nominatim search row (only when the user asks, max 1 request/second; its policy forbids search-as-you-type). Photon blocks requests from vercel.app sites, so it is not used. Never guess a place: the user picks from the list.
- OSRM demo server (router.project-osrm.org): route geometry + road names. Max 1 req/s, cache results.
- Open-Meteo forecast (live) and historical-forecast (Buffalo replay, pre-baked into data/buffalo-2022.json by scripts/bake-buffalo.mjs).
- Every network call: 8s timeout; on failure show a plain message and offer the Buffalo replay.
- Live forecasts are never cached. They refetch when older than 30 min or from an earlier clock hour (checked every minute, and on returning to the tab); "Updated N min ago" in the legend is tappable. The last trip (two places) is remembered in localStorage `fl:trip` and reloaded with fresh weather; deep links (?hour, ?view) skip it.

## Risk rules (js/risk.js) — cite FHWA anti-icing manual, Vaisala, Alaska DOT
surface = min(air temp, soil_temperature_0cm); precip counts when >= 0.1 mm.
- High: freezing drizzle/rain codes 56,57,66,67; or surface <= 0C with precip in last 3h; or flash freeze (air from >0 to <=0 within 6h after precip).
- Elevated: surface -2..+2C with precip in last 12h; or surface <= 0C with precip in last 24h (leftover snow/ice, or "Refreeze" if air crossed below 0C in the last 6h); or surface <= 0C and dew point >= surface - 1 (frost).
- Checked against real KBUF airport observations for Dec 23 2022 (Iowa Environmental Mesonet ASOS): the model's flash freeze is within ~1 h of the real one.
- Low: everything else.
Never say "safe". Say "Low / Elevated / High forecast risk" and always show the reason.
On screen, reasons are in plain words (PLAIN in js/app.js, keyed by risk.js `short`). A tapped road opens its own timeline (detailHTML): what fell and when the road froze, in time order, then "You pass · road 29°F, icy" at the real hour (the loudest line), then when it eases. Built only from that stretch's forecast; no generic tips or prose. Headlines say how many miles and on which road ("Ice likely on 11 miles · Mostly on NY 812"), never "11 of 431 mi".

## Design rules
- Full-height dark map is the canvas; compact side rail (left on desktop, below map on phones). No marketing hero, no card grids.
- Public Sans (css/font.css, keep OFL.txt). Times, miles, temperatures use font-variant-numeric: tabular-nums.
- Color is functional only: dark slate UI, muted green low, amber elevated, red high. No gradients, glow, glassmorphism, badges, eyebrow labels, uppercase mono labels, purple.
- Map: Esri World Dark Gray Canvas base + reference (labels) pane above route lines; no key needed. (CARTO now requires a key; Stadia needs an account off localhost.) Attribution: Esri, HERE, Garmin, OpenStreetMap, Open-Meteo, OSRM.
- Slider sits outside the map. Reduced motion respected. Keyboard reachable.
- UI system (top of css/app.css): radius 10/14/18/24 + pills; type 12/13/15/17/20/24; --e1 (on the map) and --e2 (floating) elevation, with a hairline edge in dark mode. Use the tokens, not new one-off values.
