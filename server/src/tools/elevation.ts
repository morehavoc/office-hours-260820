import { fetchJson } from "../lib/http.js";
import { FT_PER_M, M_PER_MI, resamplePath } from "../lib/geo.js";
import type { StoredRoute } from "../session.js";

const VALHALLA = "https://valhalla1.openstreetmap.de";

export type Climb = {
  startMi: number;
  endMi: number;
  gainFt: number;
  avgGrade: number; // percent
  maxGrade: number; // percent
};

export type ElevationAnalysis = {
  gainFt: number;
  lossFt: number;
  series: { mi: number; ft: number }[]; // downsampled for charting
  climbs: Climb[];
};

// Grade/gain thresholds for what counts as a distinct "climb event" —
// tuned so sidewalk noise doesn't register but real hills do.
const CLIMB_MIN_GRADE = 2; // percent
const CLIMB_MIN_GAIN_FT = 15;
const CLIMB_MERGE_GAP_M = 0.15 * M_PER_MI;
const CLIMB_MIN_LENGTH_M = 100;

export async function analyzeElevation(route: StoredRoute): Promise<ElevationAnalysis> {
  const totalM = route.cumM[route.cumM.length - 1];
  const nSamples = Math.min(500, Math.max(50, Math.round(totalM / 60)));
  const { points, distancesM } = resamplePath(route.coords, route.cumM, nSamples);

  const data = await fetchJson<{ range_height: [number, number | null][] }>(
    `${VALHALLA}/height`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ range: true, shape: points.map((p) => ({ lat: p.lat, lon: p.lon })) }),
    },
  );

  // Fill nulls (water crossings etc.) by carrying the last known height.
  const raw: number[] = [];
  let last = 0;
  for (const [, h] of data.range_height) {
    if (h != null) last = h;
    raw.push(last);
  }

  const elev = movingAverage(raw, 5);

  let gainM = 0;
  let lossM = 0;
  for (let i = 1; i < elev.length; i++) {
    const d = elev[i] - elev[i - 1];
    if (d > 0) gainM += d;
    else lossM -= d;
  }

  const climbs = detectClimbs(elev, distancesM);

  const step = Math.max(1, Math.floor(elev.length / 200));
  const series = elev
    .map((e, i) => ({ mi: distancesM[i] / M_PER_MI, ft: e * FT_PER_M }))
    .filter((_, i) => i % step === 0 || i === elev.length - 1)
    .map((p) => ({ mi: Math.round(p.mi * 100) / 100, ft: Math.round(p.ft) }));

  route.elevation = {
    samples: elev.map((e, i) => ({ distM: distancesM[i], elevM: e })),
    samplePoints: points,
    gainFt: Math.round(gainM * FT_PER_M),
    lossFt: Math.round(lossM * FT_PER_M),
  };

  const analysis = {
    gainFt: Math.round(gainM * FT_PER_M),
    lossFt: Math.round(lossM * FT_PER_M),
    series,
    climbs,
  };
  route.elevationAnalysis = analysis;
  return analysis;
}

function movingAverage(values: number[], window: number): number[] {
  const half = Math.floor(window / 2);
  return values.map((_, i) => {
    const lo = Math.max(0, i - half);
    const hi = Math.min(values.length - 1, i + half);
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += values[j];
    return sum / (hi - lo + 1);
  });
}

function detectClimbs(elevM: number[], distM: number[]): Climb[] {
  // Mark each interval as climbing when its grade exceeds the threshold,
  // then merge nearby climbing runs into single climb events.
  type Run = { startIdx: number; endIdx: number };
  const runs: Run[] = [];
  let current: Run | null = null;

  for (let i = 1; i < elevM.length; i++) {
    const rise = elevM[i] - elevM[i - 1];
    const run = distM[i] - distM[i - 1] || 1;
    const grade = (rise / run) * 100;
    if (grade >= CLIMB_MIN_GRADE) {
      if (current) current.endIdx = i;
      else current = { startIdx: i - 1, endIdx: i };
    } else if (current) {
      runs.push(current);
      current = null;
    }
  }
  if (current) runs.push(current);

  // Merge runs separated by short gaps (a brief flat in the middle of a hill).
  const merged: Run[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    if (prev && distM[run.startIdx] - distM[prev.endIdx] < CLIMB_MERGE_GAP_M) {
      prev.endIdx = run.endIdx;
    } else {
      merged.push({ ...run });
    }
  }

  const climbs: Climb[] = [];
  for (const run of merged) {
    let gainM = 0;
    let maxGrade = 0;
    for (let i = run.startIdx + 1; i <= run.endIdx; i++) {
      const rise = elevM[i] - elevM[i - 1];
      const dist = distM[i] - distM[i - 1] || 1;
      if (rise > 0) gainM += rise;
      maxGrade = Math.max(maxGrade, (rise / dist) * 100);
    }
    const lengthM = distM[run.endIdx] - distM[run.startIdx];
    const gainFt = gainM * FT_PER_M;
    if (gainFt < CLIMB_MIN_GAIN_FT || lengthM < CLIMB_MIN_LENGTH_M) continue;
    climbs.push({
      startMi: Math.round((distM[run.startIdx] / M_PER_MI) * 100) / 100,
      endMi: Math.round((distM[run.endIdx] / M_PER_MI) * 100) / 100,
      gainFt: Math.round(gainFt),
      avgGrade: Math.round((gainM / lengthM) * 1000) / 10,
      maxGrade: Math.round(maxGrade * 10) / 10,
    });
  }
  return climbs.sort((a, b) => b.gainFt - a.gainFt);
}
