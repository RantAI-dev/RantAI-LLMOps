/**
 * Server-only client for the public Hugging Face Hub API, backing the in-app
 * "Hub" browser. Search models/datasets and read a model's available GGUF
 * quants. No auth needed for public repos; an optional `HF_TOKEN` lifts rate
 * limits and reaches gated repos.
 */
import { getHfToken } from "@/lib/settings-store";

const HF_API = "https://huggingface.co/api";
const TIMEOUT_MS = 15_000;

/** Auth header from the saved token (or `HF_TOKEN` env) — lets gated repos and
 *  higher rate limits work once the user sets a token in Fine-tune settings. */
async function hfHeaders(): Promise<Record<string, string>> {
  const token = await getHfToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// HF API sort field for each UI sort option (always descending).
const SORT_FIELD: Record<string, string> = {
  trending: "trendingScore",
  downloads: "downloads",
  likes: "likes",
  modified: "lastModified",
};

export type HubModel = {
  id: string;
  downloads: number;
  likes: number;
  task: string | null;
  updatedAt: string | null;
  gated: boolean;
  /** Which weight format the repo ships: `gguf` = chat-ready (Ollama can run it),
   *  `safetensors` = a fine-tune base (can't be chatted with directly). Drives the
   *  Hub badge + whether the card offers Download-for-chat or Fine-tune. */
  format: "gguf" | "safetensors";
  /** Total parameter count from HF safetensors metadata (null if unpublished). */
  params?: number | null;
};

export type HubSearch = {
  search?: string;
  /** HF pipeline_tag, e.g. "text-generation". */
  task?: string;
  /** HF Hub tag filter, e.g. "task_categories:text-generation". */
  filter?: string;
  sort?: string;
  limit?: number;
};

/** Search HF models, restricted to GGUF repos (the ones Ollama can pull + run). */
export async function searchHfModels(opts: HubSearch): Promise<HubModel[]> {
  const params = new URLSearchParams({ filter: "gguf", direction: "-1" });
  if (opts.search) params.set("search", opts.search);
  if (opts.task) params.set("pipeline_tag", opts.task);
  params.set("sort", SORT_FIELD[opts.sort ?? "trending"] ?? "trendingScore");
  params.set("limit", String(Math.min(Math.max(opts.limit ?? 30, 1), 60)));

  const res = await fetch(`${HF_API}/models?${params.toString()}`, {
    headers: await hfHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HF models ${res.status}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (Array.isArray(rows) ? rows : [])
    .map((m) => ({
      id: String(m.id ?? m.modelId ?? ""),
      downloads: Number(m.downloads ?? 0),
      likes: Number(m.likes ?? 0),
      task: (m.pipeline_tag as string | undefined) ?? null,
      updatedAt: (m.lastModified as string | undefined) ?? null,
      gated: Boolean(m.gated),
      format: "gguf" as const,
    }))
    .filter((m) => m.id);
}

/**
 * Search HF models that can be FINE-TUNED — full `transformers` text-generation
 * models (safetensors), NOT the GGUF/quantized repos `searchHfModels` returns.
 * GGUF/AWQ/GPTQ repos are inference-only and MLX/LiteRT/ONNX conversions are for other runtimes; neither can be trained or served by vLLM, so they are excluded.
 */
export async function searchHfTrainableModels(opts: HubSearch): Promise<HubModel[]> {
  const params = new URLSearchParams({
    direction: "-1",
    library: "transformers",
    pipeline_tag: "text-generation",
  });
  if (opts.search) params.set("search", opts.search);
  params.set("sort", SORT_FIELD[opts.sort ?? "downloads"] ?? "downloads");
  params.set("limit", String(Math.min(Math.max(opts.limit ?? 20, 1), 40)));
  // `expand[]` returns ONLY the expanded fields, so we must list every one we
  // read here — including `safetensors` for the parameter count (→ model size).
  for (const f of ["safetensors", "downloads", "likes", "pipeline_tag", "lastModified", "gated"]) {
    params.append("expand[]", f);
  }

  const res = await fetch(`${HF_API}/models?${params.toString()}`, {
    headers: await hfHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HF models ${res.status}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (Array.isArray(rows) ? rows : [])
    .map((m) => ({
      id: String(m.id ?? m.modelId ?? ""),
      downloads: Number(m.downloads ?? 0),
      likes: Number(m.likes ?? 0),
      task: (m.pipeline_tag as string | undefined) ?? null,
      updatedAt: (m.lastModified as string | undefined) ?? null,
      gated: Boolean(m.gated),
      format: "safetensors" as const,
      params: Number((m.safetensors as { total?: number } | undefined)?.total) || null,
    }))
    .filter((m) => m.id && !/gguf|awq|gptq|mlx|litert|onnx/i.test(m.id));
}

export type HubDataset = {
  id: string;
  downloads: number;
  likes: number;
  updatedAt: string | null;
  /** The dataset card says it holds images (a `modality:image` tag, or an image + text task). */
  image: boolean;
};

const IMAGE_TASKS = new Set([
  "task_categories:image-text-to-text",
  "task_categories:image-to-text",
  "task_categories:visual-question-answering",
  "task_categories:document-question-answering",
]);

/** True when a Hugging Face dataset's tags say it has images. Tags are the card's own claim, not a check of the
 *  files, so the trainer still verifies the image column when the job starts. */
export function isImageDataset(tags: unknown): boolean {
  return Array.isArray(tags) && tags.some((t) => typeof t === "string" && (t === "modality:image" || IMAGE_TASKS.has(t)));
}

/** Search HF datasets (for the fine-tune dataset browser). */
export async function searchHfDatasets(opts: HubSearch): Promise<HubDataset[]> {
  const params = new URLSearchParams({ direction: "-1" });
  if (opts.search) params.set("search", opts.search);
  if (opts.filter) params.set("filter", opts.filter);
  params.set("sort", SORT_FIELD[opts.sort ?? "trending"] ?? "trendingScore");
  params.set("limit", String(Math.min(Math.max(opts.limit ?? 30, 1), 60)));

  const res = await fetch(`${HF_API}/datasets?${params.toString()}`, {
    headers: await hfHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HF datasets ${res.status}`);
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return (Array.isArray(rows) ? rows : [])
    .map((d) => ({
      id: String(d.id ?? ""),
      downloads: Number(d.downloads ?? 0),
      likes: Number(d.likes ?? 0),
      updatedAt: (d.lastModified as string | undefined) ?? null,
      image: isImageDataset(d.tags),
    }))
    .filter((d) => d.id);
}

export type HubQuant = { file: string; quant: string; sizeBytes?: number | null };
export type HubModelDetail = { id: string; gated: boolean; quants: HubQuant[] };

/** Quant tag from a GGUF filename, e.g. "Model-Q4_K_M.gguf" -> "Q4_K_M". */
export function quantFromFile(file: string): string {
  const base = file.replace(/\.gguf$/i, "");
  const m = base.match(/(?:^|[._-])((?:IQ|Q)\d[A-Za-z0-9_]*|F16|F32|BF16)$/i);
  return (m ? m[1] : (base.split(/[._-]/).pop() ?? "default")).toUpperCase();
}

/** A model's GGUF quants + gated status (drives the download quant picker). */
export async function hfModelDetail(repo: string): Promise<HubModelDetail> {
  // `repo` is client-supplied ("owner/name"); encode each segment so it can't
  // manipulate the request path/query (e.g. "x?full=true" or "../").
  const encoded = repo.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`${HF_API}/models/${encoded}?blobs=true`, {
    headers: await hfHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HF model ${res.status}`);
  const data = (await res.json()) as {
    id?: string;
    gated?: boolean | string;
    siblings?: Array<{ rfilename?: string; size?: number; lfs?: { size?: number } }>;
  };
  const seen = new Set<string>();
  const quants = (data.siblings ?? [])
    .filter((s) => (s.rfilename ?? "").toLowerCase().endsWith(".gguf"))
    .map((s) => {
      const file = s.rfilename ?? "";
      const rawSize = typeof s.size === "number" ? s.size : typeof s.lfs?.size === "number" ? s.lfs.size : null;
      return { file, quant: quantFromFile(file), sizeBytes: rawSize && rawSize > 0 ? rawSize : null };
    })
    .filter((q) => (seen.has(q.quant) ? false : (seen.add(q.quant), true)));
  return { id: data.id ?? repo, gated: Boolean(data.gated), quants };
}
