/**
 * Text-to-speech (TTS) deployer: one small container, `rantai-tts`, running `docker/speech/tts_server.py` (the code is
 * embedded in `tts-server-script.ts`) in the vLLM image that is already on the box. It serves one to three VITS models
 * (for example the MMS base and a fine-tune) over the OpenAI audio API (`POST /v1/audio/speech`) on the CPU, so it
 * never competes with the chat and speech-recognition engines for GPU memory. Runs inside `rantai-deployer`.
 *
 * Same flow and guardrails as `serve-speech-deployer.ts`:
 *   1. Synchronous validation (`parseTtsDeployRequest`) and a memory/disk guardrail (>= 8 GiB of host memory stays free
 *      once the container's memory limit is counted).
 *   2. The shared single-operation mutex, then 202 Accepted so a model download never times out HTTP.
 *   3. Background: pull the image if missing, rename the running container to `rantai-tts-prev`, create and start the
 *      new one, poll `/health` while watching the container, synthesise one short test sentence per model (warm-up),
 *      roll back to `-prev` on any failure.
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
  formatGiB,
  GIB,
  TTS_MAX_MODELS,
  TTS_THREADS_DEFAULT,
  TTS_THREADS_MAX,
  ttsContainerName,
  ttsMemoryLimitBytes,
  type GuardrailViolation,
  type HostCapacity,
  type TtsDeployPhase,
  type TtsDeployStatus,
  type TtsDevice,
  type TtsModelSpec,
} from "@/lib/engine-deployer-types";
import { envMap, errorLine, HF_MODEL_RE, SERVED_NAME_RE, TL_MODEL_PATH_RE, waitForHealth } from "@/lib/speech-deployer-common";
import { TTS_SERVER_PY } from "@/lib/tts-server-script";

/** A model from the Hub needs room on disk for its download (the MMS model is about 150 MB). */
const HF_DISK_MIN_BYTES = 2 * GIB;

const DEFAULT_NETWORK = process.env.VLLM_NETWORK ?? "rantai-llmops_llmops";
const HF_CACHE_VOL = process.env.VLLM_HF_CACHE_VOLUME ?? "rantai-llmops_vllm_hf_cache";
const TL_DATA_VOL = process.env.VLLM_TL_DATA_VOLUME ?? "rantai-llmops_tl_data";
const TTS_PORT = 8300;
const HEALTH_TIMEOUT_MS = () => Number(process.env.DEPLOYER_TTS_HEALTH_TIMEOUT_MS) || 300_000;
const POLL_MS = () => Number(process.env.DEPLOYER_TTS_POLL_MS) || 3000;
/** The first synthesis of each model is made here, not by a user. */
const warmupTimeoutMs = () => Number(process.env.DEPLOYER_TTS_WARMUP_TIMEOUT_MS) || 120_000;

const ttsImage = () => process.env.TTS_IMAGE?.trim() || process.env.VLLM_IMAGE?.trim() || "vllm/vllm-openai:cu130-nightly";
const ttsHealthUrl = () => process.env.TTS_HEALTH_URL?.trim() || `http://tts:${TTS_PORT}/health`;
/** Where the warm-up synthesis goes: `TTS_WARMUP_URL`, else `/v1/audio/speech` on the health URL's host. */
export function ttsSpeechUrl(): string {
  const explicit = process.env.TTS_WARMUP_URL?.trim();
  if (explicit) return explicit;
  return new URL("/v1/audio/speech", ttsHealthUrl()).toString();
}
const TTS_ALIASES = ["tts", "rantai-tts"];

/**
 * The container's start script. The server code is passed in the environment (`TTS_SERVER_PY`) and run with
 * `python3 -c`, so the image needs nothing but torch and transformers, which the vLLM image already has. If either is
 * missing the container stops loudly with the reason, and the deploy is rolled back.
 */
export const TTS_ENTRYPOINT = [
  "set -eu",
  'python3 -c "import torch, transformers, numpy" 2>/dev/null || { echo "The text-to-speech engine needs torch, transformers and numpy in its image (TTS_IMAGE)" >&2; exit 1; }',
  'exec python3 -c "$TTS_SERVER_PY"',
].join("\n");

export type ParsedTtsDeployRequest = {
  models: TtsModelSpec[];
  device: TtsDevice;
  threads: number;
  hfToken: string | null;
  /** True when at least one model comes from the Hub (a download is possible). */
  fromHub: boolean;
};

const isHubModel = (model: string) => HF_MODEL_RE.test(model) && !TL_MODEL_PATH_RE.test(model);

