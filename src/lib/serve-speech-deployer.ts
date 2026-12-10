/**
 * Speech-recognition (ASR) deployer: one small vLLM container, `rantai-asr`, serving a Whisper model over the
 * OpenAI audio API (`/v1/audio/transcriptions`). Runs inside `rantai-deployer`, the only process with the Docker
 * socket. The container is separate from `rantai-vllm-managed` so a chat model and a speech model run side by side.
 *
 * Same flow and guardrails as `serve-gpu-deployer.ts`:
 *   1. Synchronous validation (`parseAsrDeployRequest`) and a memory/disk guardrail (>= 8 GiB of host memory stays free).
 *   2. The shared single-operation mutex, then 202 Accepted so a weight download never times out HTTP.
 *   3. Background: pull the image if missing, rename the running container to `rantai-asr-prev`, create and start the
 *      new one, poll `/v1/models` while watching the container, roll back to `-prev` on any failure.
 *
 * Plan B (Fase 0.3): when vLLM cannot serve Whisper on this box, ASR_IMAGE can name an image whose entrypoint is
 * a Transformers pipeline server with the same API; nothing else here changes.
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
  dockerStats,
  dockerStop,
  dockerUpdate,
} from "@/lib/docker-client";
import { acquireEngineOp, DeployerError, extractContainerMemoryBytes, getHostCapacity, releaseEngineOp } from "@/lib/engine-deployer";
import {
  ASR_GPU_UTIL_DEFAULT,
  ASR_GPU_UTIL_MAX,
  ASR_GPU_UTIL_MIN,
  asrContainerName,
  estimateAsrMemoryBytes,
  formatGiB,
  GIB,
  type AsrDeployPhase,
  type AsrDeployStatus,
  type GuardrailViolation,
  type HostCapacity,
} from "@/lib/engine-deployer-types";
import { encodeWavPcm16 } from "@/lib/wav";

const HF_MODEL_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** A model a fine-tune saved under Transformer Lab (mounted read-only at /root/.transformerlab in the container). */
export const TL_MODEL_PATH_RE = /^\/root\/\.transformerlab\/orgs\/[A-Za-z0-9._-]+\/workspace\/experiments\/[A-Za-z0-9._-]+\/jobs\/[A-Za-z0-9-]+\/models\/[A-Za-z0-9._-]+$/;
const SERVED_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Extra `vllm serve` flags from the deployer's own env (never from a request): for example `--task transcription`. */
const EXTRA_ARGS_RE = /^[A-Za-z0-9 _.=:,/-]*$/;

const HF_DISK_MIN_BYTES = 10 * GIB;

const DEFAULT_NETWORK = process.env.VLLM_NETWORK ?? "rantai-llmops_llmops";
const HF_CACHE_VOL = process.env.VLLM_HF_CACHE_VOLUME ?? "rantai-llmops_vllm_hf_cache";
const TL_DATA_VOL = process.env.VLLM_TL_DATA_VOLUME ?? "rantai-llmops_tl_data";
const HEALTH_TIMEOUT_MS = Number(process.env.DEPLOYER_ASR_HEALTH_TIMEOUT_MS) || 600_000;
const POLL_MS = Number(process.env.DEPLOYER_ASR_POLL_MS) || 3000;
/** The engine's first transcription is slow (about a minute on the GB10); it is made once here, not by a user. */
const warmupTimeoutMs = () => Number(process.env.DEPLOYER_ASR_WARMUP_TIMEOUT_MS) || 180_000;

export { asrContainerName, estimateAsrMemoryBytes };
const asrImage = () => process.env.ASR_IMAGE?.trim() || process.env.VLLM_IMAGE?.trim() || "vllm/vllm-openai:cu130-nightly";
const asrHealthUrl = () => process.env.ASR_HEALTH_URL?.trim() || "http://asr:8000/v1/models";
/** Where the warm-up transcription goes: `ASR_WARMUP_URL`, else the health URL's `/models` swapped for `/audio/transcriptions`. */
export function asrTranscribeUrl(): string {
  const explicit = process.env.ASR_WARMUP_URL?.trim();
  if (explicit) return explicit;
  const health = asrHealthUrl();
  return /\/models\/?$/.test(health) ? health.replace(/\/models\/?$/, "/audio/transcriptions") : new URL("/v1/audio/transcriptions", health).toString();
}
const ASR_ALIASES = ["asr", "rantai-asr"];

