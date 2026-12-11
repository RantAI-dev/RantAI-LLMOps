/**
 * Server-only helpers for the Fine-tune feature (`/api/finetune/*`).
 *
 * Built on Transformer Lab's training API. v0.40.0 paradigm (compute providers):
 * create/reuse an experiment → launch a GitHub-hosted trainer task on the local
 * compute provider (`POST /compute_provider/providers/{id}/launch/`) → poll the
 * resulting REMOTE job. We use the `unsloth-llm-train` gallery trainer, which is
 * memory-efficient (4-bit + LoRA) and well-suited to small GPUs.
 *
 * Key differences from the old (v0.30.3) plugin flow:
 *  - The trainer pulls the base model AND dataset straight from Hugging Face by
 *    id at runtime (`FastLanguageModel.from_pretrained` / `load_dataset`), so the
 *    `baseModel`/`dataset` values must be HF-resolvable ids — they are NOT read
 *    from TL's local workspace.
 *  - Hyperparameters travel in the launch `parameters` map and reach the trainer
 *    via `lab.get_config()`. The trainer DOES honour `max_steps`.
 *  - The trainer saves a fused model via `lab.save_model(...)` into the job's
 *    artifacts; progress/log stream to the job via the `lab` SDK.
 */
import { isVitsTtsBase, TTS_VITS_DEFAULT_MODEL, vitsLanguageOf } from "@/lib/tts-base";
import { runHostScript, runHostScriptStream } from "@/lib/host-runner";
import {
  fetchDownloaded,
  type CatalogModel,
  type FineTunedModel,
} from "@/lib/models-catalog";
import { listOllamaModels } from "@/lib/ollama";
import { putObject } from "@/lib/s3";
import { launchProviderTask } from "@/lib/tl-provider";
import { assertDatasetRef, assertJobId, assertModelId, assertTag } from "@/lib/validate";
import { speechTask } from "@/lib/model-capabilities";
import { ASR_BASE_OPTIONS, ASR_DEFAULT_MODEL } from "@/lib/asr-models";
import { tlFetch, unwrapList } from "@/lib/tl-fetch";
import { allExperimentIds, createTlExperiment, resolveJobExperiment } from "@/lib/tasks-server";
import { logServerError } from "@/lib/log";
import {
  DatasetInputError,
  buildTextReport,
  detectFormat,
  jsonArrayToJsonl,
  stripBom,
  textMessagesProblem,
  toJsonl,
  type TextReport,
  type TextSchema,
} from "@/lib/dataset-ingest";
import { decisionEvalSetExists, saveDecisionEvalSet, type DecisionEvalSetSource } from "@/lib/decision-eval-set-store";
import {
  decisionDatasetProblem,
  validDecisionJsonl,
  validateDecisionJsonl,
  type DecisionDatasetReport,
} from "@/lib/decision-schema";
import type { VlmReport } from "@/lib/vlm-schema";

export { fetchAdaptors } from "@/lib/models-catalog";
export { DatasetInputError, csvToJsonl, normalizeJsonl } from "@/lib/dataset-ingest";

/** All fine-tuning runs live under one experiment so jobs are easy to list. */
export { FINETUNE_EXPERIMENT } from "@/lib/tl-constants";
import { FINETUNE_EXPERIMENT } from "@/lib/tl-constants";

/** Upstream Transformer Lab gallery — still the source for the GRPO and TTS
 *  trainers below, which we run unmodified. */
const UPSTREAM_GITHUB_URL = "https://github.com/transformerlab/transformerlab-app";

/**
 * The SFT trainer the local compute provider clones and runs — a RantAI fork in
 * THIS repo under `trainers/`, not the upstream gallery. Upstream hardcoded
 * `load_in_4bit=True`, an `adamw_8bit` optimizer, and a fallback to a 3-row
 * placeholder dataset when loading failed. All three are wrong on a GB10 (128 GB
 * unified memory makes 4-bit pointless, and bitsandbytes kernels are reported to
 * stall on sm_121) and all three failed silently — a run looked green either way.
 * See trainers/README.md. The `run`/`setup` mirror its `task.yaml`; the provider
 * builds a fresh uv venv from `setup`.
 *
 * NOTE: Transformer Lab clones the repo's DEFAULT BRANCH, so a trainer edit only
 * takes effect once it is merged to `main` and pushed.
 */
const TRAINER_GITHUB_URL = "https://github.com/RantAI-dev/RantAI-LLMOps";
const TRAINER_GITHUB_DIR = "trainers/unsloth-llm-train";
// s3fs is what lets a dataset be pulled straight from MinIO/S3 (see the trainer's
// _load_training_dataset) instead of having to be published to the HF Hub first.
const TRAINER_SETUP =
  "uv pip install unsloth==2025.12.5 transformers==4.57.3 torch==2.10.0 datasets huggingface-hub wandb s3fs";
const TRAINER_RUN = "python unsloth-llm-train/train.py";

/**
 * Unsloth GRPO (RL) trainer — reasoning fine-tune. It teaches the model to emit
 * `<reasoning>…</reasoning><answer>…</answer>`, rewarded by whether the extracted
 * answer matches the dataset's answer field (+ format correctness). Same launch
 * mechanism as SFT — just a different gallery trainer + `parameters` shape.
 */
const GRPO_GITHUB_DIR = "api/transformerlab/galleries/examples/unsloth-grpo-train";
const GRPO_SETUP =
  "uv pip install trl==0.24.0 bitsandbytes==0.49.2 unsloth==2026.3.3 unsloth-zoo==2026.3.1 datasets==4.3.0 torch==2.10.0";
const GRPO_RUN = "python unsloth-grpo-train/train.py";

/**
 * Unsloth text-to-speech trainer — LoRA-tunes an Orpheus/CSM audio model on a
 * dataset of (audio, text) pairs. Same launch mechanism as SFT/GRPO. NOTE: the
 * default `unsloth/orpheus-3b-0.1-ft` is a 3B audio model — the trainer's own
 * task.yaml asks for an RTX 3090; it will OOM on ~6 GB GPUs. Wired so it's
 * selectable + correct; running it to completion needs a bigger GPU.
 */
const TTS_GITHUB_DIR = "api/transformerlab/galleries/examples/unsloth-text-to-speech-train";
// Diverges from upstream's task.yaml on purpose — upstream's combination cannot
// install here at all. It asks for an UNPINNED `unsloth` plus
// `transformers==4.52.3`, and on aarch64 that resolves to unsloth v2025.5.9,
// which depends on xformers v0.0.35. xformers ships no aarch64 wheel, so uv
// builds it from source against the image's CUDA 12.8 while torch is cu130:
// "The detected CUDA version (12.8) mismatches ... compile PyTorch (13.0)".
//
// Pinning unsloth to GRPO's version fixes that, but then the transformers pin
// becomes unsatisfiable (unsloth 2026.3.3 wants >4.57). So the pin goes: it was
// what forced the old unsloth in the first place. Same stack as GRPO, which is
// the one combination proven to install on this box.
// datasets stays on 3.x HERE, unlike GRPO. 4.x decodes an Audio column through
// torchcodec, and torchcodec's prebuilt wheel is compiled against a different
// torch than the 2.10.0 we install: the job dies with
// "libtorchcodec_image.so: undefined symbol: torch_from_blob". Chasing a
// torchcodec build that matches torch 2.10 on aarch64 is a fight with no prize —
// 3.x reads the same audio through soundfile, which is already in this list and
// has an aarch64 wheel. The 4.3.0 pin was only ever there to match GRPO's.
const TTS_SETUP =
  "uv pip install unsloth==2026.3.3 unsloth-zoo==2026.3.1 snac librosa soundfile datasets==3.6.0 torch==2.10.0";
const TTS_RUN = "python unsloth-text-to-speech-train/train.py";
/** Orpheus TTS base model — the trainer's default; shown as a base option in TTS mode. */
export const TTS_DEFAULT_MODEL = "unsloth/orpheus-3b-0.1-ft";
export const TTS_DEFAULT_ARCHITECTURE = "OrpheusForConditionalGeneration";

/**
 * Decision-model trainer (System One / Jev-style typed decisions) — a RantAI trainer in THIS repo,
 * `trainers/unsloth-decision-train`. It turns a language model into a model that scores the options
 * of typed questions (noul / choice / score) and returns a calibrated probability instead of text.
 * Its `setup` mirrors the trainer's task.yaml (a recipe validated on the GB10 on 2026-10-22:
 * torch AND torchvision from the cu130 index, unsloth from a pinned git sha because the PyPI
 * release lags the decision code, bitsandbytes which unsloth_zoo needs even for 16-bit LoRA).
 * transformers/trl/peft/accelerate are pinned because a job venv starts from Transformer Lab's
 * base packages (transformers 4.57.1, trl 0.18.2, accelerate 1.3.0), and uv leaves an installed
 * package alone when it already satisfies unsloth's range: Qwen3.5 then fails with "needs
 * transformers 5.2.0" (seen on the first integration run, 2026-10-22).
 *
 * Jobs are tagged subtype "DECISION", NOT "TRAIN": everything that treats a TRAIN job as a chat
 * LoRA adapter (GGUF export to Ollama, adapter attach to vLLM, benchmark picker) must not see them.
 *
 * Like every trainer here it is cloned from the repo's default branch. To try it from a feature
 * branch first, set DECISION_TRAINER_BRANCH on the frontend (read per launch, not at import).
 */
const DECISION_GITHUB_DIR = "trainers/unsloth-decision-train";
const DECISION_SETUP =
  "uv pip install --index-url https://download.pytorch.org/whl/cu130 " +
  "--extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match " +
  '"torch==2.10.0+cu130" "torchvision==0.25.0+cu130" ' +
  "&& uv pip install --index-strategy unsafe-best-match " +
  '"unsloth==2026.10.8" "unsloth_zoo==2026.10.8" ' +
  '"transformers==5.17.0" "trl==1.15.0" "peft==0.21.2" "accelerate==1.15.0" "bitsandbytes==0.50.2" ' +
  "datasets huggingface-hub s3fs";
