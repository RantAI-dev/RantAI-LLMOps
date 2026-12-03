/**
 * Peregrine model deploy / switch logic (runs inside `rantai-deployer`).
 *
 * Flow:
 *   1. Synchronous validation (`parsePeregrineDeployRequest`) + host capacity &
 *      hard guardrail check (`evaluatePeregrineDeployGuardrails`: RAM >= 8 GiB
 *      buffer accounting for currently-used Peregrine RAM that will be freed,
 *      disk >= 20 GiB after download, threads <= maxPeregrineCpus).
 *   2. Acquires the shared single-op mutex (`acquireEngineOp`) and returns 202
 *      immediately so large GGUF downloads never hit HTTP timeouts.
 *   3. Background task:
 *      - Downloads the `.gguf` file into the shared `peregrine_home` volume via
 *        a short-lived `curlimages/curl:8.11.1` container (skips if already
 *        cached; sets uid 65532 ownership for Peregrine's distroless image).
 *      - Stops the previous `rantai-peregrine`, renames it to
 *        `rantai-peregrine-prev`, creates & starts the new container with
 *        explicit `NanoCpus` + `Memory` limits, and waits for `/health`.
 *      - Automatically rolls back to `rantai-peregrine-prev` if startup fails.
 */
import {
  dockerAvailable,
  dockerCreate,
  dockerInspect,
  dockerLogs,
  dockerPull,
  dockerRemove,
  dockerRename,
  dockerStart,
  dockerStop,
  dockerWait,
} from "@/lib/docker-client";
import {
  acquireEngineOp,
  DeployerError,
  getHostCapacity,
  managedContainerName,
  releaseEngineOp,
} from "@/lib/engine-deployer";
import {
  defaultPeregrineAlias,
  estimatePeregrineMemoryBytes,
  formatGiB,
  GIB,
  type GuardrailViolation,
  type HostCapacity,
  type PeregrineDeployStatus,
  type PeregrineRuntimeConfig,
} from "@/lib/engine-deployer-types";

const HF_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HF_FILE_RE = /^[A-Za-z0-9_./-]+\.gguf$/i;
const LOCAL_FILE_RE = /^[A-Za-z0-9_.-]+\.gguf$/i;
const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

const FETCH_IMAGE = process.env.PEREGRINE_FETCH_IMAGE ?? "curlimages/curl:8.11.1";
const FETCH_CONTAINER = "rantai-peregrine-fetch-ui";
const DEFAULT_PEREGRINE_IMAGE = process.env.PEREGRINE_IMAGE ?? "rantai-peregrine:v0.4.1";
const DEFAULT_NETWORK = process.env.PEREGRINE_NETWORK ?? "rantai-llmops_llmops";
const DEFAULT_VOLUME = process.env.PEREGRINE_HOME_VOLUME ?? "rantai-llmops_peregrine_home";
const PEREGRINE_HEALTH_URL = process.env.PEREGRINE_HEALTH_URL ?? "http://peregrine:8201/health";

export type ParsedPeregrineDeployRequest = {
  hfRepo: string;
  hfFile: string;
  localFileName: string;
  alias: string;
  threads: number;
  ctx: number;
  slots: number;
  fileSizeBytes: number | null;
  hfToken: string | null;
};

/** Parse current Peregrine flags from a running/stopped container's Cmd array. */
export function parsePeregrineCmd(cmd: string[] | null | undefined, image: string | null = null): PeregrineRuntimeConfig {
  const args = Array.isArray(cmd) ? cmd : [];
  const valOf = (flags: string[]): string | null => {
    for (let i = 0; i < args.length; i++) {
      if (flags.includes(args[i]) && typeof args[i + 1] === "string") return args[i + 1];
    }
    return null;
  };
  const modelPath = valOf(["-m", "--model"]);
  const file = modelPath ? modelPath.split("/").pop() ?? modelPath : null;
  const alias = valOf(["--alias"]);
  const threadsRaw = valOf(["-t", "--threads"]);
  const ctxRaw = valOf(["-c", "--ctx", "--ctx-size"]);
  const slotsRaw = valOf(["--slots"]);
  const toNum = (v: string | null) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    file,
    alias,
    threads: toNum(threadsRaw),
    ctx: toNum(ctxRaw),
    slots: toNum(slotsRaw),
    image,
  };
}

