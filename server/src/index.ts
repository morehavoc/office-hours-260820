import { config as dotenvConfig } from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

// Load the repo-root .env (ANTHROPIC_API_KEY) before anything touches the SDK.
const here = dirname(fileURLToPath(import.meta.url));
dotenvConfig({ path: join(here, "../../.env") });

import express from "express";
import { runAgentTurn } from "./agent.js";
import type { AppEvent } from "./events.js";
import { getFinal, getRoute, getSession } from "./session.js";
import { buildGpx } from "./lib/geo.js";

const app = express();
app.use(express.json());

app.post("/api/chat", async (req, res) => {
  const { sessionId, message } = req.body as { sessionId?: string; message?: string };
  if (!sessionId || !message) {
    res.status(400).json({ error: "sessionId and message are required" });
    return;
  }

  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-cache");
  res.flushHeaders();

  const emit = (event: AppEvent) => {
    res.write(JSON.stringify(event) + "\n");
  };

  try {
    await runAgentTurn(getSession(sessionId), message, emit);
  } catch (err) {
    console.error("[chat]", err);
    emit({ type: "error", message: (err as Error).message });
  }
  emit({ type: "done" });
  res.end();
});

app.get("/api/gpx/:routeId", (req, res) => {
  const route = getRoute(req.params.routeId);
  if (!route) {
    res.status(404).send("Unknown route");
    return;
  }
  const final = getFinal(route.id);
  const name = final?.name ?? `Route ${route.id}`;
  // Prefer elevation-annotated resampled points when available.
  const coords = route.elevation ? route.elevation.samplePoints : route.coords;
  const elevations = route.elevation ? route.elevation.samples.map((s) => s.elevM) : null;
  const gpx = buildGpx(name, coords, elevations, final?.stops ?? []);
  res.setHeader("Content-Type", "application/gpx+xml");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${name.replace(/[^\w\- ]+/g, "").trim() || "route"}.gpx"`,
  );
  res.send(gpx);
});

const PORT = 8787;
app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("[server] WARNING: ANTHROPIC_API_KEY is not set — chat will fail.");
  }
});