const DECISION_RUN = "python unsloth-decision-train/train.py";
/** job_data.subtype of a decision-model training job. */
export const DECISION_SUBTYPE = "DECISION";
/** Default base for a decision model: the one base with a complete train→GGUF→serve path. */
export const DECISION_DEFAULT_MODEL = "unsloth/Qwen3.5-2B";

/**
 * Vision-language trainer — a RantAI trainer in THIS repo, `trainers/unsloth-vision-train`
 * (FastVisionModel + SFTTrainer on image+text rows). Its `setup` mirrors the trainer's task.yaml: the
 * stack of the decision trainer (proven on the GB10) plus pillow for the images. Jobs are tagged subtype
 * "VISION", NOT "TRAIN": a vision adapter carries a processor and may touch the vision tower, so the
 * text-adapter paths (GGUF export to Ollama, adapter attach, benchmark picker) must not see it.
 * Like every trainer here it is cloned from the default branch; to try it from a feature branch first set
 * VISION_TRAINER_BRANCH on the frontend (read per launch, not at import).
 */
export const VISION_GITHUB_DIR = "trainers/unsloth-vision-train";
export const VISION_SETUP =
  "uv pip install --index-url https://download.pytorch.org/whl/cu130 " +
  "--extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match " +
  '"torch==2.10.0+cu130" "torchvision==0.25.0+cu130" ' +
  "&& uv pip install --index-strategy unsafe-best-match " +
  '"unsloth==2026.10.8" "unsloth_zoo==2026.10.8" ' +
  '"transformers==5.17.0" "trl==1.15.0" "peft==0.21.2" "accelerate==1.15.0" "bitsandbytes==0.50.2" ' +
  "datasets huggingface-hub pillow s3fs";
export const VISION_RUN = "python unsloth-vision-train/train.py";
/** job_data.subtype of a vision fine-tune job. */
export const VISION_SUBTYPE = "VISION";
/** Default base for a vision fine-tune: the one that trains next to production in 16 GB free (box test, 6 Nov 2026). */
export const VISION_DEFAULT_MODEL = "aisingapore/Gemma-SEA-LION-v4-4B-VL";

/**
 * Speech-recognition trainer (Whisper) — a RantAI trainer in THIS repo, `trainers/whisper-asr-train`
 * (Transformers + PEFT LoRA, merged into a whole model at the end, no Unsloth). Its `setup` is a copy of the
 * `setup` line of the trainer's task.yaml: the torch/transformers/peft stack proven on the GB10 by the vision
 * trainer, `datasets` pinned to 3.6.0 on purpose (4.x decodes Audio through torchcodec, broken on aarch64 +
 * torch 2.10; this trainer reads audio with soundfile and resamples with soxr). Never add torchaudio, torchcodec,
 * librosa or evaluate here. Jobs are tagged subtype "ASR", NOT "TRAIN": the text-adapter paths (GGUF export,
 * adapter attach, benchmark picker) must not see them. Cloned from the default branch like every trainer; to
 * try it from a feature branch first set ASR_TRAINER_BRANCH on the frontend (read per launch, not at import).
 */
export const ASR_GITHUB_DIR = "trainers/whisper-asr-train";
export const ASR_SETUP =
  "uv pip install --index-url https://download.pytorch.org/whl/cu130 --extra-index-url https://pypi.org/simple " +
  // torchvision from the same index: the Transformer Lab venv ships a CPU torchvision, and transformers imports it,
  // which fails with "operator torchvision::nms does not exist" next to torch 2.10+cu130 (seen on the box).
  '--index-strategy unsafe-best-match "torch==2.10.0+cu130" "torchvision==0.25.0+cu130" ' +
  // The venv also ships a CPU torchaudio, which transformers imports and which cannot load next to torch 2.10+cu130
  // ("Could not load this library: libtorchaudio"). Whisper needs neither it nor torchcodec: audio is read with soundfile.
  '&& (uv pip uninstall torchaudio || true) ' +
  '&& uv pip install --index-strategy unsafe-best-match "transformers==5.17.0" "peft==0.21.2" "accelerate==1.15.0" ' +
  '"datasets==3.6.0" soundfile soxr huggingface-hub s3fs safetensors';
export const ASR_RUN = "python whisper-asr-train/train.py";
/** job_data.subtype of a speech-recognition fine-tune job. */
export const ASR_SUBTYPE = "ASR";
export { ASR_BASE_OPTIONS, ASR_DEFAULT_MODEL };

/**
 * Text-to-speech trainer for MMS-TTS (VITS) — a RantAI trainer in THIS repo, `trainers/vits-tts-train`: a plain
 * PyTorch GAN loop around the Meta generator + discriminator (code adapted from ylacombe/finetune-hf-vits, MIT),
 * one speaker, 16 kHz, the whole model saved at the end. `setup` is a copy of the trainer's task.yaml: the same
 * torch/transformers stack as the ASR trainer (no torchaudio, torchcodec, librosa, phonemizer), `datasets` on 3.6.0,
 * plus Cython and setuptools for the monotonic-align extension the trainer builds when the job starts.
 * Jobs are tagged subtype "TTS", NOT "TRAIN": the text-adapter paths must not see them. Cloned from the default
 * branch; to try a feature branch set TTS_TRAINER_BRANCH on the frontend (read per launch, not at import).
 * Orpheus/CSM bases keep using the gallery trainer above.
 */
export const VITS_TTS_DIR = "trainers/vits-tts-train";
export const VITS_TTS_SETUP =
  "uv pip install --index-url https://download.pytorch.org/whl/cu130 --extra-index-url https://pypi.org/simple " +
  '--index-strategy unsafe-best-match "torch==2.10.0+cu130" "torchvision==0.25.0+cu130" ' +
  "&& (uv pip uninstall torchaudio || true) " +
  '&& uv pip install --index-strategy unsafe-best-match "transformers==5.17.0" "accelerate==1.15.0" ' +
  '"datasets==3.6.0" soundfile soxr huggingface-hub safetensors Cython numpy setuptools';
export const VITS_TTS_RUN = "python vits-tts-train/train.py";
/** job_data.subtype of a VITS text-to-speech fine-tune job. */
export const TTS_SUBTYPE = "TTS";
export { TTS_VITS_DEFAULT_MODEL };

export type FinetuneDataset = {
  id: string;
  name: string;
  description?: string;
  sizeMb: number | null;
  downloaded: boolean;
};

export type FinetuneOptions = {
  models: CatalogModel[]; // trainable (non-GGUF) downloaded models
  datasets: FinetuneDataset[];
};

export type TrainingJob = {
  id: string;
  name: string;
  status: string; // QUEUED | RUNNING | COMPLETE | FAILED | STOPPED
  progress: number;
  model?: string;
  dataset?: string;
  adaptorName?: string;
  /** "decision" for a decision-model job (listed with fine-tunes, but never exportable as a chat adapter). */
  kind?: "decision" | "vision" | "tts" | "asr";
};

/**
 * Recommended base models to fine-tune. v0.40.0 trains from Hugging Face by id
 * (the trainer pulls the model at runtime), so these aren't "downloaded" — they
 * just need to be HF-resolvable. Kept small enough to QLoRA on a ~6 GB GPU.
 */
export const RECOMMENDED_MODELS: CatalogModel[] = [
  {
    id: "unsloth/Qwen2.5-0.5B-Instruct",
    name: "Qwen2.5 0.5B Instruct",
    architecture: "Qwen2ForCausalLM",
    sizeMb: 1000,
    isGguf: false,
    downloaded: false,
  },
  {
    id: "unsloth/Qwen2.5-1.5B-Instruct",
    name: "Qwen2.5 1.5B Instruct",
    architecture: "Qwen2ForCausalLM",
    sizeMb: 3000,
    isGguf: false,
    downloaded: false,
  },
  {
    id: "unsloth/Llama-3.2-1B-Instruct",
    name: "Llama 3.2 1B Instruct",
    architecture: "LlamaForCausalLM",
    sizeMb: 2500,
    isGguf: false,
    downloaded: false,
  },
  {
    id: "HuggingFaceTB/SmolLM-135M-Instruct",
    name: "SmolLM 135M Instruct",
    architecture: "LlamaForCausalLM",
    sizeMb: 270,
    isGguf: false,
    downloaded: false,
  },
];

/** Small, instruction-style datasets that fine-tune quickly on modest GPUs. */
export const RECOMMENDED_DATASETS: FinetuneDataset[] = [
  {
    id: "Trelis/touch-rugby-rules",
    name: "Touch Rugby Rules",
    description: "10 Q&A rows — tiny, finishes in seconds. Great for a first run.",
    sizeMb: 0.1,
    downloaded: false,
  },
  {
    id: "tatsu-lab/alpaca",
    name: "Alpaca (52k)",
    description: "Classic instruction-following dataset.",
    sizeMb: 24,
    downloaded: false,
  },
  {
    id: "databricks/databricks-dolly-15k",
    name: "Dolly 15k",
    description: "Open instruction-following records.",
    sizeMb: 13,
    downloaded: false,
  },
];

type TlDataset = {
  dataset_id?: string;
  size?: number | null;
  json_data?: { description?: string };
  /** Only the online demo sends these two (a real Transformer Lab list has neither). */
  rows?: number;
  format?: string;
};

/** Datasets present on disk (TL `/data/list`) — includes user-created ones. */
export async function fetchLocalDatasets(): Promise<TlDataset[]> {
  // Deliberately NOT caught. An empty list here reaches the page as "you have
  // no datasets", which during an outage is a lie the reader cannot detect.
  // /api/datasets/list turns the rejection into a 502 the UI can show.
  const res = await tlFetch(`/data/list`);
  if (!res.ok) throw new Error(`data/list ${res.status}`);
  const rows = (await res.json()) as TlDataset[];
  return Array.isArray(rows) ? rows.filter((r) => r.dataset_id) : [];
}

