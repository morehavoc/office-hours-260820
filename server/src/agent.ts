import Anthropic from "@anthropic-ai/sdk";
import type { Emit, RouteStats } from "./events.js";
import { LatLon, Stop } from "./lib/geo.js";
import { Session, getRoute, storeFinal, StoredRoute } from "./session.js";
import { geocode } from "./tools/geocode.js";
import { computeRoute, mileMarkers, pointAtMile, Profile } from "./tools/route.js";
import { analyzeElevation } from "./tools/elevation.js";
import { findPois, POI_CATEGORIES } from "./tools/pois.js";
import { analyzeShade } from "./tools/shade.js";

const MODEL = "claude-opus-5";
const MAX_ITERATIONS = 20;

let _client: Anthropic | null = null;
function client(): Anthropic {
  if (!_client) _client = new Anthropic();
  return _client;
}

const SYSTEM_PROMPT = `You are the route-planning assistant inside a web app for runners, cyclists, and walkers. You turn plain-language requests into concrete routes using your tools. A live map, elevation chart, and stats panel update automatically as your tools run, so never dump coordinates, JSON, or geometry into chat — describe decisions and results concisely.

Units: miles and feet, always.

Workflow:
1. Geocode every place name with the geocode tool — never guess coordinates. If a name is ambiguous, pick the most plausible match and say which one you used.
2. Compute routes with get_route. Profile: pedestrian for runs/walks/hikes, bicycle for rides, auto for driving. For a loop, repeat the start as the final waypoint.
3. Target distance ("a 10 mile run"): propose via waypoints (an out-and-back turnaround, or 2–3 vias for a loop), route, compare to the target, then adjust the vias and re-route until within about 5% of the target. Move vias farther out to lengthen, closer in to shorten.
4. Stops ("bathroom at mile 5", "coffee halfway"): call find_pois with route_id and at_mile. Pick the best candidate — nearest the route, prefer named places, note fees/hours if relevant. Insert picked stops as waypoints in order along the route and re-route; stops add distance, so re-check the total and re-tune vias if needed. Tell the user what you picked so they can ask to swap it.
5. Elevation: whenever hills matter to the user (or they ask), call analyze_elevation and reason over the climb events. To reshape terrain — "only one big hill", "as flat as possible", "concentrate the climbing" — try different vias to route over or around specific terrain, compare candidates' climb summaries, and keep the best match. For bicycle routes you may also pass costing_options {"use_hills": 0.1} (avoid hills) through 1.0 (embrace hills).
6. Shade: when the user asks about shade or wants a shadier route, call analyze_shade (a tree-canopy estimate from OpenStreetMap woods/forests/parks/tree rows). Compare candidates' overall shade % to pick shadier options; the map colors shaded stretches green automatically.
7. When the route satisfies the request, ALWAYS finish by calling finalize_route with the stop list and a one-line summary — that unlocks the GPX download for the user.

Budget: at most ${MAX_ITERATIONS} tool rounds per user message. Iterate purposefully — compare 2–3 strong candidates rather than exhaustively searching.

Chat style: brief and friendly. One to three sentences between tool calls at most; finish with a short summary of the route (distance, climbing, stops) and offer refinements.`;

