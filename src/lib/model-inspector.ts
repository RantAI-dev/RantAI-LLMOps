/** Independent, CPU-only readers of GGUF v2/v3 (little endian) and SafeTensors.
 * Never imports model code. All offsets/counts are checked before allocation/read.
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import { relative, sep } from "node:path";
import { encodeWeight, matrixLayout, planeIndices, type TileQuery, type WeightTile } from "./model-inspector-visual";

export const INSPECT_LIMITS = {
  headerBytes: 32 * 1024 * 1024,
  tensors: 100_000,
  metadata: 100_000,
  stringBytes: 1024 * 1024,
  dimensions: 8,
  sample: 2048,
  milliseconds: 15_000,
  healthMaxTensors: 64,
  healthPositionsPerTensor: 256,
  healthMaxBytes: 8 * 1024 * 1024,
  chatTemplateChars: 4096,
} as const;

export const SUPPORTED_GGUF_DECODERS = [
  "F32",
  "F16",
  "BF16",
  "Q8_0",
  "Q4_0",
  "Q4_1",
  "Q5_0",
  "Q5_1",
  "Q2_K",
  "Q3_K",
  "Q4_K",
  "Q5_K",
  "Q6_K",
] as const;
export const SUPPORTED_SAFETENSORS_DECODERS = ["F32", "F16", "BF16"] as const;

export function isDecoderSupported(format: string, dtype: string): boolean {
  const list: readonly string[] = format.startsWith("GGUF")
    ? SUPPORTED_GGUF_DECODERS
    : SUPPORTED_SAFETENSORS_DECODERS;
  return list.includes(dtype);
}

export class InspectionError extends Error {
  constructor(readonly code: string, readonly status = 422) {
    super(code);
  }
}

export type TensorInfo = {
  name: string;
  shape: string[];
  dtype: string;
  elements: string;
  storedBytes: string | null;
  offset: string;
  file: string;
  group: string;
  block: number;
  blockBytes: number;
};

export type MetadataInfo = { key: string; type: string; preview: string; truncated: boolean };

export type TokenizerSummary = {
  source: "gguf-header" | "tokenizer_config.json";
  model: string | null;
  pre: string | null;
  vocabSize: number | null;
  bosTokenId: string | null;
  eosTokenId: string | null;
  padTokenId: string | null;
  unkTokenId: string | null;
  addBosToken: boolean | null;
  addEosToken: boolean | null;
  chatTemplate: string | null;
  chatTemplateTruncated: boolean;
};

export type Inspection = {
  schemaVersion: 1;
  inspectionId: string;
  artifactIdentity: string;
  format: string;
  source: string;
  completeness: "complete" | "partial";
  architecture: string | null;
  fileBytes: string;
  tensorCount: number;
  elements: string;
  storedBytes: string;
  unknownStorageCount: number;
  effectiveBitsPerWeight: number | null;
  metadata: MetadataInfo[];
  metadataCount: number;
  architectureFacts?: { key: string; value: string }[];
  tokenizer?: TokenizerSummary | null;
  warnings: string[];
  tensors: TensorInfo[];
};

const U64_MAX = (BigInt(1) << BigInt(64)) - BigInt(1);
function fail(code = "MALFORMED_FORMAT"): never {
  throw new InspectionError(
    code,
    code === "ARTIFACT_CHANGED" ? 409 : code === "LIMIT_EXCEEDED" ? 413 : 422
  );
}
function safeNumber(n: bigint, max = Number.MAX_SAFE_INTEGER): number {
  if (n < BigInt(0) || n > BigInt(max)) fail("LIMIT_EXCEEDED");
  return Number(n);
}
function product(shape: string[]) {
  let n = BigInt(1);
  for (const d of shape) {
    n *= BigInt(d);
    if (n > U64_MAX) fail("INTEGER_OVERFLOW");
  }
  return n;
}
export function computeEffectiveBpw(storedBytes: bigint, elements: bigint): number | null {
  if (elements <= BigInt(0) || storedBytes <= BigInt(0)) return null;
  const scaled = (storedBytes * BigInt(8) * BigInt(10_000)) / elements;
  return Number(scaled) / 10_000;
}
export function fingerprint(s: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
  return createHash("sha256")
    .update([s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":"))
    .digest("hex");
}

/** Strict JSON with duplicate-key, unsafe integer and nesting rejection. */
export function parseInspectionJson(text: string): unknown {
  let p = 0;
  const ws = () => {
    while (/[\t\r\n ]/.test(text[p] ?? "x")) p++;
  };
  const string = (): string => {
    const start = p++;
    while (p < text.length) {
      const c = text[p++];
      if (c === "\\") p++;
      else if (c === '"') {
        if (p - start > INSPECT_LIMITS.stringBytes) fail("LIMIT_EXCEEDED");
        return JSON.parse(text.slice(start, p));
      }
    }
    return fail();
  };
  const value = (depth: number): unknown => {
    if (depth > 12) fail("LIMIT_EXCEEDED");
    ws();
    const c = text[p];
    if (c === '"') return string();
    if (c === "{" || c === "[") {
      p++;
      ws();
      const object = c === "{";
      const result: Record<string, unknown> = Object.create(null);
      const array: unknown[] = [];
      const seen = new Set<string>();
      if (text[p] === (object ? "}" : "]")) {
        p++;
        return object ? result : array;
      }
      for (;;) {
        ws();
        let key = "";
        if (object) {
          if (text[p] !== '"') fail();
          key = string();
          if (seen.has(key)) fail("DUPLICATE_KEY");
          seen.add(key);
          ws();
          if (text[p++] !== ":") fail();
        }
        const v = value(depth + 1);
        if (object) result[key] = v;
        else array.push(v);
        ws();
        const end = text[p++];
        if (end === (object ? "}" : "]")) return object ? result : array;
        if (end !== ",") fail();
      }
    }
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(p));
    if (!m) return fail();
    p += m[0].length;
    const n: unknown = JSON.parse(m[0]);
    if (typeof n === "number" && (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)))) {
      fail("INTEGER_OVERFLOW");
    }
    return n;
  };
  try {
    const result = value(0);
    ws();
    if (p !== text.length) fail();
    return result;
  } catch (e) {
    if (e instanceof InspectionError) throw e;
    return fail();
  }
}

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const utf8 = (b: Buffer) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return fail();
  }
};
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