/** Lean dataset row shape for the Dataset Registry page. */
export type TlDatasetRow = {
  id: string;
  description: string;
  sizeMb: number | null;
  /** Demo only: row count and format label. Absent on a real box, where the list knows neither. */
  rows?: number;
  format?: string;
};

/** Real datasets on disk, shaped for the Dataset Registry. */
export async function listTlDatasets(): Promise<TlDatasetRow[]> {
  const rows = await fetchLocalDatasets();
  return rows.map((d) => ({
    id: d.dataset_id as string,
    description: d.json_data?.description || "",
    sizeMb: typeof d.size === "number" && d.size > 0 ? d.size / (1024 * 1024) : null,
    ...(process.env.NEXT_PUBLIC_DEMO_MODE === "true" && typeof d.rows === "number" ? { rows: d.rows, ...(d.format ? { format: d.format } : {}) } : {}),
  }));
}

export type DatasetPreview = { columns: string[]; rows: Array<Record<string, string>> };

/**
 * Real rows from a dataset (TL `/data/preview`). TL returns column-oriented
 * data (`{ data: { columns: { col: [values] } } }`); we transpose it into row
 * objects and stringify cell values so the UI can render arbitrary schemas. Image cells come
 * back from TL as `data:image/jpeg;base64,...` strings and stay that way: the detail view renders them as <img>.
 */
export async function previewTlDataset(id: string, limit = 25): Promise<DatasetPreview> {
  const res = await tlFetch(
    `/data/preview?dataset_id=${encodeURIComponent(id)}&limit=${limit}`
  );
  if (!res.ok) throw new Error(`preview ${res.status}`);
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    data?: { columns?: Record<string, unknown[]> };
  };
  const cols = body.data?.columns ?? {};
  const columns = Object.keys(cols);
  if (columns.length === 0) return { columns: [], rows: [] };
  const n = Math.max(0, ...columns.map((c) => (Array.isArray(cols[c]) ? cols[c].length : 0)));
  const rows: Array<Record<string, string>> = [];
  for (let i = 0; i < n; i++) {
    const row: Record<string, string> = {};
    for (const c of columns) {
      const v = (cols[c] as unknown[])[i];
      row[c] = v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    }
    rows.push(row);
  }
  return { columns, rows };
}

/** Form data for the Fine-tune page: trainable models + datasets (local + recommended). */
export async function fetchFinetuneOptions(): Promise<FinetuneOptions> {
  const [downloaded, local] = await Promise.all([fetchDownloaded(), fetchLocalDatasets()]);
  // Trainable bases = downloaded safetensors models (exclude GGUF and our own
  // TransformerLab/ fused outputs) PLUS recommended HF bases. v0.40.0 pulls the
  // base from HF at train time, so the recommended ones are usable even though
  // they aren't on disk — without them the picker is empty on a fresh workspace.
  const local_bases = downloaded.filter((m) => !m.isGguf && !m.id.startsWith("TransformerLab/"));
  const haveIds = new Set(local_bases.map((m) => m.id));
  const models = [...local_bases, ...RECOMMENDED_MODELS.filter((m) => !haveIds.has(m.id))];

  const localIds = new Set(local.map((d) => d.dataset_id));
  // User-created / downloaded datasets first (all ready to use)...
  const localDatasets: FinetuneDataset[] = local.map((d) => ({
    id: d.dataset_id as string,
    name: d.dataset_id as string,
    description: d.json_data?.description || undefined,
    sizeMb: typeof d.size === "number" && d.size > 0 ? d.size / (1024 * 1024) : null,
    downloaded: true,
  }));
  // ...then recommended ones not already local.
  const recommended = RECOMMENDED_DATASETS.filter((d) => !localIds.has(d.id)).map((d) => ({
    ...d,
    downloaded: false,
  }));

  return { models, datasets: [...localDatasets, ...recommended] };
}

/** Delete a local dataset (TL `/data/delete`). Returns whether TL accepted it. */
export async function deleteDataset(datasetId: string): Promise<boolean> {
  try {
    const res = await tlFetch(`/data/delete?dataset_id=${encodeURIComponent(datasetId)}`);
    return res.ok;
  } catch {
    return false;
  }
}

/** Slugify a dataset name into a safe id/path segment (shared by both stores). */
export function slugifyDatasetName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/**
 * Create the Transformer Lab dataset `id` and upload `files` into it. The slug is lossy
 * ("My Data!" and "my-data" both → "my-data"), so it refuses to silently clobber an existing
 * dataset and asks the user to rename/delete first.
 */
async function createLocalTlDataset(
  id: string,
  files: Array<{ filename: string; content: string }>
): Promise<void> {
  const existing = await fetchLocalDatasets();
  if (existing.some((d) => d.dataset_id === id)) {
    throw new DatasetInputError(`Dataset "${id}" already exists. Use another name or delete it first.`);
  }

  const created = await tlFetch(`/data/new?dataset_id=${encodeURIComponent(id)}`);
  const cData = (await created.json().catch(() => ({}))) as { status?: string; message?: string };
  if (!created.ok || cData.status === "error") {
    throw new Error(cData.message || `Could not create dataset (${created.status})`);
  }

  const form = new FormData();
  for (const f of files) {
    form.append("files", new Blob([f.content], { type: "application/jsonl" }), f.filename);
  }
  let up: Response | null = null;
  try {
    up = await tlFetch(`/data/fileupload?dataset_id=${encodeURIComponent(id)}`, { method: "POST", body: form });
  } finally {
    // An empty dataset left behind would be picked (and reused) by name and fail every job on it.
    if (!up?.ok) await deleteDataset(id);
  }
  if (!up.ok) throw new Error(`Dataset upload failed (${up.status})`);
}

/** Where a new dataset is stored: the Transformer Lab workspace, or an S3/MinIO bucket (`s3://` ref). */
export type DatasetDestination = { kind: "workspace" } | { kind: "s3"; bucket: string; prefix?: string };

/** "vision" datasets (JSONL + images) are not stored by `ingestDataset`: see `completeVisionDataset` in vision-dataset.ts. */
export type IngestKind = "text" | "decision" | "vision";

export type IngestResult = {
  id: string;
  /** What to pick in Fine-tune: the workspace id, or the `s3://` prefix the trainer pulls from. */
  ref: string;
  kind: IngestKind;
  report: TextReport | DecisionDatasetReport | VlmReport;
  /** Decision / vision datasets: the report of the separate test file, when one was given. */
  eval?: DecisionDatasetReport | VlmReport;
  /** Decision datasets: the id the test file was registered under in Evals → Decision. */
  evalSetId?: string;
  /** The dataset was stored, but its test file could not be registered as a test set. */
  evalSetError?: string;
};

const s3Key = (prefix: string | undefined, id: string, file: string): string => {
  const clean = (prefix ?? "datasets").replace(/^\/+|\/+$/g, "");
  return `${clean ? `${clean}/` : ""}${id}/${file}`;
};

/** Rows shaped for the trainer's prompt/completion reader, from any recognised text layout. */
function toPromptCompletionJsonl(jsonl: string, schema: TextSchema): string {
  // Chat rows are stored as they came (the trainer reads `messages` itself): nothing to map, nothing to drop.
  if (schema.id === "messages") return jsonl;
  const map = (r: Record<string, unknown>): { prompt: string; completion: string } | null => {
    const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
    if (schema.id === "prompt-completion") return { prompt: str("prompt"), completion: str("completion") };
    if (schema.id === "question-answer") return { prompt: str("question"), completion: str("answer") };
    if (schema.id === "instruction-output") {
      const input = str("input");
      return { prompt: input ? `${str("instruction")}\n\n${input}` : str("instruction"), completion: str("output") };
    }
    return null;
  };
  if (!["prompt-completion", "question-answer", "instruction-output"].includes(schema.id)) {
    throw new DatasetInputError(
      "Saving to S3 needs prompt/completion rows (columns prompt + completion, question + answer, or instruction + output). Save to the workspace instead, or rename the columns."
    );
  }
  const rows = jsonl
    .split("\n")
    .map((l) => map(JSON.parse(l) as Record<string, unknown>))
    .filter((r): r is { prompt: string; completion: string } => r !== null && r.prompt !== "" && r.completion !== "");
  if (rows.length === 0) throw new DatasetInputError("No row has both a prompt and a completion");
  return rows.map((r) => JSON.stringify(r)).join("\n");
}

type PreparedDecision = {
  id: string;
  files: Array<{ filename: string; content: string }>;
  train: DecisionDatasetReport;
  eval?: DecisionDatasetReport;
  /** The validated, normalized test rows (undefined without a test file). */
  evalJsonl?: string;
};

/**
 * Validate a decision dataset (JSONL rows of `{state, questions, gold}`, see decision-schema.ts) and
 * normalize it. A dataset the trainer would refuse (too few valid rows, or more than 2% invalid) is
 * refused here, with the first problems named, instead of failing minutes into a GPU job. Only the
 * valid rows are stored. An optional test file becomes `<id>_eval.jsonl`, the trainer's separate test set.
 */
