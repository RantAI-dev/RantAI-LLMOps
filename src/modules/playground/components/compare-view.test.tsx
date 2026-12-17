import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompareCandidate } from "@/lib/compare-candidates";
import { CompareView } from "@/modules/playground/components/compare-view";

const cand = (engine: string, engineLabel: string, model: string): CompareCandidate => ({
  key: `${engine}::${model}`,
  engine,
  engineLabel,
  model,
  label: model,
});
const MODELS = [cand("vllm", "vLLM", "base"), cand("vllm", "vLLM", "ask"), cand("vllm", "vLLM", "learn"), cand("ollama", "Ollama", "qwen:3b")];

const enc = new TextEncoder();
const delta = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;
const metricsFrame = (m: object) => `data: ${JSON.stringify({ rantai_metrics: m })}\n\n`;

type Call = { body: Record<string, unknown>; signal: AbortSignal | null | undefined; close: (tail?: string) => void; push: (s: string) => void };
let calls: Call[];
let handler: ((c: Call) => Response | Promise<Response> | null) | null;

/** A stream that stays open until `close()` (or an abort, which errors it like a real fetch would). */
function openStream(c: Call, first = ""): Response {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      if (first) controller.enqueue(enc.encode(first));
    },
  });
  c.push = (s) => ctrl.enqueue(enc.encode(s));
  c.close = (tail = "") => {
    if (tail) ctrl.enqueue(enc.encode(tail));
    ctrl.close();
  };
  c.signal?.addEventListener("abort", () => {
    try {
      ctrl.error(new DOMException("Aborted", "AbortError"));
    } catch {
      /* already closed */
    }
  });
  return new Response(body);
}

function install(models: CompareCandidate[] = MODELS, sample = false) {
  calls = [];
  handler = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/playground/compare-models") return Response.json({ models, ...(sample ? { sample: true } : {}) });
      if (url === "/api/chat") {
        const call: Call = { body: JSON.parse(String(init?.body)), signal: init?.signal, close: () => {}, push: () => {} };
        calls.push(call);
        const custom = handler?.(call);
        return custom ?? openStream(call);
      }
      return Response.json({});
    }),
  );
}

beforeEach(() => install());
afterEach(() => vi.unstubAllGlobals());

async function ready() {
  render(<CompareView />);
  await screen.findByLabelText("Model 1");
}
async function typeAndRun(prompt = "What is LoRA?") {
  await userEvent.type(screen.getByPlaceholderText("Type a prompt to send to every selected model…"), prompt);
  await userEvent.click(screen.getByRole("button", { name: "Run comparison" }));
}
const columns = () => screen.getAllByTestId("compare-column");
const statOf = (col: HTMLElement, label: string) => within(col).getByText(label).nextElementSibling!.textContent;

