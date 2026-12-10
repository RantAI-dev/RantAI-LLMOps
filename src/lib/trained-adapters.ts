import { runHostScript } from "@/lib/host-runner";
import { type LocatedModels, locateTrained } from "@/lib/trained-locator";

/** A trained (unmerged) LoRA adapter on disk: its job, its directory, and the base it was trained on. */
export type TrainedAdapter = { jobId: string; path: string; base: string };

// List trained (unmerged) adapters on disk: through rantai-deployer (it reads the Transformer Lab volume), or, in
// local/docker/WSL development, with the old shell locator on the backend host runner. If neither is available the
// UI falls back to the manual "attach by path" form.
const LIST_CMD =
  `find "$HOME/.transformerlab/orgs" -path '*jobs/*/models/*' -name adapter_config.json 2>/dev/null ` +
  `| while IFS= read -r f; do ` +
  `b=$(sed -n 's/.*"base_model_name_or_path"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$f" | head -1); ` +
  `printf '%s|%s\\n' "$b" "$(dirname "$f")"; done`;

async function listViaHostRunner(): Promise<TrainedAdapter[]> {
  const { stdout } = await runHostScript(LIST_CMD, [], { timeoutMs: 20_000 });
  const seen = new Set<string>();
  const out: TrainedAdapter[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const s = line.trim();
    const bar = s.indexOf("|");
    if (bar < 0) continue;
    const base = s.slice(0, bar);
    const path = s.slice(bar + 1);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const m = /jobs\/([^/]+)\/models\//.exec(path);
    out.push({ jobId: m?.[1] ?? path, path, base });
  }
  return out;
}

/** Trained adapters on disk, through the deployer when there is one. An `error` means the look failed (not "none"). */
export async function locateTrainedAdapters(): Promise<LocatedModels<TrainedAdapter>> {
  return locateTrained<TrainedAdapter>("/models/trained/adapters", listViaHostRunner);
}

export async function listTrainedAdapters(): Promise<TrainedAdapter[]> {
  return (await locateTrainedAdapters()).models;
}