function prepareDecisionDataset(
  name: string,
  content: string,
  evalContent?: string,
  filename = "",
  evalFilename = ""
): PreparedDecision {
  const id = slugifyDatasetName(name);
  if (!id) throw new DatasetInputError("Dataset name is required (use letters/numbers)");
  const asJsonl = (text: string, what: string, file: string): string => {
    const clean = stripBom(text);
    const format = detectFormat(file, clean);
    if (format === "csv" || format === "pairs") {
      throw new DatasetInputError(`The ${what} must be JSONL or a JSON array of decision rows, not ${format === "csv" ? "CSV" : "prompt | completion lines"}`);
    }
    return format === "json" ? jsonArrayToJsonl(clean) : clean;
  };

  // Validated line by line exactly like the upload form's preview (a line that is not JSON counts as
  // one invalid row, within the 2% the trainer allows); only the valid, normalized rows are stored.
  const trainRaw = asJsonl(content, "train file", filename);
  const train = validateDecisionJsonl(trainRaw);
  const trainProblem = decisionDatasetProblem(train, "train");
  if (trainProblem) throw new DatasetInputError(trainProblem);

  const files = [{ filename: `${id}_train.jsonl`, content: validDecisionJsonl(trainRaw) }];
  let evalReport: DecisionDatasetReport | undefined;
  let evalJsonl: string | undefined;
  if (evalContent && evalContent.trim()) {
    const evalRaw = asJsonl(evalContent, "eval file", evalFilename);
    evalReport = validateDecisionJsonl(evalRaw);
    const evalProblem = decisionDatasetProblem(evalReport, "eval", 5);
    if (evalProblem) throw new DatasetInputError(evalProblem);
    evalJsonl = validDecisionJsonl(evalRaw);
    files.push({ filename: `${id}_eval.jsonl`, content: evalJsonl });
  }
  return { id, files, train, ...(evalReport ? { eval: evalReport } : {}), ...(evalJsonl ? { evalJsonl } : {}) };
}

/**
 * The test file of a decision dataset is also the test set of Evals → Decision, so the file that
 * trained a model can grade it. A failure here must not fail the dataset that was just stored.
 */
async function registerEvalSet(
  prep: PreparedDecision,
  name: string,
  source: DecisionEvalSetSource
): Promise<{ id?: string; error?: string }> {
  if (!prep.evalJsonl) return {};
  try {
    // Never replace a test set that already exists: earlier runs are only comparable on the same rows.
    const base = prep.id.slice(0, 70);
    let id = base;
    for (let n = 1; await decisionEvalSetExists(id); n++) id = n === 1 ? `${base}-test` : `${base}-test-${n}`;
    await saveDecisionEvalSet({ id, name: name.trim() || prep.id, jsonl: prep.evalJsonl, source });
    return { id };
  } catch (err) {
    logServerError("registerEvalSet", err);
    return { error: err instanceof Error ? err.message : "The test file could not be registered" };
  }
}

/**
 * Add a dataset: the single entry point behind the "Add dataset" dialog, the paste/upload API and the
 * Hugging Face import. `content` may be JSONL, CSV, a JSON array or `prompt | completion` lines (text
 * datasets); decision datasets are JSONL or a JSON array of `{state, questions, gold}` rows. The whole
 * content is validated first and nothing is stored when it is refused.
 */
export async function ingestDataset(input: {
  name: string;
  kind: Exclude<IngestKind, "vision">;
  filename?: string;
  content: string;
  evalContent?: string;
  evalFilename?: string;
  destination?: DatasetDestination;
  /** Where a decision test file came from (shown in Evals); defaults to the dataset it arrived with. */
  evalSource?: DecisionEvalSetSource;
}): Promise<IngestResult> {
  const id = slugifyDatasetName(input.name);
  if (!id) throw new DatasetInputError("Dataset name is required (use letters/numbers)");
  const dest = input.destination ?? { kind: "workspace" };
  if (dest.kind === "s3" && !dest.bucket.trim()) throw new DatasetInputError("A destination bucket is required");

  if (input.kind === "decision") {
    const prep = prepareDecisionDataset(input.name, input.content, input.evalContent, input.filename, input.evalFilename);
    let ref = id;
    if (dest.kind === "s3") {
      // The decision trainer reads `s3://bucket/prefix/` holding train.jsonl (+ eval.jsonl).
      const bucket = dest.bucket.trim();
      const train = prep.files[0]!;
      await putObject(bucket, s3Key(dest.prefix, id, "train.jsonl"), train.content + "\n");
      if (prep.evalJsonl) await putObject(bucket, s3Key(dest.prefix, id, "eval.jsonl"), prep.evalJsonl + "\n");
      ref = `s3://${bucket}/${s3Key(dest.prefix, id, "")}`;
    } else {
      await createLocalTlDataset(id, prep.files);
    }
    const reg = await registerEvalSet(prep, input.name, input.evalSource ?? "dataset");
    return {
      id,
      ref,
      kind: "decision",
      report: prep.train,
      ...(prep.eval ? { eval: prep.eval } : {}),
      ...(reg.id ? { evalSetId: reg.id } : {}),
      ...(reg.error ? { evalSetError: reg.error } : {}),
    };
  }

  const { jsonl, format } = toJsonl(input.content, input.filename ?? "");
  const report = { ...buildTextReport(jsonl, "dataset.jsonl"), format };
  if (report.schema.id === "messages") {
    const problem = textMessagesProblem(jsonl);
    if (problem) throw new DatasetInputError(problem);
  }
  if (dest.kind === "s3") {
    const rows = toPromptCompletionJsonl(jsonl, report.schema);
    const ref = await putObject(dest.bucket.trim(), s3Key(dest.prefix, id, "train.jsonl"), rows + "\n");
    return { id, ref, kind: "text", report };
  }
  await createLocalTlDataset(id, [{ filename: `${id}_train.jsonl`, content: jsonl }]);
  return { id, ref: id, kind: "text", report };
}

/**
 * Create a local dataset from prompt/completion rows. Kept for the rows API (`/api/datasets/create`);
 * it goes through {@link ingestDataset} like every other way of adding a dataset.
 */
export async function createDataset(
  name: string,
  rows: Array<{ prompt: string; completion: string }>
): Promise<string> {
  if (rows.length === 0) throw new Error("At least one row is required");
  const content = rows.map((r) => JSON.stringify({ prompt: r.prompt, completion: r.completion })).join("\n");
  return (await ingestDataset({ name, kind: "text", filename: "rows.jsonl", content })).id;
}

/** Same rows, saved to S3/MinIO: returns the `s3://` ref the trainer pulls from. */
export async function createDatasetOnS3(
  name: string,
  rows: Array<{ prompt: string; completion: string }>,
  bucket: string,
  prefix = "datasets"
): Promise<{ id: string; ref: string }> {
  if (rows.length === 0) throw new Error("At least one row is required");
  const content = rows.map((r) => JSON.stringify({ prompt: r.prompt, completion: r.completion })).join("\n");
  const { id, ref } = await ingestDataset({ name, kind: "text", filename: "rows.jsonl", content, destination: { kind: "s3", bucket, prefix } });
  return { id, ref };
}

/**
 * Upload a decision-model dataset to the workspace (JSONL rows of `{state, questions, gold}`). Used by
 * the Hugging Face import, which fetches the rows itself and then stores them like an uploaded file.
 */
export async function uploadDecisionDataset(
  name: string,
  content: string,
  evalContent?: string,
  evalSource: DecisionEvalSetSource = "dataset"
): Promise<{ id: string; train: DecisionDatasetReport; eval?: DecisionDatasetReport; evalSetId?: string }> {
  const r = await ingestDataset({ name, kind: "decision", content, evalContent, evalSource });
  return { id: r.id, train: r.report as DecisionDatasetReport, ...(r.eval ? { eval: r.eval as DecisionDatasetReport } : {}), ...(r.evalSetId ? { evalSetId: r.evalSetId } : {}) };
}

/**
 * Build a Jinja-ish formatting template from a dataset's columns so the trainer
 * knows how to turn a row into a single training string. Covers the common
 * instruction shapes; falls back to concatenating whatever columns exist.
 */
export function buildFormattingTemplate(columns: string[]): string {
  const has = (c: string) => columns.includes(c);
  if (has("instruction") && has("output")) {
    const input = has("input") ? "\n\n### Input:\n{{input}}" : "";
    return `### Instruction:\n{{instruction}}${input}\n\n### Response:\n{{output}}`;
  }
  if (has("prompt") && has("completion")) {
    return `### Question:\n{{prompt}}\n\n### Answer:\n{{completion}}`;
  }
  if (has("question") && has("answer")) {
    return `### Question:\n{{question}}\n\n### Answer:\n{{answer}}`;
  }
  if (has("text")) return `{{text}}`;
  // Fallback: join all columns.
  return columns.map((c) => `{{${c}}}`).join("\n");
}

