/** Deployer-only artifact boundary. No browser path or URL accepted. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, opendir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
  compareSamples,
  compareStructures,
  computeEffectiveBpw,
  fingerprint,
  INSPECT_LIMITS,
  inspectFile,
  InspectionError,
  isDecoderSupported,
  openArtifact,
  parseInspectionJson,
  readWeightProfile,
  readWeightTile,
  sampledValues,
  sampledValuesWithBytes,
  sanitizeChatTemplate,
  summarizeSample,
  type HealthScanResult,
  type Inspection,
  type TensorHealthRow,
  type TensorInfo,
  type TokenizerSummary,
} from "./model-inspector";
import { buildLayerMatrix, differenceValues } from "./model-inspector-visual";

export type ArtifactSource =
  | { kind: "ollama"; tag: string }
  | { kind: "tl"; relative: string }
  | { kind: "hf"; repo: string };

export type InspectQuery = {
  action: "summary" | "tensors" | "tensor" | "sample" | "compare" | "tile" | "health" | "profile";
  artifactId?: string;
  inspectionId?: string;
  tensor?: string;
  q?: string;
  dtype?: string;
  group?: string;
  sort?: "name" | "size";
  cursor?: string;
  limit?: number;
  candidateArtifactId?: string;
  candidateInspectionId?: string;
  row?: string;
  col?: string;
  plane?: string;
  rows?: number;
  cols?: number;
};

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function error(code: string, status = 422): never {
  throw new InspectionError(code, status);
}
const roots = () => ({
  tl: process.env.MODEL_INSPECT_TL_ROOT || "/inspect/tl",
  hf: process.env.MODEL_INSPECT_HF_ROOT || "/inspect/hf",
  ollama: process.env.MODEL_INSPECT_OLLAMA_ROOT || "/inspect/ollama",
});

/** Safe boolean-only readiness probe of read-only inspector mounts and socket isolation. */
export async function inspectHealth() {
  const r = roots();
  const readable = async (p: string) => {
    try {
      await access(p, constants.R_OK);
      return true;
    } catch {
      return false;
    }
  };
  const [tl, ollama, hf, dockerSocketMounted] = await Promise.all([
    readable(r.tl),
    readable(r.ollama),
    readable(r.hf),
    readable("/var/run/docker.sock"),
  ]);
  return { ok: true, volumes: { tl, ollama, hf }, dockerSocketMounted };
}

export function safeRelative(value: string) {
  if (
    !value ||
    value.length > 2048 ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.split("/").some((p) => !p || p === "." || p === "..") ||
    value.includes(":")
  ) {
    error("INVALID_ARTIFACT_PATH", 400);
  }
  return value;
}

export async function containedPath(root: string, name: string) {
  safeRelative(name);
  const base = await realpath(root);
  const path = await realpath(resolve(base, name));
  const rel = relative(base, path);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) error("ARTIFACT_OUTSIDE_ROOT", 403);
  return path;
}

async function smallJson(path: string, root: string, maxBytes: number = INSPECT_LIMITS.headerBytes) {
  const f = await openArtifact(path, root);
  try {
    const s = await f.stat();
    if (!s.isFile() || s.size > maxBytes) error("LIMIT_EXCEEDED");
    const b = Buffer.alloc(s.size);
    let done = 0;
    while (done < b.length) {
      const r = await f.read(b, done, b.length - done, done);
      if (!r.bytesRead) error("ARTIFACT_CHANGED", 409);
      done += r.bytesRead;
    }
    const after = await f.stat();
    if (after.size !== s.size || after.mtimeMs !== s.mtimeMs || after.ctimeMs !== s.ctimeMs) error("ARTIFACT_CHANGED", 409);
    return parseInspectionJson(new TextDecoder("utf-8", { fatal: true }).decode(b));
  } finally {
    await f.close();
  }
}

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
type Artifact = { id: string; name: string; path: string; root: string };

