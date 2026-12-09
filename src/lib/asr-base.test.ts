// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { asrBaseProblem, asrParamProblems } from "@/lib/asr-base";

const cfg = (body: unknown, ok = true) => vi.fn(async () => (ok ? Response.json(body) : new Response("no", { status: 404 }))) as unknown as typeof fetch;

describe("asrBaseProblem", () => {
  it("accepts a Whisper config", async () => {
    expect(await asrBaseProblem("openai/whisper-small", { fetchImpl: cfg({ model_type: "whisper", architectures: ["WhisperForConditionalGeneration"] }) })).toBeNull();
  });

  it("refuses a config that is not Whisper and says what it is", async () => {
    const msg = await asrBaseProblem("meta-llama/Llama-3.2-1B", { fetchImpl: cfg({ model_type: "llama", architectures: ["LlamaForCausalLM"] }) });
    expect(msg).toMatch(/LlamaForCausalLM/);
    expect(msg).toMatch(/openai\/whisper-small/);
  });

  it("does not refuse what it cannot check: unreachable, gated, local path", async () => {
    expect(await asrBaseProblem("a/b", { fetchImpl: cfg({}, false) })).toBeNull();
    expect(await asrBaseProblem("a/b", { fetchImpl: vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch })).toBeNull();
    const never = vi.fn();
    expect(await asrBaseProblem("/models/whisper", { fetchImpl: never as unknown as typeof fetch })).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it("sends the Hugging Face token when given", async () => {
    const f = cfg({ model_type: "whisper" });
    await asrBaseProblem("a/b", { token: "t", fetchImpl: f });
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]).toMatchObject([expect.stringContaining("/a/b/resolve/main/config.json"), { headers: { Authorization: "Bearer t" } }]);
  });
});

describe("asrParamProblems", () => {
  it("accepts the defaults and an empty body", () => {
    expect(asrParamProblems({})).toEqual([]);
    expect(asrParamProblems({ epochs: 2, maxSteps: -1, batchSize: 8, learningRate: 0.0001, language: "id", loraR: 32 })).toEqual([]);
  });

  it("names each bad knob", () => {
    const p = asrParamProblems({ epochs: 0, batchSize: 1.5, learningRate: 1, language: "Indonesian", evalWerRows: 0, loraR: 999, maxSteps: 0 });
    expect(p).toHaveLength(7);
    expect(p.join(" ")).toMatch(/epochs/);
    expect(p.join(" ")).toMatch(/language/);
  });
});
