# TahoeRoads · Live Sierra Highway Cameras, Road Conditions & Travel Window Optimization

Real-time Sierra Nevada & Lake Tahoe winter driving dashboard covering California's major Tahoe passes:

- **I-80 (Donner Pass):** Colfax ↔ Truckee ↔ Kings Beach (plus `SR-267`, `SR-89`, and `SR-28`)
- **US-50 (Echo Summit):** Placerville ↔ Heavenly / South Lake Tahoe (plus `SR-89` Luther Pass connector)
- **SR-88 (Carson Pass / Spur):** Jackson ↔ Kirkwood (plus `SR-89` Luther Pass connector)

Live demo: **[https://tahoeroads.pages.dev](https://tahoeroads.pages.dev)**

## Features

### Road Conditions
- **Directional Trip Control Deck:** Switch between I-80, US-50, and SR-88 plus Eastbound/Westbound travel direction to synchronize road closures, chain controls, cameras, maps, elevation profiles, and CHP/Caltrans alerts.
- **Reachability-Aware Route Monitor:** Evaluates each highway leg and highlights whether alternate routes remain open (e.g., `SR-267` vs `SR-89` to Kings Beach), with passenger-car-first defaults and an optional **Commercial Trucks** toggle.
- **Live Caltrans Traffic Cameras:** Lightweight 1-minute snapshots by default with 1-tap direct Caltrans HLS live video (`wzmedia.dot.ca.gov`), 3-hour time-lapse scrubber, and automatic per-refresh filtering that hides "Temporarily Unavailable" / "Down for Construction" camera placeholders until Caltrans restores them.
- **Interactive Elevation Profile & Corridor Map:** Smooth Sierra spline elevation chart with chain-control and closure overlays, plus free Road, USGS Sierra Topo, and Esri Satellite maps with 1-click Google Maps live traffic links.
- **Live CHP Dispatch & Caltrans Feeds:** Aggregates official Caltrans Districts 3 & 10 CWWP2 (`CCTV`, `CC`, `LCS`, `CMS`), Caltrans CHIN highway bulletins, and CHP CAD updates.
- **Optional Web Push Alerts:** Per-device, per-route push notifications (`I-80`, `US-50`, `SR-88`) for road closures, reopenings, and chain-control changes via Cloudflare KV + 5-minute Cron Worker.

### Travel Window Optimization
- **4-Source Meteorological Ensemble (Direct CORS · $0):** Blends **NOAA 3 km HRRR/GFS**, **NOAA National Blend of Models (NBM)**, **European ECMWF IFS**, and **official NWS Sacramento hourly forecasts** alongside active NWS Winter Storm Warnings.
- **36-Hour 4-Tier Bar Timeline:** Color-coded hourly road-impact forecast (**Go Window**, **Possible Gap / Chains Likely**, **Heavy Snow / Severe Chains**, and **Closure Risk**) accounting for overnight sub-freezing refreeze, cold-asphalt solar clearing, snowfall rate, wind gusts, whiteout visibility, and summit snow level.
- **Back-Calculated Departure Windows & 5-Day Outlook:** Shows target departure windows by origin town (customizable in `js/08-storm-gap.js`) plus a 5-day pass outlook with multi-model agreement checks.

## Local Development

```bash
python server.py
```

Serves on `http://0.0.0.0:8180` (accessible from any device on your local network).

## Deploy Your Own Copy on Cloudflare Pages (Free Tier)

Zero-build static frontend + lightweight Cloudflare Pages Functions in `/functions/api/`:
- `/api/roads` — Caltrans CHIN highway bulletins (`I-80`, `SR-267`, `SR-89`, `SR-28`, `US-50`, `SR-88`)
- `/api/updates` — Live CHP CAD XML + optional X API v2 (`X_BEARER_TOKEN`)
- `/api/hls` — Lightweight playlist-only HLS resolver fallback (0 video bytes proxied)
- `/api/alerts` — Optional Web Push subscription storage (requires `ALERTS_KV` binding + VAPID keys)

1. Fork or clone this repository.
2. In **Cloudflare Pages**, create a new project connected to your fork with:
   - **Framework preset:** `None`
   - **Build command:** *(leave blank)*
   - **Build output directory:** `/`
3. *(Optional)* Customize Eastbound/Westbound departure cities in `js/08-storm-gap.js` (`STORM_GAP_PASSES`).
4. *(Optional — for Web Push alerts)* Create a KV namespace bound as `ALERTS_KV`, generate VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK`), and deploy `workers/alerts-cron/worker.js` with a `*/5 * * * *` cron trigger.
