// Mirrors the server's NDJSON event protocol (server/src/events.ts).

export type RouteStats = {
  routeId: string;
  distanceMi: number;
  durationMin: number;
  gainFt?: number;
  lossFt?: number;
  profile: string;
};

export type MileMarker = { mile: number; lat: number; lon: number };

export type Stop = { name: string; type: string; mile: number; lat: number; lon: number };

export type Climb = {
  startMi: number;
  endMi: number;
  gainFt: number;
  avgGrade: number;
  maxGrade: number;
};

export type PoiCandidate = { name: string; lat: number; lon: number; distM: number };

export type AppEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; name: string; label: string }
  | {
      type: "route_updated";
      routeId: string;
      coordinates: [number, number][];
      markers: MileMarker[];
      stats: RouteStats;
    }
  | {
      type: "elevation_updated";
      routeId: string;
      series: { mi: number; ft: number }[];
      climbs: Climb[];
      gainFt: number;
      lossFt: number;
    }
  | {
      type: "pois_found";
      category: string;
      anchor: { lat: number; lon: number; mile?: number };
      candidates: PoiCandidate[];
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
