import { overpassQuery } from "../lib/overpassClient.js";
import { LatLon, M_PER_MI, resamplePath } from "../lib/geo.js";
import type { StoredRoute } from "../session.js";

// Tree-canopy shade estimate from OSM data: woods/forests count as full
// canopy, parks as partial (scattered trees), tree rows shade a narrow band.
const PARK_WEIGHT = 0.4;
const TREE_ROW_RADIUS_M = 10;
const SEGMENT_MI = 0.5;

export type ShadeSegment = { startMi: number; endMi: number; shadePct: number };

export type ShadeAnalysis = {
  overallPct: number;
  segments: ShadeSegment[];
  segmentCoords: [number, number][][]; // [lon,lat] path per segment, for map coloring
};

type Polygon = { ring: LatLon[]; weight: number };
type Line = { pts: LatLon[] };

export async function analyzeShade(route: StoredRoute): Promise<ShadeAnalysis> {
  const lats = route.coords.map((c) => c.lat);
  const lons = route.coords.map((c) => c.lon);
  const pad = 0.001; // ~100 m
  const bbox = [
    Math.min(...lats) - pad,
    Math.min(...lons) - pad,
    Math.max(...lats) + pad,
    Math.max(...lons) + pad,
  ].join(",");

  const query =
    `[out:json][timeout:20][bbox:${bbox}];(` +
    `way["natural"="wood"];way["landuse"="forest"];way["leisure"="park"];way["natural"="tree_row"];` +
    `relation["natural"="wood"];relation["landuse"="forest"];relation["leisure"="park"];` +
    `);out geom 400;`;
  const elements = await overpassQuery(query);

  const polygons: Polygon[] = [];
  const treeRows: Line[] = [];
  for (const el of elements) {
    const weight = el.tags?.leisure === "park" ? PARK_WEIGHT : 1;
    if (el.tags?.natural === "tree_row" && el.geometry) {
      treeRows.push({ pts: el.geometry });
    } else if (el.type === "way" && el.geometry && el.geometry.length >= 4) {
      polygons.push({ ring: el.geometry, weight });
    } else if (el.type === "relation" && el.members) {
      for (const m of el.members) {
        if (m.role === "outer" && m.geometry && m.geometry.length >= 4) {
          polygons.push({ ring: m.geometry, weight });
        }
      }
    }
  }

  // Sample the route every ~30 m and score canopy at each sample.
  const totalM = route.cumM[route.cumM.length - 1];
  const n = Math.min(800, Math.max(50, Math.round(totalM / 30)));
  const { points, distancesM } = resamplePath(route.coords, route.cumM, n);
  const scores = points.map((p) => shadeScore(p, polygons, treeRows));

  // Aggregate into half-mile segments (with their geometry for the map).
  const segments: ShadeSegment[] = [];
  const segmentCoords: [number, number][][] = [];
  const totalMi = totalM / M_PER_MI;
  for (let startMi = 0; startMi < totalMi; startMi += SEGMENT_MI) {
    const endMi = Math.min(startMi + SEGMENT_MI, totalMi);
    const idx = distancesM
      .map((d, i) => ({ mi: d / M_PER_MI, i }))
      .filter(({ mi }) => mi >= startMi && mi <= endMi)
      .map(({ i }) => i);
    if (idx.length === 0) continue;
    const avg = idx.reduce((s, i) => s + scores[i], 0) / idx.length;
    segments.push({
      startMi: Math.round(startMi * 100) / 100,
      endMi: Math.round(endMi * 100) / 100,
      shadePct: Math.round(avg * 100),
    });
    segmentCoords.push(idx.map((i) => [points[i].lon, points[i].lat] as [number, number]));
  }

  const overallPct = Math.round(
    (scores.reduce((s, v) => s + v, 0) / scores.length) * 100,
  );
  const analysis = { overallPct, segments, segmentCoords };
  route.shadeAnalysis = analysis;
  return analysis;
}

function shadeScore(p: LatLon, polygons: Polygon[], treeRows: Line[]): number {
  let best = 0;
  for (const poly of polygons) {
    if (poly.weight > best && pointInRing(p, poly.ring)) best = Math.max(best, poly.weight);
    if (best >= 1) return 1;
  }
  for (const row of treeRows) {
    if (nearLineM(p, row.pts, TREE_ROW_RADIUS_M)) return 1;
  }
  return best;
}

function pointInRing(p: LatLon, ring: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i].lat;
    const xi = ring[i].lon;
    const yj = ring[j].lat;
    const xj = ring[j].lon;
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function nearLineM(p: LatLon, pts: LatLon[], radiusM: number): boolean {
  // Equirectangular approximation is plenty accurate at ~10 m scales.
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const px = p.lon * mPerDegLon;
  const py = p.lat * mPerDegLat;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].lon * mPerDegLon;
    const ay = pts[i - 1].lat * mPerDegLat;
    const bx = pts[i].lon * mPerDegLon;
    const by = pts[i].lat * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    const ddx = px - (ax + t * dx);
    const ddy = py - (ay + t * dy);
    if (ddx * ddx + ddy * ddy <= radiusM * radiusM) return true;
  }
  return false;
}
