// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  decodeQuantValue,
  inspectFile,
  readWeightTile,
  sampleTensor,
  sanitizeChatTemplate,
  summarizeSample,
} from "./model-inspector";
import { inspectHealth, inspectRequest } from "./model-inspector-service";
import { buildLayerMatrix } from "./model-inspector-visual";

const dirs: string[] = [];
afterEach(async () => {
  delete process.env.MODEL_INSPECT_TL_ROOT;
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

function ggufString(s: string) {
  const b = Buffer.from(s, "utf8");
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(b.length));
  return Buffer.concat([len, b]);
}

function u32(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

function u64(n: number | bigint) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

function buildGguf(opts: {
  meta?: Buffer[];
  tensors: { name: string; shape: number[]; type: number; data: Buffer }[];
}) {
  const meta = opts.meta ?? [];
  const headerParts: Buffer[] = [Buffer.from("GGUF"), u32(3), u64(opts.tensors.length), u64(meta.length), ...meta];
  let offset = 0;
  const payloads: Buffer[] = [];
  for (const t of opts.tensors) {
    headerParts.push(ggufString(t.name), u32(t.shape.length), ...t.shape.map((d) => u64(d)), u32(t.type), u64(offset));
    payloads.push(t.data);
    const pad = (32 - (t.data.length % 32)) % 32;
    if (pad) payloads.push(Buffer.alloc(pad));
    offset += t.data.length + pad;
  }
  const head = Buffer.concat(headerParts);
  const pad = (32 - (head.length % 32)) % 32;
  return Buffer.concat([head, Buffer.alloc(pad), ...payloads]);
}

// IEEE-754 fp16 helper for exact small powers of 2
const FP16_HALF = 0x3800; // 0.5
const FP16_QUARTER = 0x3400; // 0.25
const FP16_ONE = 0x3c00; // 1.0

describe("Phase 1A GGUF quant decoders", () => {
  it("decodes Q4_0 block with exact low/high nibble ordering", () => {
    const b = Buffer.alloc(18);
    b.writeUInt16LE(FP16_HALF, 0); // d = 0.5
    b[2] = (10 << 4) | 3; // pos 0 -> (3 - 8) * 0.5 = -2.5; pos 16 -> (10 - 8) * 0.5 = 1.0
    b[17] = (15 << 4) | 0; // pos 15 -> -4.0; pos 31 -> 3.5
    expect(decodeQuantValue("Q4_0", b, 0)).toBe(-2.5);
    expect(decodeQuantValue("Q4_0", b, 16)).toBe(1.0);
    expect(decodeQuantValue("Q4_0", b, 15)).toBe(-4.0);
    expect(decodeQuantValue("Q4_0", b, 31)).toBe(3.5);
  });

  it("decodes Q5_0 block with 5th high-bit packed in qh", () => {
    const b = Buffer.alloc(22);
    b.writeUInt16LE(FP16_HALF, 0); // d = 0.5
    // set bit 0 and bit 16 in qh
    b.writeUInt32LE((1 << 0) | (1 << 16), 2);
    b[6] = (2 << 4) | 1; // pos 0 -> ((1 | 16) - 16) * 0.5 = 0.5; pos 16 -> ((2 | 16) - 16) * 0.5 = 1.0
    b[7] = (0 << 4) | 0; // pos 1 -> (0 - 16) * 0.5 = -8.0; pos 17 -> -8.0
    expect(decodeQuantValue("Q5_0", b, 0)).toBe(0.5);
    expect(decodeQuantValue("Q5_0", b, 16)).toBe(1.0);
    expect(decodeQuantValue("Q5_0", b, 1)).toBe(-8.0);
    expect(decodeQuantValue("Q5_0", b, 17)).toBe(-8.0);
  });

  it("decodes Q4_K block across sub-blocks 0..7 including packed high scales/mins", () => {
    const b = Buffer.alloc(144);
    b.writeUInt16LE(FP16_HALF, 0); // d = 0.5
    b.writeUInt16LE(FP16_QUARTER, 2); // dmin = 0.25
    // sub-block 0: scales[0] = 2 (sc=2), scales[4] = 4 (m=4)
    b[4 + 0] = 2 | (1 << 6); // high 2 bits = 1 feed sub-block 4 scale high bits!
    b[4 + 4] = 4 | (2 << 6); // high 2 bits = 2 feed sub-block 4 min high bits!
    // sub-block 4 (j=4): scales[8] low4 = 3, high4 = 1 -> sc = 3 | (1 << 4) = 19, m = 1 | (2 << 4) = 33
    b[4 + 8] = (1 << 4) | 3;
    // chunk 0, pos 0 (sub-block 0, low nibble): q = 5 -> 0.5*2*5 - 0.25*4 = 5 - 1 = 4
    b[16 + 0] = (0 << 4) | 5;
    // chunk 2, pos 128 (sub-block 4, low nibble): qs offset = 16 + 2*32 + 0 = 80, q = 2 -> 0.5*19*2 - 0.25*33 = 19 - 8.25 = 10.75
    b[16 + 64] = 2;
    expect(decodeQuantValue("Q4_K", b, 0)).toBe(4);
    expect(decodeQuantValue("Q4_K", b, 128)).toBe(10.75);
  });

  it("decodes Q6_K block across low/high halves and signed int8 scales", () => {
    const b = Buffer.alloc(210);
    b.writeUInt16LE(FP16_ONE, 208); // d = 1.0
    // half 0, quad 0, l=0 (pos 0): ql[0] low4 = 4, qh[0] bits 0..1 = 2 -> q = (4 | 32) - 32 = 4; scales[0] = -2 -> -8
    b[0] = (1 << 4) | 4; // also sets quad 2 (pos 64) low4 = 1
    b[128] = (3 << 4) | 2; // pos 0 hi2 = 2; pos 64 hi2 = 3 -> q = (1 | 48) - 32 = 17
    b.writeInt8(-2, 192 + 0); // scale for pos 0 (is=0, quad=0)
    b.writeInt8(3, 192 + 4); // scale for pos 64 (is=0, quad=2) -> 1 * 3 * 17 = 51
    // half 1, quad 3, l=16 (pos 128 + 96 + 16 = 240): ql[64 + 16 + 32] = ql[112], hi4 = 5; qh[32 + 16] = qh[48] bits 6..7 = 1 -> q = (5 | 16) - 32 = -11
    b[112] = 5 << 4;
    b[128 + 48] = 1 << 6;
    b.writeInt8(-4, 192 + 8 + 1 + 6); // scBase=200, is=1, quad*2=6 -> idx 207 -> 1 * -4 * -11 = 44
    expect(decodeQuantValue("Q6_K", b, 0)).toBe(-8);
    expect(decodeQuantValue("Q6_K", b, 64)).toBe(51);
    expect(decodeQuantValue("Q6_K", b, 240)).toBe(44);
  });

  it("reads real Q4_K / Q6_K tiles and extended bounded stats through GGUF file reader", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mv-p1a-"));
    dirs.push(dir);
    const q4k = Buffer.alloc(144);
    q4k.writeUInt16LE(FP16_ONE, 0);
    q4k[4] = 1;
    q4k[16] = 7; // pos 0 = 7
    const path = join(dir, "mixed.gguf");
    await writeFile(
      path,
      buildGguf({
        meta: [
          Buffer.concat([ggufString("tokenizer.ggml.model"), u32(8), ggufString("gpt2")]),
          Buffer.concat([ggufString("tokenizer.ggml.bos_token_id"), u32(4), u32(1)]),
          Buffer.concat([
            ggufString("tokenizer.ggml.tokens"),
            u32(9),
            u32(8),
            u64(3),
            ggufString("secret_vocab_a"),
            ggufString("b"),
            ggufString("c"),
          ]),
          Buffer.concat([ggufString("tokenizer.chat_template"), u32(8), ggufString("{% for m in messages %}{{ m }}{% endfor %}")]),
        ],
        tensors: [{ name: "blk.0.attn_q.weight", shape: [256, 1], type: 12, data: q4k }],
      })
    );

    const index = await inspectFile(path, "mixed.gguf");
    expect(index.tokenizer?.model).toBe("gpt2");
    expect(index.tokenizer?.vocabSize).toBe(3);
    expect(index.tokenizer?.bosTokenId).toBe("1");
    expect(index.tokenizer?.chatTemplate).toContain("messages");
    // Vocabulary strings must never appear in serialized metadata or tokenizer summary.
    expect(JSON.stringify(index)).not.toContain("secret_vocab_a");
    expect(index.effectiveBitsPerWeight).toBeCloseTo(4.5, 2);

    const tile = await readWeightTile(path, index, "blk.0.attn_q.weight", {
      row: "0",
      col: "0",
      plane: "0",
      rows: 1,
      cols: 4,
    });
    expect(tile.values[0]).toBe(7);

    const sample = await sampleTensor(path, index, "blk.0.attn_q.weight");
    expect(sample.rms).toBeGreaterThan(0);
    expect(sample.l2Norm).toBeGreaterThan(0);
    expect(sample.quantiles?.p50).toBe(0);
    expect(sample.effectiveBitsPerWeight).toBeCloseTo(4.5, 2);
  });
});

describe("Phase 1A utilities, layer matrix, and bounded health scan", () => {
  it("withholds secret-like chat templates and computes extended stats cleanly", () => {
    expect(sanitizeChatTemplate("use Bearer abcdefghijklmnopqrstuvwxyz123456").text).toBe("[withheld]");
    const s = summarizeSample([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100], "20", "80");
    expect(s.nearZeroCount).toBe(19);
    expect(s.nearZeroFraction).toBeCloseTo(0.95, 5);
    expect(s.outlierCount).toBe(1);
    expect(s.effectiveBitsPerWeight).toBe(32);
    expect(s.quantiles?.p99).toBe(0);
    expect(s.max).toBe(100);
  });

  it("maps GGUF and SafeTensors layers into role matrix without fabricating non-layer tensors", () => {
    const matrix = buildLayerMatrix([
      { name: "token_embd.weight", dtype: "Q6_K", storedBytes: "1000", group: "token_embd" },
      { name: "blk.0.attn_q.weight", dtype: "Q4_K", storedBytes: "500", group: "blk.0" },
      { name: "blk.0.attn_q.bias", dtype: "F32", storedBytes: "40", group: "blk.0" },
      { name: "blk.0.ffn_gate.weight", dtype: "Q4_K", storedBytes: "900", group: "blk.0" },
      { name: "model.layers.1.self_attn.v_proj.weight", dtype: "BF16", storedBytes: "600", group: "model.layers.1" },
    ]);
    expect(matrix.totalLayers).toBe(2);
    expect(matrix.nonLayerCount).toBe(1);
    expect(matrix.rows[0].cells.attn_q?.tensorName).toBe("blk.0.attn_q.weight");
    expect(matrix.rows[0].cells.attn_q?.tensorCount).toBe(2);
    expect(matrix.rows[0].cells.attn_q?.storedBytes).toBe("540");
    expect(matrix.rows[1].cells.attn_v?.dtype).toBe("BF16");
  });

  it("runs bounded health scan and enforces inspectionId binding", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mv-health-"));
    dirs.push(dir);
    process.env.MODEL_INSPECT_TL_ROOT = dir;
    const f32 = Buffer.alloc(16);
    f32.writeFloatLE(1, 0);
    f32.writeFloatLE(-1, 4);
    f32.writeFloatLE(0, 8);
    f32.writeFloatLE(2, 12);
    await writeFile(
      join(dir, "tiny.gguf"),
      buildGguf({ tensors: [{ name: "blk.0.attn_norm.weight", shape: [4], type: 0, data: f32 }] })
    );
    const source = { kind: "tl" as const, relative: "tiny.gguf" };
    const summary = (await inspectRequest(source, { action: "summary" })) as { inspectionId: string };
    const res = (await inspectRequest(source, { action: "health", inspectionId: summary.inspectionId })) as {
      health: { scannedTensors: number; nonfiniteTensors: number; totalReadBytes: number; rows: { name: string }[] };
    };
    expect(res.health.scannedTensors).toBe(1);
    expect(res.health.nonfiniteTensors).toBe(0);
    expect(res.health.totalReadBytes).toBe(16);
    expect(res.health.rows[0].name).toBe("blk.0.attn_norm.weight");

    await expect(inspectRequest(source, { action: "health", inspectionId: "0".repeat(64) })).rejects.toThrow(
      "ARTIFACT_CHANGED"
    );
  });

  it("computes bounded 2D row/column norm profile and exposes boolean-only inspectHealth", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mv-profile-"));
    dirs.push(dir);
    process.env.MODEL_INSPECT_TL_ROOT = dir;
    const f32 = Buffer.alloc(24);
    // 2 rows x 3 cols (GGUF shape [3, 2]): row 0 = [3, 4, 0], row 1 = [NaN, 0, -5]
    [3, 4, 0, NaN, 0, -5].forEach((v, i) => f32.writeFloatLE(v, i * 4));
    await writeFile(
      join(dir, "mat.gguf"),
      buildGguf({ tensors: [{ name: "blk.0.attn_q.weight", shape: [3, 2], type: 0, data: f32 }] })
    );
    const source = { kind: "tl" as const, relative: "mat.gguf" };
    const summary = (await inspectRequest(source, { action: "summary" })) as { inspectionId: string };
    const res = (await inspectRequest(source, {
      action: "profile",
      inspectionId: summary.inspectionId,
      tensor: "blk.0.attn_q.weight",
    })) as {
      profile: {
        sampledRows: number;
        sampledCols: number;
        rowProfile: { rms: number | null; maxAbs: number | null; nonfinite: number }[];
        colProfile: { rms: number | null; maxAbs: number | null; nonfinite: number }[];
      };
    };
    expect(res.profile.sampledRows).toBe(2);
    expect(res.profile.sampledCols).toBe(3);
    expect(res.profile.rowProfile[0].maxAbs).toBe(4);
    expect(res.profile.rowProfile[1].nonfinite).toBe(1);
    expect(res.profile.rowProfile[1].maxAbs).toBe(5);
    expect(res.profile.colProfile[0].nonfinite).toBe(1);

    const health = await inspectHealth();
    expect(health.ok).toBe(true);
    expect(health.volumes.tl).toBe(true);
    expect(typeof health.dockerSocketMounted).toBe("boolean");
  });
});
