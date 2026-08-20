import type { LatLon, Stop } from "./lib/geo.js";

export type RouteStats = {
  routeId: string;
  distanceMi: number;
  durationMin: number;
  gainFt?: number;
  lossFt?: number;
  profile: string;
};

export type MileMarker = { mile: number; lat: number; lon: number };

export type AppEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; name: string; label: string }
  | {
      type: "route_updated";
      routeId: string;
      coordinates: [number, number][]; // [lon, lat] for GeoJSON
      markers: MileMarker[];
      stats: RouteStats;
    }
  | {
      type: "elevation_updated";
      routeId: string;
      series: { mi: number; ft: number }[];
      climbs: { startMi: number; endMi: number; gainFt: number; avgGrade: number; maxGrade: number }[];
      gainFt: number;
      lossFt: number;
    }
  | {
      type: "pois_found";
      category: string;
      anchor: LatLon & { mile?: number };
      candidates: { name: string; lat: number; lon: number; distM: number }[];
    }
  | {
      type: "final_route";
      routeId: string;
      name: string;
      summary: string;
      stops: Stop[];
      stats: RouteStats;
    }
  | {
      type: "shade_updated";
      routeId: string;
      overallPct: number;
      segments: { startMi: number; endMi: number; shadePct: number }[];
      segmentCoords: [number, number][][];
    }
  | { type: "error"; message: string }
  | { type: "done" };

export type Emit = (event: AppEvent) => void;
