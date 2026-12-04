// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import("@/lib/eval-engine");
}

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("text eval engine target", () => {
  it("refuses an unknown engine and an engine that is not configured", async () => {
    const { resolveEvalTarget } = await load({ PEREGRINE_BASE_URL: "" });
    expect(await resolveEvalTarget("nope", "m")).toMatchObject({ status: 400 });
    expect(await resolveEvalTarget("peregrine", "m")).toMatchObject({ status: 404, error: expect.stringMatching(/PEREGRINE_BASE_URL/) });
  });

  it("defaults to Ollama, passing the model name through", async () => {
    const { resolveEvalTarget } = await load({});
    const t = await resolveEvalTarget(undefined, "qwen2.5:0.5b");
    expect(t).toMatchObject({ engine: { id: "ollama" }, wireModel: "qwen2.5:0.5b" });
  });

  it("asks Peregrine only for the model it serves, with its chat extras, and strips a think block", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/models")) return json({ data: [{ id: "rantai-ask-ab12cd34" }] });
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: "rantai-ask-ab12cd34",
        temperature: 0,
        max_tokens: 24,
        chat_template_kwargs: { enable_thinking: false },
      });
      return json({ choices: [{ message: { content: "<think>hm</think>  POSITIVE " } }] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { askEngine, resolveEvalTarget } = await load({ PEREGRINE_BASE_URL: "http://peregrine:8201/v1" });

    expect(await resolveEvalTarget("peregrine", "gpt-4")).toMatchObject({ status: 404, error: expect.stringMatching(/does not serve/) });
    const t = await resolveEvalTarget("peregrine", "rantai-ask-ab12cd34");
    if ("error" in t) throw new Error(t.error);
    expect(await askEngine(t, "Label it.", "great!", 24)).toBe("POSITIVE");
    expect(fetchMock).toHaveBeenLastCalledWith("http://peregrine:8201/v1/chat/completions", expect.anything());
  });
});