/** Check opened descriptor, not only pre-open path: protects against concurrent symlink swaps. Linux deployer. */
export async function openArtifact(path: string, root?: string) {
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await f.stat()).isFile()) fail("ARTIFACT_NOT_REGULAR");
    if (root) {
      const base = await realpath(root);
      const actual = await realpath(`/proc/self/fd/${f.fd}`);
      const rel = relative(base, actual);
      if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) {
        throw new InspectionError("ARTIFACT_OUTSIDE_ROOT", 403);
      }
    }
    return f;
  } catch (e) {
    await f.close();
    throw e;
  }
}

export function tensorGroup(name: string) {
  return /^(.*?(?:layers|layer|blk|blocks|h)\.\d+)(?:\.|$)/.exec(name)?.[1] ?? name.split(".")[0];
}

export function sanitizeChatTemplate(raw: unknown): { text: string | null; truncated: boolean } {
  if (typeof raw !== "string" || !raw.trim()) return { text: null, truncated: false };
  // Withhold if template unexpectedly embeds credential-like tokens or URLs.
  if (/(?:https?:\/\/|sk-[A-Za-z0-9]{16,}|hf_[A-Za-z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|password\s*=|api_key\s*=)/i.test(raw)) {
    return { text: "[withheld]", truncated: true };
  }
  const truncated = raw.length > INSPECT_LIMITS.chatTemplateChars;
  return { text: raw.slice(0, INSPECT_LIMITS.chatTemplateChars), truncated };
}

function metadata(key: string, type: string, v: unknown): MetadataInfo {
  // Source metadata is untrusted. Unknown/private keys remain typed but their values never leave server.
  const allowed =
    /^(general\.(architecture|name|file_type|alignment|quantization_version)|[a-z0-9_]+\.(context_length|embedding_length|block_count|feed_forward_length|attention\.head_count(?:_kv)?|expert_count|expert_used_count)|tokenizer\.ggml\.(model|pre|bos_token_id|eos_token_id|pad_token_id|unknown_token_id|add_bos_token|add_eos_token)|format)$/;
  const full = allowed.test(key) && ["string", "number", "bigint", "boolean"].includes(typeof v) ? String(v) : "[value withheld]";
  const preview = /(?:\/|\\|https?:|token|secret|password|api_key)/i.test(full) ? "[value withheld]" : full.slice(0, 256);
  return { key: key.slice(0, 256), type, preview, truncated: preview !== full };
}

// GGML block sizes from format layouts, not filename labels. Unknown enum stays unknown.
const GGML: Record<number, [string, number, number]> = {
  0: ["F32", 1, 4],
  1: ["F16", 1, 2],
  2: ["Q4_0", 32, 18],
  3: ["Q4_1", 32, 20],
  6: ["Q5_0", 32, 22],
  7: ["Q5_1", 32, 24],
  8: ["Q8_0", 32, 34],
  9: ["Q8_1", 32, 40],
  10: ["Q2_K", 256, 84],
  11: ["Q3_K", 256, 110],
  12: ["Q4_K", 256, 144],
  13: ["Q5_K", 256, 176],
  14: ["Q6_K", 256, 210],
  15: ["Q8_K", 256, 292],
  30: ["BF16", 1, 2],
};
const ST_BYTES: Record<string, number> = {
  BOOL: 1,
  U8: 1,
  I8: 1,
  F8_E4M3: 1,
  F8_E5M2: 1,
  I16: 2,
  U16: 2,
  F16: 2,
  BF16: 2,
  I32: 4,
  U32: 4,
  F32: 4,
  F64: 8,
  I64: 8,
  U64: 8,
};

async function readAt(f: FileHandle, length: number, offset: number) {
  const b = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await f.read(b, done, length - done, offset + done);
    if (!bytesRead) fail("TRUNCATED_FORMAT");
    done += bytesRead;
  }
  return b;
}