async function readSafeTensorsTokenizer(artifactPath: string, root: string): Promise<TokenizerSummary | null> {
  try {
    const relDir = relative(await realpath(root), dirname(artifactPath));
    const candidate = relDir ? `${relDir}/tokenizer_config.json` : "tokenizer_config.json";
    const resolved = await containedPath(root, candidate);
    const parsed = await smallJson(resolved, root, 1024 * 1024);
    if (!object(parsed)) return null;
    const tokenText = (v: unknown): string | null => {
      if (typeof v === "string") return v.slice(0, 64);
      if (object(v) && typeof v.content === "string") return v.content.slice(0, 64);
      return null;
    };
    const tpl = sanitizeChatTemplate(parsed.chat_template);
    const model = typeof parsed.tokenizer_class === "string" ? parsed.tokenizer_class.slice(0, 64) : null;
    const bosTokenId = tokenText(parsed.bos_token);
    const eosTokenId = tokenText(parsed.eos_token);
    const padTokenId = tokenText(parsed.pad_token);
    const unkTokenId = tokenText(parsed.unk_token);
    if (!model && !bosTokenId && !eosTokenId && !tpl.text) return null;
    return {
      source: "tokenizer_config.json",
      model,
      pre: null,
      vocabSize: null,
      bosTokenId,
      eosTokenId,
      padTokenId,
      unkTokenId,
      addBosToken: typeof parsed.add_bos_token === "boolean" ? parsed.add_bos_token : null,
      addEosToken: typeof parsed.add_eos_token === "boolean" ? parsed.add_eos_token : null,
      chatTemplate: tpl.text,
      chatTemplateTruncated: tpl.truncated,
    };
  } catch {
    return null;
  }
}

async function artifacts(source: ArtifactSource): Promise<Artifact[]> {
  const r = roots();
  let path: string;
  let root: string;
  if (source.kind === "ollama") {
    root = r.ollama;
    if (typeof source.tag !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/:\-]{0,255}$/.test(source.tag)) {
      error("INVALID_MODEL_ID", 400);
    }
    const colon = source.tag.lastIndexOf(":");
    const repo = colon > source.tag.lastIndexOf("/") ? source.tag.slice(0, colon) : source.tag;
    const tag = colon > source.tag.lastIndexOf("/") ? source.tag.slice(colon + 1) : "latest";
    const parts = repo.split("/");
    if (parts.some((p) => !p || p === "." || p === "..") || !tag || tag === "." || tag === "..") {
      error("INVALID_MODEL_ID", 400);
    }
    const model =
      parts.length === 1
        ? `registry.ollama.ai/library/${repo}`
        : parts.length === 2
          ? `registry.ollama.ai/${repo}`
          : repo;
    const manifest = await smallJson(await containedPath(root, `models/manifests/${model}/${tag}`), root);
    if (!object(manifest) || !Array.isArray(manifest.layers) || manifest.layers.length > 256) {
      error("MALFORMED_MANIFEST");
    }
    const layers = manifest.layers.filter(
      (v) => object(v) && v.mediaType === "application/vnd.ollama.image.model"
    ) as Record<string, unknown>[];
    if (layers.length !== 1 || typeof layers[0].digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(layers[0].digest)) {
      error("UNSUPPORTED_OLLAMA_MANIFEST");
    }
    path = await containedPath(root, `models/blobs/${layers[0].digest.replace(":", "-")}`);
    return [{ id: hash(layers[0].digest), name: "model.gguf", path, root }];
  }
  if (source.kind === "tl") {
    root = r.tl;
    path = await containedPath(root, source.relative);
  } else if (source.kind === "hf") {
    root = r.hf;
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repo) || source.repo.split("/").some((p) => p === "." || p === "..")) {
      error("INVALID_MODEL_ID", 400);
    }
    const repo = `hub/models--${source.repo.replace("/", "--")}`;
    const ref = await openArtifact(await containedPath(root, `${repo}/refs/main`), root);
    let revision: string;
    try {
      const before = await ref.stat({ bigint: true });
      if (before.size > BigInt(128)) error("MALFORMED_MANIFEST");
      const bytes = Buffer.alloc(128);
      const read = await ref.read(bytes, 0, bytes.length, 0);
      revision = bytes.subarray(0, read.bytesRead).toString("utf8").trim();
      if (fingerprint(await ref.stat({ bigint: true })) !== fingerprint(before)) error("ARTIFACT_CHANGED", 409);
    } finally {
      await ref.close();
    }
    if (!/^[a-f0-9]{40,64}$/.test(revision)) error("MALFORMED_MANIFEST");
    path = await containedPath(root, `${repo}/snapshots/${revision}`);
  } else {
    return error("INVALID_SOURCE", 400);
  }

  const info = await stat(path);
  if (info.isFile()) {
    if (!/\.(gguf|safetensors)$/i.test(path)) error("UNSUPPORTED_FORMAT", 415);
    return [{ id: hash(basename(path)), name: basename(path), path, root }];
  }
  if (!info.isDirectory()) error("ARTIFACT_MISSING", 404);
  const entries: string[] = [];
  const dir = await opendir(path);
  let scanned = 0;
  for await (const d of dir) {
    if (++scanned > 4096) error("LIMIT_EXCEEDED");
    if (/\.(gguf|safetensors|safetensors\.index\.json)$/i.test(d.name)) entries.push(d.name);
  }
  if (entries.length > 256) error("LIMIT_EXCEEDED");
  entries.sort();
  const indexes = entries.filter((n) => n.endsWith(".safetensors.index.json"));
  const files = indexes.length ? entries.filter((n) => !n.endsWith(".safetensors")) : entries;
  const out: Artifact[] = [];
  for (const name of files) {
    out.push({ id: hash(name), name, path: await containedPath(root, relative(root, join(path, name))), root });
  }
  return out;
}

