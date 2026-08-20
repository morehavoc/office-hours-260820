import type Anthropic from "@anthropic-ai/sdk";
import type { LatLon, Stop } from "./lib/geo.js";

export type ElevationSample = { distM: number; elevM: number };

export type StoredRoute = {
  id: string;
  profile: "pedestrian" | "bicycle" | "auto";
  waypoints: LatLon[];
  coords: LatLon[];
  cumM: number[]; // cumulative meters at each coord
  distanceMi: number;
  durationMin: number;
  legs: { distanceMi: number; durationMin: number }[];
  engine: "valhalla" | "osrm";
  // filled in by analyze_elevation
  elevation?: {
    samples: ElevationSample[]; // smoothed, evenly spaced along route
    samplePoints: LatLon[];
    gainFt: number;
    lossFt: number;
  };
  // cached analysis results, re-emitted when this route is finalized so the
  // UI snaps back to the chosen route even after later candidates were probed
  elevationAnalysis?: {
    series: { mi: number; ft: number }[];
    climbs: { startMi: number; endMi: number; gainFt: number; avgGrade: number; maxGrade: number }[];
    gainFt: number;
    lossFt: number;
  };
  shadeAnalysis?: {
    overallPct: number;
    segments: { startMi: number; endMi: number; shadePct: number }[];
    segmentCoords: [number, number][][];
  };
};

export type FinalRoute = {
  routeId: string;
  name: string;
  summary: string;
  stops: Stop[];
};

export type Session = {
  id: string;
  messages: Anthropic.MessageParam[];
  finalRoute?: FinalRoute;
};

const sessions = new Map<string, Session>();

// Routes are stored globally (ids are unique) so the GPX endpoint doesn't
// need a session handshake. Fine for a single-user demo.
const routes = new Map<string, StoredRoute>();
const finals = new Map<string, FinalRoute>();
let routeCounter = 0;

export function getSession(id: string): Session {
  let s = sessions.get(id);
  if (!s) {
    s = { id, messages: [] };
    sessions.set(id, s);
  }
  return s;
}

export function storeRoute(route: Omit<StoredRoute, "id">): StoredRoute {
  const id = `r${++routeCounter}`;
  const stored = { ...route, id };
  routes.set(id, stored);
  return stored;
}

export function getRoute(id: string): StoredRoute | undefined {
  return routes.get(id);
}

export function storeFinal(final: FinalRoute): void {
  finals.set(final.routeId, final);
}

export function getFinal(routeId: string): FinalRoute | undefined {
  return finals.get(routeId);
}
