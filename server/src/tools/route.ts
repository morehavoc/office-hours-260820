import { fetchJson } from "../lib/http.js";
import {
  LatLon,
  M_PER_MI,
  cumulativeDistancesM,
  decodePolyline,
  pointAtDistanceM,
} from "../lib/geo.js";
import { StoredRoute, storeRoute } from "../session.js";
import type { MileMarker } from "../events.js";

const VALHALLA = "https://valhalla1.openstreetmap.de";
const OSRM = "https://routing.openstreetmap.de";

export type Profile = "pedestrian" | "bicycle" | "auto";

type ValhallaTrip = {
  trip: {
    legs: { shape: string; summary: { length: number; time: number } }[];
    summary: { length: number; time: number };
  };
};

export async function computeRoute(
  waypoints: LatLon[],
  profile: Profile,
  costingOptions?: Record<string, unknown>,
): Promise<StoredRoute> {
  try {
    return await valhallaRoute(waypoints, profile, costingOptions);
  } catch (err) {
    console.warn("[route] Valhalla failed, falling back to OSRM:", (err as Error).message);
    return await osrmRoute(waypoints, profile);
  }
}

async function valhallaRoute(
  waypoints: LatLon[],
  profile: Profile,
  costingOptions?: Record<string, unknown>,
): Promise<StoredRoute> {
  const body = {
    locations: waypoints.map((w) => ({ lat: w.lat, lon: w.lon, type: "break" })),
    costing: profile,
    costing_options: costingOptions ? { [profile]: costingOptions } : undefined,
    units: "miles",
  };
  const data = await fetchJson<ValhallaTrip>(`${VALHALLA}/route`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const coords: LatLon[] = [];
  const legs = data.trip.legs.map((leg) => {
    const pts = decodePolyline(leg.shape, 6);
    // Legs share their boundary point; drop the duplicate when concatenating.
    const start = coords.length > 0 ? 1 : 0;
    coords.push(...pts.slice(start));
    return { distanceMi: leg.summary.length, durationMin: leg.summary.time / 60 };
  });

  return storeRoute({
    profile,
    waypoints,
    coords,
    cumM: cumulativeDistancesM(coords),
    distanceMi: data.trip.summary.length,
    durationMin: data.trip.summary.time / 60,
    legs,
    engine: "valhalla",
  });
}

type OsrmResponse = {
  code: string;
  routes: {
    geometry: string;
    distance: number; // meters
    duration: number; // seconds
    legs: { distance: number; duration: number }[];
  }[];
};

async function osrmRoute(waypoints: LatLon[], profile: Profile): Promise<StoredRoute> {
  const osrmProfile = { pedestrian: "foot", bicycle: "bike", auto: "car" }[profile];
  const coordsParam = waypoints.map((w) => `${w.lon},${w.lat}`).join(";");
  const url = `${OSRM}/routed-${osrmProfile}/route/v1/${osrmProfile}/${coordsParam}?overview=full&geometries=polyline`;
  const data = await fetchJson<OsrmResponse>(url);
  if (data.code !== "Ok" || data.routes.length === 0) {
    throw new Error(`OSRM returned ${data.code}`);
  }
  const route = data.routes[0];
  const coords = decodePolyline(route.geometry, 5);
  return storeRoute({
    profile,
    waypoints,
    coords,
    cumM: cumulativeDistancesM(coords),
    distanceMi: route.distance / M_PER_MI,
    durationMin: route.duration / 60,
    legs: route.legs.map((l) => ({
      distanceMi: l.distance / M_PER_MI,
      durationMin: l.duration / 60,
    })),
    engine: "osrm",
  });
}

export function mileMarkers(route: StoredRoute): MileMarker[] {
  const markers: MileMarker[] = [];
  for (let mile = 1; mile <= Math.floor(route.distanceMi); mile++) {
    const p = pointAtDistanceM(route.coords, route.cumM, mile * M_PER_MI);
    markers.push({ mile, lat: p.lat, lon: p.lon });
  }
  return markers;
}

export function pointAtMile(route: StoredRoute, mile: number): LatLon {
  return pointAtDistanceM(route.coords, route.cumM, mile * M_PER_MI);
}
