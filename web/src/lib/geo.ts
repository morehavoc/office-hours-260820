// Minimal client-side geometry for syncing the elevation-chart hover with the map.

const R_EARTH = 6371008.8;
export const M_PER_MI = 1609.344;

function haversineM(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}

/** Cumulative meters along a [lon, lat] path. */
export function cumulativeM(coords: [number, number][]): number[] {
  const cum = new Array<number>(coords.length);
  cum[0] = 0;
  for (let i = 1; i < coords.length; i++) {
    cum[i] = cum[i - 1] + haversineM(coords[i - 1], coords[i]);
  }
  return cum;
}

/** Interpolated [lon, lat] at a mile offset along the path. */
export function pointAtMile(
  coords: [number, number][],
  cum: number[],
  mile: number,
): [number, number] {
  const target = mile * M_PER_MI;
  if (target <= 0) return coords[0];
  const total = cum[cum.length - 1];
  if (target >= total) return coords[coords.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }
  const t = (target - cum[lo]) / (cum[hi] - cum[lo] || 1);
  return [
    coords[lo][0] + (coords[hi][0] - coords[lo][0]) * t,
    coords[lo][1] + (coords[hi][1] - coords[lo][1]) * t,
  ];
}