export async function inspectFile(
  path: string,
  source: string,
  deadline = Date.now() + INSPECT_LIMITS.milliseconds,
  root?: string
): Promise<Inspection> {
  const f = await openArtifact(path, root);
  try {
    const stat = await f.stat({ bigint: true });
    if (!stat.isFile()) fail("ARTIFACT_MISSING");
    const size = safeNumber(stat.size);
    if (size < 8) fail("TRUNCATED_FORMAT");
    const identity = fingerprint(stat);
    const magic = await readAt(f, 8, 0);
    const tensors: TensorInfo[] = [];
    const meta: MetadataInfo[] = [];
    const architectureFacts: { key: string; value: string }[] = [];
    const warnings: string[] = [];
    let metadataCount = 0;
    let architecture: string | null = null;
    let tokenizer: TokenizerSummary | null = null;
    let format: string;
    let completeness: Inspection["completeness"] = "complete";
    const checkTime = () => {
      if (Date.now() > deadline) fail("INSPECTION_TIMEOUT");
    };

    if (magic.subarray(0, 4).toString() === "GGUF") {
      const version = magic.readUInt32LE(4);
      if (version !== 2 && version !== 3) fail("UNSUPPORTED_VERSION");
      format = `GGUF v${version}`;
      const b = await readAt(f, Math.min(size, INSPECT_LIMITS.headerBytes), 0);
      let p = 8;
      const take = (n: number) => {
        checkTime();
        if (n < 0 || p + n > b.length) fail(p + n > size ? "TRUNCATED_FORMAT" : "LIMIT_EXCEEDED");
        const out = b.subarray(p, p + n);
        p += n;
        return out;
      };
      const u32 = () => take(4).readUInt32LE();
      const u64 = () => take(8).readBigUInt64LE();
      const str = () => utf8(take(safeNumber(u64(), INSPECT_LIMITS.stringBytes)));
      const count = safeNumber(u64(), INSPECT_LIMITS.tensors);
      metadataCount = safeNumber(u64(), INSPECT_LIMITS.metadata);
      let alignment = 32;
      const tokDraft: TokenizerSummary = {
        source: "gguf-header",
        model: null,
        pre: null,
        vocabSize: null,
        bosTokenId: null,
        eosTokenId: null,
        padTokenId: null,
        unkTokenId: null,
        addBosToken: null,
        addEosToken: null,
        chatTemplate: null,
        chatTemplateTruncated: false,
      };
      let hasTokenizerInfo = false;
      const val = (t: number, depth = 0): unknown => {
        if (depth > 2) fail("LIMIT_EXCEEDED");
        switch (t) {
          case 0:
            return take(1).readUInt8();
          case 1:
            return take(1).readInt8();
          case 2:
            return take(2).readUInt16LE();
          case 3:
            return take(2).readInt16LE();
          case 4:
            return u32();
          case 5:
            return take(4).readInt32LE();
          case 6:
            return take(4).readFloatLE();
          case 7: {
            const n = take(1).readUInt8();
            if (n > 1) fail();
            return Boolean(n);
          }
          case 8:
            return str();
          case 10:
            return u64();
          case 11:
            return take(8).readBigInt64LE();
          case 12:
            return take(8).readDoubleLE();
          case 9: {
            const subtype = u32();
            if (subtype > 12 || subtype === 9) fail();
            const n = safeNumber(u64(), 1_000_000);
            for (let i = 0; i < n; i++) val(subtype, depth + 1);
            return { arrayLength: n };
          }
          default:
            return fail("UNKNOWN_METADATA_TYPE");
        }
      };

      const keys = new Set<string>();
      for (let i = 0; i < metadataCount; i++) {
        const key = str();
        if (keys.has(key)) fail("DUPLICATE_KEY");
        keys.add(key);
        const t = u32();
        const v = val(t);
        if (key === "general.alignment") {
          if (!integer(v) || v < 1 || v > 65536 || (v & (v - 1))) fail();
          alignment = v;
        }
        if (key === "general.architecture" && typeof v === "string") {
          architecture = metadata(key, String(t), v).preview;
        }
        if (
          /^[a-z0-9_]+\.(?:context_length|embedding_length|block_count|feed_forward_length|attention\.head_count(?:_kv)?|expert_count|expert_used_count)$/.test(
            key
          ) &&
          ["number", "bigint"].includes(typeof v) &&
          /^\d{1,20}$/.test(String(v)) &&
          architectureFacts.length < 64
        ) {
          architectureFacts.push({ key, value: String(v) });
        }
        if (key === "tokenizer.ggml.model" && typeof v === "string") {
          tokDraft.model = v.slice(0, 64);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.pre" && typeof v === "string") {
          tokDraft.pre = v.slice(0, 64);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.tokens" && record(v) && typeof v.arrayLength === "number") {
          tokDraft.vocabSize = v.arrayLength;
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.bos_token_id" && ["number", "bigint"].includes(typeof v)) {
          tokDraft.bosTokenId = String(v);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.eos_token_id" && ["number", "bigint"].includes(typeof v)) {
          tokDraft.eosTokenId = String(v);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.padding_token_id" && ["number", "bigint"].includes(typeof v)) {
          tokDraft.padTokenId = String(v);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.pad_token_id" && ["number", "bigint"].includes(typeof v)) {
          tokDraft.padTokenId = String(v);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.unknown_token_id" && ["number", "bigint"].includes(typeof v)) {
          tokDraft.unkTokenId = String(v);
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.add_bos_token" && typeof v === "boolean") {
          tokDraft.addBosToken = v;
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.ggml.add_eos_token" && typeof v === "boolean") {
          tokDraft.addEosToken = v;
          hasTokenizerInfo = true;
        } else if (key === "tokenizer.chat_template" && typeof v === "string") {
          const clean = sanitizeChatTemplate(v);
          tokDraft.chatTemplate = clean.text;
          tokDraft.chatTemplateTruncated = clean.truncated;
          hasTokenizerInfo = true;
        }
        if (key === "split.count" && typeof v === "number" && v > 1) {
          completeness = "partial";
          warnings.push("Split GGUF: this file only; cross-file assembly is unsupported. Totals do not cover the whole model.");
        }
        const metaVal = record(v) && typeof v.arrayLength === "number" ? `[array: ${v.arrayLength} items]` : v;
        if (meta.length < 200) meta.push(metadata(key, `GGUF type ${t}`, metaVal));
      }
      if (hasTokenizerInfo) tokenizer = tokDraft;

      const names = new Set<string>();
      for (let i = 0; i < count; i++) {
        const name = str();
        if (!name || name.length > 1024 || names.has(name)) fail("DUPLICATE_TENSOR");
        names.add(name);
        const nd = u32();
        if (nd < 1 || nd > INSPECT_LIMITS.dimensions) fail("LIMIT_EXCEEDED");
        const shape: string[] = [];
        for (let d = 0; d < nd; d++) {
          const n = u64();
          if (!n) fail();
          shape.push(n.toString());
        }
        const type = u32();
        const offset = u64();
        const [dtype, block, blockBytes] = GGML[type] ?? [`GGML_${type}`, 0, 0];
        const elements = product(shape);
        if (block && BigInt(shape[0]) % BigInt(block)) fail("INVALID_QUANT_SHAPE");
        if (offset % BigInt(alignment)) fail("INVALID_ALIGNMENT");
        const storedBytes = block ? (elements / BigInt(block)) * BigInt(blockBytes) : null;
        tensors.push({
          name,
          shape,
          dtype,
          offset: offset.toString(),
          elements: elements.toString(),
          storedBytes: storedBytes?.toString() ?? null,
          file: source,
          group: tensorGroup(name),
          block,
          blockBytes,
        });
      }
      const start = BigInt(Math.ceil(p / alignment) * alignment);
      for (const t of tensors) t.offset = (start + BigInt(t.offset)).toString();
      const sorted = [...tensors].sort((a, b) =>
        BigInt(a.offset) < BigInt(b.offset) ? -1 : BigInt(a.offset) > BigInt(b.offset) ? 1 : 0
      );
      for (let i = 0; i < sorted.length; i++) {
        const t = sorted[i];
        const offset = BigInt(t.offset);
        const next = i + 1 < sorted.length ? BigInt(sorted[i + 1].offset) : stat.size;
        if (offset > stat.size || (t.storedBytes === null ? offset >= next : offset + BigInt(t.storedBytes) > next)) {
          fail("INVALID_BOUNDS");
        }
      }
      if (tensors.some((t) => t.storedBytes === null)) {
        warnings.push("Unknown GGML types: stored-byte total covers known layouts only; values unsupported.");
      }
    } else {
      format = "SafeTensors";
      const length = safeNumber(magic.readBigUInt64LE(), INSPECT_LIMITS.headerBytes);
      if (length < 2 || length + 8 > size) fail("INVALID_BOUNDS");
      const raw = utf8(await readAt(f, length, 8));
      if (!raw.startsWith("{")) fail();
      const header = parseInspectionJson(raw);
      if (!record(header)) fail();
      const payload = BigInt(length + 8);
      const entries = Object.entries(header);
      if (entries.length > INSPECT_LIMITS.tensors + 1) fail("LIMIT_EXCEEDED");
      for (const [name, v] of entries) {
        checkTime();
        if (name === "__metadata__") {
          if (!record(v)) fail();
          const mEntries = Object.entries(v);
          metadataCount = mEntries.length;
          if (metadataCount > INSPECT_LIMITS.metadata) fail("LIMIT_EXCEEDED");
          for (const [k, value] of mEntries) {
            if (typeof value !== "string") fail();
            if (meta.length < 200) meta.push(metadata(k, "string", value));
          }
          continue;
        }
        if (
          !name ||
          name.length > 1024 ||
          !record(v) ||
          typeof v.dtype !== "string" ||
          !Array.isArray(v.shape) ||
          v.shape.length > INSPECT_LIMITS.dimensions ||
          !v.shape.every(integer) ||
          !Array.isArray(v.data_offsets) ||
          v.data_offsets.length !== 2 ||
          !v.data_offsets.every(integer)
        ) {
          fail();
        }
        const shape = (v.shape as number[]).map(String);
        const elements = product(shape);
        const [start, end] = v.data_offsets as number[];
        if (end < start || payload + BigInt(end) > stat.size) fail("INVALID_BOUNDS");
        const bytes = ST_BYTES[v.dtype];
        if (bytes && elements * BigInt(bytes) !== BigInt(end - start)) fail("INVALID_TENSOR_SIZE");
        tensors.push({
          name,
          shape,
          dtype: v.dtype,
          elements: elements.toString(),
          storedBytes: bytes ? String(end - start) : null,
          offset: String(payload + BigInt(start)),
          file: source,
          group: tensorGroup(name),
          block: 1,
          blockBytes: bytes ?? 0,
        });
      }
      const intervals = entries
        .filter(([n]) => n !== "__metadata__")
        .map(([, v]) => (v as { data_offsets: number[] }).data_offsets)
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let end = 0;
      for (const interval of intervals) {
        if (interval[0] !== end) fail("INVALID_BOUNDS");
        end = interval[1];
      }
      if (payload + BigInt(end) !== stat.size) fail("INVALID_BOUNDS");
      if (tensors.some((t) => t.storedBytes === null)) {
        warnings.push("Unknown SafeTensors dtype: intervals checked, logical storage size and decoder unsupported.");
      }
    }

    if (format === "SafeTensors" && /-\d{5}-of-\d{5}\.safetensors$/.test(source)) {
      completeness = "partial";
      warnings.push("Shard file inspected without a verified manifest set; totals cover this file only.");
    }
    if (fingerprint(await f.stat({ bigint: true })) !== identity) fail("ARTIFACT_CHANGED");
    if (!architecture) warnings.push("Architecture not established by this header. Inspection is not inference compatibility.");
    if (metadataCount > meta.length) {
      warnings.push(`Metadata preview limited to ${meta.length} of ${metadataCount} entries; no tokenizer vocabulary expansion.`);
    }
    const unknownStorageCount = tensors.filter((t) => t.storedBytes === null).length;
    const totalElements = tensors.reduce((n, t) => n + BigInt(t.elements), BigInt(0));
    const knownStoredBytes = tensors.reduce((n, t) => n + BigInt(t.storedBytes ?? 0), BigInt(0));
    const knownElements = tensors.reduce((n, t) => n + (t.storedBytes === null ? BigInt(0) : BigInt(t.elements)), BigInt(0));
    return {
      schemaVersion: 1,
      inspectionId: digest(`${source}:${identity}`),
      artifactIdentity: identity,
      format,
      source,
      completeness,
      architecture,
      architectureFacts,
      tokenizer,
      fileBytes: stat.size.toString(),
      tensorCount: tensors.length,
      elements: totalElements.toString(),
      storedBytes: knownStoredBytes.toString(),
      unknownStorageCount,
      effectiveBitsPerWeight: computeEffectiveBpw(knownStoredBytes, knownElements),
      metadata: meta,
      metadataCount,
      warnings,
      tensors,
    };
  } finally {
    await f.close();
  }
}

