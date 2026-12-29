// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inspectFile, sampleTensor, compareStructures, compareSamples } from "./model-inspector";

const dirs: string[] = [];
async function file(bytes: Buffer, name = "model.safetensors") {
  const dir = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "viewer-test-")); dirs.push(dir);
  const path = join(dir, name); await writeFile(path, bytes); return path;
}
export function safeFixture(values = [-2, -1, 0, 1, 2, 3]) {
  const data = Buffer.alloc(values.length * 4); values.forEach((v, i) => data.writeFloatLE(v, i * 4));
  const header = Buffer.from(JSON.stringify({ __metadata__: { format: "pt", api_token: "secret", path: "/private/weights" }, "model.layers.0.weight": { dtype: "F32", shape: [2, 3], data_offsets: [0, data.length] } }));
  const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(header.length));
  return Buffer.concat([size, header, data]);
}
function u64(n: number) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }
function u32(n: number) { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function str(s: string) { const b = Buffer.from(s); return Buffer.concat([u64(b.length), b]); }
export function ggufFixture(type = 0, values = [-2, -1, 0, 1]) {
  const n = type === 8 ? 32 : values.length;
  const h = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(1), u64(1), str("general.architecture"), u32(8), str("llama"), str("blk.0.weight"), u32(1), u64(n), u32(type), u64(0)]);
  const padding = Buffer.alloc((32 - h.length % 32) % 32);
  const data = Buffer.alloc(type === 8 ? 34 : values.length * 4);
  if (type === 8) { data.writeUInt16LE(0x3800); for (let i = 0; i < 32; i++) data.writeInt8(i - 16, 2 + i); }
  else values.forEach((v, i) => data.writeFloatLE(v, i * 4));
  return Buffer.concat([h, padding, data]);
}
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
describe("bounded real-format inspector", () => {
  it("reads SafeTensors payload-relative offsets, exact totals and redacts metadata", async () => {
    const path = await file(safeFixture()); const index = await inspectFile(path, "model.safetensors");
    expect(index.format).toBe("SafeTensors"); expect(index.tensorCount).toBe(1);
    expect(index.elements).toBe("6"); expect(index.storedBytes).toBe("24");
    expect(index.tensors[0].offset).not.toBe("0"); expect(JSON.stringify(index.metadata)).not.toContain("secret");
    expect(JSON.stringify(index.metadata)).not.toContain("/private");
    const s = await sampleTensor(path, index, index.tensors[0].name);
    expect(s.mean).toBe(0.5); expect(s.min).toBe(-2); expect(s.max).toBe(3);
    expect(s.histogram.reduce((n, b) => n + b.count, 0)).toBe(6);
  });
  it("reads GGUF v3 tensor directory, alignment and F32 sample", async () => {
    const path = await file(ggufFixture(), "model.gguf"); const index = await inspectFile(path, "model.gguf");
    expect(index.format).toBe("GGUF v3"); expect(index.tensors[0].dtype).toBe("F32");
    expect(index.architecture).toBe("llama"); expect((await sampleTensor(path, index, "blk.0.weight")).mean).toBe(-0.5);
  });
  it("dequantizes Q8_0 with independently specified fp16 scale and signed codes", async () => {
    const path = await file(ggufFixture(8), "q.gguf"); const index = await inspectFile(path, "q.gguf");
    const s = await sampleTensor(path, index, "blk.0.weight");
    expect(s.min).toBe(-8); expect(s.max).toBe(7.5); expect(s.mean).toBe(-0.25); expect(s.sampleCount).toBe(32);
  });
  it("reports unknown GGML types without inventing stored bytes or decoder", async () => {
    const path = await file(ggufFixture(999), "q.gguf"); const index = await inspectFile(path, "q.gguf");
    expect(index.tensors[0].storedBytes).toBeNull(); expect(index.unknownStorageCount).toBe(1);
    await expect(sampleTensor(path, index, "blk.0.weight")).rejects.toThrow("UNSUPPORTED_DTYPE");
  });
  it("reports nonfinite samples, never silently drops them", async () => {
    const path = await file(safeFixture([NaN, Infinity, -Infinity, 0, 1, 2])); const index = await inspectFile(path, "x");
    const s = await sampleTensor(path, index, "model.layers.0.weight");
    expect(s.nonfinite).toEqual({ nan: 1, positiveInfinity: 1, negativeInfinity: 1 }); expect(s.finiteCount).toBe(3);
  });
  it("decodes independently specified IEEE F16 and BF16 bytes, including subnormal and signed values", async () => {
    for (const [dtype, codes, expected] of [
      ["F16", [0xbc00, 0x0001, 0x4000], [-1, 2 ** -24, 2]],
      ["BF16", [0xbf80, 0x0001, 0x4000], [-1, 2 ** -133, 2]],
    ] as const) {
      const data = Buffer.alloc(6); codes.forEach((v, i) => data.writeUInt16LE(v, i * 2));
      const header = Buffer.from(JSON.stringify({ x: { dtype, shape: [3], data_offsets: [0, 6] } }));
      const path = await file(Buffer.concat([u64(header.length), header, data])); const index = await inspectFile(path, "fixture"); const sample = await sampleTensor(path, index, "x");
      expect(sample.min).toBe(-1); expect(sample.max).toBe(2); expect(sample.mean).toBeCloseTo(expected.reduce((a, b) => a + b, 0) / 3, 12);
    }
  });
  it("preserves GGUF uint64 logical sizes beyond JavaScript safe integer without guessing unknown storage", async () => {
    const dimension = Buffer.alloc(8); dimension.writeBigUInt64LE(BigInt("9007199254740993"));
    const header = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(1), u64(0), str("x"), u32(1), dimension, u32(999), u64(0)]);
    const path = await file(Buffer.concat([header, Buffer.alloc((32 - header.length % 32) % 32), Buffer.alloc(4)]), "large.gguf");
    const index = await inspectFile(path, "large.gguf"); expect(index.elements).toBe("9007199254740993"); expect(index.tensors[0].shape).toEqual(["9007199254740993"]);
  });
  it("rejects truncation, oversized headers, duplicate keys, unsafe integers, gaps and overlapping tensors", async () => {
    for (const bytes of [Buffer.from("GGUF"), Buffer.alloc(8, 255), safeFixture().subarray(0, -1)]) {
      await expect(inspectFile(await file(bytes), "bad")).rejects.toThrow();
    }
    for (const json of ['{"x":{},"x":{}}', '{"x":{"dtype":"F32","shape":[9007199254740993],"data_offsets":[0,0]}}', '{"x":{"dtype":"F32","shape":[1],"data_offsets":[1,5]}}', '{"x":{"dtype":"F32","shape":[1],"data_offsets":[0,4]},"y":{"dtype":"F32","shape":[1],"data_offsets":[0,4]}}']) {
      const len = u64(Buffer.byteLength(json));
      await expect(inspectFile(await file(Buffer.concat([len, Buffer.from(json), Buffer.alloc(8)])), "bad")).rejects.toThrow();
    }
  });
  it("invalidates samples when file identity changes", async () => {
    const path = await file(safeFixture()); const index = await inspectFile(path, "x");
    await writeFile(path, safeFixture([1, 2, 3, 4, 5, 6]));
    await expect(sampleTensor(path, index, "model.layers.0.weight")).rejects.toThrow("ARTIFACT_CHANGED");
  });
  it("compares structures and sampled values without equating shape equality to identity", async () => {
    const a = await inspectFile(await file(safeFixture()), "a");
    const b = await inspectFile(await file(safeFixture([0, 1, 2, 3, 4, 5])), "b");
    expect(compareStructures(a, b).counts.same).toBe(1);
    expect(compareSamples([1, 2, 3], [2, 3, 4])).toMatchObject({ meanAbsoluteDifference: 1, maxAbsoluteDifference: 1, compared: 3 });
    expect(() => compareSamples([1], [1, 2])).toThrow();
  });
});
