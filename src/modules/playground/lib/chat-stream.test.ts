import { afterEach, describe, expect, it, vi } from "vitest";

import { streamChat } from "@/modules/playground/lib/chat-stream";

const enc = new TextEncoder();
function streamOf(chunks: string[]): Response {
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
  );
}
const delta = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;

afterEach(() => vi.unstubAllGlobals());

describe("streamChat", () => {
  it("delivers deltas in order across chunk boundaries", async () => {
    const all = delta("Hel") + delta("lo ") + delta("world");
    const cut = all.indexOf("lo") + 3; // inside the second frame
    vi.stubGlobal("fetch", vi.fn(async () => streamOf([all.slice(0, cut), all.slice(cut)])));
    const got: string[] = [];
    await streamChat({}, new AbortController().signal, { onDelta: (t) => got.push(t) });
    expect(got).toEqual(["Hel", "lo ", "world"]);
  });

  it("flushes a final metrics line that has no trailing newline", async () => {
    const frame = `data: ${JSON.stringify({ rantai_metrics: { completionTokens: 9, tokS: 3, ttftMs: 1, totalMs: 2, tokens: 9, promptTokens: 0, finishReason: "stop" } })}`;
    vi.stubGlobal("fetch", vi.fn(async () => streamOf([delta("a"), frame])));
    const metrics: unknown[] = [];
    await streamChat({}, new AbortController().signal, { onDelta: () => {}, onMetrics: (m) => metrics.push(m) });
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({ completionTokens: 9 });
  });

  it("rejects with the message of a mid-stream error frame", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => streamOf([delta("a"), 'data: {"error":"engine died"}\n\n'])));
    await expect(streamChat({}, new AbortController().signal, { onDelta: () => {} })).rejects.toThrow("engine died");
  });

  it("rejects with the JSON error of a non-OK answer, or the status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "boom" }, { status: 502 })));
    await expect(streamChat({}, new AbortController().signal, { onDelta: () => {} })).rejects.toThrow("boom");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    await expect(streamChat({}, new AbortController().signal, { onDelta: () => {} })).rejects.toThrow("Request failed (500)");
  });

  it("lets an abort through unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        return streamOf([]);
      }),
    );
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(streamChat({}, ctrl.signal, { onDelta: () => {} })).rejects.toMatchObject({ name: "AbortError" });
  });
});