export type SubmitFinetuneParams = {
  /** HF-resolvable base model id (e.g. "unsloth/Qwen2.5-0.5B-Instruct"). */
  baseModel: string;
  baseModelArchitecture?: string;
  /** HF-resolvable dataset id (e.g. "Trelis/touch-rugby-rules"). */
  dataset: string;
  adaptorName: string;
  epochs?: number;
  batchSize?: number;
  learningRate?: number;
  loraR?: number;
  loraAlpha?: number;
  /** Cap on optimizer steps. The unsloth trainer honours this (-1 = unlimited).
   *  A POSITIVE value overrides `epochs` entirely (HF Trainer semantics), so use
   *  -1 for real runs and a small number only for quick smoke tests. */
  maxSteps?: number;
  /** Token budget per training sample — context + prompt + answer. Anything longer
   *  is silently TRUNCATED, so RAG-style datasets that embed retrieved passages in
   *  the prompt must raise this well above the 2048 default (GB10's 128 GB unified
   *  memory handles 4096–8192 comfortably for an 8B LoRA). */
  maxSeqLength?: number;
  /** Load the base model in 4-bit (QLoRA). Defaults to false — on a GB10 the 128 GB
   *  of unified memory makes quantization pointless, and bitsandbytes' 4-bit kernels
   *  are reported to stall on sm_121. Enable only for small-VRAM hosts. */
  loadIn4bit?: boolean;
  /** LoRA dropout. Defaults to 0 because Unsloth only takes its fast-patching path
   *  at 0 and warns of "a performance hit" otherwise — a cost paid every step. Raise
   *  it only if evaluation shows the adapter overfitting. */
  loraDropout?: number;
  /**
   * How often to run the eval pass, in steps. Defaults to 50; the trainer's own
   * fallback of 5 is a demo setting that costs more wall clock than the training
   * itself on a real dataset.
   */
  evalSteps?: number;
  /** Optional HF token for gated models/datasets. */
  hfToken?: string;
  /** Training method. "sft" (default) = instruction tuning; "grpo" = RL reasoning; "tts" = text-to-speech;
   *  "decision" = decision model (typed yes/no, choice and score answers with probabilities). */
  method?: "sft" | "grpo" | "tts" | "decision" | "vision" | "asr";
  /** Decision only: learning rate of the decision head (the backbone uses `learningRate`). */
  headLearningRate?: number;
  /** Decision only: steps that train the head alone with the backbone frozen, before LoRA starts. */
  headWarmupSteps?: number;
  /** Decision only: share of the training rows kept out for calibration (and as the test set when
   *  the dataset has no eval.jsonl). */
  holdoutFraction?: number;
  /** Decision only: gradient accumulation steps (effective batch = batchSize × this). */
  gradientAccumulationSteps?: number;
  /** Decision only: also save the merged 16-bit model (needed to serve without the base + adapter). */
  saveMerged?: boolean;
  /** Decision only: also export a GGUF. Works for Qwen3.5 backbones only; failure is reported, not fatal. */
  exportGguf?: boolean;
  /** Vision only: train LoRA in the vision tower too (default off; vLLM then needs --enable-tower-connector-lora, SGLang cannot serve it). */
  finetuneVisionLayers?: boolean;
  /** Vision only: cap on pixels per image (default 1003520, about 1024 x 1024). */
  maxPixels?: number;
  /** Vision only: images allowed per training row (default 4). */
  maxImagesPerSample?: number;
  /** Vision: use only this many (random, seeded) rows of the train set; 0 or unset = all. */
  maxTrainRows?: number;
  /** Vision: evaluate on at most this many hold-out rows during training; unset = 500. */
  maxEvalRows?: number;
  /** Vision only, Hugging Face datasets with an Image column: which columns hold what. */
  imageColumn?: string;
  promptColumn?: string;
  answerColumn?: string;
  /** Vision only, Hugging Face datasets: the fixed instruction when there is no prompt column. */
  promptText?: string;
  /** GRPO only: the dataset's input/output column names + KL beta. */
  datasetInputField?: string;
  datasetOutputField?: string;
  beta?: number;
  /**
   * GRPO only: the HF dataset CONFIG name, i.e. the second argument to
   * `load_dataset(name, config)`. Most datasets have exactly one, called
   * "default" — which is what we send unless a caller names another (gsm8k's
   * is "main", MMLU has one per subject).
   */
  datasetConfig?: string;
  /** TTS only: the dataset's audio + text column names + audio sampling rate. */
  audioColumn?: string;
  textColumn?: string;
  samplingRate?: number;
  /** ASR only: spoken language of the clips ("id", "en", ...). */
  language?: string;
  /** ASR only: LoRA (default) or a full fine-tune. */
  useLora?: boolean;
  /** ASR only, Hugging Face datasets: the dataset config (FLEURS Indonesian is "id_id"), train / eval splits. */
  hfConfig?: string;
  hfSplit?: string;
  hfEvalSplit?: string;
  /** ASR only, Hugging Face datasets that ship a loading script (FLEURS): run it. Off by default. */
  hfTrustRemoteCode?: boolean;
  /** ASR only: how many held-out clips are decoded before and after training for the WER report (default 50). */
  evalWerRows?: number;
  /** VITS TTS only, Hugging Face datasets: the column that names the speaker, and the one speaker to keep. */
  speakerColumn?: string;
  speakerValue?: string;
};

/**
 * `parameters` for the decision trainer (`lab.get_config()` keys of train.py). Pure, so the mapping
 * is testable without a Transformer Lab. Defaults follow the trainer's task.yaml, which is why the
 * learning rate is 1e-4 here and not the 2e-4 the SFT form starts from.
 */
export function buildDecisionParameters(p: SubmitFinetuneParams): Record<string, unknown> {
  const loraR = p.loraR ?? 64;
  return {
    model_name: p.baseModel,
    dataset: p.dataset,
    lr: p.learningRate ?? 0.0001,
    head_lr: p.headLearningRate ?? 0.0003,
    num_train_epochs: p.epochs ?? 1,
    // -1 = train the full `num_train_epochs`; a positive value silently overrides it.
    max_steps: p.maxSteps ?? -1,
    batch_size: p.batchSize ?? 4,
    gradient_accumulation_steps: p.gradientAccumulationSteps ?? 4,
    warmup_ratio: 0.05,
    weight_decay: 0.01,
    // 4096 is Clef's default context. Questions with many options (CLINC-style, 150) do not fit in 2048.
    max_seq_length: p.maxSeqLength ?? 4096,
    lora_r: loraR,
    lora_alpha: p.loraAlpha ?? loraR,
    lora_dropout: p.loraDropout ?? 0,
    load_in_4bit: p.loadIn4bit ?? false,
    head_warmup_steps: p.headWarmupSteps ?? 0,
    holdout_fraction: p.holdoutFraction ?? 0.1,
    predict_rows: 200,
    save_merged: p.saveMerged ?? false,
    export_gguf: p.exportGguf ?? false,
    gguf_quantization: "q8_0",
    optim: "adamw_torch",
    logging_steps: 5,
  };
}

/**
 * `parameters` for the vision trainer (`lab.get_config()` keys of trainers/unsloth-vision-train/train.py).
 * Pure, so the mapping is testable without a Transformer Lab. Defaults follow the trainer's task.yaml
 * (batch 1 x accumulation 8, 4096 tokens, language layers only). Column names for a Hugging Face dataset
 * are sent only when given, so the trainer's own detection stays in charge otherwise.
 */
export function buildVisionParameters(p: SubmitFinetuneParams): Record<string, unknown> {
  const loraR = p.loraR ?? 16;
  const optional: Record<string, unknown> = {};
  if (p.imageColumn?.trim()) optional.image_column = p.imageColumn.trim();
  if (p.promptColumn?.trim()) optional.prompt_column = p.promptColumn.trim();
  if (p.answerColumn?.trim()) optional.answer_column = p.answerColumn.trim();
  if (p.promptText?.trim()) optional.prompt_text = p.promptText.trim();
  return {
    model_name: p.baseModel,
    dataset: p.dataset,
    lr: p.learningRate ?? 0.0002,
    num_train_epochs: p.epochs ?? 1,
    // -1 = train the full `num_train_epochs`; a positive value silently overrides it.
    max_steps: p.maxSteps ?? -1,
    batch_size: p.batchSize ?? 1,
    gradient_accumulation_steps: p.gradientAccumulationSteps ?? 8,
    warmup_steps: 5,
    weight_decay: 0.01,
    max_seq_length: p.maxSeqLength ?? 4096,
    lora_r: loraR,
    lora_alpha: p.loraAlpha ?? loraR,
    lora_dropout: p.loraDropout ?? 0,
    finetune_vision_layers: p.finetuneVisionLayers ?? false,
    finetune_language_layers: true,
    max_pixels: p.maxPixels ?? 1003520,
    max_images_per_sample: p.maxImagesPerSample ?? 4,
    max_train_rows: p.maxTrainRows ?? 0,
    max_eval_rows: p.maxEvalRows ?? 500,
    logging_steps: 1,
    save_steps: 50,
    eval_steps: p.evalSteps ?? 50,
    dataloader_num_workers: 0,
    optim: "adamw_torch",
    ...optional,
  };
}

/**
 * `parameters` for the speech-recognition trainer (`lab.get_config()` keys of trainers/whisper-asr-train/train.py).
 * Pure, so the mapping is testable without a Transformer Lab. Defaults follow the trainer's task.yaml: LoRA on
 * encoder and decoder at lr 1e-4, or lr 1e-5 for a full fine-tune (the learning rate follows `useLora` unless it
 * is given). Column names, the dataset config and the splits of a Hugging Face dataset are sent only when given,
 * so the trainer's own defaults stay in charge otherwise.
 */
export function buildAsrParameters(p: SubmitFinetuneParams): Record<string, unknown> {
  const useLora = p.useLora ?? true;
  const loraR = p.loraR ?? 32;
  const optional: Record<string, unknown> = {};
  if (p.audioColumn?.trim()) optional.audio_column = p.audioColumn.trim();
  if (p.textColumn?.trim()) optional.text_column = p.textColumn.trim();
  if (p.hfConfig?.trim()) optional.hf_config = p.hfConfig.trim();
  if (p.hfSplit?.trim()) optional.hf_split = p.hfSplit.trim();
  if (p.hfEvalSplit?.trim()) optional.hf_eval_split = p.hfEvalSplit.trim();
  if (p.hfTrustRemoteCode) optional.hf_trust_remote_code = true;
  return {
    model_name: p.baseModel,
    dataset: p.dataset,
    language: p.language?.trim() || "id",
    task: "transcribe",
    use_lora: useLora,
    lora_r: loraR,
    lora_alpha: p.loraAlpha ?? loraR * 2,
    lora_dropout: p.loraDropout ?? 0.05,
    lora_targets: "q_proj,k_proj,v_proj,out_proj,fc1,fc2",
    freeze_encoder: false,
    lr: p.learningRate ?? (useLora ? 0.0001 : 0.00001),
    num_train_epochs: p.epochs ?? 2,
    // -1 = train the full `num_train_epochs`; a positive value silently overrides it.
    max_steps: p.maxSteps ?? -1,
    batch_size: p.batchSize ?? 8,
    gradient_accumulation_steps: p.gradientAccumulationSteps ?? 2,
    warmup_steps: 20,
    max_train_rows: p.maxTrainRows ?? 0,
    max_eval_rows: p.maxEvalRows ?? 100,
    eval_wer_rows: p.evalWerRows ?? 50,
    max_label_tokens: 440,
    max_audio_seconds: 30,
    logging_steps: 5,
    save_steps: 200,
    seed: 3407,
    ...optional,
  };
}