/** Validate and normalise a deploy request. Throws DeployerError(400). */
export function parseTtsDeployRequest(raw: unknown): ParsedTtsDeployRequest {
  if (!raw || typeof raw !== "object") throw new DeployerError("Request body must be a JSON object", 400);
  const b = raw as Record<string, unknown>;
  if (!Array.isArray(b.models) || b.models.length < 1) throw new DeployerError("models must be a list with at least one model", 400);
  if (b.models.length > TTS_MAX_MODELS) throw new DeployerError(`models can hold at most ${TTS_MAX_MODELS} models`, 400);
  const models: TtsModelSpec[] = [];
  const names = new Set<string>();
  for (const item of b.models) {
    const m = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const model = typeof m.model === "string" ? m.model.trim() : "";
    if ((!TL_MODEL_PATH_RE.test(model) && !HF_MODEL_RE.test(model)) || model.includes("..")) {
      throw new DeployerError("model must be a Hugging Face repo id (owner/name) or a fine-tuned model path under /root/.transformerlab", 400);
    }
    const servedName = typeof m.servedName === "string" && m.servedName.trim() ? m.servedName.trim() : "";
    if (!SERVED_NAME_RE.test(servedName)) {
      throw new DeployerError("servedName must be 1–64 chars (letters, digits, '.', '_', '-')", 400);
    }
    if (names.has(servedName)) throw new DeployerError(`servedName "${servedName}" is used twice`, 400);
    names.add(servedName);
    models.push({ model, servedName });
  }
  const device = b.device === undefined ? "cpu" : b.device;
  if (device !== "cpu" && device !== "cuda") throw new DeployerError('device must be "cpu" or "cuda"', 400);
  const threads = b.threads === undefined ? TTS_THREADS_DEFAULT : Number(b.threads);
  if (!Number.isInteger(threads) || threads < 1 || threads > TTS_THREADS_MAX) {
    throw new DeployerError(`threads must be an integer between 1 and ${TTS_THREADS_MAX}`, 400);
  }
  const hfToken = typeof b.hfToken === "string" && b.hfToken.trim() ? b.hfToken.trim() : null;
  return { models, device, threads, hfToken, fromHub: models.some((m) => isHubModel(m.model)) };
}

/**
 * Guardrail: the container is capped at its memory limit (4 GiB by default); at least the buffer (8 GiB) must stay
 * free after that. A model from the Hub also needs a little room on disk. `freedBytes` is what the current
 * rantai-tts gives back when it is replaced.
 */
