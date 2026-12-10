/**
 * Finds the models a fine-tune saved in the Transformer Lab volume (runs inside `rantai-deployer`).
 *
 * Why here: the app cannot run shell commands on the Transformer Lab host except through the backend's export
 * sidecar, which only allows a few fixed scripts. A one-shot read-only helper container that mounts the Transformer
 * Lab volume does the same job without touching the backend: the same pattern as the Peregrine export probe.
 *
 * Two kinds, chosen by the route and never by input:
 *   - speech:   folders holding `rantai_speech.json` (the marker the Whisper trainer writes next to the weights),
 *               plus a few facts read from `config.json`, `generation_config.json` and the folder listing;
 *   - adapters: folders holding `adapter_config.json` (an unmerged LoRA adapter) and the base it was trained on.
 *
 * The helper has no network (`NetworkMode: none`) and a Tty, so its log is one raw stream that is safe to parse.
 * Every file is flattened onto one line behind a `@@` tag, so a file's content can never pose as the scan's own
 * structure. A marker that is not valid JSON is dropped and counted, never guessed from a folder name.
 */
import { DeployerError } from "@/lib/engine-deployer";
import { DEFAULT_TL_VOLUME, runHelperContainer } from "@/lib/serve-peregrine-deployer";
import { TL_MODEL_PATH_RE } from "@/lib/serve-speech-deployer";

export type TrainedScanKind = "speech" | "adapters";

/** The slice of a Whisper `generation_config.json` that shows whether a fine-tune still decodes like its base. */
export type TrainedSpeechGeneration = {
  max_length?: unknown;
  num_beams?: unknown;
  do_sample?: unknown;
  language?: unknown;
  task?: unknown;
  forced_decoder_ids?: unknown;
  decoder_start_token_id?: unknown;
  eos_token_id?: unknown;
  pad_token_id?: unknown;
  no_timestamps_token_id?: unknown;
  is_multilingual?: unknown;
  suppress_tokens_count?: number;
  begin_suppress_tokens?: unknown;
};

/** A fine-tuned speech model on disk, as read from its marker and a few neighbouring files. */
export type TrainedSpeechModelInfo = {
  jobId: string;
  /** The folder as the speech engine's container sees it (the volume is mounted at /root/.transformerlab there). */
  path: string;
  kind: "asr" | "tts";
  base: string;
  language: string | null;
  merged: boolean | null;
  werBefore: number | null;
  werAfter: number | null;
  createdAt: string | null;
  dtype: string | null;
  modelType: string | null;
  generation: TrainedSpeechGeneration;
  weightsBytes: number;
  files: string[];
};

/** A trained (unmerged) LoRA adapter on disk: its job, its folder, and the base it was trained on. */
export type TrainedAdapterInfo = { jobId: string; path: string; base: string };

export type TrainedScanResult<K extends TrainedScanKind> = {
  kind: K;
  scannedAt: string;
  models: K extends "speech" ? TrainedSpeechModelInfo[] : TrainedAdapterInfo[];
  /** More than 500 folders were found; only the first 500 are listed. */
  truncated: boolean;
  /** Markers that could not be read as JSON. */
  skipped: number;
};

const MAX_MODELS = 500;
const SCAN_TIMEOUT_MS = 60_000;
const CACHE_MS = 30_000;
const MAX_LOG_CHARS = 16 * 1024 * 1024;

/** Where a job's model folder must sit (after /tl is mapped to /root/.transformerlab). */
const TL_JOB_MODEL_PATH_RE =
  /^\/root\/\.transformerlab\/orgs\/[A-Za-z0-9._-]+\/workspace\/(?:experiments\/[A-Za-z0-9._-]+\/)?jobs\/([A-Za-z0-9-]+)\/models\/[A-Za-z0-9._-]+$/;

const GENERATION_KEYS = [
  "max_length",
  "num_beams",
  "do_sample",
  "language",
  "task",
  "forced_decoder_ids",
  "decoder_start_token_id",
  "eos_token_id",
  "pad_token_id",
  "no_timestamps_token_id",
  "is_multilingual",
  "begin_suppress_tokens",
] as const;