/**
 * `parameters` for the VITS text-to-speech trainer (`lab.get_config()` keys of trainers/vits-tts-train/train.py).
 * Pure. Defaults follow the trainer's task.yaml (the upstream recipe): 200 epochs, batch 16, lr 2e-5. The language
 * is the MMS code of the base. Column names, speaker filter, dataset config and split of a Hugging Face dataset are
 * sent only when given, so the trainer's own defaults stay in charge otherwise.
 */
export function buildTtsParameters(p: SubmitFinetuneParams): Record<string, unknown> {
  const optional: Record<string, unknown> = {};
  if (p.audioColumn?.trim()) optional.audio_column = p.audioColumn.trim();
  if (p.textColumn?.trim()) optional.text_column = p.textColumn.trim();
  if (p.speakerColumn?.trim()) optional.speaker_column = p.speakerColumn.trim();
  if (p.speakerValue?.trim()) optional.speaker_value = p.speakerValue.trim();
  if (p.hfConfig?.trim()) optional.hf_config = p.hfConfig.trim();
  if (p.hfSplit?.trim()) optional.hf_split = p.hfSplit.trim();
  return {
    model_name: p.baseModel,
    dataset: p.dataset,
    language: vitsLanguageOf(p.baseModel),
    num_train_epochs: p.epochs ?? 200,
    // -1 = train the full `num_train_epochs`; a positive value silently overrides it.
    max_steps: p.maxSteps ?? -1,
    batch_size: p.batchSize ?? 16,
    gradient_accumulation_steps: p.gradientAccumulationSteps ?? 1,
    learning_rate: p.learningRate ?? 0.00002,
    max_train_rows: p.maxTrainRows ?? 0,
    logging_steps: 10,
    seed: 3407,
    ...optional,
  };
}

/**
 * Launch a LoRA fine-tune on the local compute provider and return the REMOTE
 * job id. v0.40.0: the launch is self-contained — it clones the GitHub trainer,
 * builds a uv venv from `setup`, then runs it with `parameters` (surfaced to the
 * trainer via `lab.get_config()`). The trainer downloads `baseModel`/`dataset`
 * from Hugging Face by id at runtime.
 */
