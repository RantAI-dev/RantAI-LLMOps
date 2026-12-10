// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docker = vi.hoisted(() => ({
  dockerAvailable: vi.fn(() => true),
  dockerCreate: vi.fn(),
  dockerInspect: vi.fn(),
  dockerInspectImage: vi.fn(),
  dockerLogs: vi.fn(),
  dockerPull: vi.fn(),
  dockerRemove: vi.fn(),
  dockerRename: vi.fn(),
  dockerStart: vi.fn(),
  dockerStats: vi.fn(),
  dockerStop: vi.fn(),
  dockerUpdate: vi.fn(),
  dockerWait: vi.fn(),
}));
vi.mock("@/lib/docker-client", () => docker);

import { DeployerError } from "@/lib/engine-deployer";
import {
  _resetTrainedScanForTest,
  buildTrainedScanScript,
  parseTrainedScan,
  scanTrainedModels,
  TRAINED_SCAN_SCRIPT,
} from "@/lib/serve-trained-models";

const JOB = "57e9b57e-6437-4b92-9e86-03225de4cf77";
const DIR = `/tl/orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/models/${JOB}_whisper_asr_model`;
const MARKER = JSON.stringify({
  kind: "asr",
  base: "openai/whisper-small",
  language: "id",
  task: "transcribe",
  merged: true,
  wer_before: 0.1724,
  wer_after: 0.1487,
  created_at: "2026-12-10T04:51:24.749563",
});
const CONFIG = JSON.stringify({ model_type: "whisper", dtype: "bfloat16", vocab_size: 51865 });
const GEN = JSON.stringify({
  max_length: 448,
  language: "id",
  task: "transcribe",
  forced_decoder_ids: null,
  eos_token_id: 50257,
  suppress_tokens: [1, 2, 7],
  begin_suppress_tokens: [220, 50257],
  lang_to_id: { "<|id|>": 50275 },
  alignment_heads: [[5, 3]],
});

function speechBlock(dir = DIR, marker = MARKER): string {
  return [
    `@@MODEL ${dir}`,
    `@@MARKER ${marker}`,
    `@@FILE config.json ${CONFIG}`,
    `@@FILE generation_config.json ${GEN}`,
    "@@SIZE 483525680 model.safetensors",
    "@@SIZE 2088 config.json",
    "@@END",
  ].join("\n");
}