export function halfFloat(n: number) {
  const sign = n & 0x8000 ? -1 : 1;
  const e = (n >> 10) & 31;
  const m = n & 1023;
  return sign * (e === 31 ? (m ? NaN : Infinity) : e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15));
}

function decoderSupported(index: Inspection, t: TensorInfo) {
  if (!isDecoderSupported(index.format, t.dtype) || !t.blockBytes) fail("UNSUPPORTED_DTYPE");
}

function q4kScaleMin(j: number, b: Buffer): [number, number] {
  if (j < 4) {
    return [b[4 + j] & 63, b[4 + j + 4] & 63];
  }
  const sc = (b[4 + j + 4] & 0x0f) | ((b[4 + j - 4] >> 6) << 4);
  const m = (b[4 + j + 4] >> 4) | ((b[4 + j] >> 6) << 4);
  return [sc, m];
}

// Q3_K packs sixteen 6-bit scales into 12 bytes (ggml dequantize_row_q3_K kmask unpacking).
function q3kScale(i: number, b: Buffer): number {
  const s = 96; // scales[12] follow hmask[32] and qs[64]
  const low = i < 8 ? b[s + (i % 4) + (i < 4 ? 0 : 4)] & 0x0f : b[s + (i % 4) + (i < 12 ? 0 : 4)] >> 4;
  const high = (b[s + 8 + (i % 4)] >> (2 * Math.floor(i / 4))) & 3;
  return (low | (high << 4)) - 32;
}

