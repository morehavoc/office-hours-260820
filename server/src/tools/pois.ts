import { overpassQuery } from "../lib/overpassClient.js";
import { LatLon, haversineM } from "../lib/geo.js";

// Category → Overpass selectors ("nwr" covers nodes, ways, and relations;
// "out center" gives a representative point for ways/relations).
const CATEGORIES: Record<string, { selectors: string[]; label: string }> = {
  bathroom: { selectors: ['nwr["amenity"="toilets"]'], label: "public toilets" },
  water: { selectors: ['nwr["amenity"="drinking_water"]'], label: "drinking water" },
  coffee: { selectors: ['nwr["amenity"="cafe"]'], label: "cafe" },
  bike_shop: { selectors: ['nwr["shop"="bicycle"]'], label: "bike shop" },
  food: {
    selectors: ['nwr["amenity"~"^(restaurant|fast_food|ice_cream)$"]'],
    label: "food",
  },
  convenience: { selectors: ['nwr["shop"="convenience"]'], label: "convenience store" },
  park: { selectors: ['nwr["leisure"="park"]'], label: "park" },
};

export const POI_CATEGORIES = Object.keys(CATEGORIES);

export type PoiCandidate = {
  name: string;
  lat: number;
  lon: number;
  distM: number;
  notes?: string;
};

export async function findPois(
  category: string,
  anchor: LatLon,
  radiusM: number,
): Promise<PoiCandidate[]> {
  const cat = CATEGORIES[category];
  if (!cat) throw new Error(`Unknown category "${category}". Use one of: ${POI_CATEGORIES.join(", ")}`);

  const around = `(around:${Math.round(radiusM)},${anchor.lat.toFixed(6)},${anchor.lon.toFixed(6)})`;
  const query = `[out:json][timeout:15];(${cat.selectors.map((s) => `${s}${around};`).join("")});out center 30;`;

  const elements = await overpassQuery(query);
  const candidates: PoiCandidate[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const tags = el.tags ?? {};
    const notes = [
      tags.opening_hours ? `hours: ${tags.opening_hours}` : null,
      tags.fee === "yes" ? "fee" : null,
      tags.bottle === "yes" ? "bottle-friendly" : null,
      tags.access && tags.access !== "yes" ? `access: ${tags.access}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    candidates.push({
      name: tags.name ?? cat.label,
      lat,
      lon,
      distM: Math.round(haversineM(anchor, { lat, lon })),
      notes: notes || undefined,
    });
  }
  candidates.sort((a, b) => a.distM - b.distM);
  return candidates.slice(0, 8);
}