describe("parseTrainedScan", () => {
  it("parses a speech marker with config and generation subset", () => {
    const { models, truncated, skipped } = parseTrainedScan(speechBlock(), "speech");
    expect(truncated).toBe(false);
    expect(skipped).toBe(0);
    expect(models).toHaveLength(1);
    const m = models[0]!;
    expect(m).toMatchObject({
      jobId: JOB,
      kind: "asr",
      base: "openai/whisper-small",
      language: "id",
      merged: true,
      werBefore: 0.1724,
      werAfter: 0.1487,
      dtype: "bfloat16",
      modelType: "whisper",
      weightsBytes: 483525680,
      files: ["model.safetensors", "config.json"],
    });
    expect(m.generation).toEqual({
      max_length: 448,
      language: "id",
      task: "transcribe",
      forced_decoder_ids: null,
      eos_token_id: 50257,
      begin_suppress_tokens: [220, 50257],
      suppress_tokens_count: 3,
    });
    expect(m.generation).not.toHaveProperty("lang_to_id");
    expect(m.generation).not.toHaveProperty("alignment_heads");
  });

  it("falls back to torch_dtype and leaves missing facts null", () => {
    const text = ["@@MODEL " + DIR, "@@MARKER " + JSON.stringify({ kind: "asr", base: "x/y" }), '@@FILE config.json {"torch_dtype":"float32"}', "@@END"].join("\n");
    const m = parseTrainedScan(text, "speech").models[0]!;
    expect(m.dtype).toBe("float32");
    expect(m.language).toBeNull();
    expect(m.werAfter).toBeNull();
    expect(m.weightsBytes).toBe(0);
  });

  it("reads the dtype from a new marker when the config has none", () => {
    const text = ["@@MODEL " + DIR, "@@MARKER " + JSON.stringify({ kind: "asr", base: "x/y", dtype: "bfloat16" }), "@@END"].join("\n");
    expect(parseTrainedScan(text, "speech").models[0]!.dtype).toBe("bfloat16");
  });

  it("maps /tl to /root/.transformerlab", () => {
    const { models } = parseTrainedScan(speechBlock(), "speech");
    expect(models[0]!.path).toBe(`/root/.transformerlab/orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/models/${JOB}_whisper_asr_model`);
  });

  it("drops a path outside jobs/*/models", () => {
    const bad = [
      "/tl/orgs/org-1/workspace/experiments/rantai-ft/jobs/1/models", // no model folder
      "/tl/orgs/org-1/workspace/experiments/rantai-ft/other/1/models/m",
      "/tl/orgs/org-1/workspace/experiments/rantai-ft/jobs/1/models/m/sub",
      "/etc/orgs/org-1/workspace/experiments/rantai-ft/jobs/1/models/m",
      "/tl/orgs/org-1/workspace/experiments/rantai-ft/jobs/../../x/models/m",
      "/tl/orgs/org 1/workspace/experiments/rantai-ft/jobs/1/models/m",
    ];
    const text = bad.map((d) => speechBlock(d)).join("\n");
    expect(parseTrainedScan(text, "speech").models).toEqual([]);
    expect(parseTrainedScan(bad.map((d) => ["@@MODEL " + d, "@@MARKER {}", "@@END"].join("\n")).join("\n"), "adapters").models).toEqual([]);
  });

  it("drops an invalid marker JSON and counts it", () => {
    const text = [speechBlock(DIR.replace(JOB, "11111111"), "{not json"), speechBlock()].join("\n");
    const out = parseTrainedScan(text, "speech");
    expect(out.skipped).toBe(1);
    expect(out.models.map((m) => m.jobId)).toEqual([JOB]);
  });

  it("drops a marker whose kind is not asr or tts", () => {
    const text = [
      speechBlock(DIR.replace(JOB, "2"), JSON.stringify({ kind: "llm", base: "a/b" })),
      speechBlock(DIR.replace(JOB, "3"), JSON.stringify({ base: "a/b" })),
      speechBlock(DIR.replace(JOB, "4"), JSON.stringify({ kind: "tts", base: "a/b" })),
    ].join("\n");
    const out = parseTrainedScan(text, "speech");
    expect(out.models.map((m) => [m.jobId, m.kind])).toEqual([["4", "tts"]]);
    expect(out.skipped).toBe(0);
  });

  it("drops a speech path that the speech engine would refuse (no experiments segment)", () => {
    const d = `/tl/orgs/org-1/workspace/jobs/${JOB}/models/m`;
    expect(parseTrainedScan(speechBlock(d), "speech").models).toEqual([]);
    // an adapter in that layout is fine
    const adapter = ["@@MODEL " + d, '@@MARKER {"base_model_name_or_path":"Qwen/Qwen3-4B"}', "@@END"].join("\n");
    expect(parseTrainedScan(adapter, "adapters").models).toEqual([{ jobId: JOB, path: `/root/.transformerlab/orgs/org-1/workspace/jobs/${JOB}/models/m`, base: "Qwen/Qwen3-4B" }]);
  });

  it("parses adapters with base_model_name_or_path", () => {
    const text = [
      `@@MODEL ${DIR}`,
      '@@MARKER {"peft_type":"LORA","base_model_name_or_path":"Qwen/Qwen3-4B-Instruct"}',
      "@@END",
      `@@MODEL ${DIR.replace(JOB, "abc")}`,
      "@@MARKER {}",
      "@@END",
    ].join("\n");
    const out = parseTrainedScan(text, "adapters");
    expect(out.models).toEqual([
      { jobId: JOB, path: `/root/.transformerlab/orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/models/${JOB}_whisper_asr_model`, base: "Qwen/Qwen3-4B-Instruct" },
      { jobId: "abc", path: `/root/.transformerlab/orgs/org-1/workspace/experiments/rantai-ft/jobs/abc/models/${JOB}_whisper_asr_model`, base: "" },
    ]);
  });

  it("reports truncated after 500 and drops a block that never ended", () => {
    const text = [speechBlock(), "@@TRUNCATED"].join("\n");
    expect(parseTrainedScan(text, "speech").truncated).toBe(true);
    const cut = speechBlock().split("\n").slice(0, 3).join("\n"); // output cut before @@END
    const out = parseTrainedScan(cut, "speech");
    expect(out.models).toEqual([]);
    expect(out.skipped).toBe(1);
  });

  it("ignores lines that are not scan tags, and a file's content cannot start a new block", () => {
    const sneaky = JSON.stringify({ kind: "asr", base: "a/b", note: "@@END\n@@MODEL /tl/x" });
    const text = ["noise", speechBlock(DIR, sneaky), "more noise"].join("\r\n");
    const out = parseTrainedScan(text, "speech");
    expect(out.models).toHaveLength(1);
  });

  it("parses Tty output with CRLF line endings", () => {
    expect(parseTrainedScan(speechBlock().replace(/\n/g, "\r\n") + "\r\n", "speech").models).toHaveLength(1);
  });
});

