import { useEffect, useMemo, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useStore } from "../state/store";
import { cumulativeM, pointAtMile } from "../lib/geo";

const ROUTE_COLOR = "#2a78d6";

const STOP_STYLE: Record<string, { color: string; icon: string }> = {
  bathroom: { color: "#4a3aa7", icon: "🚻" },
  water: { color: "#1baf7a", icon: "💧" },
  coffee: { color: "#eb6834", icon: "☕" },
  bike_shop: { color: "#e87ba4", icon: "🚲" },
  food: { color: "#eda100", icon: "🍴" },
  convenience: { color: "#eda100", icon: "🏪" },
  park: { color: "#008300", icon: "🌳" },
};

function stopStyle(type: string) {
  return STOP_STYLE[type] ?? { color: "#52514e", icon: "📍" };
}

function makeDot(html: string, className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  el.innerHTML = html;
  return el;
}

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const poiMarkersRef = useRef<maplibregl.Marker[]>([]);
  const stopMarkersRef = useRef<maplibregl.Marker[]>([]);
  const hoverMarkerRef = useRef<maplibregl.Marker | null>(null);

  const route = useStore((s) => s.route);
  const pois = useStore((s) => s.pois);
  const final = useStore((s) => s.final);
  const shade = useStore((s) => s.shade);
  const hoverMi = useStore((s) => s.hoverMi);

  const routeCum = useMemo(
    () => (route ? cumulativeM(route.coordinates) : null),
    [route],
  );

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "© OpenStreetMap contributors",
          },
        },
        layers: [{ id: "osm", type: "raster", source: "osm" }],
      },
      center: [-98, 39],
      zoom: 4,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.on("error", (e) => console.error("[map error]", e.error?.message ?? e));
    (window as unknown as { __map: maplibregl.Map }).__map = map;
    map.on("load", () => {
      map.addSource("route", {
        type: "geojson",
        data: { type: "Feature", geometry: { type: "LineString", coordinates: [] }, properties: {} },
      });
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: "route",
        paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      map.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        paint: { "line-color": ROUTE_COLOR, "line-width": 4 },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      map.addSource("shade", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "shade-line",
        type: "line",
        source: "shade",
        paint: {
          "line-color": [
            "interpolate",
            ["linear"],
            ["get", "shade"],
            0,
            "#eda100", // exposed = sun
            100,
            "#008300", // shaded = canopy
          ],
          "line-width": 4,
        },
        layout: { "line-cap": "round", "line-join": "round" },
      });
      loadedRef.current = true;
      mapRef.current = map;
      // Trigger a re-render pass now that layers exist.
      useStore.setState({});
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      loadedRef.current = false;
    };
  }, []);

  // Route line + mile markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !route) return;
    const source = map.getSource("route") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    source.setData({
      type: "Feature",
      geometry: { type: "LineString", coordinates: route.coordinates },
      properties: {},
    });

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = route.markers.map((mk) => {
      const el = makeDot(String(mk.mile), "mile-marker");
      return new maplibregl.Marker({ element: el }).setLngLat([mk.lon, mk.lat]).addTo(map);
    });

    const lons = route.coordinates.map((c) => c[0]);
    const lats = route.coordinates.map((c) => c[1]);
    map.fitBounds(
      [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ],
      { padding: { top: 60, bottom: 40, left: 240, right: 60 }, duration: 700 },
    );
  }, [route]);

  // Shade coloring (replaces the plain blue line while it matches the route)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const source = map.getSource("shade") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    const active = shade && route && shade.routeId === route.routeId;
    source.setData({
      type: "FeatureCollection",
      features: active
        ? shade.segmentCoords.map((coords, i) => ({
            type: "Feature" as const,
            geometry: { type: "LineString" as const, coordinates: coords },
            properties: { shade: shade.segments[i]?.shadePct ?? 0 },
          }))
        : [],
    });
    if (map.getLayer("route-line")) {
      map.setPaintProperty("route-line", "line-opacity", active ? 0 : 1);
    }
  }, [shade, route]);

  // POI candidates (faded)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    poiMarkersRef.current.forEach((m) => m.remove());
    poiMarkersRef.current = [];
    const pickedKeys = new Set(
      (final?.stops ?? []).map((s) => `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`),
    );
    for (const group of pois) {
      const { icon } = stopStyle(group.category);
      for (const c of group.candidates) {
        if (pickedKeys.has(`${c.lat.toFixed(5)},${c.lon.toFixed(5)}`)) continue;
        const el = makeDot(icon, "poi-marker");
        el.title = c.name;
        poiMarkersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([c.lon, c.lat]).addTo(map),
        );
      }
    }
  }, [pois, final]);

  // Final stops (prominent)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    stopMarkersRef.current.forEach((m) => m.remove());
    stopMarkersRef.current = [];
    for (const stop of final?.stops ?? []) {
      const { color, icon } = stopStyle(stop.type);
      const el = makeDot(icon, "stop-marker");
      el.style.borderColor = color;
      stopMarkersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([stop.lon, stop.lat])
          .setPopup(
            new maplibregl.Popup({ offset: 18, closeButton: false }).setText(
              `${stop.name} (mile ${stop.mile})`,
            ),
          )
          .addTo(map),
      );
    }
  }, [final]);

  // Elevation-chart hover → dot on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    if (hoverMi == null || !route || !routeCum) {
      hoverMarkerRef.current?.remove();
      hoverMarkerRef.current = null;
      return;
    }
    const pos = pointAtMile(route.coordinates, routeCum, hoverMi);
    if (!hoverMarkerRef.current) {
      const el = makeDot("", "hover-dot");
      hoverMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat(pos).addTo(map);
    } else {
      hoverMarkerRef.current.setLngLat(pos);
    }
  }, [hoverMi, route, routeCum]);

  return <div ref={containerRef} className="map-container" />;
}
