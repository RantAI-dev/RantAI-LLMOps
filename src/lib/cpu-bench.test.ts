// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  benchGroupKey,
  benchModelFile,
  buildAccuracyLink,
  BenchParseError,
  datasetFingerprint,
  anonFromStats,
  memoryFromStats,
  ramNeededBytes,
  parseBenchOutput,
  quantOfFile,
} from "@/lib/cpu-bench";

const BENCH_JSON = JSON.stringify(
  {
    model: "/home/nonroot/models/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
    simd_tier: "neon-dotprod",
    config: { threads: 4, decode_threads: 4, spin_us: 50, tuning_source: "default", calibration_ms: null },
    prefill_tok_s: 812.4,
    decode_tok_s: 41.25,
    mtp: false,
    bytes_per_token: 398000000,
    prompt_tokens: 512,
    tokens: 128,
    prefill_s: 0.6302,
    decode_s: 3.103,
    profile: "no tuning profile {braces} in a string",
    options: { SPIN_US: "50", WEIRD: 'a "quoted" } value' },
  },
  null,
  2
);

describe("parseBenchOutput", () => {
  it("reads the pretty-printed JSON that peregrine bench --json prints", () => {
    const r = parseBenchOutput(BENCH_JSON);
    expect(r).toMatchObject({
      prefillTokS: 812.4,
      decodeTokS: 41.25,
      simdTier: "neon-dotprod",
      threads: 4,
      promptTokens: 512,
      tokens: 128,
      model: "/home/nonroot/models/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
    });
    expect(r.ttftMsApprox).toBe(630.2);
  });

  it("ignores log lines before and after the JSON, ANSI colour and CRLF from a TTY", () => {
    const log = `peregrine: using tuning profile /x/y.toml (decode_threads=4, spin_us=50)\r\n{ not json at all\r\n\u001b[2mnoise\u001b[0m\r\n${BENCH_JSON.replace(/\n/g, "\r\n")}\r\nperegrine: done {x}\r\n`;
    expect(parseBenchOutput(log).decodeTokS).toBe(41.25);
  });

  it("takes the last result object when there are several", () => {
    const first = BENCH_JSON.replace("41.25", "10.5");
    expect(parseBenchOutput(`${first}\n${BENCH_JSON}`).decodeTokS).toBe(41.25);
  });

  it("rejects output with no result, broken JSON, missing or non-positive speeds", () => {
    expect(() => parseBenchOutput("")).toThrow(BenchParseError);
    expect(() => parseBenchOutput("error: cannot open session")).toThrow(BenchParseError);
    expect(() => parseBenchOutput('{"prefill_tok_s": 1.0, "decode_tok_s":')).toThrow(BenchParseError);
    expect(() => parseBenchOutput('{"decode_tok_s": 5}')).toThrow(BenchParseError);
    expect(() => parseBenchOutput('{"prefill_tok_s": 0, "decode_tok_s": 5}')).toThrow(/zero or negative/);
    expect(() => parseBenchOutput('{"prefill_tok_s": "9", "decode_tok_s": 5}')).toThrow(BenchParseError);
  });

  it("copes with a result that has none of the optional fields", () => {
    const r = parseBenchOutput('{"prefill_tok_s": 100, "decode_tok_s": 10}');
    expect(r).toMatchObject({ simdTier: null, threads: null, ttftMsApprox: null, model: null });
  });
});

describe("memoryFromStats", () => {
  it("subtracts the inactive file cache (cgroup v2) and falls back to the v1 name", () => {
    expect(memoryFromStats({ memory_stats: { usage: 1000, stats: { inactive_file: 300 } } })).toBe(700);
    expect(memoryFromStats({ memory_stats: { usage: 1000, stats: { total_inactive_file: 100 } } })).toBe(900);
    expect(memoryFromStats({ memory_stats: { usage: 1000 } })).toBe(1000);
  });
  it("is null when there is no usage in the sample", () => {
    expect(memoryFromStats(null)).toBeNull();
    expect(memoryFromStats({ memory_stats: {} })).toBeNull();
    expect(memoryFromStats({ memory_stats: { usage: 0 } })).toBeNull();
  });
});

describe("anonFromStats", () => {
  it("reads the anonymous memory (cgroup v2 anon, v1 total_rss/rss) and ignores the page cache", () => {
    expect(anonFromStats({ memory_stats: { usage: 1_300, stats: { anon: 150, file: 1_150, inactive_file: 0 } } })).toBe(150);
    expect(anonFromStats({ memory_stats: { stats: { total_rss: 200 } } })).toBe(200);
    expect(anonFromStats({ memory_stats: { stats: { rss: 90 } } })).toBe(90);
  });
  it("is the same cold and warm: only the file cache differs between the two", () => {
    const cold = { memory_stats: { usage: 1_300, stats: { anon: 150, file: 1_150, active_file: 1_150, inactive_file: 0 } } };
    const warm = { memory_stats: { usage: 158, stats: { anon: 150, file: 0, active_file: 0, inactive_file: 0 } } };
    expect(memoryFromStats(cold)).not.toBe(memoryFromStats(warm)); // the old number: unreliable
    expect(anonFromStats(cold)).toBe(anonFromStats(warm));
  });
  it("is null when the sample has no anonymous figure", () => {
    expect(anonFromStats(null)).toBeNull();
    expect(anonFromStats({ memory_stats: { usage: 5, stats: {} } })).toBeNull();
    expect(anonFromStats({ memory_stats: { stats: { anon: 0 } } })).toBeNull();
  });
});