export async function submitFinetune(p: SubmitFinetuneParams): Promise<string> {
  // Validate at the edge: HF-resolvable ids, surfaced as a clear early error.
  assertModelId(p.baseModel);
  // Not assertModelId: the dataset may be a local path or an s3:// URI so the
  // corpus never has to leave the server to be trainable.
  assertDatasetRef(p.dataset);
  // All jobs run under one fixed experiment (TL requires an experiment context);
  // the concept is hidden from the UI. Create/reuse it and use TL's id back.
  const experiment = await createTlExperiment(FINETUNE_EXPERIMENT);
  const adaptorName = p.adaptorName.replace(/[^a-zA-Z0-9._-]/g, "-") || "adaptor";

  const env_vars: Record<string, string> = {
    PYTHONUNBUFFERED: "1",
    // Unsloth's telemetry "is HF up?" probe downloads a README and hard-fails the
    // whole run with a 120s TimeoutError when that one call is slow — even though
    // the model is cached and HF is otherwise reachable. It's non-essential; skip
    // it so a flaky probe can't kill training. (Unsloth honours this env var.)
    UNSLOTH_DISABLE_STATISTICS: "1",
  };
  if (p.hfToken) env_vars.HF_TOKEN = p.hfToken;
  // Forward S3/MinIO credentials when the server has them, so an `s3://` dataset
  // can be pulled straight from the corpus bucket (see the trainer's
  // _load_training_dataset). Absent vars simply leave S3 unconfigured.
  for (const key of [
    "S3_ENDPOINT_URL",
    "AWS_ENDPOINT_URL",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_REGION",
  ]) {
    const value = process.env[key];
    if (value) env_vars[key] = value;
  }

  if (p.method === "grpo") {
    // GRPO (RL/reasoning) — maps onto the unsloth-grpo-train `lab.get_config()`
    // keys. The reasoning tags / system prompt / templates use the trainer's own
    // sensible defaults, so we only pass the essentials.
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: GRPO_RUN,
      setup: GRPO_SETUP,
      githubRepoUrl: UPSTREAM_GITHUB_URL,
      githubRepoDir: GRPO_GITHUB_DIR,
      accelerators: "NVIDIA:1",
      parameters: {
        model_name: p.baseModel,
        dataset: p.dataset,
        // HF datasets are loaded as load_dataset(name, CONFIG). The trainer
        // defaults that config to "main", which exists on gsm8k (its default
        // base) and almost nowhere else — every other dataset dies before the
        // first step with "BuilderConfig 'main' not found. Available: ['default']".
        // Measured on Trelis/touch-rugby-rules. "default" is the config name the
        // datasets library gives a single-config dataset, so it is the right
        // fallback; pass datasetConfig explicitly for a multi-config one.
        dataset_config: p.datasetConfig ?? "default",
        dataset_input_field: p.datasetInputField ?? "question",
        dataset_output_field: p.datasetOutputField ?? "answer",
        learning_rate: p.learningRate ?? 0.00005,
        num_train_epochs: p.epochs ?? 1,
        batch_size: p.batchSize ?? 1,
        max_steps: p.maxSteps ?? 50,
        lora_r: p.loraR ?? 16,
        lora_alpha: p.loraAlpha ?? 32,
        lora_dropout: 0.05,
        maximum_sequence_length: 1024,
        maximum_completion_length: 512,
        beta: p.beta ?? 0.04,
        num_iterations: 2,
      },
      envVars: env_vars,
      description: `GRPO reasoning fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: "TRAIN",
    });
  }

  if (p.method === "decision") {
    // The trainer reads a local upload, a path, an http(s) URL or s3://; it cannot pull a Hugging Face
    // hub id (owner/name). Refuse here instead of failing minutes into the job's environment setup.
    if (/^[\w.-]+\/[\w.-]+$/.test(p.dataset.trim()) && !p.dataset.trim().startsWith(".")) {
      throw new DatasetInputError(
        `"${p.dataset}" looks like a Hugging Face dataset id, which decision training cannot load directly. ` +
          `Import it first (Dataset → Upload → Decision → Import from Hugging Face), then pick the imported dataset by its name.`
      );
    }
    // Decision model — maps onto trainers/unsloth-decision-train. `s3://bucket/prefix/` datasets
    // hold train.jsonl (+ eval.jsonl) rows of {state, questions, gold}; see decision_schema.py.
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: DECISION_RUN,
      setup: DECISION_SETUP,
      githubRepoUrl: TRAINER_GITHUB_URL,
      githubRepoDir: DECISION_GITHUB_DIR,
      githubRepoBranch: process.env.DECISION_TRAINER_BRANCH?.trim() || undefined,
      accelerators: "NVIDIA:1",
      parameters: buildDecisionParameters(p),
      envVars: env_vars,
      description: `Decision model "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: DECISION_SUBTYPE,
    });
  }

  if (p.method === "vision") {
    // Vision-language model — maps onto trainers/unsloth-vision-train. The dataset is a folder / S3 prefix
    // holding train.jsonl (+ eval.jsonl) and images/, or a Hugging Face dataset id with an Image column.
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: VISION_RUN,
      setup: VISION_SETUP,
      githubRepoUrl: TRAINER_GITHUB_URL,
      githubRepoDir: VISION_GITHUB_DIR,
      githubRepoBranch: process.env.VISION_TRAINER_BRANCH?.trim() || undefined,
      accelerators: "NVIDIA:1",
      parameters: buildVisionParameters(p),
      envVars: env_vars,
      description: `Vision fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: VISION_SUBTYPE,
    });
  }

  if (p.method === "asr") {
    // Speech recognition — maps onto trainers/whisper-asr-train. The dataset is a speech dataset uploaded in
    // Datasets (train.jsonl + audio/ + speech.json), an s3:// prefix with the same layout, or a Hugging Face id
    // with an Audio column. The base must be a Whisper checkpoint (the route also reads its config.json).
    if (speechTask({ name: p.baseModel }) !== "asr") {
      throw new DatasetInputError(
        `"${p.baseModel}" does not look like a Whisper model, so it cannot be fine-tuned for speech recognition. ` +
          `Pick ${ASR_DEFAULT_MODEL} or ${ASR_BASE_OPTIONS[1]}.`
      );
    }
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: ASR_RUN,
      setup: ASR_SETUP,
      githubRepoUrl: TRAINER_GITHUB_URL,
      githubRepoDir: ASR_GITHUB_DIR,
      githubRepoBranch: process.env.ASR_TRAINER_BRANCH?.trim() || undefined,
      accelerators: "NVIDIA:1",
      parameters: buildAsrParameters(p),
      envVars: env_vars,
      description: `Speech recognition fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: ASR_SUBTYPE,
    });
  }

  if (p.method === "tts" && isVitsTtsBase(p.baseModel, p.baseModelArchitecture)) {
    // Text-to-speech on an MMS-TTS (VITS) base — maps onto trainers/vits-tts-train. The dataset is a speech
    // dataset uploaded in Datasets (train.jsonl + audio/ + speech.json) or a Hugging Face id with an Audio column.
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: VITS_TTS_RUN,
      setup: VITS_TTS_SETUP,
      githubRepoUrl: TRAINER_GITHUB_URL,
      githubRepoDir: VITS_TTS_DIR,
      githubRepoBranch: process.env.TTS_TRAINER_BRANCH?.trim() || undefined,
      accelerators: "NVIDIA:1",
      parameters: buildTtsParameters(p),
      envVars: env_vars,
      description: `TTS fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: TTS_SUBTYPE,
    });
  }

  if (p.method === "tts") {
    // Text-to-speech — maps onto the unsloth-text-to-speech-train config keys.
    // The base model is an Orpheus/CSM audio model, and the dataset needs an
    // audio column + a text column (defaults match bosonai/EmergentTTS-Eval).
    return launchProviderTask({
      experimentId: experiment,
      taskName: adaptorName,
      run: TTS_RUN,
      setup: TTS_SETUP,
      githubRepoUrl: UPSTREAM_GITHUB_URL,
      githubRepoDir: TTS_GITHUB_DIR,
      accelerators: "NVIDIA:1",
      parameters: {
        model_name: p.baseModel,
        model_architecture: p.baseModelArchitecture ?? TTS_DEFAULT_ARCHITECTURE,
        dataset: p.dataset,
        audio_column_name: p.audioColumn ?? "audio",
        text_column_name: p.textColumn ?? "text_to_synthesize",
        learning_rate: p.learningRate ?? 0.00005,
        num_train_epochs: p.epochs ?? 1,
        batch_size: p.batchSize ?? 1,
        max_steps: p.maxSteps ?? 60,
        lora_r: p.loraR ?? 16,
        lora_alpha: p.loraAlpha ?? 32,
        lora_dropout: 0.0,
        maximum_sequence_length: 1024,
        max_grad_norm: 0.3,
        sampling_rate: p.samplingRate ?? 24000,
      },
      envVars: env_vars,
      description: `TTS fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
      subtype: "TRAIN",
    });
  }

  return launchProviderTask({
    experimentId: experiment,
    taskName: adaptorName,
    run: TRAINER_RUN,
    setup: TRAINER_SETUP,
    githubRepoUrl: TRAINER_GITHUB_URL,
    githubRepoDir: TRAINER_GITHUB_DIR,
    accelerators: "NVIDIA:1",
    // Maps 1:1 onto the unsloth-llm-train trainer's `lab.get_config()` keys.
    parameters: {
      model_name: p.baseModel,
      dataset: p.dataset,
      lr: p.learningRate ?? 0.0002,
      num_train_epochs: p.epochs ?? 1,
      batch_size: p.batchSize ?? 2,
      gradient_accumulation_steps: 4,
      warmup_steps: 5,
      // -1 = train the full `num_train_epochs`. A positive max_steps would silently
      // override the epoch count, which reads as "trained" while stopping early.
      max_steps: p.maxSteps ?? -1,
      max_seq_length: p.maxSeqLength ?? 2048,
      load_in_4bit: p.loadIn4bit ?? false,
      lora_r: p.loraR ?? 16,
      lora_alpha: p.loraAlpha ?? 16,
      lora_dropout: p.loraDropout ?? 0,
      logging_steps: 1,
      save_steps: 50,
      // The trainer's own default is 5, chosen so a short demo run still draws an
      // eval curve. On a real dataset that is ruinous: measured on a 2,540-row run,
      // each eval pass over the validation split took 112 s, so evaluating every 5
      // steps spent 3.6 h on eval against 1.3 h of actual training — 73% of the
      // wall clock, for 114 points on a curve that 11 points already describe.
      eval_steps: p.evalSteps ?? 50,
      weight_decay: 0.01,
      dataloader_num_workers: 0,
    },
    envVars: env_vars,
    description: `LoRA fine-tune "${adaptorName}" on ${p.baseModel} with ${p.dataset}`,
    subtype: "TRAIN",
  });
}

/** Trainer dir basename — used to recognise our TRAIN jobs (all are type=REMOTE). */
const TRAINER_DIR_TAG = "unsloth-llm-train";

/** A job is one of our fine-tune runs if it ran the trainer (or is tagged TRAIN). */
export function isTrainJob(j: TlJob): boolean {
  const d = j.job_data ?? {};
  // A vision job is never a plain text adapter, whatever subtype it was stored with.
  if (typeof d.run === "string" && d.run.includes("unsloth-vision-train")) return false;
  // Nor is a speech-recognition job: its output is a whole Whisper model, not a text adapter.
  if (d.subtype === ASR_SUBTYPE || (typeof d.run === "string" && d.run.includes("whisper-asr-train"))) return false;
  // Nor a VITS text-to-speech job: a whole voice model, not a chat adapter.
  if (d.subtype === TTS_SUBTYPE || (typeof d.run === "string" && d.run.includes("vits-tts-train"))) return false;
  if (d.subtype === "TRAIN") return true;
  return typeof d.run === "string" && d.run.includes(TRAINER_DIR_TAG);
}

/** A decision-model training job (subtype DECISION, or it ran the decision trainer). Deliberately
 *  NOT a train job: those are treated as chat LoRA adapters by export, serving and evals. */
export function isDecisionJob(j: { job_data?: { subtype?: string; run?: string } }): boolean {
  const d = j.job_data ?? {};
  if (d.subtype === DECISION_SUBTYPE) return true;
  return typeof d.run === "string" && d.run.includes("unsloth-decision-train");
}

/** A vision fine-tune job (subtype VISION, or it ran the vision trainer). Deliberately NOT a train job:
 *  its adapter carries a processor and may touch the vision tower, so the text-adapter GGUF export and
 *  the adapter pickers must not offer it. */
export function isVisionJob(j: { job_data?: { subtype?: string; run?: string } }): boolean {
  const d = j.job_data ?? {};
  if (d.subtype === VISION_SUBTYPE) return true;
  return typeof d.run === "string" && d.run.includes("unsloth-vision-train");
}

/** A speech-recognition fine-tune (subtype ASR, or it ran the Whisper trainer). Deliberately NOT a train job:
 *  it produces a whole merged Whisper model that is served by the speech engine, never a chat adapter. */
export function isAsrJob(j: { job_data?: { subtype?: string; run?: string } }): boolean {
  const d = j.job_data ?? {};
  if (d.subtype === ASR_SUBTYPE) return true;
  return typeof d.run === "string" && d.run.includes("whisper-asr-train");
}

/** A text-to-speech fine-tune: the Orpheus/CSM gallery trainer (audio tokens, not a chat model to serve) or the
 *  VITS trainer (subtype TTS, a whole voice model served by the TTS engine). */
export function isTtsJob(j: { job_data?: { subtype?: string; run?: string } }): boolean {
  const d = j.job_data ?? {};
  if (d.subtype === TTS_SUBTYPE) return true;
  const run = d.run;
  return typeof run === "string" && (run.includes("unsloth-text-to-speech-train") || run.includes("vits-tts-train"));
}

/**
 * Ollama tag for a fine-tune. Includes a short job-id suffix so two runs whose
 * names slugify to the same value don't collide — without it, the second export
 * would overwrite the first and both would report "ready" pointing at one shared
 * tag. Must match between listing (to detect "ready") and export (to create it).
 *
 * Ollama rejects long model names (~85+ chars → "invalid model name"), so we use
 * only the first 8 hex chars of the (uu)id and cap the name — plenty unique, and
 * the result stays comfortably short (≤ ~60 chars).
 */
export function fineTuneTag(name: string, jobId: string): string {
  const slug = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/(^-|-$)/g, "");
  const nameSlug = (slug(name || "model") || "model").replace(/^(rantai|nqr)-/, "").slice(0, 48);
  const shortId = (slug(jobId).replace(/-/g, "") || "0").slice(0, 8);
  return `rantai-${nameSlug.replace(/-+$/, "")}-${shortId}`;
}

/** A live progress update from the export pipeline. */
export type ExportStage = { message: string; percent?: number };

/**
 * GGUF types for export. q8_0 / f16 / bf16 come straight from the converter; q4_k_m / q5_k_m are converted to f16
 * and then quantized with llama-quantize, which rantai_export_gguf.sh builds once from the llama.cpp checkout
 * (the backend image is too old for the prebuilt binaries and has no cmake of its own).
 */
export const EXPORT_OUTTYPES = ["q8_0", "f16", "bf16", "q4_k_m", "q5_k_m"] as const;
export type ExportOuttype = (typeof EXPORT_OUTTYPES)[number];
export function isExportOuttype(v: unknown): v is ExportOuttype {
  return typeof v === "string" && (EXPORT_OUTTYPES as readonly string[]).includes(v);
}

/** A vision-language export: no Ollama model (Ollama cannot load a separate projector), two files for llama.cpp. */
export type VlExport = { gguf: string; mmproj: string; command: string };
/** `tag` is the Ollama model to chat with; empty for a vision-language export, which has `vl` instead. */
export type ExportResult = { tag: string; vl?: VlExport };

/** The result lines rantai_export_gguf.sh prints at the end of its vision-language branch, or undefined. */
export function parseVlExport(lines: string[]): VlExport | undefined {
  let gguf = "";
  let mmproj = "";
  let command = "";
  for (const raw of lines) {
    const l = raw.trim();
    const g = l.match(/^OK: language GGUF: (\S+)$/);
    if (g) gguf = g[1]!;
    const m = l.match(/^OK: vision projector: (\S+)$/);
    if (m) mmproj = m[1]!;
    if (/^llama-server\s+-m\s/.test(l)) command = l;
  }
  if (!gguf || !mmproj) return undefined;
  return { gguf, mmproj, command: command || `llama-server -m ${gguf} --mmproj ${mmproj}` };
}

/**
 * Map a raw line from `rantai_export_gguf.sh` to a friendly stage, or null to ignore.
 * The script prints `[n/4] …` markers per phase; the GGUF converter prints
 * `Writing: NN%` (via `\r`) during the longest phase — surface that as real %.
 */
export function exportStageFromLine(line: string): ExportStage | null {
  const step = line.match(/^\[(\d)\/4\]/);
  if (step && step[1] === "4" && /vision-language/i.test(line)) {
    return { message: "Saved GGUF + vision projector (for llama.cpp; Ollama cannot load it)…" };
  }
  if (step) {
    const messages: Record<string, string> = {
      "1": "Merging adapter into base model…",
      "2": "Preparing converter (llama.cpp)…",
      "3": "Converting to GGUF format…",
      "4": "Importing into Ollama…",
    };
    return { message: messages[step[1]!] ?? "Processing…" };
  }
  if (/^building llama-quantize/.test(line)) return { message: "Building llama-quantize (first time only, a few minutes)…" };
  const quant = line.match(/^quantize -> (\S+)/);
  if (quant) return { message: `Quantizing to ${quant[1]}…` };
  const writing = line.match(/Writing:\s*(\d+)%/);
  if (writing) return { message: "Converting to GGUF format…", percent: Number(writing[1]) };
  return null;
}

/**
 * Serve a fine-tune by exporting it to GGUF and importing it into Ollama. Takes
 * the TRAIN job id and returns the Ollama tag, ready to chat.
 *
 * v0.40.0: the trainer saves a LoRA adapter under the train job's models dir. We
 * merge it into the fp16 base, convert to GGUF (llama.cpp), and `ollama create`.
 * The heavy ML tooling and Ollama both live on the host, so the BFF drives a
 * host-side WSL script rather than doing it in-process. Long-running (minutes).
 *
 * Pass `onStage` to receive live progress (drives the picker's export status);
 * without it the call still runs, just opaquely.
 */
export async function exportFineTunedToGguf(
  jobId: string,
  onStage?: (stage: ExportStage) => void,
  outtype: ExportOuttype = "q8_0"
): Promise<ExportResult> {
  // Resolve the base model + adaptor name from the train job (in its experiment).
  const experiment = await resolveJobExperiment(jobId);
  const jobRes = await tlFetch(
    `/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(jobId)}`
  );
  if (!jobRes.ok) throw new Error(`Training job "${jobId}" not found (${jobRes.status})`);
  const job = (await jobRes.json()) as TlJob;
  const d = job.job_data ?? {};
  const base = d.parameters?.model_name;
  const name = d.task_name;
  if (!base || !name) {
    throw new Error("Could not resolve the base model / name for this fine-tune");
  }
  const tag = fineTuneTag(name, jobId);

  // Defense-in-depth (runHostScript already isolates args via argv).
  assertJobId(jobId);
  assertModelId(base);
  assertTag(tag);
  if (!isExportOuttype(outtype)) throw new Error(`GGUF type must be one of ${EXPORT_OUTTYPES.join(", ")}`);

  // Fixed command template; values bind to $1..$4 via "$@" — never interpolated.
  const cmd = 'bash ~/rantai_serve_finetune.sh "$@"';
  const cmdArgs = [jobId, base, tag, outtype];
  const lines: string[] = [];
  try {
    if (onStage) {
      let last = "";
      await runHostScriptStream(cmd, cmdArgs, (line) => {
        lines.push(line);
        const stage = exportStageFromLine(line);
        if (!stage) return;
        // Dedupe: only forward when the message or the % actually changes.
        const key = `${stage.message}:${stage.percent ?? ""}`;
        if (key === last) return;
        last = key;
        onStage(stage);
      });
    } else {
      const out = await runHostScript(cmd, cmdArgs);
      lines.push(...out.stdout.split("\n"));
    }
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : String(err));
  }
  // A vision-language base ends without an Ollama model: report the two files instead of a tag to chat with.
  const vl = parseVlExport(lines);
  return vl ? { tag: "", vl } : { tag };
}

/**
 * Fine-tunes for the model picker: our completed TRAIN jobs, each flagged with
 * whether it's been served to Ollama yet (`ready` + its `loadModelId` tag).
 * `fusedModelId` carries the train job id — the input to {@link exportFineTunedToGguf}.
 */
export async function fetchFineTuned(): Promise<FineTunedModel[]> {
  let rows: TlJob[];
  try {
    rows = await listJobsAllExperiments();
  } catch (err) {
    logServerError("fetchFineTuned", err);
    return [];
  }
  const servable = new Set(
    (await listOllamaModels()).map((m) => m.id.replace(/:latest$/, ""))
  );
  return rows
    .filter(isTrainJob)
    .filter((j) => String(j.status ?? "").toUpperCase() === "COMPLETE")
    .map((j) => {
      const d = j.job_data ?? {};
      const name = d.task_name ?? `Job ${j.id}`;
      const tag = fineTuneTag(name, String(j.id ?? ""));
      const ready = servable.has(tag);
      return {
        name,
        baseModelName: d.parameters?.model_name ?? "",
        fusedModelId: String(j.id ?? ""), // = train job id (export input)
        ready,
        loadModelId: ready ? tag : null,
      } satisfies FineTunedModel;
    });
}

type TlJob = {
  id?: number | string;
  status?: string;
  progress?: number;
  job_data?: {
    // v0.30.3 plugin jobs
    template_name?: string;
    model_name?: string;
    dataset?: string;
    // v0.40.0 provider (REMOTE) jobs
    task_name?: string;
    parameters?: { model_name?: string; dataset?: string };
    launch_progress?: { percent?: number };
    subtype?: string;
    run?: string;
    start_time?: string;
  };
};

/**
 * Raw TL jobs across EVERY experiment (TL scopes jobs per experiment), newest
 * first. Used by the fine-tune lists so a job launched into any experiment still
 * shows up. Sorted by start time desc; not-yet-started jobs sort to the top.
 */
async function listJobsAllExperiments(): Promise<TlJob[]> {
  const ids = await allExperimentIds();
  const perExperiment = await Promise.all(
    ids.map(async (id) => {
      try {
        const res = await tlFetch(`/experiment/${encodeURIComponent(id)}/jobs/list`);
        return unwrapList<TlJob>(await res.json().catch(() => []));
      } catch {
        return [];
      }
    })
  );
  return perExperiment
    .flat()
    .sort((a, b) =>
      (b.job_data?.start_time || "9999").localeCompare(a.job_data?.start_time || "9999")
    );
}

function normalizeJob(j: TlJob): TrainingJob {
  const d = j.job_data ?? {};
  const name = d.task_name ?? d.template_name ?? `Job ${j.id}`;
  // Provider jobs report progress under launch_progress until the trainer's
  // lab.update_progress() takes over; fall back to whichever exists.
  const progress =
    typeof j.progress === "number" && j.progress > 0
      ? j.progress
      : typeof d.launch_progress?.percent === "number"
        ? d.launch_progress.percent
        : 0;
  return {
    id: String(j.id ?? ""),
    name,
    status: j.status ?? "UNKNOWN",
    progress,
    model: d.parameters?.model_name ?? d.model_name,
    dataset: d.parameters?.dataset ?? d.dataset,
    adaptorName: d.task_name ?? d.template_name,
    ...(isDecisionJob(j)
      ? { kind: "decision" as const }
      : isVisionJob(j)
        ? { kind: "vision" as const }
        : isAsrJob(j)
          ? { kind: "asr" as const }
          : isTtsJob(j)
            ? { kind: "tts" as const }
            : {}),
  };
}

/**
 * All training jobs in our fine-tune experiment, newest first. v0.40.0 provider
 * jobs are all type=REMOTE, so we list everything (no `slim` — it strips the
 * job_data we classify on) and keep the ones that ran our trainer.
 */
export async function fetchTrainingJobs(): Promise<TrainingJob[]> {
  try {
    const rows = await listJobsAllExperiments();
    return rows.filter((j) => isTrainJob(j) || isDecisionJob(j) || isVisionJob(j) || isAsrJob(j) || isTtsJob(j)).map(normalizeJob);
  } catch (err) {
    logServerError("fetchTrainingJobs", err);
    return [];
  }
}

/** Ask a running training job to stop. Returns whether TL accepted the request. */
export async function stopTrainingJob(jobId: string): Promise<boolean> {
  try {
    const experiment = await resolveJobExperiment(jobId);
    const res = await tlFetch(
      `/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(jobId)}/stop`
    );
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Force-stop a training job's process tree if SIGTERM did not take within a
 * grace period.
 *
 * TL's stop sends only SIGTERM, which a training loop sitting deep in CUDA
 * kernels can defer for many steps — so pressing Stop can hang while the run
 * keeps stepping. After the grace period this SIGKILLs the job's processes. It
 * is a no-op if SIGTERM already stopped them (`ps` finds nothing), so it is safe
 * to always run — no "is it still running" check is needed.
 *
 * The kill matches the job's venv path. That pattern is built from `$1` at run
 * time, so it never appears literally in this escalation shell's own argv (which
 * carries the jobId only as a trailing arg) — the escalation cannot match, and
 * therefore cannot kill, itself. `grep -v grep` drops the grep process too.
 */
export async function hardStopAfterGrace(jobId: string, graceSeconds = 15): Promise<void> {
  try {
    assertJobId(jobId); // defence-in-depth; runHostScript also isolates args via argv
    await runHostScript(
      `sleep ${graceSeconds}; ` +
        `ps -eo pid,args 2>/dev/null | grep "$1/workspace/venv" | grep -v grep | ` +
        `awk '{print $1}' | xargs -r kill -9 2>/dev/null || true`,
      [jobId]
    );
  } catch {
    /* best-effort — the SIGTERM stop already went through */
  }
}

/** Delete a training job record. Returns whether TL accepted it. (v0.40.0: DELETE method.) */
export async function deleteTrainingJob(jobId: string): Promise<boolean> {
  try {
    const experiment = await resolveJobExperiment(jobId);
    const res = await tlFetch(
      `/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(jobId)}`,
      { method: "DELETE" }
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** Single training job status (v0.40.0: `/experiment/{id}/jobs/{id}`). */
export async function fetchTrainingJob(id: string): Promise<TrainingJob | null> {
  try {
    const experiment = await resolveJobExperiment(id);
    const res = await tlFetch(
      `/experiment/${encodeURIComponent(experiment)}/jobs/${encodeURIComponent(id)}`
    );
    if (!res.ok) return null;
    return normalizeJob((await res.json()) as TlJob);
  } catch (err) {
    logServerError("fetchTrainingJob", err);
    return null;
  }
}