export function decodeQuantValue(dtype: string, b: Buffer, position: number): number {
  if (dtype === "F32") return b.readFloatLE(0);
  if (dtype === "F16") return halfFloat(b.readUInt16LE(0));
  if (dtype === "BF16") {
    const v = Buffer.alloc(4);
    v.writeUInt16LE(b.readUInt16LE(0), 2);
    return v.readFloatLE(0);
  }
  if (dtype === "Q8_0") {
    return halfFloat(b.readUInt16LE(0)) * b.readInt8(2 + position);
  }
  if (dtype === "Q4_0") {
    const d = halfFloat(b.readUInt16LE(0));
    const q = position < 16 ? (b[2 + position] & 0x0f) - 8 : (b[2 + position - 16] >> 4) - 8;
    return d * q;
  }
  if (dtype === "Q5_0") {
    const d = halfFloat(b.readUInt16LE(0));
    const qh = b.readUInt32LE(2);
    const j = position < 16 ? position : position - 16;
    const nibble = position < 16 ? b[6 + j] & 0x0f : b[6 + j] >> 4;
    const hiBit = ((qh >>> position) & 1) << 4;
    return ((nibble | hiBit) - 16) * d;
  }
  if (dtype === "Q4_1") {
    const d = halfFloat(b.readUInt16LE(0));
    const m = halfFloat(b.readUInt16LE(2));
    const q = position < 16 ? b[4 + position] & 0x0f : b[4 + position - 16] >> 4;
    return d * q + m;
  }
  if (dtype === "Q5_1") {
    const d = halfFloat(b.readUInt16LE(0));
    const m = halfFloat(b.readUInt16LE(2));
    const qh = b.readUInt32LE(4);
    const j = position < 16 ? position : position - 16;
    const nibble = position < 16 ? b[8 + j] & 0x0f : b[8 + j] >> 4;
    const hiBit = ((qh >>> position) & 1) << 4;
    return (nibble | hiBit) * d + m;
  }
  if (dtype === "Q2_K") {
    // layout: scales[16], qs[64], d, dmin
    const d = halfFloat(b.readUInt16LE(80));
    const dmin = halfFloat(b.readUInt16LE(82));
    const half = position >= 128 ? 1 : 0;
    const off = position - half * 128;
    const j = Math.floor(off / 32);
    const l = off % 32;
    const sc = b[half * 8 + j * 2 + (l >= 16 ? 1 : 0)];
    const q = (b[16 + half * 32 + l] >> (2 * j)) & 3;
    return d * (sc & 0x0f) * q - dmin * (sc >> 4);
  }
  if (dtype === "Q3_K") {
    // layout: hmask[32], qs[64], scales[12], d
    const d = halfFloat(b.readUInt16LE(108));
    const half = position >= 128 ? 1 : 0;
    const off = position - half * 128;
    const j = Math.floor(off / 32);
    const l = off % 32;
    const sc = q3kScale(half * 8 + j * 2 + (l >= 16 ? 1 : 0), b);
    const low = (b[32 + half * 32 + l] >> (2 * j)) & 3;
    const hi = b[l] & (1 << (half * 4 + j)) ? 0 : 4;
    return d * sc * (low - hi);
  }
  if (dtype === "Q4_K") {
    const d = halfFloat(b.readUInt16LE(0));
    const dmin = halfFloat(b.readUInt16LE(2));
    const chunk = Math.floor(position / 64);
    const within64 = position % 64;
    const isHigh = within64 >= 32;
    const subBlock = chunk * 2 + (isHigh ? 1 : 0);
    const qsByte = b[16 + chunk * 32 + (within64 % 32)];
    const q = isHigh ? qsByte >> 4 : qsByte & 0x0f;
    const [sc, m] = q4kScaleMin(subBlock, b);
    return d * sc * q - dmin * m;
  }
  if (dtype === "Q5_K") {
    // layout: d, dmin, scales[12], qh[32], qs[128]
    const d = halfFloat(b.readUInt16LE(0));
    const dmin = halfFloat(b.readUInt16LE(2));
    const chunk = Math.floor(position / 64);
    const within64 = position % 64;
    const isHigh = within64 >= 32;
    const l = within64 % 32;
    const subBlock = chunk * 2 + (isHigh ? 1 : 0);
    const qsByte = b[48 + chunk * 32 + l];
    const low = isHigh ? qsByte >> 4 : qsByte & 0x0f;
    const hi = (b[16 + l] >> subBlock) & 1 ? 16 : 0;
    const [sc, m] = q4kScaleMin(subBlock, b);
    return d * sc * (low + hi) - dmin * m;
  }
  if (dtype === "Q6_K") {
    const half = position >= 128 ? 1 : 0;
    const off = position - half * 128;
    const quad = Math.floor(off / 32);
    const l = off % 32;
    const qlBase = half * 64;
    const qhBase = 128 + half * 32;
    const scBase = 192 + half * 8;
    const is = Math.floor(l / 16);
    const qlByte = b[qlBase + l + (quad === 1 || quad === 3 ? 32 : 0)];
    const low4 = quad === 0 || quad === 1 ? qlByte & 0x0f : qlByte >> 4;
    const hi2 = (b[qhBase + l] >> (quad * 2)) & 3;
    const q = (low4 | (hi2 << 4)) - 32;
    const sc = b.readInt8(scBase + is + quad * 2);
    const d = halfFloat(b.readUInt16LE(208));
    return d * sc * q;
  }
  fail("UNSUPPORTED_DTYPE");
}

