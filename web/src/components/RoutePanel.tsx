import { useStore } from "../state/store";

export default function RoutePanel() {
  const route = useStore((s) => s.route);
  const final = useStore((s) => s.final);
  const shade = useStore((s) => s.shade);

  if (!route) return null;
  const shadeActive = shade?.routeId === route.routeId;
  const stats = final && final.routeId === route.routeId ? final.stats : route.stats;
  const isFinal = final?.routeId === route.routeId;

  return (
    <div className="route-panel">
      <div className="route-name">{isFinal ? final!.name : "Draft route"}</div>
      <div className="route-stats">
        <span className="stat">
          <strong>{stats.distanceMi.toFixed(1)}</strong> mi
        </span>
        <span className="stat">
          <strong>{Math.round(stats.durationMin)}</strong> min
        </span>
        {stats.gainFt != null && (
          <span className="stat">
            <strong>↑ {stats.gainFt.toLocaleString()}</strong> ft
          </span>
        )}
        <span className="stat profile">{stats.profile}</span>
      </div>
      {shadeActive && (
        <div className="shade-row">
          <span className="shade-swatch" /> ~{shade!.overallPct}% shaded
          <span className="shade-hint">green = tree cover, orange = exposed</span>
        </div>
      )}
      {isFinal && final!.stops.length > 0 && (
        <ul className="stop-list">
          {final!.stops.map((s, i) => (
            <li key={i}>
              <span className="stop-mile">mi {s.mile}</span> {s.name}
            </li>
          ))}
        </ul>
      )}
      {isFinal && (
        <a className="gpx-button" href={`/api/gpx/${route.routeId}`} download>
          Download GPX
        </a>
      )}
    </div>
  );
}