describe("ramNeededBytes", () => {
  it("is the weights file plus the working memory, and null when either is unknown", () => {
    expect(ramNeededBytes(1_100, 150)).toBe(1_250);
    expect(ramNeededBytes(null, 150)).toBeNull();
    expect(ramNeededBytes(1_100, null)).toBeNull();
    expect(ramNeededBytes(0, 150)).toBeNull();
    expect(ramNeededBytes(1_100, 0)).toBeNull();
  });
});

describe("file and group helpers", () => {
  it("derives the quant from a GGUF name, and not from a name without one", () => {
    expect(quantOfFile("Qwen2.5-0.5B-Instruct-Q4_K_M.gguf")).toBe("Q4_K_M");
    expect(quantOfFile("rantai-ask-ab12cd34.q8_0.gguf")).toBe("Q8_0");
    expect(quantOfFile("rantai-ask-ab12cd34.f16.gguf")).toBe("F16");
    expect(quantOfFile("model.gguf")).toBeNull();
    expect(quantOfFile("notes.txt")).toBeNull();
  });
  it("takes the file name out of the model path bench printed", () => {
    expect(benchModelFile("/home/nonroot/models/x.gguf")).toBe("x.gguf");
    expect(benchModelFile("C:\\models\\y.gguf")).toBe("y.gguf");
    expect(benchModelFile(null)).toBeNull();
  });
  it("groups by repo, then fine-tune tag, then label", () => {
    const m = { label: "L", source: "hf" as const, file: "f.gguf", quant: null, fileBytes: null };
    expect(benchGroupKey({ model: { ...m, hfRepo: "o/r" } })).toBe("o/r");
    expect(benchGroupKey({ model: { ...m, fineTuneTag: "rantai-x-1" } })).toBe("rantai-x-1");
    expect(benchGroupKey({ model: m })).toBe("L");
  });
});

describe("buildAccuracyLink", () => {
  const cases = (qs: string[]) => qs.map((instruction) => ({ instruction, expected: "a", actual: "a", predicted: "a", correct: true }));
  const run = (id: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      status: "done",
      engine: "peregrine",
      report: { accuracy: 0.8, refusalAccuracy: 0.7 },
      cases: cases(["q1", "q2", "q3"]),
      ...over,
    }) as never;

  it("links two finished runs on the same questions and reports both scores", () => {
    const r = buildAccuracyLink("classification", run("cpu"), run("gpu", { engine: "vllm", report: { accuracy: 0.9 } }));
    expect(r).toMatchObject({ ok: true, accuracy: { kind: "classification", cpuScore: 0.8, refScore: 0.9, metric: "Accuracy", cpuRunId: "cpu", refRunId: "gpu" } });
    if (r.ok) expect(r.accuracy.dataset).toMatch(/^3 rows · [0-9a-f]{8}$/);
  });

  it("scores grounding by refused-correctly", () => {
    const r = buildAccuracyLink("grounding", run("cpu"), run("gpu", { engine: "vllm", report: { refusalAccuracy: 0.95 } }));
    expect(r).toMatchObject({ ok: true, accuracy: { cpuScore: 0.7, refScore: 0.95, metric: "Refused correctly" } });
  });

  it("refuses a different dataset (422), the same run twice (400), an unfinished run (409), and a CPU run not on Peregrine (422)", () => {
    expect(buildAccuracyLink("classification", run("a"), run("b", { cases: cases(["q1", "q2", "other"]) }))).toMatchObject({ ok: false, status: 422 });
    expect(buildAccuracyLink("classification", run("a"), run("b", { cases: cases(["q1", "q2"]) }))).toMatchObject({ ok: false, status: 422 });
    expect(buildAccuracyLink("classification", run("a"), run("a"))).toMatchObject({ ok: false, status: 400 });
    expect(buildAccuracyLink("classification", run("a"), run("b", { status: "running" }))).toMatchObject({ ok: false, status: 409 });
    expect(buildAccuracyLink("classification", run("a"), run("b", { report: undefined }))).toMatchObject({ ok: false, status: 409 });
    expect(buildAccuracyLink("classification", run("a", { engine: "ollama" }), run("b"))).toMatchObject({ ok: false, status: 422 });
    expect(buildAccuracyLink("classification", run("a", { engine: undefined }), run("b"))).toMatchObject({ ok: false, status: 422 });
  });

  it("does not care about the order of the questions", () => {
    expect(datasetFingerprint(["b", "a", "c"])).toBe(datasetFingerprint(["c", "b", "a"]));
    expect(datasetFingerprint(["a"])).not.toBe(datasetFingerprint(["b"]));
  });
});
