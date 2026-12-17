import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

// Demo mode is read when the module loads, so set it before the route is imported.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_DEMO_MODE = "true";
});

import { POST } from "@/app/api/chat/route";

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

/** The reply text and the metrics frame (if any) of an SSE body. */
function parse(sse: string) {
  let text = "";
  let metrics: Record<string, number | boolean> | null = null;
  for (const line of sse.split("\n")) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    const obj = JSON.parse(line.slice(5));
    if (obj.rantai_metrics) metrics = obj.rantai_metrics;
    text += obj.choices?.[0]?.delta?.content ?? "";
  }
  return { text, metrics };
}

const messages = [{ role: "user", content: "What is LoRA?" }];

describe("POST /api/chat in demo mode", () => {
  it("compare: streams a per-model sample reply and a sample metrics frame", async () => {
    const res = await post({ messages, model: "ask", compare: true });
    expect(res.status).toBe(200);
    const { text, metrics } = parse(await res.text());
    expect(text).toContain("Sample reply from `ask`");
    expect(metrics).toMatchObject({ sample: true, ttftMs: 220 });
    expect(metrics!.completionTokens).toBeGreaterThan(0);
  }, 15_000);

  it("plain chat: a Markdown sample reply and no metrics frame", async () => {
    const res = await post({ messages });
    const { text, metrics } = parse(await res.text());
    expect(text).toContain("| Step");
    expect(metrics).toBeNull();
  }, 15_000);

  it("a document in the last user message is acknowledged in the reply", async () => {
    const document = { name: "sample.pdf", kind: "pdf", pages: 1, pagesRead: 1, totalChars: 20, text: "LoRA adapts a model." };
    const res = await post({ messages: [{ role: "user", content: [{ type: "document", document }, { type: "text", text: "Ringkas" }] }] });
    expect(res.status).toBe(200);
    const { text } = parse(await res.text());
    expect(text).toContain("You attached **sample.pdf**");
    expect(text).toContain("LoRA adapts a model.");
  }, 15_000);
});