/**
 * The container's start script: only env, no request text, reaches the command line.
 *
 * The vLLM image ships without `soundfile` and `av` (checked on the box, Fase 0.2/0.3): without them every
 * /v1/audio/transcriptions request answers 400 "Invalid or unsupported audio file", even for a valid WAV.
 * `soundfile` reads WAV/FLAC/OGG, `av` (PyAV, bundles FFmpeg) resamples and reads webm/mp3. They are installed
 * on first start only (a container keeps them across restarts) and a failed install stops the container loudly.
 */
export const ASR_ENTRYPOINT = [
  "set -eu",
  'python3 -c "import soundfile, av" 2>/dev/null || pip install -q soundfile av >&2 || { echo "Could not install the audio libraries (soundfile, av): the speech engine needs internet on its first start" >&2; exit 1; }',
  'set -- "$ASR_MODEL" --served-model-name "$ASR_SERVED_NAME" \\',
  '  --gpu-memory-utilization "$ASR_GPU_UTIL" --max-num-seqs "$ASR_MAX_NUM_SEQS" --enforce-eager',
  'if [ -n "${ASR_VLLM_EXTRA_ARGS:-}" ]; then set -- "$@" $ASR_VLLM_EXTRA_ARGS; fi',
  'exec vllm serve "$@"',
].join("\n");

export type ParsedAsrDeployRequest = {
  model: string;
  servedName: string;
  gpuUtil: number;
  maxNumSeqs: number;
  hfToken: string | null;
  /** True when the weights come from the Hub (a download is possible), false for a Transformer Lab path. */
  fromHub: boolean;
};

/** Validate and normalise a deploy request. Throws DeployerError(400). */
export function parseAsrDeployRequest(raw: unknown): ParsedAsrDeployRequest {
  if (!raw || typeof raw !== "object") throw new DeployerError("Request body must be a JSON object", 400);
  const b = raw as Record<string, unknown>;
  const model = typeof b.model === "string" ? b.model.trim() : "";
  const isPath = TL_MODEL_PATH_RE.test(model);
  const isHf = HF_MODEL_RE.test(model);
  if ((!isPath && !isHf) || model.includes("..")) {
    throw new DeployerError("model must be a Hugging Face repo id (owner/name) or a fine-tuned model path under /root/.transformerlab", 400);
  }
  const servedName = typeof b.servedName === "string" && b.servedName.trim() ? b.servedName.trim() : "whisper";
  if (!SERVED_NAME_RE.test(servedName)) {
    throw new DeployerError("servedName must be 1–64 chars (letters, digits, '.', '_', '-')", 400);
  }
  const gpuUtil = b.gpuUtil === undefined ? ASR_GPU_UTIL_DEFAULT : Number(b.gpuUtil);
  if (!Number.isFinite(gpuUtil) || gpuUtil < ASR_GPU_UTIL_MIN || gpuUtil > ASR_GPU_UTIL_MAX) {
    throw new DeployerError(`gpuUtil must be a number between ${ASR_GPU_UTIL_MIN} and ${ASR_GPU_UTIL_MAX}`, 400);
  }
  const maxNumSeqs = b.maxNumSeqs === undefined ? 4 : Number(b.maxNumSeqs);
  if (!Number.isInteger(maxNumSeqs) || maxNumSeqs < 1 || maxNumSeqs > 16) {
    throw new DeployerError("maxNumSeqs must be an integer between 1 and 16", 400);
  }
  const hfToken = typeof b.hfToken === "string" && b.hfToken.trim() ? b.hfToken.trim() : null;
  return { model, servedName, gpuUtil: Math.round(gpuUtil * 100) / 100, maxNumSeqs, hfToken, fromHub: isHf && !isPath };
}

/**
 * Guardrail: the container reserves gpuUtil of total (unified) memory plus about 1 GiB; at least the buffer (8 GiB)
 * must stay free after that. A model from the Hub also needs room on disk for its download. `freedBytes` is what the
 * current rantai-asr gives back when it is replaced.
 */
