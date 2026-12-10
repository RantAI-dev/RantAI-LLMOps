// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  dockerStop: vi.fn(),
  dockerWait: vi.fn(),
}));

const capMock = vi.hoisted(() => ({
  getHostCapacity: vi.fn(),
}));

vi.mock("@/lib/docker-client", () => docker);
vi.mock("@/lib/engine-deployer", async (orig) => {
  const actual = await orig<typeof import("@/lib/engine-deployer")>();
  return { ...actual, getHostCapacity: capMock.getHostCapacity };
});

import { _resetInFlightForTest } from "@/lib/engine-deployer";
import { defaultPeregrineAlias, estimatePeregrineMemoryBytes, GIB, type HostCapacity } from "@/lib/engine-deployer-types";
import {
  FINETUNE_COPY_SCRIPT,
  FINETUNE_PROBE_SCRIPT,
  _resetPeregrineDeployForTest,
  evaluatePeregrineDeployGuardrails,
  getPeregrineDeployStatus,
  parsePeregrineCmd,
  parseFineTuneProbe,
  parsePeregrineDeployRequest,
  peregrineChatProblem,
  pickPeregrineImage,
  runHelperContainer,
  startPeregrineDeploy,
} from "@/lib/serve-peregrine-deployer";

function makeCapacity(overrides: {
  availableGiB?: number;
  diskFreeGiB?: number;
  peregrineRunning?: boolean;
  peregrineMemGiB?: number;
} = {}): HostCapacity {
  const avail = (overrides.availableGiB ?? 25) * GIB;
  const pgMem = (overrides.peregrineMemGiB ?? 2) * GIB;
  const diskFree = (overrides.diskFreeGiB ?? 120) * GIB;
  return {
    ts: "2026-12-04T00:00:00Z",
    memory: {
      totalBytes: 128 * GIB,
      availableBytes: avail,
      usedBytes: 128 * GIB - avail,
      reservedBufferBytes: 8 * GIB,
      allocatableBytes: Math.max(0, avail - 8 * GIB),
      enginesMemoryBytes: overrides.peregrineRunning ? pgMem : 0,
      otherHostMemoryBytes: 128 * GIB - avail - (overrides.peregrineRunning ? pgMem : 0),
    },
    cpu: { totalCores: 20, load1m: 0.5, load5m: 0.5, load15m: 0.5, allocatedEngineCores: 6, peregrineMaxCores: 8 },
    disk: { totalBytes: 900 * GIB, freeBytes: diskFree, minFreeBytes: 20 * GIB, ok: diskFree >= 20 * GIB },
    guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
    engines: [
      {
        id: "peregrine",
        containerName: "rantai-peregrine",
        exists: true,
        running: overrides.peregrineRunning ?? true,
        state: overrides.peregrineRunning === false ? "exited" : "running",
        image: "rantai-peregrine:v0.4.1",
        memoryBytes: overrides.peregrineRunning === false ? 0 : pgMem,
        memoryLimitBytes: 8 * GIB,
        cpuLimitCores: 6,
        estimatedStartBytes: 2 * GIB,
        startViolations: [],
      },
    ],
  };
}