/**
 * The fixed scan, run by `sh -c` in the helper. `$KIND` is `speech` or `adapters` (set from the route, anything
 * else exits 2). Output is one tagged line per fact: @@MODEL, @@MARKER, @@FILE, @@SIZE, @@END, @@TRUNCATED.
 * `root` is where the volume is mounted in the helper; only the tests pass another one.
 */
export function buildTrainedScanScript(root = "/tl"): string {
  return [
    "set -eu",
    'case "$KIND" in speech) want=rantai_speech.json ;; adapters) want=adapter_config.json ;; *) exit 2 ;; esac',
    `find ${root}/orgs -mindepth 1 -maxdepth 10 -type f -name "$want" -path '*/jobs/*/models/*' 2>/dev/null | sort | {`,
    "  n=0",
    "  while IFS= read -r f; do",
    "    n=$((n+1))",
    `    if [ "$n" -gt ${MAX_MODELS} ]; then echo "@@TRUNCATED"; break; fi`,
    '    d=$(dirname "$f")',
    '    echo "@@MODEL $d"',
    "    printf '@@MARKER '; tr -d '\\r\\n' < \"$f\" | head -c 65536; echo",
    '    if [ "$KIND" = speech ]; then',
    "      for x in config.json generation_config.json; do",
    '        if [ -f "$d/$x" ]; then printf \'@@FILE %s \' "$x"; tr -d \'\\r\\n\' < "$d/$x" | head -c 262144; echo; fi',
    "      done",
    '      for x in "$d"/*; do',
    '        if [ -f "$x" ]; then',
    '          b=$(basename "$x")',
    '          case "$b" in *[!A-Za-z0-9._-]*) continue ;; esac',
    '          echo "@@SIZE $(stat -c %s "$x") $b"',
    "        fi",
    "      done",
    "    fi",
    '    echo "@@END"',
    "  done",
    "}",
  ].join("\n");
}

export const TRAINED_SCAN_SCRIPT = buildTrainedScanScript();