describe("the scan script", () => {
  let root = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "scan-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const put = (rel: string, content: string) => {
    const full = join(root, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  };
  const run = (kind: string) => execFileSync("/bin/sh", ["-c", buildTrainedScanScript(root)], { env: { KIND: kind, PATH: process.env.PATH ?? "" }, encoding: "utf8" });

  it("lists a speech model with its marker, config files and sizes, ignoring everything else", () => {
    const m = `orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/models/model_a`;
    put(`${m}/rantai_speech.json`, '{\n  "kind": "asr",\n  "base": "openai/whisper-small"\n}\n');
    put(`${m}/config.json`, CONFIG);
    put(`${m}/generation_config.json`, GEN);
    put(`${m}/model.safetensors`, "x".repeat(10));
    put(`${m}/weird name.bin`, "y");
    put(`orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/other/rantai_speech.json`, '{"kind":"asr"}'); // not under models/
    put(`orgs/org-1/workspace/experiments/rantai-ft/jobs/${JOB}/models/model_b/adapter_config.json`, "{}"); // other kind
    const out = run("speech").replace(root, "/tl");
    const parsed = parseTrainedScan(out, "speech");
    expect(parsed.models).toHaveLength(1);
    expect(parsed.models[0]).toMatchObject({ jobId: JOB, base: "openai/whisper-small", dtype: "bfloat16", weightsBytes: 10 });
    expect(parsed.models[0]!.files).not.toContain("weird name.bin");
    expect(parsed.models[0]!.files).toContain("config.json");
  });

  it("lists adapters and stops at 500", () => {
    for (let i = 0; i < 503; i++) put(`orgs/o/workspace/experiments/e/jobs/${String(i).padStart(4, "0")}/models/m/adapter_config.json`, '{"base_model_name_or_path":"a/b"}');
    const out = run("adapters").split(root).join("/tl");
    const parsed = parseTrainedScan(out, "adapters");
    expect(parsed.models).toHaveLength(500);
    expect(parsed.truncated).toBe(true);
    expect(parsed.models[0]!.base).toBe("a/b");
  });

  it("answers empty for a volume without models and refuses an unknown kind", () => {
    expect(parseTrainedScan(run("speech"), "speech").models).toEqual([]);
    expect(() => run("anything-else")).toThrow();
  });

  it("is a fixed script: no user input is interpolated", () => {
    expect(TRAINED_SCAN_SCRIPT).toContain('case "$KIND" in speech)');
    expect(TRAINED_SCAN_SCRIPT).not.toMatch(/\$\{?(JOB|PATH_IN|NAME)/);
  });
});

describe("scanTrainedModels", () => {
  const ok = (json: unknown = null) => ({ status: 200, text: "", json });
  const SCAN_OUT = speechBlock().replace(/\n/g, "\r\n") + "\r\n";

  beforeEach(() => {
    vi.clearAllMocks();
    _resetTrainedScanForTest();
    docker.dockerRemove.mockResolvedValue(ok());
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "x" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerWait.mockResolvedValue(ok({ StatusCode: 0 }));
    docker.dockerLogs.mockResolvedValue({ status: 200, text: SCAN_OUT, json: null });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("tty helper is created with Tty true and NetworkMode none", async () => {
    const out = await scanTrainedModels("speech");
    expect(out.kind).toBe("speech");
    expect(out.models).toHaveLength(1);
    expect(docker.dockerCreate).toHaveBeenCalledTimes(1);
    const [name, cfg] = docker.dockerCreate.mock.calls[0] as [string, { Tty?: boolean; Env: string[]; HostConfig: { NetworkMode?: string; Binds: string[] } }];
    expect(name).toBe("rantai-trained-scan-speech");
    expect(cfg.Tty).toBe(true);
    expect(cfg.HostConfig.NetworkMode).toBe("none");
    expect(cfg.HostConfig.Binds).toEqual(["rantai-llmops_tl_data:/tl:ro"]);
    expect(cfg.Env).toEqual(["KIND=speech"]);
    expect(docker.dockerLogs).toHaveBeenCalledWith("rantai-trained-scan-speech", "all");
  });

  it("uses the volume named by TRAINED_SCAN_TL_VOLUME", async () => {
    vi.stubEnv("TRAINED_SCAN_TL_VOLUME", "other_tl");
    await scanTrainedModels("adapters");
    const cfg = docker.dockerCreate.mock.calls[0]![1] as { HostConfig: { Binds: string[] } };
    expect(cfg.HostConfig.Binds).toEqual(["other_tl:/tl:ro"]);
  });

  it("concurrent calls share one scan", async () => {
    const [a, b, c] = await Promise.all([scanTrainedModels("speech"), scanTrainedModels("speech"), scanTrainedModels("speech")]);
    expect(docker.dockerCreate).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
    expect(c).toBe(a);
    // a different kind is its own scan
    await scanTrainedModels("adapters");
    expect(docker.dockerCreate).toHaveBeenCalledTimes(2);
  });

  it("cache expires after 30 s", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    await scanTrainedModels("speech");
    vi.setSystemTime(new Date("2026-12-10T10:00:29Z"));
    await scanTrainedModels("speech");
    expect(docker.dockerCreate).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-10T10:00:31Z"));
    await scanTrainedModels("speech");
    expect(docker.dockerCreate).toHaveBeenCalledTimes(2);
  });

  it("the scan container is removed when the scan fails", async () => {
    docker.dockerWait.mockRejectedValueOnce(new Error("docker socket timeout"));
    await expect(scanTrainedModels("speech")).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/Could not scan the Transformer Lab volume: docker socket timeout/) });
    expect(docker.dockerRemove).toHaveBeenLastCalledWith("rantai-trained-scan-speech");
    // a failure is not cached: the next call scans again
    await scanTrainedModels("speech");
    expect(docker.dockerCreate).toHaveBeenCalledTimes(2);
  });

  it("a non-zero exit is a 502 with the reason", async () => {
    docker.dockerWait.mockResolvedValueOnce(ok({ StatusCode: 2 }));
    docker.dockerLogs.mockResolvedValueOnce({ status: 200, text: "boom\r\n", json: null });
    const err = await scanTrainedModels("speech").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DeployerError);
    expect((err as DeployerError).status).toBe(502);
    expect((err as DeployerError).message).toMatch(/code 2 \(boom\)/);
  });
});
