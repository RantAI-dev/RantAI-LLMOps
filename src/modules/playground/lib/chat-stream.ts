import { parseChatMetrics, parseChatSseError, parseChatSseLine } from "@/modules/playground/lib/sse";
import type { ChatMetrics } from "@/modules/playground/types";

export type StreamHandlers = { onDelta: (text: string) => void; onMetrics?: (m: ChatMetrics) => void };

/**
 * POSTs to /api/chat and reads the SSE stream. Throws Error(message) on a non-OK answer (the JSON
 * `error`, or "Request failed (<status>)") and on a mid-stream `error` frame. AbortError propagates.
 */
export async function streamChat(body: unknown, signal: AbortSignal, h: StreamHandlers): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  const handleLine = (line: string) => {
    const err = parseChatSseError(line);
    if (err) throw new Error(err);
    const delta = parseChatSseLine(line);
    if (delta) {
      h.onDelta(delta);
      return;
    }
    const metrics = parseChatMetrics(line);
    if (metrics) h.onMetrics?.(metrics);
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  }
  // A final frame can arrive without a trailing newline (notably the metrics frame).
  if (buffer.trim()) handleLine(buffer);
}