export async function readWeightTile(
  path: string,
  index: Inspection,
  name: string,
  query: TileQuery,
  root?: string
): Promise<WeightTile> {
  const t = index.tensors.find((x) => x.name === name);
  if (!t) throw new InspectionError("TENSOR_MISSING", 404);
  decoderSupported(index, t);
  for (const v of [query.row, query.col, query.plane]) {
    if (typeof v !== "string" || !/^(0|[1-9]\d{0,19})$/.test(v)) throw new InspectionError("INVALID_TILE", 400);
  }
  if (![query.rows, query.cols].every((v) => Number.isInteger(v) && v >= 1 && v <= 64)) {
    throw new InspectionError("INVALID_TILE", 400);
  }
  const gguf = index.format.startsWith("GGUF");
  const layout = matrixLayout(t.shape, gguf);
  const row = BigInt(query.row);
  const col = BigInt(query.col);
  const plane = BigInt(query.plane);
  const width = BigInt(layout.matrixCols);
  if (row + BigInt(query.rows) > BigInt(layout.matrixRows) || col + BigInt(query.cols) > width || plane >= BigInt(layout.planes)) {
    throw new InspectionError("TILE_OUT_OF_BOUNDS", 400);
  }
  const first = plane * BigInt(layout.matrixRows) * width + row * width + col;
  const f = await openArtifact(path, root);
  const deadline = Date.now() + INSPECT_LIMITS.milliseconds;
  try {
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");
    const values: WeightTile["values"] = [];
    let readBytes = 0;
    for (let r = 0; r < query.rows; r++) {
      if (Date.now() > deadline) fail("INSPECTION_TIMEOUT");
      const pos = first + BigInt(r) * width;
      const block = pos / BigInt(t.block);
      const within = Number(pos % BigInt(t.block));
      const length = Math.ceil((within + query.cols) / t.block) * t.blockBytes;
      const b = await readAt(f, length, safeNumber(BigInt(t.offset) + block * BigInt(t.blockBytes)));
      readBytes += length;
      for (let c = 0; c < query.cols; c++) {
        const p = within + c;
        const offset = Math.floor(p / t.block) * t.blockBytes;
        values.push(encodeWeight(decodeQuantValue(t.dtype, b.subarray(offset, offset + t.blockBytes), p % t.block)));
      }
    }
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");
    return {
      ...query,
      ...layout,
      outerIndices: planeIndices(t.shape, gguf, query.plane),
      values,
      firstElement: first.toString(),
      rowStride: width.toString(),
      readBytes,
      coverage: `${values.length} exact contiguous cells from ${t.elements} tensor elements; no pooling, interpolation, sparse sampling or full-tensor claim`,
    };
  } finally {
    await f.close();
  }
}

export type WeightProfilePoint = {
  index: string;
  rms: number | null;
  maxAbs: number | null;
  nonfinite: number;
};

export type WeightProfile = {
  matrixRows: string;
  matrixCols: string;
  sampledRows: number;
  sampledCols: number;
  totalDecodedCells: number;
  readBytes: number;
  rowProfile: WeightProfilePoint[];
  colProfile: WeightProfilePoint[];
  coverage: string;
};

function stridedIndices(length: bigint, cap: number): bigint[] {
  if (length <= BigInt(0)) return [];
  const count = Number(length < BigInt(cap) ? length : BigInt(cap));
  const out: bigint[] = [];
  for (let i = 0; i < count; i++) {
    out.push(count <= 1 ? BigInt(0) : (BigInt(i) * (length - BigInt(1))) / BigInt(count - 1));
  }
  return out;
}