export function evaluateAsrDeployGuardrails(
  capacity: HostCapacity,
  req: Pick<ParsedAsrDeployRequest, "gpuUtil" | "fromHub">,
  freedBytes = 0
): { estimatedRamBytes: number; violations: GuardrailViolation[] } {
  const violations: GuardrailViolation[] = [];
  const estimatedRamBytes = estimateAsrMemoryBytes(req.gpuUtil, capacity.memory.totalBytes);
  const available = capacity.memory.availableBytes + Math.max(0, freedBytes);
  if (available - estimatedRamBytes < capacity.memory.reservedBufferBytes) {
    const allocatable = Math.max(0, available - capacity.memory.reservedBufferBytes);
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: the speech engine needs ~${formatGiB(estimatedRamBytes)}, but only ${formatGiB(allocatable)} is allocatable above the mandatory ${capacity.guardrails.minFreeMemoryGiB} GiB buffer. Lower the GPU share or stop another engine first.`,
    });
  }
  if (req.fromHub && capacity.disk.freeBytes > 0 && capacity.disk.freeBytes < HF_DISK_MIN_BYTES) {
    violations.push({
      code: "disk_low",
      message: `Insufficient host disk space: ${formatGiB(capacity.disk.freeBytes)} free, but downloading a model needs at least ${formatGiB(HF_DISK_MIN_BYTES, 0)}.`,
    });
  }
  return { estimatedRamBytes, violations };
}

type State = Omit<AsrDeployStatus, "container">;

const idle = (): State => ({
  phase: "idle",
  message: null,
  error: null,
  model: null,
  servedName: null,
  gpuUtil: null,
  startedAt: null,
  finishedAt: null,
});

let state: State = idle();

export function _resetAsrDeployForTest() {
  state = idle();
}

const envMap = (env: string[] | undefined) => {
  const m = new Map<string, string>();
  for (const e of env ?? []) {
    const i = e.indexOf("=");
    if (i > 0) m.set(e.slice(0, i), e.slice(i + 1));
  }
  return m;
};

/** Live status: the in-memory deploy state, completed by what the container actually is (also after a deployer restart). */
export async function getAsrDeployStatus(): Promise<AsrDeployStatus> {
  let exists = false;
  let running = false;
  let live: { model: string | null; servedName: string | null; gpuUtil: number | null } = { model: null, servedName: null, gpuUtil: null };
  if (dockerAvailable()) {
    try {
      const res = await dockerInspect(asrContainerName());
      if (res.status >= 200 && res.status < 300 && res.json && typeof res.json === "object") {
        const j = res.json as { State?: { Running?: boolean }; Config?: { Env?: string[] } };
        exists = true;
        running = j.State?.Running === true;
        const env = envMap(j.Config?.Env);
        const util = Number(env.get("ASR_GPU_UTIL"));
        live = { model: env.get("ASR_MODEL") || null, servedName: env.get("ASR_SERVED_NAME") || null, gpuUtil: Number.isFinite(util) && util > 0 ? util : null };
      }
    } catch {
      /* best effort */
    }
  }
  let phase: AsrDeployPhase = state.phase;
  let message = state.message;
  // No deploy in this process's memory: describe the container instead (the deployer may have restarted).
  if (phase === "idle" && exists) {
    phase = running ? "ready" : "stopped";
    message = running ? `Serving ${live.model ?? "a model"} as "${live.servedName ?? "whisper"}"` : "The speech engine is stopped (its container is kept).";
  }
  return {
    ...state,
    phase,
    message,
    model: state.model ?? live.model,
    servedName: state.servedName ?? live.servedName,
    gpuUtil: state.gpuUtil ?? live.gpuUtil,
    container: { exists, running },
  };
}

function buildAsrEnv(req: ParsedAsrDeployRequest): string[] {
  return [
    `ASR_MODEL=${req.model}`,
    `ASR_SERVED_NAME=${req.servedName}`,
    `ASR_GPU_UTIL=${req.gpuUtil}`,
    `ASR_MAX_NUM_SEQS=${req.maxNumSeqs}`,
    `ASR_VLLM_EXTRA_ARGS=${asrExtraArgs()}`,
    // Required on GB10 Blackwell (CUDA 13 driver + cu130-nightly), same as the chat engine.
    "VLLM_ENABLE_CUDA_COMPATIBILITY=0",
    ...(req.hfToken ? [`HF_TOKEN=${req.hfToken}`] : []),
  ];
}

function asrExtraArgs(): string {
  const v = (process.env.ASR_VLLM_EXTRA_ARGS ?? "").trim();
  return EXTRA_ARGS_RE.test(v) ? v : "";
}

async function waitForHealth(containerName: string, url: string, timeoutMs: number): Promise<{ ok: true } | { ok: false; reason: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const insp = await dockerInspect(containerName).catch(() => null);
    if (insp && insp.status === 200 && insp.json && typeof insp.json === "object") {
      const data = insp.json as { State?: { Status?: string; ExitCode?: number }; RestartCount?: number };
      const st = data.State;
      if (st?.Status === "exited" || st?.Status === "dead" || st?.Status === "restarting" || (data.RestartCount ?? 0) > 0) {
        return { ok: false, reason: `Container exited early (code ${st?.ExitCode ?? "?"})` };
      }
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000), cache: "no-store" });
      if (res.ok) return { ok: true };
    } catch {
      /* still loading weights */
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return { ok: false, reason: `The speech engine did not answer /v1/models within ${Math.round(timeoutMs / 1000)}s` };
}

/**
 * One transcription of a second of silence, so the engine's slow first request is made here and not by the first user
 * (or the first two eval workers). It also proves the whole path works: a missing audio library is a 400 right away
 * (Fase 0.2) and the deploy is rolled back instead of reporting ready.
 */
async function warmUpAsr(servedName: string): Promise<{ ok: true; ms: number } | { ok: false; reason: string }> {
  const form = new FormData();
  const silence = encodeWavPcm16(new Float32Array(16_000), 16_000);
  form.append("file", new Blob([silence as BlobPart], { type: "audio/wav" }), "warmup.wav");
  form.append("model", servedName);
  form.append("language", "en");
  const started = Date.now();
  try {
    const res = await fetch(asrTranscribeUrl(), { method: "POST", body: form, signal: AbortSignal.timeout(warmupTimeoutMs()), cache: "no-store" });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
      return { ok: false, reason: `The speech engine started but its first test transcription failed (HTTP ${res.status})${body ? `: ${body}` : ""}` };
    }
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      ok: false,
      reason: timedOut
        ? `The speech engine's first test transcription did not finish within ${Math.round(warmupTimeoutMs() / 1000)}s`
        : `The speech engine's first test transcription could not be sent: ${err instanceof Error ? err.message : "network error"}`,
    };
  }
}

