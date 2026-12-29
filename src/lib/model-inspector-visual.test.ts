// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectFile, readWeightTile } from "./model-inspector";
import { inspectRequest, parseInspectQuery } from "./model-inspector-service";
import { differenceValues, matrixLayout, planeIndices, storageTreemap } from "./model-inspector-visual";

const dirs: string[] = [];
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
function st(shape: number[], values: number[], dtype = "F32") {
  const data = Buffer.alloc(values.length * (dtype === "F32" ? 4 : 2)); values.forEach((v, i) => dtype === "F32" ? data.writeFloatLE(v, i * 4) : data.writeUInt16LE(v, i * 2));
  const header = Buffer.from(JSON.stringify({ x: { dtype, shape, data_offsets: [0, data.length] } })); return Buffer.concat([u64(header.length), header, data]);
}
function gg(shape: number[], type: number, data: Buffer) {
  const facts = Buffer.concat([str("general.architecture"), u32(8), str("llama"), str("llama.block_count"), u32(4), u32(12), str("llama.attention.head_count_kv"), u32(4), u32(2)]);
  const header = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(1), u64(3), facts, str("x"), u32(shape.length), ...shape.map(u64), u32(type), u64(0)]);
  return Buffer.concat([header, Buffer.alloc((32 - header.length % 32) % 32), data]);
}
async function fixture(bytes: Buffer, name = "model.safetensors") {
  const dir = await mkdtemp(join(tmpdir(), "viewer-tile-")); dirs.push(dir); const path = join(dir, name); await writeFile(path, bytes); return { path, dir };
}
afterEach(async () => { delete process.env.MODEL_INSPECT_TL_ROOT; await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
const query = { row: "0", col: "0", plane: "0", rows: 1, cols: 1 };
it("maps non-square SafeTensors rank-3 tiles to exact plane/row/column strides", async () => {
  const { path } = await fixture(st([2, 3, 5], Array.from({ length: 30 }, (_, i) => i)));
  const index = await inspectFile(path, "fixture"); const tile = await readWeightTile(path, index, "x", { row: "1", col: "2", plane: "1", rows: 2, cols: 3 });
  expect(tile).toMatchObject({ matrixRows: "3", matrixCols: "5", planes: "2", rowAxis: 1, colAxis: 2, outerAxes: [0], outerIndices: ["1"], firstElement: "22", rowStride: "5", readBytes: 24, values: [22, 23, 24, 27, 28, 29] });
});
it("maps GGUF fastest-first dimensions without transposing SafeTensors semantics", async () => {
  const data = Buffer.alloc(30 * 4); for (let i = 0; i < 30; i++) data.writeFloatLE(i, i * 4);
  const { path } = await fixture(gg([5, 3, 2], 0, data), "model.gguf"); const index = await inspectFile(path, "fixture");
  expect(index.architectureFacts).toEqual([{ key: "llama.block_count", value: "12" }, { key: "llama.attention.head_count_kv", value: "2" }]);
  expect(await readWeightTile(path, index, "x", { row: "1", col: "2", plane: "1", rows: 2, cols: 3 })).toMatchObject({ rowAxis: 1, colAxis: 0, outerAxes: [2], values: [22, 23, 24, 27, 28, 29] });
  expect(planeIndices(["5", "3", "2", "4"], true, "5")).toEqual(["1", "2"]);
  expect(planeIndices(["4", "2", "3", "5"], false, "5")).toEqual(["2", "1"]);
});
it("reads Q8_0 tile crossing block/row boundaries with independent scales and signed codes", async () => {
  const data = Buffer.alloc(4 * 34); for (let block = 0; block < 4; block++) { data.writeUInt16LE(block % 2 ? 0x4000 : 0x3800, block * 34); for (let i = 0; i < 32; i++) data.writeInt8(i - 16, block * 34 + 2 + i); }
  const { path } = await fixture(gg([64, 2], 8, data), "q.gguf"); const index = await inspectFile(path, "fixture");
  const tile = await readWeightTile(path, index, "x", { ...query, col: "30", rows: 2, cols: 4 });
  expect(tile.values).toEqual([7, 7.5, -32, -30, 7, 7.5, -32, -30]); expect(tile.readBytes).toBe(136);
});
it("decodes F16/BF16 tiles and explicitly serializes nonfinite cells", async () => {
  for (const dtype of ["F16", "BF16"]) { const { path } = await fixture(st([2, 2], dtype === "F16" ? [0xbc00, 0x4000, 0x7c00, 0x7e00] : [0xbf80, 0x4000, 0x7f80, 0x7fc0], dtype)); const index = await inspectFile(path, "fixture"); expect((await readWeightTile(path, index, "x", { ...query, rows: 2, cols: 2 })).values).toEqual([-1, 2, "+Infinity", "NaN"]); }
  expect(differenceValues([1, "NaN", "+Infinity", -2], [3, 0, 4, -3])).toEqual([2, "NaN", "NaN", -1]);
});
it("supports scalar/vector coordinates and refuses empty tensors without invented cells", async () => {
  expect(matrixLayout([], false)).toMatchObject({ matrixRows: "1", matrixCols: "1", planes: "1", rowAxis: null, colAxis: null });
  for (const [shape, values] of [[[], [9]], [[1], [9]]] as [number[], number[]][]) { const { path } = await fixture(st(shape, values)); expect((await readWeightTile(path, await inspectFile(path, "fixture"), "x", query)).values).toEqual([9]); }
  const { path } = await fixture(st([0, 3], [])); await expect(readWeightTile(path, await inspectFile(path, "fixture"), "x", query)).rejects.toThrow("TILE_OUT_OF_BOUNDS");
});
it("rejects malformed coordinates, excessive tiles, unsupported dtype and changed identity", async () => {
  const { path } = await fixture(st([2, 3], [0, 1, 2, 3, 4, 5])); const index = await inspectFile(path, "fixture");
  for (const bad of [{ row: "-1" }, { col: "01" }, { plane: "1" }, { col: "3" }, { rows: 65 }, { cols: 0 }, { rows: 1.5 }, { row: "9007199254740993" }]) await expect(readWeightTile(path, index, "x", { ...query, ...bad })).rejects.toThrow();
  await writeFile(path, st([2, 3], [1, 2, 3, 4, 5, 6])); await expect(readWeightTile(path, index, "x", query)).rejects.toThrow("ARTIFACT_CHANGED");
  const unsupported = await fixture(st([1], [1], "I16")); await expect(readWeightTile(unsupported.path, await inspectFile(unsupported.path, "fixture"), "x", query)).rejects.toThrow("UNSUPPORTED_DTYPE");
});
it("validates tile query trust boundary and rejects paths/duplicates/unsafe numeric coercion", () => {
  for (const suffix of ["rows=65", "cols=0", "row=1e3", "col=-1", "plane=01", "row=0&row=1", "path=/weights", "rows=NaN", "row=123456789012345678901"]) expect(() => parseInspectQuery(new URLSearchParams(`action=tile&tensor=x&${suffix}`))).toThrow();
  expect(parseInspectQuery(new URLSearchParams("action=tile&tensor=x&row=9007199254740993&rows=4&cols=5"))).toMatchObject({ row: "9007199254740993", rows: 4, cols: 5 });
});
it("binds tile comparison to both identities and rejects shape/format mismatch", async () => {
  const a = await fixture(st([2, 3], [0, 1, 2, 3, 4, 5])); process.env.MODEL_INSPECT_TL_ROOT = a.dir;
  await writeFile(join(a.dir, "candidate.safetensors"), st([2, 3], [1, 3, 5, 7, 9, 11])); await writeFile(join(a.dir, "wrong.safetensors"), st([3, 2], [1, 2, 3, 4, 5, 6]));
  const source = { kind: "tl" as const, relative: "model.safetensors" }; const candidate = { kind: "tl" as const, relative: "candidate.safetensors" };
  const base = await inspectRequest(source, { action: "summary" }); const other = await inspectRequest(candidate, { action: "summary" });
  const q = { action: "tile" as const, tensor: "x", inspectionId: base.inspectionId, ...query };
  await expect(inspectRequest(source, q, candidate)).rejects.toThrow("CANDIDATE_IDENTITY_REQUIRED");
  await expect(inspectRequest(source, { ...q, candidateInspectionId: "0".repeat(64) }, candidate)).rejects.toThrow("ARTIFACT_CHANGED");
  expect(await inspectRequest(source, { ...q, rows: 2, cols: 3, candidateInspectionId: other.inspectionId }, candidate)).toMatchObject({ difference: [1, 2, 3, 4, 5, 6] });
  const wrong = { kind: "tl" as const, relative: "wrong.safetensors" }; const wrongSummary = await inspectRequest(wrong, { action: "summary" });
  await expect(inspectRequest(source, { ...q, candidateInspectionId: wrongSummary.inspectionId }, wrong)).rejects.toThrow("INCOMPATIBLE_SHAPE_OR_MAPPING");
  const ggdata = Buffer.alloc(24); await writeFile(join(a.dir, "wrong.gguf"), gg([2, 3], 0, ggdata)); const ggsource = { kind: "tl" as const, relative: "wrong.gguf" }; const ggSummary = await inspectRequest(ggsource, { action: "summary" });
  await expect(inspectRequest(source, { ...q, candidateInspectionId: ggSummary.inspectionId }, ggsource)).rejects.toThrow("INCOMPATIBLE_FORMAT_ORDER");
});
it("lays out exact storage hierarchy without overlap or overflow", () => {
  const rects = storageTreemap([{ label: "a", bytes: "60" }, { label: "b", bytes: "30" }, { label: "c", bytes: "10" }, { label: "unknown", bytes: "0" }]);
  expect(rects.length).toBe(3); expect(rects.reduce((n, r) => n + r.width * r.height, 0)).toBeCloseTo(900 * 320);
  for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(900.00001); expect(r.y + r.height).toBeLessThanOrEqual(320.00001); expect(r.width * r.height / (900 * 320)).toBeCloseTo(Number(r.bytes) / 100, 5); }
});
it("caps maximum decoded payload to 4096 cells / 16384 F32 read bytes", async () => {
  const { path } = await fixture(st([80, 96], Array.from({ length: 80 * 96 }, (_, i) => i)));
  const index = await inspectFile(path, "fixture");
  expect(index.architecture).toBeNull(); expect(index.architectureFacts).toEqual([]);
  const tile = await readWeightTile(path, index, "x", { row: "10", col: "31", plane: "0", rows: 64, cols: 64 });
  expect(tile.values.length).toBe(4096); expect(tile.readBytes).toBe(16384); expect(tile.values[0]).toBe(991); expect(tile.values.at(-1)).toBe(7102);
});
it("applies opened-file containment to tile reads and refuses missing tensor IDs", async () => {
  const outside = await fixture(st([1], [7])); const inside = await fixture(st([1], [8]));
  const index = await inspectFile(outside.path, "fixture");
  await expect(readWeightTile(outside.path, index, "x", query, inside.dir)).rejects.toThrow("ARTIFACT_OUTSIDE_ROOT");
  await symlink(outside.path, join(inside.dir, "escape.safetensors"));
  await expect(readWeightTile(join(inside.dir, "escape.safetensors"), index, "x", query, inside.dir)).rejects.toThrow();
  await expect(readWeightTile(outside.path, index, "not-a-tensor", query)).rejects.toThrow("TENSOR_MISSING");
});
