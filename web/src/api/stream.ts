import type { AppEvent } from "../types";

/** POST a chat message and invoke onEvent for each NDJSON line streamed back. */
export async function streamChat(
  sessionId: string,
  message: string,
  onEvent: (event: AppEvent) => void,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, message }),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Chat request failed: HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      onEvent(JSON.parse(line) as AppEvent);
    }
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer) as AppEvent);
}