type Block = { path: string; marker: string | null; files: Map<string, string>; sizes: { bytes: number; name: string }[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

function tryParse(s: string | undefined): Record<string, unknown> | null {
  if (!s) return null;
  try {
    const v: unknown = JSON.parse(s);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

function toRootPath(dir: string): string | null {
  if (!dir.startsWith("/tl/")) return null;
  const path = `/root/.transformerlab/${dir.slice("/tl/".length)}`;
  return TL_JOB_MODEL_PATH_RE.test(path) ? path : null;
}

/**
 * Parse the scan's output. Pure: no I/O. Folders outside `jobs/<id>/models/<name>` are dropped; a marker that is not
 * valid JSON is dropped and counted in `skipped`; for speech, a marker whose `kind` is not asr or tts is dropped.
 */
export function parseTrainedScan<K extends TrainedScanKind>(
  text: string,
  kind: K
): { models: TrainedScanResult<K>["models"]; truncated: boolean; skipped: number } {
  const speech: TrainedSpeechModelInfo[] = [];
  const adapters: TrainedAdapterInfo[] = [];
  const seen = new Set<string>();
  let truncated = false;
  let skipped = 0;
  let cur: Block | null = null;

  const finish = (b: Block) => {
    const path = toRootPath(b.path);
    if (!path || seen.has(path)) return;
    const jobId = TL_JOB_MODEL_PATH_RE.exec(path)?.[1];
    if (!jobId) return;
    const marker = tryParse(b.marker ?? undefined);
    if (!marker) {
      skipped += 1;
      return;
    }
    if (kind === "adapters") {
      seen.add(path);
      adapters.push({ jobId, path, base: str(marker.base_model_name_or_path) ?? "" });
      return;
    }
    // A speech model must also be a path the speech engine will accept (the same check the deploy makes).
    if (!TL_MODEL_PATH_RE.test(path)) return;
    const k = marker.kind;
    if (k !== "asr" && k !== "tts") return;
    const config = tryParse(b.files.get("config.json"));
    const gen = tryParse(b.files.get("generation_config.json"));
    const generation: TrainedSpeechGeneration = {};
    if (gen) {
      for (const key of GENERATION_KEYS) if (key in gen) (generation as Record<string, unknown>)[key] = gen[key];
      if (Array.isArray(gen.suppress_tokens)) generation.suppress_tokens_count = gen.suppress_tokens.length;
    }
    seen.add(path);
    speech.push({
      jobId,
      path,
      kind: k,
      base: str(marker.base) ?? "",
      language: str(marker.language),
      merged: bool(marker.merged),
      werBefore: num(marker.wer_before),
      werAfter: num(marker.wer_after),
      createdAt: str(marker.created_at),
      dtype: str(config?.dtype) ?? str(config?.torch_dtype) ?? str(marker.dtype),
      modelType: str(config?.model_type),
      generation,
      weightsBytes: b.sizes.filter((s) => s.name.endsWith(".safetensors")).reduce((sum, s) => sum + s.bytes, 0),
      files: b.sizes.map((s) => s.name),
    });
  };

  for (const raw of text.split(/\r?\n/)) {
    if (!raw.startsWith("@@")) continue;
    if (raw === "@@TRUNCATED") {
      truncated = true;
    } else if (raw.startsWith("@@MODEL ")) {
      if (cur) skipped += 1; // the previous block never ended (the output was cut)
      cur = { path: raw.slice("@@MODEL ".length).trim(), marker: null, files: new Map(), sizes: [] };
    } else if (!cur) {
      continue;
    } else if (raw.startsWith("@@MARKER ")) {
      cur.marker = raw.slice("@@MARKER ".length);
    } else if (raw.startsWith("@@FILE ")) {
      const rest = raw.slice("@@FILE ".length);
      const sp = rest.indexOf(" ");
      if (sp > 0) cur.files.set(rest.slice(0, sp), rest.slice(sp + 1));
    } else if (raw.startsWith("@@SIZE ")) {
      const m = /^@@SIZE (\d+) ([A-Za-z0-9._-]+)$/.exec(raw.trim());
      if (m) cur.sizes.push({ bytes: Number(m[1]), name: m[2]! });
    } else if (raw.trim() === "@@END") {
      finish(cur);
      cur = null;
    }
  }
  if (cur) skipped += 1;
  const models = (kind === "speech" ? speech : adapters) as TrainedScanResult<K>["models"];
  return { models, truncated, skipped };
}

const cache = new Map<TrainedScanKind, { at: number; value: TrainedScanResult<TrainedScanKind> }>();
const inflight = new Map<TrainedScanKind, Promise<TrainedScanResult<TrainedScanKind>>>();

export function _resetTrainedScanForTest() {
  cache.clear();
  inflight.clear();
}

async function runScan<K extends TrainedScanKind>(kind: K): Promise<TrainedScanResult<K>> {
  const volume = process.env.TRAINED_SCAN_TL_VOLUME?.trim() || DEFAULT_TL_VOLUME;
  let out: { code: number; logs: string };
  try {
    out = await runHelperContainer(`rantai-trained-scan-${kind}`, TRAINED_SCAN_SCRIPT, [`KIND=${kind}`], [`${volume}:/tl:ro`], SCAN_TIMEOUT_MS, {
      tail: "all",
      tty: true,
      networkNone: true,
      maxLogBytes: MAX_LOG_CHARS,
    });
  } catch (err) {
    throw new DeployerError(`Could not scan the Transformer Lab volume: ${err instanceof Error ? err.message : "helper container failed"}`, 502);
  }
  if (out.code !== 0) {
    throw new DeployerError(`Could not scan the Transformer Lab volume: the helper exited with code ${out.code}${out.logs.trim() ? ` (${out.logs.trim().slice(-160)})` : ""}`, 502);
  }
  const parsed = parseTrainedScan(out.logs, kind);
  return { kind, scannedAt: new Date().toISOString(), ...parsed };
}

/**
 * Scan the Transformer Lab volume for trained models of one kind. The answer is cached for 30 s and callers that
 * arrive while a scan is running wait for that same scan (one helper container at most per kind). Read-only: it does
 * not take the deploy lock, so it never blocks a deploy. A failure is not cached.
 */
export function scanTrainedModels<K extends TrainedScanKind>(kind: K): Promise<TrainedScanResult<K>> {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.value as TrainedScanResult<K>);
  const running = inflight.get(kind);
  if (running) return running as Promise<TrainedScanResult<K>>;
  const p = runScan(kind)
    .then((value) => {
      cache.set(kind, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      inflight.delete(kind);
    });
  inflight.set(kind, p);
  return p;
}