export function evaluateTtsDeployGuardrails(
  capacity: HostCapacity,
  req: Pick<ParsedTtsDeployRequest, "fromHub">,
  freedBytes = 0
): { estimatedRamBytes: number; violations: GuardrailViolation[] } {
  const violations: GuardrailViolation[] = [];
  const estimatedRamBytes = ttsMemoryLimitBytes();
  const available = capacity.memory.availableBytes + Math.max(0, freedBytes);
  if (available - estimatedRamBytes < capacity.memory.reservedBufferBytes) {
    const allocatable = Math.max(0, available - capacity.memory.reservedBufferBytes);
    violations.push({
      code: "memory_low",
      message: `Insufficient host memory: the text-to-speech engine may use up to ${formatGiB(estimatedRamBytes)}, but only ${formatGiB(allocatable)} is allocatable above the mandatory ${capacity.guardrails.minFreeMemoryGiB} GiB buffer. Stop another engine first.`,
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

type State = Omit<TtsDeployStatus, "container">;

const idle = (): State => ({
  phase: "idle",
  message: null,
  error: null,
  models: null,
  device: null,
  startedAt: null,
  finishedAt: null,
});

let state: State = idle();

export function _resetTtsDeployForTest() {
  state = idle();
}

/** The models a container was created with, from its `TTS_MODELS` env (a JSON list of `{name, path}`). */
function modelsFromEnv(raw: string | undefined): TtsModelSpec[] | null {
  try {
    const list = JSON.parse(raw ?? "") as { name?: unknown; path?: unknown }[];
    const out = list.flatMap((m) => (typeof m.name === "string" && typeof m.path === "string" ? [{ model: m.path, servedName: m.name }] : []));
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Live status: the in-memory deploy state, completed by what the container actually is (also after a deployer restart). */
export async function getTtsDeployStatus(): Promise<TtsDeployStatus> {
  let exists = false;
  let running = false;
  let live: { models: TtsModelSpec[] | null; device: TtsDevice | null } = { models: null, device: null };
  if (dockerAvailable()) {
    try {
      const res = await dockerInspect(ttsContainerName());
      if (res.status >= 200 && res.status < 300 && res.json && typeof res.json === "object") {
        const j = res.json as { State?: { Running?: boolean }; Config?: { Env?: string[] } };
        exists = true;
        running = j.State?.Running === true;
        const env = envMap(j.Config?.Env);
        const device = env.get("TTS_DEVICE");
        live = { models: modelsFromEnv(env.get("TTS_MODELS")), device: device === "cpu" || device === "cuda" ? device : null };
      }
    } catch {
      /* best effort */
    }
  }
  let phase: TtsDeployPhase = state.phase;
  let message = state.message;
  // No deploy in this process's memory: describe the container instead (the deployer may have restarted).
  if (phase === "idle" && exists) {
    phase = running ? "ready" : "stopped";
    message = running
      ? `Serving ${live.models?.map((m) => `"${m.servedName}"`).join(", ") ?? "a model"}`
      : "The text-to-speech engine is stopped (its container is kept).";
  }
  return {
    ...state,
    phase,
    message,
    models: state.models ?? live.models,
    device: state.device ?? live.device,
    container: { exists, running },
  };
}

function buildTtsEnv(req: ParsedTtsDeployRequest): string[] {
  return [
    `TTS_SERVER_PY=${TTS_SERVER_PY}`,
    `TTS_MODELS=${JSON.stringify(req.models.map((m) => ({ name: m.servedName, path: m.model })))}`,
    `TTS_DEVICE=${req.device}`,
    `TTS_THREADS=${req.threads}`,
    `TTS_PORT=${TTS_PORT}`,
    "HF_HOME=/root/.cache/huggingface",
    ...(req.device === "cuda" ? ["VLLM_ENABLE_CUDA_COMPATIBILITY=0"] : []),
    ...(req.hfToken ? [`HF_TOKEN=${req.hfToken}`] : []),
  ];
}

/**
 * One short synthesis per model, so each model's slow first request is made here and not by the first user (or the
 * first two eval workers). It also proves the whole path works: a model that loads but cannot speak rolls the deploy back.
 */
async function warmUpTts(servedNames: string[]): Promise<{ ok: true; ms: number } | { ok: false; reason: string }> {
  const started = Date.now();
  for (const name of servedNames) {
    try {
      const res = await fetch(ttsSpeechUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: name, input: "Halo.", response_format: "wav" }),
        signal: AbortSignal.timeout(warmupTimeoutMs()),
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
        return { ok: false, reason: `The text-to-speech engine started but its test sentence for "${name}" failed (HTTP ${res.status})${body ? `: ${body}` : ""}` };
      }
      await res.arrayBuffer().catch(() => null);
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      return {
        ok: false,
        reason: timedOut
          ? `The text-to-speech engine's test sentence for "${name}" did not finish within ${Math.round(warmupTimeoutMs() / 1000)}s`
          : `The text-to-speech engine's test sentence for "${name}" could not be sent: ${err instanceof Error ? err.message : "network error"}`,
      };
    }
  }
  return { ok: true, ms: Date.now() - started };
}

async function runTtsDeploy(req: ParsedTtsDeployRequest): Promise<void> {
  const containerName = ttsContainerName();
  const prevName = `${containerName}-prev`;
  try {
    const existing = await dockerInspect(containerName);
    const hasExisting = existing.status >= 200 && existing.status < 300 && !!existing.json && typeof existing.json === "object";
    const existingJson = hasExisting
      ? (existing.json as { Config?: { Image?: string }; NetworkSettings?: { Networks?: Record<string, unknown> } })
      : null;
    const image = ttsImage();
    const networkName = Object.keys(existingJson?.NetworkSettings?.Networks ?? {})[0] || DEFAULT_NETWORK;

    if ((await dockerInspectImage(image)).status !== 200) {
      state = { ...state, phase: "pulling", message: `Pulling image ${image} (first time only)…` };
      const pulled = await dockerPull(image);
      if (pulled.status >= 400) throw new Error(`Could not pull image ${image} (Docker ${pulled.status})`);
    }

    state = { ...state, phase: "starting", message: `Starting the text-to-speech engine (loading ${req.models.length === 1 ? "the model" : `${req.models.length} models`})…` };
    await dockerRemove(prevName).catch(() => {});
    let hadPrev = false;
    if (hasExisting) {
      await dockerStop(containerName, 20).catch(() => {});
      const ren = await dockerRename(containerName, prevName);
      if (ren.status >= 400) throw new Error(`Could not rename the existing ${containerName} for rollback (Docker ${ren.status})`);
      hadPrev = true;
    }

    const memory = ttsMemoryLimitBytes();
    // RestartPolicy "no" until healthy so a startup crash exits and triggers the rollback; promoted afterwards.
    const cfg = {
      Image: image,
      Entrypoint: ["/bin/sh", "-c", TTS_ENTRYPOINT],
      Cmd: [] as string[],
      Env: buildTtsEnv(req),
      ExposedPorts: { [`${TTS_PORT}/tcp`]: {} },
      HostConfig: {
        Binds: [`${HF_CACHE_VOL}:/root/.cache/huggingface`, `${TL_DATA_VOL}:/root/.transformerlab:ro`],
        RestartPolicy: { Name: "no" },
        Memory: memory,
        // Same value as Memory: no swap, so a model that outgrows the limit is stopped instead of slowing the whole host.
        MemorySwap: memory,
        NanoCpus: req.threads * 1_000_000_000,
        ...(req.device === "cuda" ? { IpcMode: "host", DeviceRequests: [{ Driver: "nvidia", Count: -1, Capabilities: [["gpu"]] }] } : {}),
      },
      NetworkingConfig: { EndpointsConfig: { [networkName]: { Aliases: TTS_ALIASES } } },
    };
    try {
      const created = await dockerCreate(containerName, cfg);
      if (created.status >= 400) {
        const detail = (created.json as { message?: string } | null)?.message || created.text.slice(0, 200);
        throw new Error(`Failed to create ${containerName} (Docker ${created.status}): ${detail}`);
      }
      const started = await dockerStart(containerName);
      if (started.status >= 400) throw new Error(`Failed to start ${containerName} (Docker ${started.status})`);
      const health = await waitForHealth(containerName, ttsHealthUrl(), HEALTH_TIMEOUT_MS(), { pollMs: POLL_MS(), what: "/health", engine: "text-to-speech engine" });
      if (!health.ok) {
        const logs = await dockerLogs(containerName, 80).catch(() => null);
        const tail = errorLine(logs?.text ?? "");
        throw new Error(`${health.reason}${tail ? `: ${tail}` : ""}`);
      }
      state = { ...state, message: "Warming up the models (first sentence)…" };
      const warm = await warmUpTts(req.models.map((m) => m.servedName));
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
      message: `Serving ${req.models.map((m) => `"${m.servedName}"`).join(", ")}`,
      error: null,
      finishedAt: new Date().toISOString(),
    };
  } catch (err) {
    state = {
      ...state,
      phase: "failed",
      message: null,
      error: err instanceof Error ? err.message : "Text-to-speech engine deploy failed",
      finishedAt: new Date().toISOString(),
    };
  } finally {
    releaseEngineOp();
  }
}

/** Validate, apply the guardrail, take the mutex and start the deploy in the background (the 202 payload). */
export async function startTtsDeploy(raw: unknown): Promise<TtsDeployStatus> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  const req = parseTtsDeployRequest(raw);
  const capacity = await getHostCapacity();
  // What the current text-to-speech container holds is given back when it is replaced.
  let freed = 0;
  const current = await getTtsDeployStatus();
  if (current.container.running) {
    freed = extractContainerMemoryBytes((await dockerStats(ttsContainerName()).catch(() => null))?.json as never);
  }
  const { violations } = evaluateTtsDeployGuardrails(capacity, req, freed);
  if (violations.length > 0) throw new DeployerError(violations.map((v) => v.message).join(" "), 409, violations);

  acquireEngineOp("deploy:tts");
  state = {
    phase: "starting",
    message: "Preparing the text-to-speech engine…",
    error: null,
    models: req.models,
    device: req.device,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  void runTtsDeploy(req);
  return getTtsDeployStatus();
}

/** Stop the text-to-speech engine and keep its container (so it can be started again without a new download). */
export async function stopTts(): Promise<TtsDeployStatus> {
  if (!dockerAvailable()) throw new DeployerError("Docker socket is not mounted in the deployer container.", 503);
  acquireEngineOp("stop:tts");
  try {
    const insp = await dockerInspect(ttsContainerName()).catch(() => null);
    if (!insp || insp.status !== 200) throw new DeployerError("There is no text-to-speech engine container to stop.", 404);
    // Not unless-stopped any more: a stopped engine must stay stopped when Docker restarts.
    await dockerUpdate(ttsContainerName(), { RestartPolicy: { Name: "no" } }).catch(() => {});
    await dockerStop(ttsContainerName(), 20);
    state = { ...state, phase: "stopped", message: "The text-to-speech engine is stopped (its container is kept).", error: null, warmupMs: undefined, finishedAt: new Date().toISOString() };
  } finally {
    releaseEngineOp();
  }
  return getTtsDeployStatus();
}
