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
 *        explicit `NanoCpus` + `Memory` limits, and waits for `/health` and one chat answer (an embedding model loads but cannot chat: rolled back).
 *      - Automatically rolls back to `rantai-peregrine-prev` if startup fails.
 *
 * A second source, `{ fineTuneTag }`, serves a fine-tune that was exported to GGUF
 * (Fine-tune → Export): the export lives in the Transformer Lab volume under
 * `rantai_merged/<tag>/<tag>.<quant>.gguf`. Before any guardrail, a short-lived
 * container reads that volume read-only, picks the quant that suits a CPU best
 * (q4_k_m, q5_k_m, q8_0, f16, bf16), refuses a vision-language export (Peregrine
 * serves text only) and reports the size; the background task then copies that
 * file into `peregrine_home` instead of downloading, and the swap is the same.
 */
import {
  dockerAvailable,
  dockerCreate,
  dockerInspect,
  dockerInspectImage,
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
import { type ExportQuant, FINETUNE_TAG_RE } from "@/lib/export-names";
import {
  DEFAULT_PEREGRINE_IMAGE,
  defaultPeregrineAlias,
  estimatePeregrineMemoryBytes,
  formatGiB,
  GIB,
  type GuardrailViolation,
  type HostCapacity,
  type PeregrineDeployStatus,
  type PeregrineRuntimeConfig,
  pickPeregrineImage,
} from "@/lib/engine-deployer-types";

export const HF_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const HF_FILE_RE = /^[A-Za-z0-9_./-]+\.gguf$/i;
export const LOCAL_FILE_RE = /^[A-Za-z0-9_.-]+\.gguf$/i;
const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export const FETCH_IMAGE = process.env.PEREGRINE_FETCH_IMAGE ?? "curlimages/curl:8.11.1";
const FETCH_CONTAINER = "rantai-peregrine-fetch-ui";
const COPY_CONTAINER = "rantai-peregrine-copy-ui";
/** Transformer Lab's data volume, where fine-tune exports are written (rantai_merged/<tag>/). */
export const DEFAULT_TL_VOLUME = process.env.PEREGRINE_TL_VOLUME ?? "rantai-llmops_tl_data";
/** Export quants in the order Peregrine on a CPU prefers them (smallest that keeps quality first). */
export const FINETUNE_QUANT_PREFERENCE = ["q4_k_m", "q5_k_m", "q8_0", "f16", "bf16"] as const;
export { DEFAULT_PEREGRINE_IMAGE, pickPeregrineImage };
export const DEFAULT_NETWORK = process.env.PEREGRINE_NETWORK ?? "rantai-llmops_llmops";
export const DEFAULT_VOLUME = process.env.PEREGRINE_HOME_VOLUME ?? "rantai-llmops_peregrine_home";
const PEREGRINE_HEALTH_URL = process.env.PEREGRINE_HEALTH_URL ?? "http://peregrine:8201/health";
const PEREGRINE_CHAT_URL = PEREGRINE_HEALTH_URL.replace(/\/health$/, "/v1/chat/completions");

export type ParsedPeregrineDeployRequest = {
  source: "hf" | "finetune";
  /** `finetune` only: the export tag. */
  fineTuneTag: string | null;
  /** `finetune` only: the exported file picked by the probe (set before the background task runs). */
  sourceFile: string | null;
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
  const fineTuneTag = typeof b.fineTuneTag === "string" ? b.fineTuneTag.trim() : "";
  const source: "hf" | "finetune" = b.fineTuneTag !== undefined ? "finetune" : "hf";
  let hfRepo = "";
  let hfFile = "";
  let localFileName: string;

  if (source === "finetune") {
    if (!FINETUNE_TAG_RE.test(fineTuneTag) || fineTuneTag.includes("..")) {
      throw new DeployerError("fineTuneTag must be an export tag like rantai-<name>-<job>", 400);
    }
    // One file per fine-tune in peregrine_home, replaced when the fine-tune is exported again.
    localFileName = `${fineTuneTag}.gguf`;
  } else {
    hfRepo = typeof b.hfRepo === "string" ? b.hfRepo.trim() : "";
    hfFile = typeof b.hfFile === "string" ? b.hfFile.trim() : "";
    if (!HF_REPO_RE.test(hfRepo)) {
      throw new DeployerError("hfRepo must be a valid Hugging Face repo id (owner/name)", 400);
    }
    if (!HF_FILE_RE.test(hfFile) || hfFile.includes("..") || hfFile.startsWith("/")) {
      throw new DeployerError("hfFile must be a safe relative .gguf file path", 400);
    }
    localFileName = hfFile.split("/").pop() ?? "";
    if (!LOCAL_FILE_RE.test(localFileName)) {
      throw new DeployerError("hfFile basename must contain only letters, digits, dots, underscores, or hyphens", 400);
    }
  }

  const rawAlias =
    typeof b.alias === "string" && b.alias.trim()
      ? b.alias.trim()
      : source === "finetune"
        ? fineTuneTag
        : defaultPeregrineAlias(hfFile);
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
    source,
    fineTuneTag: source === "finetune" ? fineTuneTag : null,
    sourceFile: null,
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
export async function resolveHfFileSize(req: Pick<ParsedPeregrineDeployRequest, "fileSizeBytes" | "hfRepo" | "hfFile" | "hfToken">): Promise<number> {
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

/** Options for `runHelperContainer`; with none, the helper behaves exactly as it always has (log tail 20, no Tty, network on). */
export type HelperOptions = {
  /** How many log lines to read back. Default 20. */
  tail?: number | "all";
  /** Run with a pseudo-terminal: the log is then one raw stream (no 8-byte Docker frame headers), safe to parse as text or JSON. */
  tty?: boolean;
  /** `NetworkMode: none`: the helper only reads a volume and needs no network. */
  networkNone?: boolean;
  /** Keep at most this many characters of the log (the start of it). */
  maxLogBytes?: number;
};

/** Run a short-lived helper container from FETCH_IMAGE to completion; returns its exit code and log tail. */
export async function runHelperContainer(
  name: string,
  script: string,
  env: string[],
  binds: string[],
  timeoutMs: number,
  opts: HelperOptions = {}
): Promise<{ code: number; logs: string }> {
  await dockerRemove(name).catch(() => {});
  const cfg = {
    Image: FETCH_IMAGE,
    User: "0:0",
    Entrypoint: ["/bin/sh", "-c"],
    Cmd: [script],
    Env: env,
    ...(opts.tty ? { Tty: true } : {}),
    HostConfig: {
      Binds: binds,
      RestartPolicy: { Name: "no" },
      ...(opts.networkNone ? { NetworkMode: "none" } : {}),
    },
  };
  try {
    let created = await dockerCreate(name, cfg);
    if (created.status === 404) {
      await dockerPull(FETCH_IMAGE);
      created = await dockerCreate(name, cfg);
    }
    if (created.status >= 400) throw new Error(`Could not create helper container ${name} (Docker ${created.status})`);
    const started = await dockerStart(name);
    if (started.status >= 400) throw new Error(`Could not start helper container ${name} (Docker ${started.status})`);
    const waited = await dockerWait(name, timeoutMs);
    const code = (waited.json as { StatusCode?: number } | null)?.StatusCode ?? 1;
    const logs = await dockerLogs(name, opts.tail ?? 20).catch(() => null);
    let text = logs?.text ?? "";
    if (opts.tty) {
      // A Tty log has no frame headers; only the terminal's CRLF line endings need undoing. Everything else is kept.
      text = text.replace(/\r\n/g, "\n");
    } else {
      // Docker multiplexes stdout/stderr with 8-byte binary frame headers; keep printable text only.
      text = text.replace(/[\x00-\x08\x0b-\x1f]+/g, "");
    }
    if (opts.maxLogBytes !== undefined && text.length > opts.maxLogBytes) text = text.slice(0, opts.maxLogBytes);
    return { code, logs: text };
  } finally {
    await dockerRemove(name).catch(() => {});
  }
}

/**
 * Find the GGUF a fine-tune was exported to (read-only look at the TL volume). Exit 3: no export,
 * exit 4: a vision-language export, whose projector Peregrine cannot use.
 */
export const FINETUNE_PROBE_SCRIPT = [
  "set -eu",
  'd="/tl/rantai_merged/${TAG}"',
  'if [ ! -d "$d" ]; then echo NOT_EXPORTED; exit 3; fi',
  'if [ "$(cat "$d/.is_vl" 2>/dev/null || echo 0)" = "1" ]; then echo VISION_MODEL; exit 4; fi',
  `for q in ${FINETUNE_QUANT_PREFERENCE.join(" ")}; do`,
  '  f="$d/${TAG}.${q}.gguf"',
  '  if [ -s "$f" ]; then echo "FILE ${TAG}.${q}.gguf $(stat -c %s "$f")"; exit 0; fi',
  "done",
  "echo NOT_EXPORTED",
  "exit 3",
].join("\n");

/** Like FINETUNE_PROBE_SCRIPT, but for one named quant (a benchmark measures exactly the file asked for). */
export const FINETUNE_QUANT_PROBE_SCRIPT = [
  "set -eu",
  'd="/tl/rantai_merged/${TAG}"',
  'if [ ! -d "$d" ]; then echo NOT_EXPORTED; exit 3; fi',
  'if [ "$(cat "$d/.is_vl" 2>/dev/null || echo 0)" = "1" ]; then echo VISION_MODEL; exit 4; fi',
  'f="$d/${TAG}.${QUANT}.gguf"',
  'if [ -s "$f" ]; then echo "FILE ${TAG}.${QUANT}.gguf $(stat -c %s "$f")"; exit 0; fi',
  "echo NOT_EXPORTED",
  "exit 3",
].join("\n");

/** Size of a model file already on the peregrine_home volume (read-only look). Exit 5: not there. */
export const MODEL_STAT_SCRIPT = [
  "set -eu",
  'f="/home/nonroot/models/${LOCAL_FILE}"',
  'if [ -s "$f" ]; then echo "SIZE $(stat -c %s "$f")"; exit 0; fi',
  "echo MISSING",
  "exit 5",
].join("\n");

/** Copy the picked export into peregrine_home (skipped when the copy there is already current). */
export const FINETUNE_COPY_SCRIPT = [
  "set -eu",
  'src="/tl/rantai_merged/${TAG}/${SRC_FILE}"',
  'dst="/home/nonroot/models/${LOCAL_FILE}"',
  "mkdir -p /home/nonroot/models",
  'if [ ! -s "$dst" ] || [ "$(stat -c %s "$src")" != "$(stat -c %s "$dst")" ] || [ "$src" -nt "$dst" ]; then',
  '  cp "$src" "${dst}.part"',
  '  mv "${dst}.part" "$dst"',
  "fi",
  "chown -R 65532:65532 /home/nonroot",
].join("\n");

/** Parse the probe's output line `FILE <name> <bytes>`. */
export function parseFineTuneProbe(logs: string): { file: string; sizeBytes: number } | null {
  const m = /FILE (rantai-[a-z0-9._-]+\.gguf) (\d+)/.exec(logs);
  if (!m) return null;
  const sizeBytes = Number(m[2]);
  return Number.isFinite(sizeBytes) && sizeBytes > 0 ? { file: m[1], sizeBytes } : null;
}

/** Pick the exported GGUF for a fine-tune and return its name + size, or a clear 404 / 422. */
export async function probeFineTuneExport(tag: string, tlVolume: string, quant?: ExportQuant): Promise<{ file: string; sizeBytes: number }> {
  const name = `rantai-peregrine-probe-${Date.now().toString(36)}`;
  const { code, logs } = await runHelperContainer(
    name,
    quant ? FINETUNE_QUANT_PROBE_SCRIPT : FINETUNE_PROBE_SCRIPT,
    quant ? [`TAG=${tag}`, `QUANT=${quant}`] : [`TAG=${tag}`],
    [`${tlVolume}:/tl:ro`],
    60_000
  );
  if (code === 3 && quant) {
    throw new DeployerError(`${tag} has no ${quant} export yet. Export it to that GGUF type first (Fine-tune → Export to GGUF).`, 404);
  }
  if (code === 3) {
    throw new DeployerError(
      `${tag} has no GGUF export yet. Export it first (Fine-tune → Export to GGUF; q4_k_m suits the CPU best), then serve it on Peregrine.`,
      404
    );
  }
  if (code === 4) {
    throw new DeployerError(
      `${tag} is a vision-language fine-tune. Peregrine serves text only and cannot use its vision projector; serve it with vLLM or llama.cpp instead.`,
      422
    );
  }
  const found = code === 0 ? parseFineTuneProbe(logs) : null;
  if (!found) throw new DeployerError(`Could not read the export of ${tag} (exit ${code}): ${logs.trim().slice(-200)}`, 502);
  return found;
}

export async function copyFineTuneIntoVolume(req: Pick<ParsedPeregrineDeployRequest, "fineTuneTag" | "sourceFile" | "localFileName">, homeVolume: string, tlVolume: string): Promise<void> {
  const { code, logs } = await runHelperContainer(
    COPY_CONTAINER,
    FINETUNE_COPY_SCRIPT,
    [`TAG=${req.fineTuneTag}`, `SRC_FILE=${req.sourceFile}`, `LOCAL_FILE=${req.localFileName}`],
    [`${tlVolume}:/tl:ro`, `${homeVolume}:/home/nonroot`],
    900_000
  );
  if (code !== 0) throw new Error(`Copying the export failed (exit ${code})${logs.trim() ? `: ${logs.trim().slice(-240)}` : ""}`);
}

export async function fetchGgufIntoVolume(req: Pick<ParsedPeregrineDeployRequest, "hfRepo" | "hfFile" | "localFileName" | "hfToken">, volumeName: string): Promise<void> {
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

/**
 * One-token chat with the new model. /health only says the file loaded: an embedding model (BERT) or a
 * model whose chat template breaks passes it but cannot answer, and LLMOps uses Peregrine for chat.
 * Returns null when it answers, else why not (Peregrine's own message when it gives one).
 */
export async function peregrineChatProblem(
  alias: string,
  url = PEREGRINE_CHAT_URL,
  busyWaitMs = 60_000,
  retryMs = 2000
): Promise<string | null> {
  // Right after a restart Peregrine can answer 429/503 (busy, still warming up): wait for it, it is not a failure.
  const deadline = Date.now() + busyWaitMs;
  for (;;) {
    const problem = await chatOnce(alias, url);
    if (problem !== "busy") return problem;
    if (Date.now() >= deadline) return "Peregrine stayed busy";
    await new Promise((r) => setTimeout(r, retryMs));
  }
}

async function chatOnce(alias: string, url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: alias,
        messages: [{ role: "user", content: "Hi" }],
        max_tokens: 1,
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: AbortSignal.timeout(120_000),
      cache: "no-store",
    });
    if (res.ok) return null;
    if (res.status === 429 || res.status === 503) return "busy";
    const text = await res.text().catch(() => "");
    let message = text.slice(0, 240);
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message;
    } catch {
      /* not JSON */
    }
    return message || `HTTP ${res.status}`;
  } catch (err) {
    return err instanceof Error ? err.message : "no answer";
  }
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

    const image = pickPeregrineImage(process.env.PEREGRINE_IMAGE, existingJson?.Config?.Image);
    const homeMount = existingJson?.Mounts?.find((m) => m.Type === "volume" && m.Destination === "/home/nonroot");
    const volumeName = homeMount?.Name || DEFAULT_VOLUME;
    const networkName = Object.keys(existingJson?.NetworkSettings?.Networks ?? {})[0] || DEFAULT_NETWORK;

    // 1. Download the GGUF, or copy a fine-tune's export (both skipped when already current on the volume)
    if (req.source === "finetune") {
      state = { ...state, phase: "fetching", message: `Copying ${req.sourceFile} from the fine-tune exports…` };
      await copyFineTuneIntoVolume(req, volumeName, DEFAULT_TL_VOLUME);
    } else {
      state = { ...state, phase: "fetching", message: `Downloading ${req.localFileName} from ${req.hfRepo}…` };
      await fetchGgufIntoVolume(req, volumeName);
    }

    // Pull the image the first time (a new release, or a box that never ran Peregrine).
    if ((await dockerInspectImage(image)).status !== 200) {
      state = { ...state, phase: "fetching", message: `Pulling ${image} (first time only)…` };
      const pulled = await dockerPull(image);
      if (pulled.status >= 400) throw new Error(`Could not pull ${image} (Docker ${pulled.status})`);
    }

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
      state = { ...state, message: `Checking that ${req.alias} answers a chat…` };
      const problem = await peregrineChatProblem(req.alias);
      if (problem) {
        throw new Error(`${req.alias} loaded but cannot answer a chat (${problem}), so Peregrine kept its earlier model.`);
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
  let fileSizeBytes: number;
  if (req.source === "finetune") {
    const found = await probeFineTuneExport(req.fineTuneTag as string, DEFAULT_TL_VOLUME);
    req.sourceFile = found.file;
    fileSizeBytes = found.sizeBytes;
  } else {
    fileSizeBytes = await resolveHfFileSize(req);
  }
  const capacity = await getHostCapacity();
  const { estimatedRamBytes, violations } = evaluatePeregrineDeployGuardrails(capacity, req, fileSizeBytes);
  if (violations.length > 0) {
    throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);
  }

  acquireEngineOp(`deploy:peregrine:${req.alias}`);
  state = {
    phase: "fetching",
    message:
      req.source === "finetune"
        ? `Preparing ${req.sourceFile} (fine-tune ${req.fineTuneTag})…`
        : `Preparing ${req.localFileName} from ${req.hfRepo}…`,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    target: {
      source: req.source,
      fineTuneTag: req.fineTuneTag,
      hfRepo: req.hfRepo,
      hfFile: req.source === "finetune" ? (req.sourceFile ?? "") : req.hfFile,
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