/** The first log line that names the real error, else the tail (the same selection the chat GPU deployer uses). */
function errorLine(text: string): string {
  const lines = text
    .replace(/[\x00-\x08\x0b-\x1f]+/g, " ")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const err = lines.find((l) => /(?:ValueError|RuntimeError|OutOfMemory|CUDA error|No available memory|not supported|KeyError)/i.test(l));
  return (err || lines.slice(-6).join(" | ")).slice(0, 320);
}

async function runAsrDeploy(req: ParsedAsrDeployRequest): Promise<void> {
  const containerName = asrContainerName();
  const prevName = `${containerName}-prev`;
  try {
    const existing = await dockerInspect(containerName);
    const hasExisting = existing.status >= 200 && existing.status < 300 && !!existing.json && typeof existing.json === "object";
    const existingJson = hasExisting
      ? (existing.json as { Config?: { Image?: string }; NetworkSettings?: { Networks?: Record<string, unknown> } })
      : null;
    const image = asrImage();
    const networkName = Object.keys(existingJson?.NetworkSettings?.Networks ?? {})[0] || DEFAULT_NETWORK;

    if ((await dockerInspectImage(image)).status !== 200) {
      state = { ...state, phase: "pulling", message: `Pulling image ${image} (first time only)…` };
      const pulled = await dockerPull(image);
      if (pulled.status >= 400) throw new Error(`Could not pull image ${image} (Docker ${pulled.status})`);
    }

    state = { ...state, phase: "starting", message: `Starting the speech engine with ${req.model} (loading weights)…` };
    await dockerRemove(prevName).catch(() => {});
    let hadPrev = false;
    if (hasExisting) {
      await dockerStop(containerName, 20).catch(() => {});
      const ren = await dockerRename(containerName, prevName);
      if (ren.status >= 400) throw new Error(`Could not rename the existing ${containerName} for rollback (Docker ${ren.status})`);
      hadPrev = true;
    }

    // RestartPolicy "no" until healthy so a startup crash exits and triggers the rollback; promoted afterwards.
    const cfg = {
      Image: image,
      Entrypoint: ["/bin/sh", "-c", ASR_ENTRYPOINT],
      Cmd: [] as string[],
      Env: buildAsrEnv(req),
      ExposedPorts: { "8000/tcp": {} },
      HostConfig: {
        Binds: [`${HF_CACHE_VOL}:/root/.cache/huggingface`, `${TL_DATA_VOL}:/root/.transformerlab:ro`],
        IpcMode: "host",
        RestartPolicy: { Name: "no" },
        DeviceRequests: [{ Driver: "nvidia", Count: -1, Capabilities: [["gpu"]] }],
      },
      NetworkingConfig: { EndpointsConfig: { [networkName]: { Aliases: ASR_ALIASES } } },
    };
    try {
      const created = await dockerCreate(containerName, cfg);
      if (created.status >= 400) {
        const detail = (created.json as { message?: string } | null)?.message || created.text.slice(0, 200);
        throw new Error(`Failed to create ${containerName} (Docker ${created.status}): ${detail}`);
      }
      const started = await dockerStart(containerName);
      if (started.status >= 400) throw new Error(`Failed to start ${containerName} (Docker ${started.status})`);
      const health = await waitForHealth(containerName, asrHealthUrl(), HEALTH_TIMEOUT_MS);
      if (!health.ok) {
        const logs = await dockerLogs(containerName, 80).catch(() => null);
        const tail = errorLine(logs?.text ?? "");
        throw new Error(`${health.reason}${tail ? `: ${tail}` : ""}`);
      }
      state = { ...state, message: "Warming up the model (first transcription)…" };
      const warm = await warmUpAsr(req.servedName);
      if (!warm.ok) throw new Error(warm.reason);
      state = { ...state, warmupMs: warm.ms };
      await dockerUpdate(containerName, { RestartPolicy: { Name: "unless-stopped" } }).catch(() => {});
    } catch (swapErr) {
      await dockerStop(containerName, 10).catch(() => {});
      await dockerRemove(containerName).catch(() => {});
      if (hadPrev) {
        await dockerRename(prevName, containerName).catch(() => {});
        await dockerStart(containerName).catch(() => {});
      }
      throw swapErr;
    }
    if (hadPrev) await dockerRemove(prevName).catch(() => {});
    state = {
      ...state,
      phase: "ready",
      message: `Serving ${req.model} as "${req.servedName}"`,
      error: null,
      finishedAt: new Date().toISOString(),
    };
  } catch (err) {
    state = {
      ...state,
      phase: "failed",
      message: null,
      error: err instanceof Error ? err.message : "Speech engine deploy failed",
      finishedAt: new Date().toISOString(),
    };
  } finally {
    releaseEngineOp();
  }
}

