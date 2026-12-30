# Sierra Highway Status · Live Cameras, Closures & CHP Updates

Real-time Sierra Nevada highway monitoring web app covering California's major Tahoe & Sierra passes:

- **I-80 (Donner Pass):** Colfax ↔ Truckee + Kings Beach connecting routes (`SR-267`, `SR-89`, `SR-28`)
- **US-50 (Echo Summit):** Placerville ↔ Heavenly + `SR-89` (Luther Pass) to `SR-88` (Kirkwood)
- **SR-88 (Carson Pass):** Jackson ↔ Kirkwood ↔ Carson Pass + `SR-89` (Luther Pass) to `US-50` (Heavenly)

## Features
- **Live Caltrans Traffic Cameras** with always-on HLS video streams (`/api/hls` proxy), 1-minute snapshots, and 3-hour time-lapse scrubber
- **Directional Command Deck:** Top Corridor + Travel Direction switchers synchronize closures, 4-leg route monitors, chain controls, elevation profile, CHP/Caltrans updates, and directional camera subsets
- **Passenger-Car-First Defaults:** Commercial truck-only closures & restrictions are hidden by default with a one-click `Truck Info` toggle
- **Live CHP Dispatch & Caltrans Feeds:** Aggregates official Caltrans Districts 3 & 10 CWWP2 (CCTV, CC, LCS, CMS), Caltrans CHIN road bulletins (`/api/roads`), and CHP CAD XML (`/api/updates`) for Truckee, Gold Run, Placerville, South Lake Tahoe, and Amador, plus optional live X API v2 support (`X_BEARER_TOKEN`)
- **Responsive Mobile, iPad & Desktop UI:** Optimized for Pixel 9/10, iPhone, iPad, and Desktop with Dark/Daylight themes, 2-column mobile Wall mode, viewport-aware mobile HLS streaming, and interactive Leaflet maps

## Local Development

```bash
python server.py
```

Serves on `http://0.0.0.0:8180` (accessible from any device on your home LAN).

## Vercel Deployment

The project includes zero-build static frontend assets plus Vercel Serverless Functions in `/api/`:
- `/api/health` — API health and X API status
- `/api/hls` — Secure Caltrans `wzmedia.dot.ca.gov` HLS proxy
- `/api/roads` — Caltrans CHIN bulletins (`I-80`, `SR-267`, `SR-89`, `SR-28`, `US-50`, `SR-88`)
- `/api/updates` — Live CHP CAD XML + optional X API v2 (`X_BEARER_TOKEN` env var)