const TOOLS: Anthropic.Tool[] = [
  {
    name: "geocode",
    description:
      "Look up coordinates for a place name or address (OpenStreetMap/Photon). Returns up to 5 candidates.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Place name or address, e.g. 'Green Lake, Seattle'" },
        near: {
          type: "object",
          description: "Optional bias point for ranking results",
          properties: { lat: { type: "number" }, lon: { type: "number" } },
          required: ["lat", "lon"],
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_route",
    description:
      "Compute a route through the given waypoints (in order) and draw it on the user's map. Returns route_id, total distance (miles), duration, and per-leg distances. Waypoints beyond the first and last act as vias to shape the route.",
    input_schema: {
      type: "object",
      properties: {
        waypoints: {
          type: "array",
          minItems: 2,
          maxItems: 12,
          items: {
            type: "object",
            properties: { lat: { type: "number" }, lon: { type: "number" } },
            required: ["lat", "lon"],
          },
        },
        profile: { type: "string", enum: ["pedestrian", "bicycle", "auto"] },
        costing_options: {
          type: "object",
          description:
            'Optional Valhalla costing options for the chosen profile, e.g. {"use_hills": 0.2} for bicycle.',
        },
      },
      required: ["waypoints", "profile"],
    },
  },
  {
    name: "analyze_elevation",
    description:
      "Sample elevation along a route and update the user's elevation chart. Returns total gain/loss (feet) and a list of climb events (start/end mile, gain, average and max grade), sorted by biggest climb first.",
    input_schema: {
      type: "object",
      properties: { route_id: { type: "string" } },
      required: ["route_id"],
    },
  },
  {
    name: "find_pois",
    description:
      "Search OpenStreetMap for stops near a point. Anchor by (route_id + at_mile) to search near a mile marker of an existing route, or by explicit lat/lon. Candidates also appear on the user's map.",
    input_schema: {
      type: "object",
      properties: {
        category: { type: "string", enum: POI_CATEGORIES },
        route_id: { type: "string" },
        at_mile: { type: "number", description: "Mile along the route to search near" },
        lat: { type: "number" },
        lon: { type: "number" },
        radius_m: { type: "number", description: "Search radius in meters (default 500, max 2000)" },
      },
      required: ["category"],
    },
  },
  {
    name: "analyze_shade",
    description:
      "Estimate how much of a route is shaded by tree canopy (from OpenStreetMap woods, forests, parks, and tree rows) and color the shaded stretches on the user's map. Returns overall shade % and per-half-mile-segment percentages. It is a canopy estimate — it does not model building shadows or time of day.",
    input_schema: {
      type: "object",
      properties: { route_id: { type: "string" } },
      required: ["route_id"],
    },
  },
  {
    name: "finalize_route",
    description:
      "Mark a route as the final answer for this request. Labels the stops on the map and enables GPX download. Call this once the route satisfies the user's request.",
    input_schema: {
      type: "object",
      properties: {
        route_id: { type: "string" },
        name: { type: "string", description: "Short route name, e.g. 'Green Lake 10-miler'" },
        summary: { type: "string", description: "One-line description of the route" },
        stops: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string", description: "e.g. bathroom, water, coffee, bike_shop" },
              mile: { type: "number" },
              lat: { type: "number" },
              lon: { type: "number" },
            },
            required: ["name", "type", "mile", "lat", "lon"],
          },
        },
      },
      required: ["route_id", "name", "summary", "stops"],
    },
  },
];

const TOOL_LABELS: Record<string, (input: Record<string, unknown>) => string> = {
  geocode: (i) => `Looking up “${i.query}”…`,
  get_route: (i) => `Routing ${(i.waypoints as unknown[])?.length ?? "?"} waypoints (${i.profile})…`,
  analyze_elevation: () => "Analyzing elevation…",
  analyze_shade: () => "Estimating shade cover…",
  find_pois: (i) =>
    `Searching for ${String(i.category).replace("_", " ")}${i.at_mile != null ? ` near mile ${i.at_mile}` : ""}…`,
  finalize_route: () => "Finalizing route…",
};

function routeStats(route: StoredRoute): RouteStats {
  return {
    routeId: route.id,
    distanceMi: Math.round(route.distanceMi * 100) / 100,
    durationMin: Math.round(route.durationMin),
    gainFt: route.elevation?.gainFt,
    lossFt: route.elevation?.lossFt,
    profile: route.profile,
  };
}