describe("serve-peregrine-deployer pure helpers", () => {
  it("picks the PEREGRINE_IMAGE pin, else the running image, else the release", () => {
    expect(pickPeregrineImage("ghcr.io/rantai-dev/peregrine:0.5.0", "rantai-peregrine:v0.4.1")).toBe("ghcr.io/rantai-dev/peregrine:0.5.0");
    expect(pickPeregrineImage("  ", "rantai-peregrine:v0.4.1")).toBe("rantai-peregrine:v0.4.1");
    expect(pickPeregrineImage(undefined, undefined)).toBe("ghcr.io/rantai-dev/peregrine:0.4.2");
  });

  it("parses Peregrine container Cmd flags", () => {
    expect(
      parsePeregrineCmd(
        ["-m", "/home/nonroot/models/Qwen3-1.7B-Q4_K_M.gguf", "--alias", "qwen3-1.7b", "-t", "6", "-c", "8192", "--slots", "4"],
        "rantai-peregrine:v0.4.1"
      )
    ).toEqual({
      file: "Qwen3-1.7B-Q4_K_M.gguf",
      alias: "qwen3-1.7b",
      threads: 6,
      ctx: 8192,
      slots: 4,
      image: "rantai-peregrine:v0.4.1",
    });
  });

  it("derives clean aliases and rejects unsafe repo/file inputs", () => {
    expect(defaultPeregrineAlias("Qwen3-1.7B-Q4_K_M.gguf")).toBe("qwen3-1.7b");
    expect(defaultPeregrineAlias("sub/Qwen2.5-0.5B-Instruct-Q8_0.gguf")).toBe("qwen2.5-0.5b-instruct");

    expect(() => parsePeregrineDeployRequest({ hfRepo: "bad repo", hfFile: "x.gguf" })).toThrow(/hfRepo/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "../etc/passwd.gguf" })).toThrow(/hfFile/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "model.safetensors" })).toThrow(/hfFile/);
    expect(() => parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "m.gguf", alias: "bad alias!" })).toThrow(/alias/);

    const ok = parsePeregrineDeployRequest({
      hfRepo: "unsloth/Qwen3-1.7B-GGUF",
      hfFile: "Qwen3-1.7B-Q4_K_M.gguf",
      threads: 6,
      ctx: 8192,
      slots: 4,
      fileSizeBytes: 1.1 * GIB,
    });
    expect(ok.alias).toBe("qwen3-1.7b");
    expect(ok.localFileName).toBe("Qwen3-1.7B-Q4_K_M.gguf");
  });

  it("evaluates RAM (counting freed current Peregrine RAM), disk, and CPU guardrails", () => {
    // 10 GiB available + 2 GiB currently used by Peregrine = 12 GiB effective -> 4 GiB allocatable above 8 GiB buffer
    const cap = makeCapacity({ availableGiB: 10, peregrineRunning: true, peregrineMemGiB: 2, diskFreeGiB: 25 });
    const fits = evaluatePeregrineDeployGuardrails(cap, { threads: 6, ctx: 8192, slots: 4 }, 2 * GIB);
    expect(fits.violations).toEqual([]);
    expect(fits.estimatedRamBytes).toBe(estimatePeregrineMemoryBytes(2 * GIB, 8192, 4));

    // Violates all three: 12 threads (>8), 6 GiB file (~8.3 GiB RAM > 4 GiB allocatable), 25 - 6 = 19 GiB disk (<20)
    const blocked = evaluatePeregrineDeployGuardrails(cap, { threads: 12, ctx: 8192, slots: 4 }, 6 * GIB);
    expect(blocked.violations.map((v) => v.code)).toEqual(["cpu_cap_exceeded", "memory_low", "disk_low"]);
  });
});

