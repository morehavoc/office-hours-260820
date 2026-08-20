import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../state/store";

const H = 150;
const MARGIN = { top: 14, right: 14, bottom: 22, left: 46 };

function niceTicks(min: number, max: number, count: number): number[] {
  const span = max - min || 1;
  const step = Math.pow(10, Math.floor(Math.log10(span / count)));
  const candidates = [step, step * 2, step * 5, step * 10];
  const chosen = candidates.find((s) => span / s <= count) ?? step * 10;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / chosen) * chosen; v <= max; v += chosen) ticks.push(v);
  return ticks;
}

export default function ElevationProfile() {
  const elevation = useStore((s) => s.elevation);
  const route = useStore((s) => s.route);
  const setHoverMi = useStore((s) => s.setHoverMi);
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<{ mi: number; ft: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const layout = useMemo(() => {
    if (!elevation || elevation.series.length < 2) return null;
    const s = elevation.series;
    const maxMi = s[s.length - 1].mi;
    const fts = s.map((p) => p.ft);
    const minFt = Math.min(...fts);
    const maxFt = Math.max(...fts);
    const pad = Math.max(10, (maxFt - minFt) * 0.15);
    const y0 = minFt - pad;
    const y1 = maxFt + pad;
    const iw = width - MARGIN.left - MARGIN.right;
    const ih = H - MARGIN.top - MARGIN.bottom;
    const x = (mi: number) => MARGIN.left + (mi / maxMi) * iw;
    const y = (ft: number) => MARGIN.top + ih - ((ft - y0) / (y1 - y0)) * ih;
    const line = s.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.mi).toFixed(1)},${y(p.ft).toFixed(1)}`).join("");
    const area = `${line}L${x(maxMi).toFixed(1)},${(MARGIN.top + ih).toFixed(1)}L${MARGIN.left},${(MARGIN.top + ih).toFixed(1)}Z`;
    return { s, maxMi, y0, y1, x, y, line, area, ih };
  }, [elevation, width]);

  if (!elevation || !layout) {
    return (
      <div className="elevation-panel" ref={containerRef}>
        <div className="elevation-empty">Elevation profile appears here once a route is analyzed.</div>
      </div>
    );
  }

  const { s, maxMi, y0, y1, x, y, line, area, ih } = layout;
  const stale = route !== null && route.routeId !== elevation.routeId;
  const yTicks = niceTicks(y0, y1, 3);
  const xTicks = niceTicks(0, maxMi, Math.min(10, Math.floor(width / 90)));

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mi = ((e.clientX - rect.left - MARGIN.left) / (width - MARGIN.left - MARGIN.right)) * maxMi;
    if (mi < 0 || mi > maxMi) return;
    // nearest series point
    let best = s[0];
    for (const p of s) if (Math.abs(p.mi - mi) < Math.abs(best.mi - mi)) best = p;
    setHover(best);
    setHoverMi(best.mi);
  };
  const onLeave = () => {
    setHover(null);
    setHoverMi(null);
  };

  return (
    <div className="elevation-panel" ref={containerRef}>
      <div className="elevation-title">
        <span>Elevation</span>
        <span className="elevation-stats">
          ↑ {elevation.gainFt.toLocaleString()} ft&ensp;↓ {elevation.lossFt.toLocaleString()} ft
          {elevation.climbs.length > 0 &&
            ` · ${elevation.climbs.length} climb${elevation.climbs.length > 1 ? "s" : ""}`}
        </span>
        {stale && <span className="stale-badge">outdated — from an earlier route</span>}
      </div>
      <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={onLeave}>
        {/* climb bands */}
        {elevation.climbs.map((c, i) => (
          <g key={i}>
            <rect
              x={x(c.startMi)}
              y={MARGIN.top}
              width={Math.max(2, x(c.endMi) - x(c.startMi))}
              height={ih}
              fill="#eb6834"
              opacity={0.13}
            />
            <text
              x={(x(c.startMi) + x(c.endMi)) / 2}
              y={MARGIN.top + 10}
              className="climb-label"
              textAnchor="middle"
            >
              +{c.gainFt} ft
            </text>
          </g>
        ))}
        {/* gridlines + y ticks */}
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(t)} y2={y(t)} className="gridline" />
            <text x={MARGIN.left - 6} y={y(t) + 3} className="tick-label" textAnchor="end">
              {t.toLocaleString()}′
            </text>
          </g>
        ))}
        {/* x ticks */}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 6} className="tick-label" textAnchor="middle">
            {t} mi
          </text>
        ))}
        <path d={area} fill="#2a78d6" opacity={0.12} />
        <path d={line} fill="none" stroke="#2a78d6" strokeWidth={2} />
        {/* crosshair */}
        {hover && (
          <g>
            <line x1={x(hover.mi)} x2={x(hover.mi)} y1={MARGIN.top} y2={MARGIN.top + ih} className="crosshair" />
            <circle cx={x(hover.mi)} cy={y(hover.ft)} r={4} fill="#2a78d6" stroke="#fcfcfb" strokeWidth={2} />
            <g transform={`translate(${Math.min(x(hover.mi) + 8, width - 120)}, ${MARGIN.top + 4})`}>
              <rect width={110} height={20} rx={4} className="tooltip-bg" />
              <text x={6} y={14} className="tooltip-text">
                mi {hover.mi.toFixed(1)} · {Math.round(hover.ft).toLocaleString()}′
              </text>
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
