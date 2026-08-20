import { create } from "zustand";
import { streamChat } from "../api/stream";
import type { AppEvent, Climb, MileMarker, PoiCandidate, RouteStats, Stop } from "../types";

export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "activity"; text: string }
  | { kind: "error"; text: string };

type RouteState = {
  routeId: string;
  coordinates: [number, number][];
  markers: MileMarker[];
  stats: RouteStats;
};

type ElevationState = {
  routeId: string;
  series: { mi: number; ft: number }[];
  climbs: Climb[];
  gainFt: number;
  lossFt: number;
};

type PoiGroup = {
  category: string;
  anchor: { lat: number; lon: number; mile?: number };
  candidates: PoiCandidate[];
};

type FinalState = {
  routeId: string;
  name: string;
  summary: string;
  stops: Stop[];
  stats: RouteStats;
};

type ShadeState = {
  routeId: string;
  overallPct: number;
  segments: { startMi: number; endMi: number; shadePct: number }[];
  segmentCoords: [number, number][][];
};

type AppState = {
  sessionId: string;
  chat: ChatItem[];
  busy: boolean;
  route: RouteState | null;
  elevation: ElevationState | null;
  pois: PoiGroup[];
  final: FinalState | null;
  shade: ShadeState | null;
  hoverMi: number | null;
  sendMessage: (text: string) => Promise<void>;
  setHoverMi: (mi: number | null) => void;
};

export const useStore = create<AppState>((set, get) => ({
  sessionId: crypto.randomUUID(),
  chat: [],
  busy: false,
  route: null,
  elevation: null,
  pois: [],
  final: null,
  shade: null,
  hoverMi: null,

  setHoverMi: (mi) => set({ hoverMi: mi }),

  sendMessage: async (text: string) => {
    if (get().busy || !text.trim()) return;
    set((s) => ({
      chat: [...s.chat, { kind: "user", text }],
      busy: true,
      pois: [],
    }));

    const handle = (event: AppEvent) => {
      switch (event.type) {
        case "text_delta":
          set((s) => {
            const chat = [...s.chat];
            const last = chat[chat.length - 1];
            if (last?.kind === "assistant") {
              chat[chat.length - 1] = { kind: "assistant", text: last.text + event.text };
            } else {
              chat.push({ kind: "assistant", text: event.text });
            }
            return { chat };
          });
          break;
        case "tool_started":
          set((s) => ({ chat: [...s.chat, { kind: "activity", text: event.label }] }));
          break;
        case "route_updated":
          set({
            route: {
              routeId: event.routeId,
              coordinates: event.coordinates,
              markers: event.markers,
              stats: event.stats,
            },
          });
          break;
        case "elevation_updated":
          set({
            elevation: {
              routeId: event.routeId,
              series: event.series,
              climbs: event.climbs,
              gainFt: event.gainFt,
              lossFt: event.lossFt,
            },
          });
          break;
        case "pois_found":
          set((s) => ({ pois: [...s.pois, event] }));
          break;
        case "shade_updated":
          set({
            shade: {
              routeId: event.routeId,
              overallPct: event.overallPct,
              segments: event.segments,
              segmentCoords: event.segmentCoords,
            },
          });
          break;
        case "final_route":
          set({
            final: {
              routeId: event.routeId,
              name: event.name,
              summary: event.summary,
              stops: event.stops,
              stats: event.stats,
            },
          });
          break;
        case "error":
          set((s) => ({ chat: [...s.chat, { kind: "error", text: event.message }] }));
          break;
        case "done":
          break;
      }
    };

    try {
      await streamChat(get().sessionId, text, handle);
    } catch (err) {
      set((s) => ({
        chat: [...s.chat, { kind: "error", text: (err as Error).message }],
      }));
    } finally {
      set({ busy: false });
    }
  },
}));