describe("CompareView", () => {
  it("renders the title, two selects with different defaults and the Ollama note", async () => {
    await ready();
    expect(screen.getByRole("heading", { name: "Compare models" })).toBeInTheDocument();
    const a = screen.getByLabelText("Model 1") as HTMLSelectElement;
    const b = screen.getByLabelText("Model 2") as HTMLSelectElement;
    expect(a.value).toBe("vllm::base");
    expect(b.value).toBe("vllm::ask");
    expect(screen.getByText(/Compare never loads a model/)).toBeInTheDocument();
    expect(screen.queryByText(/Demo: replies and timings/)).toBeNull();
  });

  it("shows the sample banner when the list is a demo list", async () => {
    install(MODELS, true);
    await ready();
    expect(screen.getByText(/Demo: replies and timings below are samples/)).toBeInTheDocument();
  });

  it("sends one request per model at once, with the same settings and a different model", async () => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.type(screen.getByLabelText("System prompt"), "Answer briefly.");
    const temp = screen.getByLabelText("Temperature");
    await userEvent.clear(temp);
    await userEvent.type(temp, "0.2");
    await userEvent.type(screen.getByLabelText("Max output tokens"), "256");
    await typeAndRun();
    // Both requests are out before either one has answered.
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0].body.messages).toEqual([
      { role: "system", content: "Answer briefly." },
      { role: "user", content: "What is LoRA?" },
    ]);
    for (const c of calls) {
      expect(c.body).toMatchObject({ temperature: 0.2, max_tokens: 256, onlyLoaded: true, compare: true, engine: "vllm" });
      expect(c.body.messages).toEqual(calls[0].body.messages);
    }
    expect(new Set(calls.map((c) => c.body.model))).toEqual(new Set(["base", "ask"]));
    calls.forEach((c) => c.close());
    await waitFor(() => expect(columns().map((c) => c.getAttribute("data-status"))).toEqual(["done", "done"]));
  });

  it("keeps one failing model from affecting the other", async () => {
    handler = (c) =>
      c.body.model === "ask"
        ? Response.json({ error: "boom" }, { status: 502 })
        : new Response(delta("Hello ") + delta("there"));
    await ready();
    await typeAndRun();
    await waitFor(() => expect(columns()[0]).toHaveAttribute("data-status", "done"));
    expect(columns()[1]).toHaveAttribute("data-status", "error");
    expect(within(columns()[1]).getByText("boom")).toBeInTheDocument();
    expect(within(columns()[0]).getByText("Hello there")).toBeInTheDocument();
  });

  it("Stop aborts every request and keeps the Run button coming back", async () => {
    await ready();
    await typeAndRun();
    await waitFor(() => expect(calls).toHaveLength(2));
    calls[0].push(delta("partial"));
    await waitFor(() => expect(columns()[0]).toHaveAttribute("data-status", "streaming"));
    await userEvent.click(screen.getByRole("button", { name: "Stop all" }));
    expect(calls.every((c) => c.signal?.aborted)).toBe(true);
    await waitFor(() => expect(columns().map((c) => c.getAttribute("data-status"))).toEqual(["stopped", "stopped"]));
    expect(within(columns()[0]).getByText("partial")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run comparison" })).toBeInTheDocument();
    // Stopped before the end: no total time is claimed.
    expect(statOf(columns()[0], "Total time")).toBe("—");
  });

  it("shows — for tokens and tokens/s without a metrics frame, and the numbers with one", async () => {
    handler = (c) =>
      c.body.model === "base"
        ? new Response(delta("hi"))
        : new Response(
            delta("hi") +
              metricsFrame({ tokens: 50, promptTokens: 8, completionTokens: 42, tokS: 38.4, ttftMs: 120, totalMs: 1300, finishReason: "stop" }),
          );
    await ready();
    await typeAndRun();
    await waitFor(() => expect(columns().map((c) => c.getAttribute("data-status"))).toEqual(["done", "done"]));
    expect(statOf(columns()[0], "Output tokens")).toBe("—");
    expect(statOf(columns()[0], "Tokens/s")).toBe("—");
    expect(statOf(columns()[1], "Output tokens")).toBe("42");
    expect(statOf(columns()[1], "Tokens/s")).toBe("38.4");
    expect(statOf(columns()[1], "First token")).toBe("120 ms");
    expect(statOf(columns()[1], "Total time")).toBe("1.3 s");
  });

  it("runs one model at a time when asked", async () => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    await userEvent.click(screen.getByLabelText("Run one model at a time"));
    await typeAndRun();
    await waitFor(() => expect(calls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toHaveLength(1); // the second waits for the first stream to close
    calls[0].close(delta("one"));
    await waitFor(() => expect(calls).toHaveLength(2));
    calls[1].close(delta("two"));
    await waitFor(() => expect(columns().map((c) => c.getAttribute("data-status"))).toEqual(["done", "done"]));
  });

  it("says so when nothing, or only one model, is serving", async () => {
    install([]);
    const { unmount } = render(<CompareView />);
    expect(await screen.findByText("Nothing is serving right now. Start or load a model on Deploy, then come back.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Deploy" })).toHaveAttribute("href", "/deploy?tab=engines");
    unmount();
    install([MODELS[0]]);
    render(<CompareView />);
    expect(await screen.findByText("Compare needs two models that are serving. Only base is serving now.")).toBeInTheDocument();
  });

  it("disables, in the other slot, a model that is already chosen", async () => {
    await ready();
    const m1 = screen.getByLabelText("Model 1");
    const m2 = screen.getByLabelText("Model 2");
    expect((within(m2).getByRole("option", { name: "base" }) as HTMLOptionElement).disabled).toBe(true);
    await userEvent.selectOptions(m1, "vllm::learn");
    expect((within(m2).getByRole("option", { name: "learn" }) as HTMLOptionElement).disabled).toBe(true);
    expect((within(m2).getByRole("option", { name: "base" }) as HTMLOptionElement).disabled).toBe(false);
    expect((m2 as HTMLSelectElement).value).toBe("vllm::ask");
  });

  it("adds and removes a third model", async () => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Add a model" }));
    expect((screen.getByLabelText("Model 3") as HTMLSelectElement).value).toBe("vllm::learn");
    expect(screen.queryByRole("button", { name: "Add a model" })).toBeNull();
    expect(columns()).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Remove model 3" }));
    expect(screen.queryByLabelText("Model 3")).toBeNull();
    expect(columns()).toHaveLength(2);
  });
});
