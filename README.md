# TahoeRoads · Live Sierra Highway Cameras, Closures & CHP Updates

Real-time Sierra Nevada & Lake Tahoe highway monitoring web app covering California's major Tahoe passes:

- **I-80 (Donner Pass):** Colfax ↔ Truckee + Kings Beach connecting routes (`SR-267`, `SR-89`, `SR-28`)
- **US-50 (Echo Summit):** Placerville ↔ Heavenly + `SR-89` (Luther Pass) to `SR-88` (Kirkwood)
- **SR-88 (Carson Pass):** Jackson ↔ Kirkwood ↔ Carson Pass + `SR-89` (Luther Pass) to `US-50` (Heavenly)

## Features
- **Live Caltrans Traffic Cameras** defaulting to lightweight 1-minute Snapshots with 1-tap direct Caltrans HLS live streams (`wzmedia.dot.ca.gov`) and 3-hour time-lapse scrubber
- **Directional Command Deck:** Top Corridor + Travel Direction switchers synchronize closures, reachability-aware 4-leg route monitors, chain controls, elevation profile, CHP/Caltrans updates, and directional camera subsets
- **Passenger-Car-First Defaults:** Commercial truck-only closures & restrictions are hidden by default with a one-click `Truck Info` toggle
- **Interactive Corridor Maps:** Free Road, USGS Sierra Topo, and Esri Hybrid Satellite layers plus 1-click Google Maps Live Traffic route links
- **Live CHP Dispatch & Caltrans Feeds:** Aggregates official Caltrans Districts 3 & 10 CWWP2 (`CCTV`, `CC`, `LCS`, `CMS`), Caltrans CHIN road bulletins (`/api/roads`), and CHP CAD XML (`/api/updates`) for Truckee, Gold Run, Placerville, South Lake Tahoe, and Amador, plus optional live X API v2 support (`X_BEARER_TOKEN`)
- **Responsive Mobile, iPad & Desktop UI:** Optimized for Pixel 9/10, iPhone, iPad (portrait & landscape), and Desktop with Dark/Daylight themes and automatic build-update refresh

## Local Development

```bash
python server.py
```

Serves on `http://0.0.0.0:8180` (accessible from any device on your home LAN).

## Cloudflare Pages Deployment (Recommended — Unlimited Free Static Bandwidth)

Zero-build static frontend + Cloudflare Pages Functions in `/functions/api/`:
- `/api/health` — API health, commit `buildId`, and X API status
- `/api/hls` — 0-byte `307` redirect to validated `wzmedia.dot.ca.gov` streams
- `/api/roads` — Caltrans CHIN bulletins (`I-80`, `SR-267`, `SR-89`, `SR-28`, `US-50`, `SR-88`)
- `/api/updates` — Live CHP CAD XML + optional X API v2 (`X_BEARER_TOKEN` env var)

Connect this repo in Cloudflare Pages with **Framework preset:** `None`, **Build command:** *(empty)*, **Build output directory:** `/`.