describe("serving an exported fine-tune", () => {
  const TAG = "rantai-ask-ab12cd34";

  it("parses a fine-tune request: tag validated, alias and local file derived from it", () => {
    const r = parsePeregrineDeployRequest({ fineTuneTag: TAG, hfRepo: "ignored/repo" });
    expect(r).toMatchObject({ source: "finetune", fineTuneTag: TAG, localFileName: `${TAG}.gguf`, alias: TAG, hfRepo: "" });
    expect(parsePeregrineDeployRequest({ hfRepo: "a/b", hfFile: "x.gguf" }).source).toBe("hf");
    for (const bad of ["", "ask", "rantai-../x", "rantai-A", "rantai-a b", "rantai-a;rm", 42]) {
      expect(() => parsePeregrineDeployRequest({ fineTuneTag: bad })).toThrow(/fineTuneTag/);
    }
  });

  it("parses the probe's FILE line out of noisy container logs", () => {
    expect(parseFineTuneProbe(`x\nFILE ${TAG}.q4_k_m.gguf 1234\n`)).toEqual({ file: `${TAG}.q4_k_m.gguf`, sizeBytes: 1234 });
    expect(parseFineTuneProbe("NOT_EXPORTED")).toBeNull();
    expect(parseFineTuneProbe("FILE ../etc/passwd 1")).toBeNull();
    expect(parseFineTuneProbe(`FILE ${TAG}.q8_0.gguf 0`)).toBeNull();
  });

  describe("helper scripts (run with sh against a temp dir)", () => {
    let root: string;
    // The scripts use fixed container paths; point them at the temp dir and drop the chown (needs root).
    const local = (script: string) =>
      script.replaceAll("/tl/", `${root}/tl/`).replaceAll("/home/nonroot", `${root}/home`).replace(/^chown .*$/m, "");
    const sh = (script: string, env: Record<string, string>) => {
      try {
        return { code: 0, out: execFileSync("sh", ["-c", local(script)], { env: { ...process.env, ...env }, encoding: "utf8" }) };
      } catch (e) {
        const err = e as { status: number; stdout: string };
        return { code: err.status, out: err.stdout };
      }
    };
    const exportDir = () => join(root, "tl", "rantai_merged", TAG);

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), "pg-ft-"));
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it("probe: exit 3 when not exported, 4 for a VL export, else the preferred quant", () => {
      expect(sh(FINETUNE_PROBE_SCRIPT, { TAG })).toMatchObject({ code: 3 });
      mkdirSync(exportDir(), { recursive: true });
      expect(sh(FINETUNE_PROBE_SCRIPT, { TAG })).toMatchObject({ code: 3 });
      writeFileSync(join(exportDir(), `${TAG}.q8_0.gguf`), "88888888");
      writeFileSync(join(exportDir(), `${TAG}.q4_k_m.gguf`), "4444");
      const ok = sh(FINETUNE_PROBE_SCRIPT, { TAG });
      expect(ok.code).toBe(0);
      expect(parseFineTuneProbe(ok.out)).toEqual({ file: `${TAG}.q4_k_m.gguf`, sizeBytes: 4 });
      writeFileSync(join(exportDir(), ".is_vl"), "1");
      expect(sh(FINETUNE_PROBE_SCRIPT, { TAG })).toMatchObject({ code: 4 });
    });

    it("copy: puts the export in models/ and replaces a stale copy", () => {
      mkdirSync(exportDir(), { recursive: true });
      writeFileSync(join(exportDir(), `${TAG}.q4_k_m.gguf`), "v1");
      const env = { TAG, SRC_FILE: `${TAG}.q4_k_m.gguf`, LOCAL_FILE: `${TAG}.gguf` };
      expect(sh(FINETUNE_COPY_SCRIPT, env).code).toBe(0);
      const dst = join(root, "home", "models", `${TAG}.gguf`);
      expect(readFileSync(dst, "utf8")).toBe("v1");
      writeFileSync(join(exportDir(), `${TAG}.q4_k_m.gguf`), "v2-longer");
      expect(sh(FINETUNE_COPY_SCRIPT, env).code).toBe(0);
      expect(readFileSync(dst, "utf8")).toBe("v2-longer");
    });
  });
});

describe("runHelperContainer options", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    docker.dockerRemove.mockResolvedValue({ status: 200, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "x" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerWait.mockResolvedValue({ status: 200, text: "", json: { StatusCode: 0 } });
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "\u0001\u0000\r\nhello\r\n", json: null });
  });

  it("existing helpers keep tail 20 and no Tty", async () => {
    const out = await runHelperContainer("h", "true", ["A=1"], ["v:/x:ro"], 1000);
    expect(docker.dockerLogs).toHaveBeenCalledWith("h", 20);
    const cfg = docker.dockerCreate.mock.calls[0]![1] as { Tty?: boolean; HostConfig: { NetworkMode?: string } };
    expect(cfg.Tty).toBeUndefined();
    expect(cfg.HostConfig.NetworkMode).toBeUndefined();
    expect(out.logs).toBe("\nhello\n"); // control bytes (frame headers, CR) are stripped as before
    expect(docker.dockerRemove).toHaveBeenLastCalledWith("h");
  });

  it("a tty helper keeps its log verbatim apart from CRLF, and honours tail all and maxLogBytes", async () => {
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "\u0001abc\r\ndef\r\n", json: null });
    const out = await runHelperContainer("h", "true", [], [], 1000, { tty: true, networkNone: true, tail: "all", maxLogBytes: 8 });
    expect(docker.dockerLogs).toHaveBeenCalledWith("h", "all");
    const cfg = docker.dockerCreate.mock.calls[0]![1] as { Tty?: boolean; HostConfig: { NetworkMode?: string } };
    expect(cfg.Tty).toBe(true);
    expect(cfg.HostConfig.NetworkMode).toBe("none");
    expect(out.logs).toBe("\u0001abc\ndef");
  });
});

