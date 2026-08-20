import { USER_AGENT } from "./http.js";

// The public Overpass instances rate-limit transiently, so rotate through
// mirrors with a short backoff and cache identical queries for the session.
const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

export type OverpassElement = {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  // present with "out geom"
  geometry?: { lat: number; lon: number }[];
  members?: { role: string; geometry?: { lat: number; lon: number }[] }[];
};

const cache = new Map<string, OverpassElement[]>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function overpassQuery(query: string): Promise<OverpassElement[]> {
  const cached = cache.get(query);
  if (cached) return cached;

  let lastError: unknown;
  for (let attempt = 0; attempt < MIRRORS.length * 2; attempt++) {
    const mirror = MIRRORS[attempt % MIRRORS.length];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(mirror, {
        method: "POST",
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "data=" + encodeURIComponent(query),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      const text = await res.text();
      if (!res.ok || text.trimStart().startsWith("<")) {
        // Overpass returns an HTML/XML error page (sometimes with HTTP 200)
        // when rate-limited or overloaded.
        throw new Error(`overpass ${mirror} unavailable (status ${res.status})`);
      }
      const elements = (JSON.parse(text).elements ?? []) as OverpassElement[];
      cache.set(query, elements);
      return elements;
    } catch (err) {
      lastError = err;
      console.warn(`[overpass] ${mirror} failed (attempt ${attempt + 1}):`, (err as Error).message);
      await sleep(300 * (attempt + 1));
    }
  }
  throw new Error(`All Overpass mirrors failed: ${(lastError as Error)?.message}`);
}
