# AI Route Planner

Describe a run, bike ride, or walk in plain language — *"a 10 mile run from Green
Lake back to where I started, bathroom at mile 5 and 8, water halfway"* — and an
AI agent plans it: geocoding, routing, hunting down stops, analyzing elevation
("keep it to one big hill"), and even estimating tree-canopy shade. The map,
elevation profile, and stats update live while the agent iterates. Finished
routes download as GPX.

## Screenshots

*"10 mile run from Green Lake, back to where I started — bathroom around mile 5 and 8, water halfway."* The agent iterated route candidates to hit the distance, found a toilet + drinking-fountain cluster at the mile-5 turnaround and toilets at mile 8, and flagged the one real climb out of the Ravenna ravine:

![Finalized 10-mile run with stops, elevation profile, and GPX download](docs/route-planning.jpg)

*"A 2 mile shady walk from Green Lake with as much tree cover as possible."* The agent compared candidates by tree-canopy percentage (38% lake loop vs 49% vs the 66% winner) and the route line is colored green→orange by shade:

![Shade-optimized walk with canopy-colored route line](docs/shade-walk.jpg)

## Stack

- **Frontend** — Vite + React + TypeScript, MapLibre GL (OSM raster tiles), zustand
- **Backend** — Node + Express + TypeScript; runs a Claude agentic loop
  (`claude-opus-5` via `@anthropic-ai/sdk`) whose tools call free, keyless
  OpenStreetMap-ecosystem services, streaming NDJSON events to the browser
- **AI** — the only API key needed is `ANTHROPIC_API_KEY` (in `.env` at the repo root)

### Keyless services used

| Service | Used for |
|---|---|
| [Valhalla](https://valhalla1.openstreetmap.de) (FOSSGIS) | pedestrian/bicycle/auto routing, elevation sampling (`/height`) |
| [OSRM](https://routing.openstreetmap.de) (FOSSGIS) | fallback routing engine |
| [Photon](https://photon.komoot.io) | geocoding |
| [Overpass API](https://overpass-api.de) (+ mirrors) | POIs (toilets, water, cafes, bike shops) and tree-canopy polygons for shade |

These are **fair-use public servers** run by volunteers/donations — fine for a
demo, not for production traffic. Be polite: the server sends a descriptive
`User-Agent`, caches Overpass queries, and rotates mirrors on rate limits. For
production, self-host Valhalla/Overpass (both are open source) or use a
commercial provider.

## Run it

```bash
npm install
npm run dev        # server on :8787, web on :5173
```

Open http://localhost:5173. Requires `.env` at the repo root with
`ANTHROPIC_API_KEY=...`.

Useful extras:

```bash
npm run smoke      # exercise the geo tools against the live endpoints (no AI)
```

## How it works

`POST /api/chat` runs a streaming agentic loop: Claude gets five tools —
`geocode`, `get_route`, `analyze_elevation`, `find_pois`, `analyze_shade`,
plus `finalize_route` — and iterates (route → measure → adjust) until the
route matches the request. Tool executions emit side-channel NDJSON events
(`route_updated`, `elevation_updated`, `pois_found`, `shade_updated`,
`final_route`) that the frontend renders live, so you watch the agent think.
Tool results sent back to Claude are compact summaries (distances, climb
events, candidate lists) — geometry goes only to the browser.

- **Distance targets**: the agent proposes via-waypoints, routes, compares to
  the target, and re-tunes until within ~5%.
- **Stops** ("bathroom at mile 5"): it computes the point at that mile, searches
  OSM around it, picks the best candidate (alternates show faded on the map),
  inserts it as a waypoint, and re-routes.
- **Elevation shaping** ("one big hill"): `/height` sampling → smoothed profile →
  climb-event detection (grade ≥ 2%, gain ≥ 15 ft, gaps merged); the agent
  compares candidates' climb summaries. Bicycle routes can also pass Valhalla's
  `use_hills` costing option.
- **Shade** (stretch): Overpass canopy polygons (woods/forests/parks/tree rows)
  → per-half-mile shade %, drawn as a green↔orange gradient on the route. It's
  a canopy estimate; it doesn't model building shadows or sun angle.
- **GPX**: `GET /api/gpx/:routeId` builds GPX 1.1 with elevation-annotated track
  points plus a waypoint per stop.

## What it cost to build

This app was built live in a single Claude Code session (2026-08-20) — plan,
implementation, shade stretch goal, and browser-driven end-to-end testing
included:

| | |
|---|---|
| Total cost | **$29.26** |
| API duration | 30m 29s |
| Wall-clock duration | 1h 51m 16s |
| Code changes | 3,094 lines added, 7 removed |

Usage by model:

- `claude-fable-5` — 276 input, 109.9k output, 16.2M cache read, 377.8k cache write ($29.26)
- `claude-haiku-4-5` — 1.7k input, 28 output ($0.0019)

![Claude Code session usage](docs/usage.png)