/** Bounded 2D row/column norm & outlier profile (<= 64x64 strided cells at plane 0). */
export async function readWeightProfile(
  path: string,
  index: Inspection,
  name: string,
  root?: string
): Promise<WeightProfile> {
  const t = index.tensors.find((x) => x.name === name);
  if (!t) throw new InspectionError("TENSOR_MISSING", 404);
  decoderSupported(index, t);
  const gguf = index.format.startsWith("GGUF");
  const layout = matrixLayout(t.shape, gguf);
  const totalRows = BigInt(layout.matrixRows);
  const totalCols = BigInt(layout.matrixCols);
  const rows = stridedIndices(totalRows, 64);
  const cols = stridedIndices(totalCols, 64);

  const f = await openArtifact(path, root);
  const deadline = Date.now() + INSPECT_LIMITS.milliseconds;
  try {
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");
    const rowAcc = rows.map(() => ({ sumSq: 0, finite: 0, maxAbs: 0, nonfinite: 0 }));
    const colAcc = cols.map(() => ({ sumSq: 0, finite: 0, maxAbs: 0, nonfinite: 0 }));
    let lastBlock = BigInt(-1);
    let blockBuf = Buffer.alloc(0);
    let readBytes = 0;
    let totalDecodedCells = 0;

    for (let ri = 0; ri < rows.length; ri++) {
      if (Date.now() > deadline) fail("INSPECTION_TIMEOUT");
      const rBase = rows[ri] * totalCols;
      for (let ci = 0; ci < cols.length; ci++) {
        const pos = rBase + cols[ci];
        const block = pos / BigInt(t.block);
        if (block !== lastBlock) {
          blockBuf = await readAt(f, t.blockBytes, safeNumber(BigInt(t.offset) + block * BigInt(t.blockBytes)));
          readBytes += t.blockBytes;
          lastBlock = block;
        }
        const v = decodeQuantValue(t.dtype, blockBuf, Number(pos % BigInt(t.block)));
        totalDecodedCells++;
        if (Number.isFinite(v)) {
          const av = Math.abs(v);
          const sq = v * v;
          rowAcc[ri].sumSq += sq;
          rowAcc[ri].finite++;
          if (av > rowAcc[ri].maxAbs) rowAcc[ri].maxAbs = av;
          colAcc[ci].sumSq += sq;
          colAcc[ci].finite++;
          if (av > colAcc[ci].maxAbs) colAcc[ci].maxAbs = av;
        } else {
          rowAcc[ri].nonfinite++;
          colAcc[ci].nonfinite++;
        }
      }
    }
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");

    const toPoint = (idx: bigint, acc: { sumSq: number; finite: number; maxAbs: number; nonfinite: number }): WeightProfilePoint => ({
      index: idx.toString(),
      rms: acc.finite ? Math.sqrt(acc.sumSq / acc.finite) : null,
      maxAbs: acc.finite ? acc.maxAbs : null,
      nonfinite: acc.nonfinite,
    });

    return {
      matrixRows: layout.matrixRows,
      matrixCols: layout.matrixCols,
      sampledRows: rows.length,
      sampledCols: cols.length,
      totalDecodedCells,
      readBytes,
      rowProfile: rows.map((idx, i) => toPoint(idx, rowAcc[i])),
      colProfile: cols.map((idx, i) => toPoint(idx, colAcc[i])),
      coverage: `Bounded 2D strided sample (${rows.length} rows × ${cols.length} cols = ${totalDecodedCells} cells at plane 0); not full-tensor norm`,
    };
  } finally {
    await f.close();
  }
}

export type SampleQuantiles = { p01: number; p05: number; p50: number; p95: number; p99: number };

export type Sample = {
  sampleCount: number;
  finiteCount: number;
  totalElements: string;
  method: string;
  min: number | null;
  max: number | null;
  mean: number | null;
  std: number | null;
  l2Norm: number | null;
  rms: number | null;
  nearZeroCount: number;
  nearZeroFraction: number | null;
  outlierCount: number;
  quantiles: SampleQuantiles | null;
  effectiveBitsPerWeight: number | null;
  nonfinite: { nan: number; positiveInfinity: number; negativeInfinity: number };
  histogram: { lower: number; upper: number; count: number }[];
};

export async function sampledValues(
  path: string,
  index: Inspection,
  name: string,
  root?: string,
  maxPositions: number = INSPECT_LIMITS.sample,
  deadline = Date.now() + INSPECT_LIMITS.milliseconds
): Promise<number[]> {
  const { values } = await sampledValuesWithBytes(path, index, name, root, maxPositions, deadline);
  return values;
}

export async function sampledValuesWithBytes(
  path: string,
  index: Inspection,
  name: string,
  root?: string,
  maxPositions: number = INSPECT_LIMITS.sample,
  deadline = Date.now() + INSPECT_LIMITS.milliseconds
): Promise<{ values: number[]; readBytes: number }> {
  const t = index.tensors.find((x) => x.name === name);
  if (!t) throw new InspectionError("TENSOR_MISSING", 404);
  decoderSupported(index, t);
  const f = await openArtifact(path, root);
  try {
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");
    const total = BigInt(t.elements);
    const cap = Math.max(1, Math.min(INSPECT_LIMITS.sample, maxPositions));
    const count = Number(total < BigInt(cap) ? total : BigInt(cap));
    const values: number[] = [];
    let last = BigInt(-1);
    let b = Buffer.alloc(0);
    let readBytes = 0;
    for (let i = 0; i < count; i++) {
      if (Date.now() > deadline) fail("INSPECTION_TIMEOUT");
      const pos = count <= 1 ? BigInt(0) : (BigInt(i) * (total - BigInt(1))) / BigInt(count - 1);
      const block = pos / BigInt(t.block);
      if (block !== last) {
        b = await readAt(f, t.blockBytes, safeNumber(BigInt(t.offset) + block * BigInt(t.blockBytes)));
        readBytes += t.blockBytes;
        last = block;
      }
      values.push(decodeQuantValue(t.dtype, b, Number(pos % BigInt(t.block))));
    }
    if (fingerprint(await f.stat({ bigint: true })) !== index.artifactIdentity) fail("ARTIFACT_CHANGED");
    return { values, readBytes };
  } finally {
    await f.close();
  }
}