describe("startPeregrineDeploy workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetInFlightForTest();
    _resetPeregrineDeployForTest();
    docker.dockerAvailable.mockReturnValue(true);
    docker.dockerRemove.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerStop.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerRename.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerCreate.mockResolvedValue({ status: 201, text: "", json: { Id: "new-id" } });
    docker.dockerStart.mockResolvedValue({ status: 204, text: "", json: null });
    docker.dockerWait.mockResolvedValue({ status: 200, text: "", json: { StatusCode: 0 } });
    docker.dockerInspectImage.mockResolvedValue({ status: 200, text: "", json: {} });
    docker.dockerPull.mockResolvedValue({ status: 200, text: "", json: null });
    docker.dockerInspect.mockResolvedValue({
      status: 200,
      text: "",
      json: {
        Config: { Image: "rantai-peregrine:v0.4.1", Cmd: ["-m", "/home/nonroot/models/old.gguf", "--alias", "old"] },
        Mounts: [{ Type: "volume", Name: "rantai-llmops_peregrine_home", Destination: "/home/nonroot" }],
        NetworkSettings: { Networks: { "rantai-llmops_llmops": { Aliases: ["peregrine"] } } },
      },
    });
    capMock.getHostCapacity.mockResolvedValue(makeCapacity());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    _resetInFlightForTest();
    _resetPeregrineDeployForTest();
  });

  it("synchronously rejects with 409 when guardrails fail before starting fetch", async () => {
    capMock.getHostCapacity.mockResolvedValue(makeCapacity({ availableGiB: 9, peregrineRunning: false }));
    await expect(
      startPeregrineDeploy({
        hfRepo: "unsloth/Qwen3-4B-GGUF",
        hfFile: "Qwen3-4B-Q4_K_M.gguf",
        threads: 6,
        fileSizeBytes: 2.5 * GIB,
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(docker.dockerCreate).not.toHaveBeenCalled();
  });

  it("fetches GGUF, swaps rantai-peregrine, verifies /health, and marks ready", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok", { status: 200 })));

    const initial = await startPeregrineDeploy({
      hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
      hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
      alias: "qwen2.5-0.5b",
      threads: 4,
      ctx: 4096,
      slots: 2,
      fileSizeBytes: 0.4 * GIB,
    });
    expect(initial.phase).toBe("fetching");

    // Let background swap finish
    await new Promise((r) => setTimeout(r, 50));
    const finalStatus = await getPeregrineDeployStatus();
    expect(finalStatus.phase).toBe("ready");
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-peregrine", "rantai-peregrine-prev");
    expect(docker.dockerRemove).toHaveBeenCalledWith("rantai-peregrine-prev");
  });

  it("serves a fine-tune export: probes the TL volume, copies the file, and starts Peregrine on it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok", { status: 200 })));
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "\u0001\u0000FILE rantai-ask-ab12cd34.q4_k_m.gguf 1073741824\n", json: null });

    const initial = await startPeregrineDeploy({ fineTuneTag: "rantai-ask-ab12cd34", threads: 4 });
    expect(initial.target).toMatchObject({
      source: "finetune",
      fineTuneTag: "rantai-ask-ab12cd34",
      hfFile: "rantai-ask-ab12cd34.q4_k_m.gguf",
      alias: "rantai-ask-ab12cd34",
    });
    await new Promise((r) => setTimeout(r, 50));
    expect((await getPeregrineDeployStatus()).phase).toBe("ready");

    const helpers = docker.dockerCreate.mock.calls.filter(([, cfg]) => (cfg as { User?: string }).User === "0:0");
    expect(helpers).toHaveLength(2); // probe + copy, no HF fetch
    expect((helpers[0][1] as { HostConfig: { Binds: string[] } }).HostConfig.Binds).toEqual(["rantai-llmops_tl_data:/tl:ro"]);
    expect((helpers[1][1] as { Env: string[] }).Env).toContain("SRC_FILE=rantai-ask-ab12cd34.q4_k_m.gguf");
    const peregrine = docker.dockerCreate.mock.calls.find(([name]) => name === "rantai-peregrine");
    expect(JSON.stringify(peregrine?.[1])).toContain("/home/nonroot/models/rantai-ask-ab12cd34.gguf");
  });

  it("pulls a pinned image that is not on the box yet and runs Peregrine on it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok", { status: 200 })));
    vi.stubEnv("PEREGRINE_IMAGE", "ghcr.io/rantai-dev/peregrine:9.9.9");
    docker.dockerInspectImage.mockResolvedValue({ status: 404, text: "", json: null });
    try {
      await startPeregrineDeploy({ hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf", threads: 4, fileSizeBytes: 0.4 * GIB });
      await new Promise((r) => setTimeout(r, 50));
      expect((await getPeregrineDeployStatus()).phase).toBe("ready");
      expect(docker.dockerPull).toHaveBeenCalledWith("ghcr.io/rantai-dev/peregrine:9.9.9");
      const peregrine = docker.dockerCreate.mock.calls.find(([name]) => name === "rantai-peregrine");
      expect((peregrine?.[1] as { Image: string }).Image).toBe("ghcr.io/rantai-dev/peregrine:9.9.9");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("waits out a busy Peregrine (429) before judging the chat check", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => (++calls < 3 ? new Response("busy", { status: 429 }) : Response.json({ choices: [] })))
    );
    expect(await peregrineChatProblem("m", "http://peregrine:8201/v1/chat/completions", 1000, 1)).toBeNull();
    expect(calls).toBe(3);
  });

  it("rolls back when the new model loads but cannot answer a chat (an embedding model)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("/v1/chat/completions")
          ? Response.json({ error: { message: "bert is an embedding model and cannot generate text" } }, { status: 400 })
          : new Response("ok", { status: 200 })
      )
    );
    await startPeregrineDeploy({ hfRepo: "ChristianAzinn/bge-small-en-v1.5-gguf", hfFile: "bge-small-en-v1.5.Q4_K_M.gguf", threads: 2, fileSizeBytes: 0.03 * GIB });
    await new Promise((r) => setTimeout(r, 50));
    const s = await getPeregrineDeployStatus();
    expect(s.phase).toBe("error");
    expect(s.error).toMatch(/cannot answer a chat \(bert is an embedding model/);
    expect(docker.dockerRename).toHaveBeenLastCalledWith("rantai-peregrine-prev", "rantai-peregrine");
  });

  it("refuses a fine-tune with no export (404) before touching Peregrine", async () => {
    docker.dockerWait.mockResolvedValue({ status: 200, text: "", json: { StatusCode: 3 } });
    docker.dockerLogs.mockResolvedValue({ status: 200, text: "NOT_EXPORTED", json: null });
    await expect(startPeregrineDeploy({ fineTuneTag: "rantai-ask-ab12cd34" })).rejects.toMatchObject({
      status: 404,
      message: expect.stringMatching(/no GGUF export/),
    });
    expect(docker.dockerRename).not.toHaveBeenCalled();
  });

  it("automatically rolls back to rantai-peregrine-prev if the new container fails to start", async () => {
    docker.dockerStart
      .mockResolvedValueOnce({ status: 204, text: "", json: null }) // fetcher start
      .mockResolvedValueOnce({ status: 500, text: "boom", json: null }) // new peregrine fails
      .mockResolvedValueOnce({ status: 204, text: "", json: null }); // rollback prev start

    await startPeregrineDeploy({
      hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
      hfFile: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
      threads: 4,
      fileSizeBytes: 0.4 * GIB,
    });

    await new Promise((r) => setTimeout(r, 50));
    const finalStatus = await getPeregrineDeployStatus();
    expect(finalStatus.phase).toBe("error");
    expect(finalStatus.error).toMatch(/Failed to start/);
    expect(docker.dockerRename).toHaveBeenCalledWith("rantai-peregrine-prev", "rantai-peregrine");
  });
});
