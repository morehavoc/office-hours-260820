import { fetchJson } from "../lib/http.js";

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_key?: string;
    osm_value?: string;
  };
};

export type GeocodeResult = {
  name: string;
  lat: number;
  lon: number;
  kind: string;
};

export async function geocode(
  query: string,
  near?: { lat: number; lon: number },
): Promise<GeocodeResult[]> {
  const params = new URLSearchParams({ q: query, limit: "5" });
  if (near) {
    params.set("lat", String(near.lat));
    params.set("lon", String(near.lon));
  }
  const data = await fetchJson<{ features: PhotonFeature[] }>(
    `https://photon.komoot.io/api/?${params}`,
  );
  return data.features.map((f) => {
    const p = f.properties;
    const parts = [p.name, p.street, p.city, p.state, p.country].filter(Boolean);
    return {
      name: parts.join(", ") || query,
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
      kind: [p.osm_key, p.osm_value].filter(Boolean).join("="),
    };
  });
}