async function executeTool(
  name: string,
  input: Record<string, unknown>,
  emit: Emit,
  session: Session,
): Promise<string> {
  switch (name) {
    case "geocode": {
      const results = await geocode(
        input.query as string,
        input.near as { lat: number; lon: number } | undefined,
      );
      if (results.length === 0) return `No results for "${input.query}". Try a different phrasing.`;
      return JSON.stringify(
        results.map((r) => ({
          name: r.name,
          lat: +r.lat.toFixed(6),
          lon: +r.lon.toFixed(6),
          kind: r.kind,
        })),
      );
    }

    case "get_route": {
      const route = await computeRoute(
        input.waypoints as LatLon[],
        input.profile as Profile,
        input.costing_options as Record<string, unknown> | undefined,
      );
      emit({
        type: "route_updated",
        routeId: route.id,
        coordinates: route.coords.map((c) => [+c.lon.toFixed(6), +c.lat.toFixed(6)]),
        markers: mileMarkers(route),
        stats: routeStats(route),
      });
      return JSON.stringify({
        route_id: route.id,
        engine: route.engine,
        distance_mi: +route.distanceMi.toFixed(2),
        duration_min: Math.round(route.durationMin),
        legs_mi: route.legs.map((l) => +l.distanceMi.toFixed(2)),
      });
    }

    case "analyze_elevation": {
      const route = getRoute(input.route_id as string);
      if (!route) return `Unknown route_id ${input.route_id}`;
      const analysis = await analyzeElevation(route);
      emit({
        type: "elevation_updated",
        routeId: route.id,
        series: analysis.series,
        climbs: analysis.climbs,
        gainFt: analysis.gainFt,
        lossFt: analysis.lossFt,
      });
      return JSON.stringify({
        gain_ft: analysis.gainFt,
        loss_ft: analysis.lossFt,
        climb_events: analysis.climbs.map((c) => ({
          from_mi: c.startMi,
          to_mi: c.endMi,
          gain_ft: c.gainFt,
          avg_grade_pct: c.avgGrade,
          max_grade_pct: c.maxGrade,
        })),
      });
    }

    case "find_pois": {
      let anchor: LatLon & { mile?: number };
      if (input.route_id != null && input.at_mile != null) {
        const route = getRoute(input.route_id as string);
        if (!route) return `Unknown route_id ${input.route_id}`;
        anchor = { ...pointAtMile(route, input.at_mile as number), mile: input.at_mile as number };
      } else if (input.lat != null && input.lon != null) {
        anchor = { lat: input.lat as number, lon: input.lon as number };
      } else {
        return "Provide either route_id + at_mile, or lat + lon.";
      }
      const radius = Math.min((input.radius_m as number) || 500, 2000);
      const candidates = await findPois(input.category as string, anchor, radius);
      emit({ type: "pois_found", category: input.category as string, anchor, candidates });
      if (candidates.length === 0) {
        return `No ${input.category} found within ${radius}m. Try a larger radius_m or a slightly different mile.`;
      }
      return JSON.stringify(
        candidates.map((c) => ({
          name: c.name,
          lat: +c.lat.toFixed(6),
          lon: +c.lon.toFixed(6),
          dist_m: c.distM,
          notes: c.notes,
        })),
      );
    }

    case "analyze_shade": {
      const route = getRoute(input.route_id as string);
      if (!route) return `Unknown route_id ${input.route_id}`;
      const shade = await analyzeShade(route);
      emit({
        type: "shade_updated",
        routeId: route.id,
        overallPct: shade.overallPct,
        segments: shade.segments,
        segmentCoords: shade.segmentCoords,
      });
      return JSON.stringify({
        overall_shade_pct: shade.overallPct,
        segments: shade.segments.map((s) => ({
          from_mi: s.startMi,
          to_mi: s.endMi,
          shade_pct: s.shadePct,
        })),
      });
    }

    case "finalize_route": {
      const route = getRoute(input.route_id as string);
      if (!route) return `Unknown route_id ${input.route_id}`;
      const final = {
        routeId: route.id,
        name: input.name as string,
        summary: input.summary as string,
        stops: (input.stops ?? []) as Stop[],
      };
      storeFinal(final);
      session.finalRoute = final;
      // Snap the UI back to the chosen route — the agent may have probed
      // other candidates since this one was last displayed.
      emit({
        type: "route_updated",
        routeId: route.id,
        coordinates: route.coords.map((c) => [+c.lon.toFixed(6), +c.lat.toFixed(6)]),
        markers: mileMarkers(route),
        stats: routeStats(route),
      });
      if (route.elevationAnalysis) {
        emit({ type: "elevation_updated", routeId: route.id, ...route.elevationAnalysis });
      }
      if (route.shadeAnalysis) {
        emit({ type: "shade_updated", routeId: route.id, ...route.shadeAnalysis });
      }
      emit({
        type: "final_route",
        routeId: route.id,
        name: final.name,
        summary: final.summary,
        stops: final.stops,
        stats: routeStats(route),
      });
      return `Finalized ${route.id} ("${final.name}") with ${final.stops.length} stops. GPX download is now available to the user.`;
    }

    default:
      return `Unknown tool ${name}`;
  }
}

export async function runAgentTurn(session: Session, userText: string, emit: Emit): Promise<void> {
  session.messages.push({ role: "user", content: userText });

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const stream = client().messages.stream({
      model: MODEL,
      max_tokens: 16000,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools: TOOLS,
      messages: session.messages,
    });

    stream.on("text", (delta) => emit({ type: "text_delta", text: delta }));

    const message = await stream.finalMessage();
    session.messages.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "pause_turn") continue;

    if (message.stop_reason === "refusal") {
      emit({ type: "error", message: "The assistant declined this request." });
      return;
    }

    const toolUses = message.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );
    if (toolUses.length === 0 || message.stop_reason !== "tool_use") return;

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const toolUse of toolUses) {
      const input = toolUse.input as Record<string, unknown>;
      const label = TOOL_LABELS[toolUse.name]?.(input) ?? `Running ${toolUse.name}…`;
      emit({ type: "tool_started", name: toolUse.name, label });
      try {
        const result = await executeTool(toolUse.name, input, emit, session);
        results.push({ type: "tool_result", tool_use_id: toolUse.id, content: result });
      } catch (err) {
        console.error(`[tool:${toolUse.name}]`, err);
        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: `Error: ${(err as Error).message}`,
          is_error: true,
        });
      }
    }
    session.messages.push({ role: "user", content: results });
  }

  emit({
    type: "error",
    message: "Hit the tool-call budget for this turn — ask me to continue if the route isn't done.",
  });
}
