import { runHostScript } from "@/lib/host-runner";
import { type LocatedModels, locateTrained } from "@/lib/trained-locator";
import type { TrainedSpeechModelInfo } from "@/lib/serve-trained-models";

export type { TrainedSpeechModelInfo };

/**
 * A fine-tuned speech model on disk: the job that made it, its directory as the speech engine's container sees it
 * (the Transformer Lab data volume is mounted at /root/.transformerlab there), what kind of model it is and the
 * base it was trained from. Read from the `rantai_speech.json` marker the trainer writes next to the weights, never
 * guessed from a folder name.
 */
export type TrainedSpeechModel = { jobId: string; path: string; kind: "asr" | "tts"; base: string };

// Same locator as trained-adapters.ts. The marker is flattened first so it parses whether it is one line or pretty-printed.
const LIST_CMD =
  `find "$HOME/.transformerlab/orgs" -path '*jobs/*/models/*' -name rantai_speech.json 2>/dev/null ` +
  `| while IFS= read -r f; do ` +
  `j=$(tr -d '\\n' < "$f"); ` +
  `k=$(printf '%s' "$j" | sed -n 's/.*"kind"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p'); ` +
  `b=$(printf '%s' "$j" | sed -n 's/.*"base"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p'); ` +
  `printf '%s|%s|%s\\n' "$k" "$b" "$(dirname "$f")"; done`;

const TL_ROOT = "/root/.transformerlab";

/** Parse the `kind|base|dir` lines the locator prints. Unknown kinds and paths that are not a job's model are dropped. */
export function parseTrainedSpeechModels(stdout: string): TrainedSpeechModel[] {
  const seen = new Set<string>();
  const out: TrainedSpeechModel[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split("|");
    if (parts.length < 3) continue;
    const kind = parts[0];
    const base = parts[1] ?? "";
    const dir = parts.slice(2).join("|");
    if (kind !== "asr" && kind !== "tts") continue;
    const m = /(?:^|\/)\.transformerlab(\/orgs\/[A-Za-z0-9._-]+\/workspace\/experiments\/[A-Za-z0-9._-]+\/jobs\/([A-Za-z0-9-]+)\/models\/[A-Za-z0-9._-]+)$/.exec(dir);
    if (!m) continue;
    const path = `${TL_ROOT}${m[1]}`;
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ jobId: m[2]!, path, kind, base });
  }
  return out;
}

async function listViaHostRunner(): Promise<TrainedSpeechModel[]> {
  const { stdout } = await runHostScript(LIST_CMD, [], { timeoutMs: 20_000 });
  return parseTrainedSpeechModels(stdout);
}

/**
 * Where the fine-tuned speech models are, read from each model's `rantai_speech.json` marker. Through the deployer
 * when there is one (it also reports dtype, WER and size); the shell locator only outside sidecar mode. An `error`
 * means the look failed: callers show it instead of "no models".
 */
export async function locateTrainedSpeechModels(): Promise<LocatedModels<TrainedSpeechModelInfo>> {
  return locateTrained<TrainedSpeechModelInfo>("/models/trained/speech", async () =>
    (await listViaHostRunner()).map((m) => ({
      ...m,
      language: null,
      merged: null,
      werBefore: null,
      werAfter: null,
      createdAt: null,
      dtype: null,
      modelType: null,
      generation: {},
      weightsBytes: 0,
      files: [],
    }))
  );
}

/** The models only (an error counts as none). Kept for callers that do not need to tell the two apart. */
export async function listTrainedSpeechModels(): Promise<TrainedSpeechModelInfo[]> {
  return (await locateTrainedSpeechModels()).models;
}