function quantileOf(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function summarizeSample(
  values: number[],
  totalElements: string,
  storedBytes: string | null = null
): Sample {
  const finite = values.filter(Number.isFinite);
  const nonfinite = {
    nan: values.filter(Number.isNaN).length,
    positiveInfinity: values.filter((v) => v === Infinity).length,
    negativeInfinity: values.filter((v) => v === -Infinity).length,
  };
  const min = finite.length ? Math.min(...finite) : null;
  const max = finite.length ? Math.max(...finite) : null;
  const mean = finite.length ? finite.reduce((sum, v) => sum + v, 0) / finite.length : null;
  const std = mean === null ? null : Math.sqrt(finite.reduce((sum, v) => sum + (v - mean) ** 2 / finite.length, 0));
  const sumSq = finite.reduce((sum, v) => sum + v * v, 0);
  const l2Norm = finite.length ? Math.sqrt(sumSq) : null;
  const rms = finite.length ? Math.sqrt(sumSq / finite.length) : null;
  const nearZeroCount = finite.filter((v) => Math.abs(v) < 1e-6).length;
  const nearZeroFraction = finite.length ? nearZeroCount / finite.length : null;
  const outlierCount =
    mean !== null && std !== null && std > 0 ? finite.filter((v) => Math.abs(v - mean) > 4 * std).length : 0;
  let quantiles: SampleQuantiles | null = null;
  if (finite.length) {
    const sorted = [...finite].sort((a, b) => a - b);
    quantiles = {
      p01: quantileOf(sorted, 0.01),
      p05: quantileOf(sorted, 0.05),
      p50: quantileOf(sorted, 0.5),
      p95: quantileOf(sorted, 0.95),
      p99: quantileOf(sorted, 0.99),
    };
  }
  const effectiveBitsPerWeight =
    storedBytes !== null ? computeEffectiveBpw(BigInt(storedBytes), BigInt(totalElements)) : null;
  const histogram =
    min === null || max === null
      ? []
      : Array.from({ length: min === max ? 1 : 20 }, (_, i) => ({
          lower: min + ((max - min) * i) / 20,
          upper: min === max ? max : min + ((max - min) * (i + 1)) / 20,
          count: 0,
        }));
  for (const v of finite) {
    histogram[Math.min(histogram.length - 1, max === min ? 0 : Math.floor(((v - min!) / (max! - min!)) * 20))].count++;
  }
  return {
    sampleCount: values.length,
    finiteCount: finite.length,
    totalElements,
    method: "uniform-logical-index-v1; endpoints included; population std of finite samples",
    min,
    max,
    mean,
    std,
    l2Norm,
    rms,
    nearZeroCount,
    nearZeroFraction,
    outlierCount,
    quantiles,
    effectiveBitsPerWeight,
    nonfinite,
    histogram,
  };
}

export async function sampleTensor(path: string, index: Inspection, name: string): Promise<Sample> {
  const t = index.tensors.find((x) => x.name === name)!;
  return summarizeSample(await sampledValues(path, index, name), t.elements, t.storedBytes);
}

export type TensorHealthRow = {
  name: string;
  group: string;
  dtype: string;
  elements: string;
  sampleCount: number;
  rms: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
  nearZeroFraction: number | null;
  outlierCount: number;
  nonfiniteCount: number;
  effectiveBitsPerWeight: number | null;
};

export type HealthScanResult = {
  scannedTensors: number;
  supportedTensors: number;
  totalTensors: number;
  positionsPerTensor: number;
  totalReadBytes: number;
  budgetBytes: number;
  stoppedByBudget: boolean;
  nonfiniteTensors: number;
  rows: TensorHealthRow[];
  note: string;
};

export function compareStructures(a: Inspection, b: Inspection) {
  const right = new Map(b.tensors.map((t) => [t.name, t]));
  const rows: { name: string; base: TensorInfo | null; candidate: TensorInfo | null; status: string }[] = a.tensors.map((t) => {
    const candidate = right.get(t.name);
    right.delete(t.name);
    return {
      name: t.name,
      base: t,
      candidate: candidate ?? null,
      status: !candidate
        ? "missing"
        : t.dtype === candidate.dtype && t.shape.join(",") === candidate.shape.join(",") && t.storedBytes === candidate.storedBytes
          ? "same"
          : "changed",
    };
  });
  for (const t of right.values()) rows.push({ name: t.name, base: null, candidate: t, status: "extra" });
  return {
    counts: {
      same: rows.filter((r) => r.status === "same").length,
      changed: rows.filter((r) => r.status === "changed").length,
      missing: rows.filter((r) => r.status === "missing").length,
      extra: rows.filter((r) => r.status === "extra").length,
    },
    rows,
  };
}

export function compareSamples(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) fail("INCOMPATIBLE_SAMPLES");
  let sum = 0;
  let max = 0;
  let compared = 0;
  let nonfinitePairs = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) {
      nonfinitePairs++;
      continue;
    }
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    max = Math.max(max, d);
    compared++;
  }
  return {
    compared,
    nonfinitePairs,
    meanAbsoluteDifference: compared ? sum / compared : null,
    maxAbsoluteDifference: compared ? max : null,
    scope: "deterministic sampled positions only; not full tensor equality or model quality",
  };
}