/** Validate and normalize a Peregrine model deploy request body. */
export function parsePeregrineDeployRequest(raw: unknown): ParsedPeregrineDeployRequest {
  if (!raw || typeof raw !== "object") {
    throw new DeployerError("Request body must be a JSON object", 400);
  }
  const b = raw as Record<string, unknown>;
  const hfRepo = typeof b.hfRepo === "string" ? b.hfRepo.trim() : "";
  const hfFile = typeof b.hfFile === "string" ? b.hfFile.trim() : "";

  if (!HF_REPO_RE.test(hfRepo)) {
    throw new DeployerError("hfRepo must be a valid Hugging Face repo id (owner/name)", 400);
  }
  if (!HF_FILE_RE.test(hfFile) || hfFile.includes("..") || hfFile.startsWith("/")) {
    throw new DeployerError("hfFile must be a safe relative .gguf file path", 400);
  }
  const localFileName = hfFile.split("/").pop() ?? "";
  if (!LOCAL_FILE_RE.test(localFileName)) {
    throw new DeployerError("hfFile basename must contain only letters, digits, dots, underscores, or hyphens", 400);
  }

  const rawAlias = typeof b.alias === "string" && b.alias.trim() ? b.alias.trim() : defaultPeregrineAlias(hfFile);
  if (!ALIAS_RE.test(rawAlias)) {
    throw new DeployerError("alias must be 1–64 chars (letters, digits, '.', '_', ':', '-')", 400);
  }

  const threads = b.threads === undefined ? 6 : Number(b.threads);
  if (!Number.isInteger(threads) || threads < 1 || threads > 64) {
    throw new DeployerError("threads must be an integer between 1 and 64", 400);
  }

  const ctx = b.ctx === undefined ? 8192 : Number(b.ctx);
  if (!Number.isInteger(ctx) || ctx < 512 || ctx > 65536) {
    throw new DeployerError("ctx must be an integer between 512 and 65536", 400);
  }

  const slots = b.slots === undefined ? 4 : Number(b.slots);
  if (!Number.isInteger(slots) || slots < 1 || slots > 16) {
    throw new DeployerError("slots must be an integer between 1 and 16", 400);
  }

  const rawSize = b.fileSizeBytes === undefined || b.fileSizeBytes === null ? null : Number(b.fileSizeBytes);
  if (rawSize !== null && (!Number.isFinite(rawSize) || rawSize <= 0)) {
    throw new DeployerError("fileSizeBytes must be a positive number when provided", 400);
  }

  const hfToken = typeof b.hfToken === "string" && b.hfToken.trim() ? b.hfToken.trim() : null;

  return {
    hfRepo,
    hfFile,
    localFileName,
    alias: rawAlias,
    threads,
    ctx,
    slots,
    fileSizeBytes: rawSize,
    hfToken,
  };
}

/** Resolve exact GGUF byte size from Hugging Face via HEAD request if caller did not supply it. */
async function resolveHfFileSize(req: ParsedPeregrineDeployRequest): Promise<number> {
  if (req.fileSizeBytes && req.fileSizeBytes > 0) return req.fileSizeBytes;
  const url = `https://huggingface.co/${req.hfRepo}/resolve/main/${req.hfFile}`;
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: req.hfToken ? { Authorization: `Bearer ${req.hfToken}` } : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const len = Number(res.headers.get("content-length"));
    if (res.ok && Number.isFinite(len) && len > 0) return len;
  } catch {
    /* fall back to conservative estimate */
  }
  return Math.round(2 * GIB);
}

