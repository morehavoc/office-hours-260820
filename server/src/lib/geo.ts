// Geometry helpers shared by the routing tools. All distances in meters
// internally; miles/feet at the edges (user-facing units).

export type LatLon = { lat: number; lon: number };

const R_EARTH = 6371008.8; // meters

export const M_PER_MI = 1609.344;
export const FT_PER_M = 3.28084;

export function haversineM(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const la1 = toRad(a.lat);
  const la2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}

/** Decode a Valhalla/Google encoded polyline. Valhalla uses precision 6. */
export function decodePolyline(encoded: string, precision = 6): LatLon[] {
  const factor = Math.pow(10, precision);
  const coords: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < encoded.length) {
    for (const which of [0, 1] as const) {
      let shift = 0;
      let result = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta;
      else lon += delta;
    }
    coords.push({ lat: lat / factor, lon: lon / factor });
  }
  return coords;
}

/** Cumulative distance (meters) at each coordinate of a path. */
export function cumulativeDistancesM(coords: LatLon[]): number[] {
  const cum = new Array<number>(coords.length);
  cum[0] = 0;
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + haversineM(coords[i - 1], coords[i]);
  }
  return cum;
}

/** Interpolated point at a given distance (meters) along a path. */
export function pointAtDistanceM(
  coords: LatLon[],
  cumM: number[],
  targetM: number,
): LatLon {
  if (targetM <= 0) return coords[0];
  const total = cumM[cumM.length - 1];
  if (targetM >= total) return coords[coords.length - 1];
  // binary search for the segment containing targetM
  let lo = 0;
  let hi = cumM.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumM[mid] <= targetM) lo = mid;
    else hi = mid;
  }
  const span = cumM[hi] - cumM[lo] || 1;
  const t = (targetM - cumM[lo]) / span;
  return {
    lat: coords[lo].lat + (coords[hi].lat - coords[lo].lat) * t,
    lon: coords[lo].lon + (coords[hi].lon - coords[lo].lon) * t,
  };
}

/** Resample a path to at most maxPoints, roughly evenly spaced by distance. */
export function resamplePath(
  coords: LatLon[],
  cumM: number[],
  maxPoints: number,
): { points: LatLon[]; distancesM: number[] } {
  const total = cumM[cumM.length - 1];
  const n = Math.min(maxPoints, Math.max(2, coords.length));
  const points: LatLon[] = [];
  const distancesM: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = (total * i) / (n - 1);
    points.push(pointAtDistanceM(coords, cumM, d));
    distancesM.push(d);
  }
  return { points, distancesM };
}

/** Minimum distance (meters) from a point to a path (vertex approximation). */
export function distanceToPathM(p: LatLon, coords: LatLon[]): number {
  let best = Infinity;
  for (const c of coords) {
    const d = haversineM(p, c);
    if (d < best) best = d;
  }
  return best;
}

export type Stop = {
  name: string;
  type: string;
  mile: number;
  lat: number;
  lon: number;
};

export function buildGpx(
  name: string,
  coords: LatLon[],
  elevationsM: (number | null)[] | null,
  stops: Stop[],
): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const wpts = stops
    .map(
      (s) =>
        `  <wpt lat="${s.lat.toFixed(6)}" lon="${s.lon.toFixed(6)}">\n` +
        `    <name>${esc(s.name)}</name>\n` +
        `    <desc>${esc(`${s.type} stop near mile ${s.mile}`)}</desc>\n` +
        `  </wpt>`,
    )
    .join("\n");
  const trkpts = coords
    .map((c, i) => {
      const ele = elevationsM && elevationsM[i] != null ? `<ele>${elevationsM[i]!.toFixed(1)}</ele>` : "";
      return `      <trkpt lat="${c.lat.toFixed(6)}" lon="${c.lon.toFixed(6)}">${ele}</trkpt>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="ai-route-planner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
${wpts ? wpts + "\n" : ""}  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}
