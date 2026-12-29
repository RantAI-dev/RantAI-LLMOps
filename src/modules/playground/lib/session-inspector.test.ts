import { describe, expect, it } from "vitest";

import {
  filterSessions,
  sessionToJson,
  sessionToMarkdown,
  summarizeSession,
} from "@/modules/playground/lib/session-inspector";
import type { ChatSession } from "@/modules/playground/types";

const sample: ChatSession = {
  id: "sess-1",
  title: "Quantization check",
  model: "qwen2.5:3b",
  createdAt: "2026-12-28T10:00:00.000Z",
  updatedAt: "2026-12-28T10:05:00.000Z",
  messages: [
    { role: "user", content: "Explain Q4_K blocks" },
    {
      role: "assistant",
      content: "Q4_K packs 256 weights into 144 bytes.",
      metrics: {
        tokens: 80,
        promptTokens: 20,
        completionTokens: 60,
        tokS: 42.5,
        ttftMs: 180,
        totalMs: 1600,
        finishReason: "stop",
        engine: "ollama",
        model: "qwen2.5:3b",
      },
    },
  ],
};

describe("session inspector helpers", () => {
  it("summarizes metrics honestly and preserves null for unmeasured fields", () => {
    const sum = summarizeSession(sample);
    expect(sum.turnCount).toBe(2);
    expect(sum.totalTokens).toBe(80);
    expect(sum.avgTokS).toBe(42.5);
    expect(sum.p95TtftMs).toBe(180);
    expect(sum.engines).toEqual(["ollama"]);
    expect(sum.models).toEqual(["qwen2.5:3b"]);

    const empty = summarizeSession({ ...sample, id: "e", model: undefined, messages: [] });
    expect(empty.totalTokens).toBeNull();
    expect(empty.avgTokS).toBeNull();
    expect(empty.p95TtftMs).toBeNull();
  });

  it("filters sessions by title, model, engine, or turn content and exports JSON/Markdown", () => {
    expect(filterSessions([sample], "144 bytes")).toHaveLength(1);
    expect(filterSessions([sample], "ollama")).toHaveLength(1);
    expect(filterSessions([sample], "nonexistent")).toHaveLength(0);

    const md = sessionToMarkdown(sample);
    expect(md).toContain("Quantization check");
    expect(md).toContain("engine=ollama");
    const parsed = JSON.parse(sessionToJson(sample));
    expect(parsed.summary.totalTokens).toBe(80);
  });
});