type Snapshot = {
  index: Inspection;
  files: Map<string, { path: string; root: string; index: Inspection }>;
  checks: { path: string; identity: string }[];
};
const cache = new Map<string, Snapshot>();
let active = false;

async function unchanged(snapshot: Snapshot) {
  for (const c of snapshot.checks) {
    if (fingerprint(await stat(c.path, { bigint: true })) !== c.identity) return false;
  }
  return true;
}

async function load(
  source: ArtifactSource,
  artifactId?: string,
  deadline = Date.now() + INSPECT_LIMITS.milliseconds
): Promise<{ snapshot: Snapshot; available: { id: string; name: string }[]; selected: string }> {
  const list = await artifacts(source);
  if (!list.length) error("NO_SUPPORTED_ARTIFACT", 404);
  const artifact = artifactId ? list.find((a) => a.id === artifactId) : list[0];
  if (!artifact) return error("ARTIFACT_MISSING", 404);
  const key = hash(JSON.stringify(source) + artifact.id + artifact.path);
  const cached = cache.get(key);
  const available = list.map((a) => ({ id: a.id, name: a.name }));
  if (cached && (await unchanged(cached))) return { snapshot: cached, available, selected: artifact.id };
  cache.delete(key);

  const checks: Snapshot["checks"] = [];
  const files: Snapshot["files"] = new Map();
  const children: Inspection[] = [];
  const track = async (path: string) => {
    const identity = fingerprint(await stat(path, { bigint: true }));
    checks.push({ path, identity });
    return identity;
  };
  await track(artifact.path);
  let missing = 0;

  if (artifact.name.endsWith(".index.json")) {
    const manifest = await smallJson(artifact.path, artifact.root);
    if (!object(manifest) || !object(manifest.weight_map)) error("MALFORMED_MANIFEST");
    const entries = Object.entries(manifest.weight_map);
    if (!entries.length || entries.length > INSPECT_LIMITS.tensors) error("LIMIT_EXCEEDED");
    const names = [
      ...new Set(
        entries.map(([, shard]) => {
          if (typeof shard !== "string" || !/^[A-Za-z0-9_.-]+\.safetensors$/.test(shard) || shard.includes("..")) {
            return error("INVALID_SHARD_PATH");
          }
          return shard;
        })
      ),
    ];
    if (names.length > 128) error("LIMIT_EXCEEDED");
    const dir = join(artifact.path, "..");
    await track(dir);
    for (const name of names) {
      if (Date.now() > deadline) error("INSPECTION_TIMEOUT", 429);
      let path: string;
      try {
        path = await containedPath(artifact.root, relative(artifact.root, join(dir, name)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          missing++;
          continue;
        }
        throw e;
      }
      await track(path);
      const index = await inspectFile(path, name, deadline, artifact.root);
      children.push(index);
      files.set(name, { path, root: artifact.root, index });
      if (children.reduce((n, c) => n + c.tensorCount, 0) > INSPECT_LIMITS.tensors) error("LIMIT_EXCEEDED");
      for (const t of index.tensors) if (manifest.weight_map[t.name] !== name) error("SHARD_MAPPING_MISMATCH");
      const found = new Set(index.tensors.map((t) => t.name));
      for (const [tensor, shard] of entries) if (shard === name && !found.has(tensor)) error("SHARD_MAPPING_MISMATCH");
    }
  } else {
    const index = await inspectFile(artifact.path, artifact.name, deadline, artifact.root);
    children.push(index);
    files.set(artifact.name, { path: artifact.path, root: artifact.root, index });
  }

  const tensors = children.flatMap((c) => c.tensors);
  if (new Set(tensors.map((t) => t.name)).size !== tensors.length) error("DUPLICATE_TENSOR");
  const identity = hash(checks.map((c) => c.identity).join(":"));
  const format = artifact.name.endsWith(".index.json") ? "SafeTensors sharded" : children[0].format;
  let tokenizer = children.find((c) => c.tokenizer)?.tokenizer ?? null;
  if (!tokenizer && format.startsWith("SafeTensors")) {
    tokenizer = await readSafeTensorsTokenizer(artifact.path, artifact.root);
  }
  const knownStored = tensors.reduce((n, t) => n + BigInt(t.storedBytes ?? 0), BigInt(0));
  const knownElements = tensors.reduce((n, t) => n + (t.storedBytes === null ? BigInt(0) : BigInt(t.elements)), BigInt(0));

  const index: Inspection = {
    schemaVersion: 1,
    inspectionId: hash(key + identity),
    artifactIdentity: identity,
    source: artifact.name,
    format,
    completeness: missing ? "partial" : "complete",
    architecture: children.find((c) => c.architecture)?.architecture ?? null,
    fileBytes: children.reduce((n, c) => n + BigInt(c.fileBytes), BigInt(0)).toString(),
    tensorCount: tensors.length,
    elements: children.reduce((n, c) => n + BigInt(c.elements), BigInt(0)).toString(),
    storedBytes: knownStored.toString(),
    unknownStorageCount: children.reduce((n, c) => n + c.unknownStorageCount, 0),
    effectiveBitsPerWeight: computeEffectiveBpw(knownStored, knownElements),
    metadata: children
      .flatMap((c) => c.metadata.map((m) => ({ ...m, key: `${c.source}: ${m.key}` })))
      .slice(0, 200),
    metadataCount: children.reduce((n, c) => n + c.metadataCount, 0),
    tokenizer,
    warnings: [
      ...new Set(children.flatMap((c) => c.warnings)),
      ...(missing ? [`${missing} missing shard(s); totals/charts cover present shards only.`] : []),
      "File identity uses device/inode/size/mtime/ctime, not a full-content integrity checksum.",
      "Header metadata does not prove inference support or resident RAM.",
    ],
    tensors,
  };
  if (artifact.name.endsWith(".index.json")) {
    index.warnings = index.warnings.filter((w) => !w.startsWith("Shard file inspected without"));
  } else if (children.some((c) => c.completeness === "partial")) {
    index.completeness = "partial";
  }
  index.architectureFacts = children.flatMap((c) => c.architectureFacts ?? []).slice(0, 64);

  const snapshot = { index, files, checks };
  if (!(await unchanged(snapshot))) error("ARTIFACT_CHANGED", 409);
  while (cache.size >= 2) cache.delete(cache.keys().next().value!);
  cache.set(key, snapshot);
  return { snapshot, available, selected: artifact.id };
}

export function parseInspectQuery(params: URLSearchParams): InspectQuery {
  const allowed = new Set([
    "modelId",
    "candidateId",
    "action",
    "artifactId",
    "inspectionId",
    "tensor",
    "q",
    "dtype",
    "group",
    "sort",
    "cursor",
    "limit",
    "candidateArtifactId",
    "candidateInspectionId",
    "row",
    "col",
    "plane",
    "rows",
    "cols",
  ]);
  for (const [k, v] of params) {
    if (!allowed.has(k) || params.getAll(k).length !== 1 || v.length > (k === "tensor" ? 1024 : 512)) {
      error("INVALID_INPUT", 400);
    }
  }
  const action = params.get("action") ?? "summary";
  if (!["summary", "tensors", "tensor", "sample", "compare", "tile", "health", "profile"].includes(action)) {
    error("INVALID_INPUT", 400);
  }
  const limitText = params.get("limit") ?? "50";
  if (!/^[1-9]\d{0,2}$/.test(limitText) || Number(limitText) > 100) error("INVALID_INPUT", 400);
  const sort = params.get("sort") ?? "name";
  if (sort !== "name" && sort !== "size") error("INVALID_INPUT", 400);
  for (const k of ["artifactId", "inspectionId", "candidateArtifactId", "candidateInspectionId"]) {
    if (params.has(k) && !/^[a-f0-9]{64}$/.test(params.get(k)!)) error("INVALID_INPUT", 400);
  }
  const tile: Partial<InspectQuery> = {};
  if (action === "tile") {
    if (!params.get("tensor")) error("INVALID_INPUT", 400);
    for (const k of ["row", "col", "plane"] as const) {
      const v = params.get(k) ?? "0";
      if (!/^(0|[1-9]\d{0,19})$/.test(v)) error("INVALID_TILE", 400);
      tile[k] = v;
    }
    for (const k of ["rows", "cols"] as const) {
      const v = params.get(k) ?? "32";
      if (!/^[1-9]\d?$/.test(v) || Number(v) > 64) error("INVALID_TILE", 400);
      tile[k] = Number(v);
    }
  } else if (["row", "col", "plane", "rows", "cols"].some((k) => params.has(k))) {
    error("INVALID_INPUT", 400);
  }
  return {
    ...Object.fromEntries([...params].filter(([k]) => !["modelId", "candidateId"].includes(k))),
    action,
    sort,
    limit: Number(limitText),
    ...tile,
  } as InspectQuery;
}

export function tensorPage(index: Inspection, q: InspectQuery) {
  const signature = hash(
    JSON.stringify([index.inspectionId, q.q ?? "", q.dtype ?? "", q.group ?? "", q.sort ?? "name", q.limit ?? 50])
  );
  let offset = 0;
  if (q.cursor) {
    const m = /^(\d{1,6}):([a-f0-9]{64})$/.exec(q.cursor);
    if (!m || m[2] !== signature) error("STALE_CURSOR", 409);
    offset = Number(m[1]);
  }
  const rows = index.tensors.filter(
    (t) =>
      (!q.q || t.name.toLowerCase().includes(q.q.toLowerCase())) &&
      (!q.dtype || t.dtype === q.dtype) &&
      (!q.group || t.group === q.group)
  );
  rows.sort((a, b) =>
    q.sort === "size" && a.storedBytes !== b.storedBytes
      ? BigInt(a.storedBytes ?? -1) > BigInt(b.storedBytes ?? -1)
        ? -1
        : 1
      : a.name.localeCompare(b.name)
  );
  const limit = q.limit ?? 50;
  if (offset > rows.length) error("INVALID_CURSOR", 400);
  return {
    tensors: rows.slice(offset, offset + limit),
    total: rows.length,
    nextCursor: offset + limit < rows.length ? `${offset + limit}:${signature}` : null,
  };
}

export function breakdown(tensors: TensorInfo[], field: "dtype" | "group") {
  const map = new Map<string, { label: string; bytes: bigint; count: number; unknown: number }>();
  for (const t of tensors) {
    const v = map.get(t[field]) ?? { label: t[field], bytes: BigInt(0), count: 0, unknown: 0 };
    v.bytes += BigInt(t.storedBytes ?? 0);
    v.count++;
    if (t.storedBytes === null) v.unknown++;
    map.set(t[field], v);
  }
  const all = [...map.values()].sort((a, b) =>
    a.bytes > b.bytes ? -1 : a.bytes < b.bytes ? 1 : a.label.localeCompare(b.label)
  );
  const rows = all.slice(0, 20);
  if (all.length > 20) {
    rows.push(
      all
        .slice(20)
        .reduce(
          (v, row) => ({
            label: "Other groups",
            bytes: v.bytes + row.bytes,
            count: v.count + row.count,
            unknown: v.unknown + row.unknown,
          }),
          { label: "Other groups", bytes: BigInt(0), count: 0, unknown: 0 }
        )
    );
  }
  return rows.map((r) => ({ ...r, bytes: r.bytes.toString() }));
}

async function runBoundedHealthScan(snapshot: Snapshot, deadline: number): Promise<HealthScanResult> {
  const { index, files } = snapshot;
  const supported = index.tensors.filter((t) => isDecoderSupported(index.format, t.dtype) && t.blockBytes > 0);
  const maxTensors = Math.min(INSPECT_LIMITS.healthMaxTensors, supported.length);
  const selected: TensorInfo[] = [];
  for (let i = 0; i < maxTensors; i++) {
    const idx = maxTensors <= 1 ? 0 : Math.floor((i * (supported.length - 1)) / (maxTensors - 1));
    selected.push(supported[idx]);
  }
  const rows: TensorHealthRow[] = [];
  let totalReadBytes = 0;
  let stoppedByBudget = false;
  for (const t of selected) {
    if (Date.now() > deadline || totalReadBytes >= INSPECT_LIMITS.healthMaxBytes) {
      stoppedByBudget = true;
      break;
    }
    const estRead = INSPECT_LIMITS.healthPositionsPerTensor * t.blockBytes;
    if (totalReadBytes > 0 && totalReadBytes + estRead > INSPECT_LIMITS.healthMaxBytes) {
      stoppedByBudget = true;
      break;
    }
    const file = files.get(t.file)!;
    const { values, readBytes } = await sampledValuesWithBytes(
      file.path,
      file.index,
      t.name,
      file.root,
      INSPECT_LIMITS.healthPositionsPerTensor,
      deadline
    );
    totalReadBytes += readBytes;
    const s = summarizeSample(values, t.elements, t.storedBytes);
    rows.push({
      name: t.name,
      group: t.group,
      dtype: t.dtype,
      elements: t.elements,
      sampleCount: s.sampleCount,
      rms: s.rms,
      std: s.std,
      min: s.min,
      max: s.max,
      nearZeroFraction: s.nearZeroFraction,
      outlierCount: s.outlierCount,
      nonfiniteCount: s.nonfinite.nan + s.nonfinite.positiveInfinity + s.nonfinite.negativeInfinity,
      effectiveBitsPerWeight: s.effectiveBitsPerWeight,
    });
  }
  return {
    scannedTensors: rows.length,
    supportedTensors: supported.length,
    totalTensors: index.tensorCount,
    positionsPerTensor: INSPECT_LIMITS.healthPositionsPerTensor,
    totalReadBytes,
    budgetBytes: INSPECT_LIMITS.healthMaxBytes,
    stoppedByBudget,
    nonfiniteTensors: rows.filter((r) => r.nonfiniteCount > 0).length,
    rows,
    note: "Bounded uniform sample across strided supported tensors (<= 8 MiB read cap); not a whole-file quality certification.",
  };
}

export async function inspectRequest(source: ArtifactSource, q: InspectQuery, candidate?: ArtifactSource) {
  if (active) error("INSPECTOR_BUSY", 429);
  active = true;
  try {
    const deadline = Date.now() + INSPECT_LIMITS.milliseconds;
    const { snapshot, available, selected } = await load(source, q.artifactId, deadline);
    const { index } = snapshot;
    if (q.action !== "summary" && q.inspectionId !== index.inspectionId) error("ARTIFACT_CHANGED", 409);
    const envelope = {
      schemaVersion: 1,
      inspectionId: index.inspectionId,
      artifactIdentity: index.artifactIdentity,
      format: index.format,
      completeness: index.completeness,
      source: index.source,
      warnings: index.warnings,
    };

    if (q.action === "summary") {
      const summary = { ...index, tensors: undefined };
      return {
        ...summary,
        available,
        selected,
        dtypeChart: breakdown(index.tensors, "dtype"),
        groupChart: breakdown(index.tensors, "group"),
        layerMatrix: buildLayerMatrix(index.tensors),
        largest: tensorPage(index, { action: "tensors", sort: "size", limit: 10 }).tensors,
        dynamic: {
          supported: false,
          reason:
            "Existing Ollama /api/chat and vLLM/SGLang /v1/chat/completions adapters return text, usage and timing, not activation/attention tensors. No capture instrumentation or identity-bound probe artifacts exist in this runtime.",
        },
      };
    }

    if (q.action === "tensors") return { ...envelope, ...tensorPage(index, q) };

    if (q.action === "health") {
      const health = await runBoundedHealthScan(snapshot, deadline);
      if (!(await unchanged(snapshot))) error("ARTIFACT_CHANGED", 409);
      return { ...envelope, health };
    }

    const tensor = index.tensors.find((t) => t.name === q.tensor);
    if (q.action === "tensor") {
      if (!tensor) error("TENSOR_MISSING", 404);
      return { ...envelope, tensor };
    }
    if (q.action === "sample") {
      if (!tensor) return error("TENSOR_MISSING", 404);
      const file = snapshot.files.get(tensor.file)!;
      const sample = summarizeSample(
        await sampledValues(file.path, file.index, tensor.name, file.root),
        tensor.elements,
        tensor.storedBytes
      );
      if (!(await unchanged(snapshot))) error("ARTIFACT_CHANGED", 409);
      return { ...envelope, tensor, sample };
    }
    if (q.action === "profile") {
      if (!tensor) return error("TENSOR_MISSING", 404);
      const file = snapshot.files.get(tensor.file)!;
      const profile = await readWeightProfile(file.path, file.index, tensor.name, file.root);
      if (!(await unchanged(snapshot))) error("ARTIFACT_CHANGED", 409);
      return { ...envelope, tensor, profile };
    }
    if (q.action === "tile") {
      if (!tensor) return error("TENSOR_MISSING", 404);
      const tileQuery = {
        row: q.row ?? "0",
        col: q.col ?? "0",
        plane: q.plane ?? "0",
        rows: q.rows ?? 32,
        cols: q.cols ?? 32,
      };
      let other: Awaited<ReturnType<typeof load>> | undefined;
      let right: TensorInfo | undefined;
      if (candidate) {
        if (!q.candidateInspectionId) error("CANDIDATE_IDENTITY_REQUIRED", 400);
        other = await load(candidate, q.candidateArtifactId, deadline);
        if (other.snapshot.index.inspectionId !== q.candidateInspectionId) error("ARTIFACT_CHANGED", 409);
        right = other.snapshot.index.tensors.find((t) => t.name === tensor.name);
        if (!right || tensor.shape.join(",") !== right.shape.join(",")) error("INCOMPATIBLE_SHAPE_OR_MAPPING");
        if (index.format.startsWith("GGUF") !== other.snapshot.index.format.startsWith("GGUF")) {
          error("INCOMPATIBLE_FORMAT_ORDER");
        }
      } else if (q.candidateArtifactId || q.candidateInspectionId) {
        error("CANDIDATE_REQUIRED", 400);
      }
      const file = snapshot.files.get(tensor.file)!;
      const tile = await readWeightTile(file.path, file.index, tensor.name, tileQuery, file.root);
      let candidateTile = null;
      if (other && right) {
        const cFile = other.snapshot.files.get(right.file)!;
        candidateTile = await readWeightTile(cFile.path, cFile.index, right.name, tileQuery, cFile.root);
      }
      if (!(await unchanged(snapshot)) || (other && !(await unchanged(other.snapshot)))) {
        error("ARTIFACT_CHANGED", 409);
      }
      return {
        ...envelope,
        tensor,
        tile,
        candidateTile,
        candidateInspectionId: other?.snapshot.index.inspectionId ?? null,
        difference: candidateTile ? differenceValues(tile.values, candidateTile.values) : null,
        differenceConvention: "candidate minus base; nonfinite pair produces NaN; no cross-format transpose",
      };
    }

    if (!candidate) return error("CANDIDATE_REQUIRED", 400);
    const other = await load(candidate, q.candidateArtifactId, deadline);
    const diff = compareStructures(index, other.snapshot.index);
    if (q.candidateInspectionId && q.candidateInspectionId !== other.snapshot.index.inspectionId) {
      error("ARTIFACT_CHANGED", 409);
    }
    let valueDiff = null;
    let valueUnsupported: string | null = null;
    if (q.tensor) {
      const right = other.snapshot.index.tensors.find((t) => t.name === q.tensor);
      if (!tensor || !right || tensor.shape.join(",") !== right.shape.join(",") || tensor.elements !== right.elements) {
        valueUnsupported = "INCOMPATIBLE_SHAPE_OR_MAPPING";
      } else if (index.format.startsWith("GGUF") !== other.snapshot.index.format.startsWith("GGUF")) {
        valueUnsupported = "INCOMPATIBLE_FORMAT_ORDER";
      } else {
        const a = snapshot.files.get(tensor.file)!;
        const b = other.snapshot.files.get(right.file)!;
        try {
          valueDiff = compareSamples(
            await sampledValues(a.path, a.index, tensor.name, a.root),
            await sampledValues(b.path, b.index, right.name, b.root)
          );
        } catch (e) {
          if (e instanceof InspectionError && e.code === "UNSUPPORTED_DTYPE") valueUnsupported = e.code;
          else throw e;
        }
      }
    }
    if (!(await unchanged(snapshot)) || !(await unchanged(other.snapshot))) error("ARTIFACT_CHANGED", 409);
    const offset = q.cursor ? Number(q.cursor.split(":")[0]) : 0;
    const binding = hash(index.inspectionId + other.snapshot.index.inspectionId + (q.q ?? "") + (q.limit ?? 50));
    if (q.cursor && !new RegExp(`^\\d{1,6}:${binding}$`).test(q.cursor)) error("STALE_CURSOR", 409);
    const rows = diff.rows.filter((r) => !q.q || r.name.toLowerCase().includes(q.q.toLowerCase()));
    const limit = q.limit ?? 50;
    return {
      ...envelope,
      candidateInspectionId: other.snapshot.index.inspectionId,
      candidateCompleteness: other.snapshot.index.completeness,
      candidateWarnings: other.snapshot.index.warnings,
      counts: diff.counts,
      metadataDiff: { base: index.metadata, candidate: other.snapshot.index.metadata },
      rows: rows.slice(offset, offset + limit),
      total: rows.length,
      nextCursor: offset + limit < rows.length ? `${offset + limit}:${binding}` : null,
      valueDiff,
      valueUnsupported,
      note: "Same means matching structure/storage only, not identical weights or equivalent quality.",
    };
  } catch (e) {
    if (e instanceof InspectionError) throw e;
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return error("ARTIFACT_MISSING_OR_VOLUME_UNMOUNTED", 404);
    return error("INSPECTOR_READ_FAILED", 502);
  } finally {
    active = false;
  }
}
