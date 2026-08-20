// Smoke test for the geo tool modules against the live public endpoints.
// Run with: npm run smoke -w server
import { geocode } from "./tools/geocode.js";
import { computeRoute, mileMarkers, pointAtMile } from "./tools/route.js";
import { analyzeElevation } from "./tools/elevation.js";
import { findPois } from "./tools/pois.js";

async function main() {
  console.log("1. geocode('Green Lake, Seattle')");
  const places = await geocode("Green Lake, Seattle");
  console.log(places.slice(0, 2));
  const start = places[0];

  console.log("\n2. computeRoute: 2-point pedestrian loop around Green Lake area");
  const route = await computeRoute(
    [
      { lat: start.lat, lon: start.lon },
      { lat: start.lat + 0.02, lon: start.lon + 0.01 },
      { lat: start.lat, lon: start.lon },
    ],
    "pedestrian",
  );
  console.log({
    id: route.id,
    engine: route.engine,
    distanceMi: route.distanceMi.toFixed(2),
    durationMin: route.durationMin.toFixed(0),
    coords: route.coords.length,
    markers: mileMarkers(route).length,
  });

  console.log("\n3. analyzeElevation");
  const elev = await analyzeElevation(route);
  console.log({
    gainFt: elev.gainFt,
    lossFt: elev.lossFt,
    seriesPoints: elev.series.length,
    climbs: elev.climbs.slice(0, 3),
  });

  console.log("\n4. findPois: bathrooms near mile 1");
  const anchor = pointAtMile(route, 1);
  const pois = await findPois("bathroom", anchor, 600);
  console.log(pois.slice(0, 3));

  console.log("\nAll smoke tests passed.");
}

main().catch((err) => {
  console.error("SMOKE FAILURE:", err);
  process.exit(1);
});