/** Hard guardrail check before deploying/switching a Peregrine GGUF model. */
export function evaluatePeregrineDeployGuardrails(
  capacity: HostCapacity,
  req: Pick<ParsedPeregrineDeployRequest, "threads" | "ctx" | "slots">,
  fileSizeBytes: number
): { estimatedRamBytes: number; violations: GuardrailViolation[] } {
  const violations: GuardrailViolation[] = [];
  const estimatedRamBytes = estimatePeregrineMemoryBytes(fileSizeBytes, req.ctx, req.slots);

  if (req.threads > capacity.guardrails.maxPeregrineCpus) {
    violations.push({
      code: "cpu_cap_exceeded",
      message: `Requested ${req.threads} CPU threads exceeds the ${capacity.guardrails.maxPeregrineCpus}-core Peregrine guardrail.`,
    });
  }

  // If Peregrine is already running, its current memory will be freed before the new model starts.
  const currentPg = capacity.engines.find((e) => e.id === "peregrine");
  const freedBytes = currentPg?.running ? currentPg.memoryBytes : 0;
  const effectiveAvailable = capacity.memory.availableBytes + freedBytes;
  const effectiveAllocatable = Math.max(0, effectiveAvailable - capacity.memory.reservedBufferBytes);

  if (effectiveAvailable - estimatedRamBytes < capacity.memory.reservedBufferBytes) {
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: this GGUF needs ~${formatGiB(estimatedRamBytes)}, but only ${formatGiB(effectiveAllocatable)} is allocatable above the mandatory ${capacity.guardrails.minFreeMemoryGiB} GiB buffer. Stop another engine or pick a smaller quant.`,
    });
  }

  if (capacity.disk.freeBytes > 0 && capacity.disk.freeBytes - fileSizeBytes < capacity.disk.minFreeBytes) {
    violations.push({
      code: "disk_low",
      message: `Insufficient host disk space: downloading ${formatGiB(fileSizeBytes)} leaves ${formatGiB(Math.max(0, capacity.disk.freeBytes - fileSizeBytes))}, below the ${capacity.guardrails.minFreeDiskGiB} GiB minimum guardrail.`,
    });
  }

  return { estimatedRamBytes, violations };
}

type InternalState = Omit<PeregrineDeployStatus, "current">;

let state: InternalState = {
  phase: "idle",
  message: null,
  error: null,
  startedAt: null,
  finishedAt: null,
  target: null,
};

export function _resetPeregrineDeployForTest() {
  state = {
    phase: "idle",
    message: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    target: null,
  };
}

/** Read current live Peregrine container cmd/image + latest deploy status. */
export async function getPeregrineDeployStatus(): Promise<PeregrineDeployStatus> {
  let current: PeregrineRuntimeConfig = {
    file: null,
    alias: null,
    threads: null,
    ctx: null,
    slots: null,
    image: null,
  };
  if (dockerAvailable()) {
    try {
      const res = await dockerInspect(managedContainerName("peregrine"));
      if (res.status >= 200 && res.status < 300 && res.json && typeof res.json === "object") {
        const cfg = (res.json as { Config?: { Cmd?: string[]; Image?: string } }).Config;
        current = parsePeregrineCmd(cfg?.Cmd, cfg?.Image ?? null);
      }
    } catch {
      /* best effort */
    }
  }
  return { ...state, current };
}

/** Shell script run inside curlimages/curl to fetch the GGUF cleanly (no shell interpolation of user input). */
export const FETCH_GGUF_SCRIPT = [
  "set -eu",
  'f="/home/nonroot/models/${LOCAL_FILE}"',
  'if [ ! -s "$f" ]; then',
  "  set --",
  '  if [ -n "${HF_TOKEN:-}" ]; then set -- -H "Authorization: Bearer ${HF_TOKEN}"; fi',
  '  curl -fL --retry 3 --create-dirs "$@" -o "${f}.part" "https://huggingface.co/${HF_REPO}/resolve/main/${HF_FILE}"',
  '  mv "${f}.part" "$f"',
  "fi",
  "chown -R 65532:65532 /home/nonroot",
].join("\n");

async function fetchGgufIntoVolume(req: ParsedPeregrineDeployRequest, volumeName: string): Promise<void> {
  await dockerRemove(FETCH_CONTAINER).catch(() => {});

  const env = [
    `HF_REPO=${req.hfRepo}`,
    `HF_FILE=${req.hfFile}`,
    `LOCAL_FILE=${req.localFileName}`,
    ...(req.hfToken ? [`HF_TOKEN=${req.hfToken}`] : []),
  ];

  const cfg = {
    Image: FETCH_IMAGE,
    User: "0:0",
    Entrypoint: ["/bin/sh", "-c"],
    Cmd: [FETCH_GGUF_SCRIPT],
    Env: env,
    HostConfig: {
      Binds: [`${volumeName}:/home/nonroot`],
      RestartPolicy: { Name: "no" },
    },
  };

  try {
    let created = await dockerCreate(FETCH_CONTAINER, cfg);
    if (created.status === 404) {
      await dockerPull(FETCH_IMAGE);
      created = await dockerCreate(FETCH_CONTAINER, cfg);
    }
    if (created.status >= 400) {
      throw new Error(`Could not create GGUF fetcher container (Docker ${created.status})`);
    }
    const started = await dockerStart(FETCH_CONTAINER);
    if (started.status >= 400) {
      throw new Error(`Could not start GGUF fetcher container (Docker ${started.status})`);
    }
    const waited = await dockerWait(FETCH_CONTAINER, 900_000);
    const code = (waited.json as { StatusCode?: number } | null)?.StatusCode ?? 1;
    if (code !== 0) {
      const logs = await dockerLogs(FETCH_CONTAINER, 15).catch(() => null);
      const tail = (logs?.text ?? "").replace(/[\x00-\x1f]+/g, " ").trim().slice(-240);
      throw new Error(`GGUF download failed (exit ${code})${tail ? `: ${tail}` : ""}`);
    }
  } finally {
    await dockerRemove(FETCH_CONTAINER).catch(() => {});
  }
}

async function waitForPeregrineHealth(timeoutMs = 90_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(PEREGRINE_HEALTH_URL, { signal: AbortSignal.timeout(2500), cache: "no-store" });
      if (res.ok) return true;
    } catch {
      /* still loading weights */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function runPeregrineDeployBackground(
  req: ParsedPeregrineDeployRequest,
  estimatedRamBytes: number
): Promise<void> {
  const containerName = managedContainerName("peregrine");
  const prevName = `${containerName}-prev`;

  try {
    // Inspect current container (if any) to inherit its image/volume/network cleanly.
    const existing = await dockerInspect(containerName);
    const hasExisting = existing.status >= 200 && existing.status < 300 && existing.json && typeof existing.json === "object";
    const existingJson = hasExisting
      ? (existing.json as {
          Config?: { Image?: string };
          Mounts?: Array<{ Type?: string; Name?: string; Destination?: string }>;
          NetworkSettings?: { Networks?: Record<string, { Aliases?: string[] }> };
        })
      : null;

    const image = existingJson?.Config?.Image || DEFAULT_PEREGRINE_IMAGE;
    const homeMount = existingJson?.Mounts?.find((m) => m.Type === "volume" && m.Destination === "/home/nonroot");
    const volumeName = homeMount?.Name || DEFAULT_VOLUME;
    const networkName = Object.keys(existingJson?.NetworkSettings?.Networks ?? {})[0] || DEFAULT_NETWORK;

    // 1. Download GGUF (skipped automatically if already cached on the volume)
    state = { ...state, phase: "fetching", message: `Downloading ${req.localFileName} from ${req.hfRepo}…` };
    await fetchGgufIntoVolume(req, volumeName);

    // 2. Recreate Peregrine container with rollback safety
    state = { ...state, phase: "recreating", message: `Starting Peregrine with ${req.alias} (${req.threads} threads)…` };
    await dockerRemove(prevName).catch(() => {});

    let hadPrev = false;
    if (hasExisting) {
      await dockerStop(containerName, 20).catch(() => {});
      const ren = await dockerRename(containerName, prevName);
      if (ren.status >= 400) {
        throw new Error(`Could not rename existing ${containerName} for rollback (Docker ${ren.status})`);
      }
      hadPrev = true;
    }

    const memLimitBytes = Math.max(4 * GIB, Math.ceil(estimatedRamBytes * 1.4));
    const newCfg = {
      Image: image,
      Cmd: [
        "-m",
        `/home/nonroot/models/${req.localFileName}`,
        "--alias",
        req.alias,
        "--host",
        "0.0.0.0",
        "--port",
        "8201",
        "-t",
        String(req.threads),
        "-c",
        String(req.ctx),
        "--slots",
        String(req.slots),
      ],
      Env: ["PEREGRINE_CACHE_DIR=/home/nonroot/.cache/peregrine"],
      HostConfig: {
        Binds: [`${volumeName}:/home/nonroot`],
        NanoCpus: req.threads * 1_000_000_000,
        Memory: memLimitBytes,
        RestartPolicy: { Name: "unless-stopped" },
      },
      NetworkingConfig: {
        EndpointsConfig: {
          [networkName]: { Aliases: ["peregrine"] },
        },
      },
    };

    try {
      const created = await dockerCreate(containerName, newCfg);
      if (created.status >= 400) {
        throw new Error(`Failed to create ${containerName} (Docker ${created.status})`);
      }
      const started = await dockerStart(containerName);
      if (started.status >= 400) {
        throw new Error(`Failed to start ${containerName} (Docker ${started.status})`);
      }
      const healthy = await waitForPeregrineHealth(90_000);
      if (!healthy) {
        const logs = await dockerLogs(containerName, 20).catch(() => null);
        const tail = (logs?.text ?? "").replace(/[\x00-\x1f]+/g, " ").trim().slice(-240);
        throw new Error(`Peregrine did not become healthy within 90s${tail ? `: ${tail}` : ""}`);
      }
    } catch (swapErr) {
      // Automatic rollback to previous container
      await dockerStop(containerName, 10).catch(() => {});
      await dockerRemove(containerName).catch(() => {});
      if (hadPrev) {
        await dockerRename(prevName, containerName).catch(() => {});
        await dockerStart(containerName).catch(() => {});
      }
      throw swapErr;
    }

    if (hadPrev) {
      await dockerRemove(prevName).catch(() => {});
    }

    state = {
      ...state,
      phase: "ready",
      message: `Peregrine is serving ${req.alias} (${req.localFileName})`,
      error: null,
      finishedAt: new Date().toISOString(),
    };
  } catch (err) {
    state = {
      ...state,
      phase: "error",
      message: null,
      error: err instanceof Error ? err.message : "Peregrine model switch failed",
      finishedAt: new Date().toISOString(),
    };
  } finally {
    releaseEngineOp();
  }
}

/**
 * Validate + enforce guardrails synchronously, then launch the Peregrine model
 * switch asynchronously (returns 202 payload).
 */
export async function startPeregrineDeploy(raw: unknown): Promise<PeregrineDeployStatus> {
  if (!dockerAvailable()) {
    throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  }
  const req = parsePeregrineDeployRequest(raw);
  const fileSizeBytes = await resolveHfFileSize(req);
  const capacity = await getHostCapacity();
  const { estimatedRamBytes, violations } = evaluatePeregrineDeployGuardrails(capacity, req, fileSizeBytes);
  if (violations.length > 0) {
    throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);
  }

  acquireEngineOp(`deploy:peregrine:${req.alias}`);
  state = {
    phase: "fetching",
    message: `Preparing ${req.localFileName} from ${req.hfRepo}…`,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    target: {
      hfRepo: req.hfRepo,
      hfFile: req.hfFile,
      alias: req.alias,
      threads: req.threads,
      ctx: req.ctx,
      slots: req.slots,
      estimatedRamBytes,
    },
  };

  void runPeregrineDeployBackground(req, estimatedRamBytes);
  return getPeregrineDeployStatus();
}