/** Validate, apply the guardrail, take the mutex and start the deploy in the background (the 202 payload). */
export async function startAsrDeploy(raw: unknown): Promise<AsrDeployStatus> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  const req = parseAsrDeployRequest(raw);
  const capacity = await getHostCapacity();
  // What the current speech container holds is given back when it is replaced.
  let freed = 0;
  const current = await getAsrDeployStatus();
  if (current.container.running) {
    freed = extractContainerMemoryBytes((await dockerStats(asrContainerName()).catch(() => null))?.json as never);
  }
  const { violations } = evaluateAsrDeployGuardrails(capacity, req, freed);
  if (violations.length > 0) throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);

  acquireEngineOp("deploy:asr");
  state = {
    phase: "starting",
    message: `Preparing the speech engine for ${req.model}…`,
    error: null,
    model: req.model,
    servedName: req.servedName,
    gpuUtil: req.gpuUtil,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  void runAsrDeploy(req);
  return getAsrDeployStatus();
}

/** Stop the speech engine and keep its container (so it can be started again without a new download). */
export async function stopAsr(): Promise<AsrDeployStatus> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  acquireEngineOp("stop:asr");
  try {
    const insp = await dockerInspect(asrContainerName()).catch(() => null);
    if (!insp || insp.status !== 200) throw new DeployerError("There is no speech engine container to stop.", 404);
    // Not unless-stopped any more: a stopped engine must stay stopped when Docker restarts.
    await dockerUpdate(asrContainerName(), { RestartPolicy: { Name: "no" } }).catch(() => {});
    await dockerStop(asrContainerName(), 20);
    state = { ...state, phase: "stopped", message: "The speech engine is stopped (its container is kept).", error: null, warmupMs: undefined, finishedAt: new Date().toISOString() };
  } finally {
    releaseEngineOp();
  }
  return getAsrDeployStatus();
}
