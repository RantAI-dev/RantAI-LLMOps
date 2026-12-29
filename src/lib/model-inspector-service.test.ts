// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containedPath, inspectRequest, parseInspectQuery, safeRelative, tensorPage, type ArtifactSource } from "./model-inspector-service";
import { inspectFile, openArtifact } from "./model-inspector";
const dirs: string[] = [];
const old = process.env.MODEL_INSPECT_TL_ROOT;
async function root() { const path = await mkdtemp(join(tmpdir(), "inspector-set-")); dirs.push(path); process.env.MODEL_INSPECT_TL_ROOT = path; return path; }
function fixture(name = "layers.0.weight", values = [1, 2]) {
  const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeFloatLE(v, i * 4));
  const h = Buffer.from(JSON.stringify({ [name]: { dtype: "F32", shape: [values.length], data_offsets: [0, b.length] } }));
  const size = Buffer.alloc(8); size.writeBigUInt64LE(BigInt(h.length)); return Buffer.concat([size, h, b]);
}
afterEach(async () => { if (old === undefined) delete process.env.MODEL_INSPECT_TL_ROOT; else process.env.MODEL_INSPECT_TL_ROOT = old; await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
describe("deployer artifact boundary", () => {
  it("rejects traversal, absolute paths, URL-like paths and symlink escapes", async () => {
    for (const path of ["../x", "/etc/passwd", "a/../b", "a//b", "file:///x", "a\\b", "a\0b"]) expect(() => safeRelative(path)).toThrow();
    const dir = await root(); const outside = await root(); await writeFile(join(outside, "private"), "secret"); await symlink(join(outside, "private"), join(dir, "escape"));
    await expect(containedPath(dir, "escape")).rejects.toThrow("ARTIFACT_OUTSIDE_ROOT");
    await expect(openArtifact(join(outside, "private"), dir)).rejects.toThrow("ARTIFACT_OUTSIDE_ROOT");
  });
  it("serves actual sharded structure and invalidates identity when a missing shard appears", async () => {
    const dir = await root(); await mkdir(join(dir, "model"));
    const mapping = { weight_map: { "layers.0.weight": "a.safetensors", "layers.1.weight": "b.safetensors" } };
    await writeFile(join(dir, "model/model.safetensors.index.json"), JSON.stringify(mapping)); await writeFile(join(dir, "model/a.safetensors"), fixture());
    const source: ArtifactSource = { kind: "tl", relative: "model" };
    const first = await inspectRequest(source, { action: "summary" }) as { completeness: string; inspectionId: string; tensorCount: number; selected: string; available: unknown[] };
    expect(first.completeness).toBe("partial"); expect(first.tensorCount).toBe(1); expect(first.available).toHaveLength(1);
    await writeFile(join(dir, "model/b.safetensors"), fixture("layers.1.weight"));
    const second = await inspectRequest(source, { action: "summary" }) as typeof first;
    expect(second.completeness).toBe("complete"); expect(second.tensorCount).toBe(2); expect(second.inspectionId).not.toBe(first.inspectionId);
    await expect(inspectRequest(source, { action: "tensors", inspectionId: first.inspectionId })).rejects.toThrow("ARTIFACT_CHANGED");
  });
  it("refuses manifest traversal and mismatched tensor-to-shard mapping", async () => {
    const dir = await root(); await mkdir(join(dir, "m"));
    await writeFile(join(dir, "m/model.safetensors.index.json"), JSON.stringify({ weight_map: { x: "../private.safetensors" } }));
    await expect(inspectRequest({ kind: "tl", relative: "m" }, { action: "summary" })).rejects.toThrow("INVALID_SHARD_PATH");
    await writeFile(join(dir, "m/model.safetensors.index.json"), JSON.stringify({ weight_map: { x: "a.safetensors" } })); await writeFile(join(dir, "m/a.safetensors"), fixture());
    await expect(inspectRequest({ kind: "tl", relative: "m" }, { action: "summary" })).rejects.toThrow("SHARD_MAPPING_MISMATCH");
  });
  it("binds pages to identity, filters and sort; bounds untrusted query input", async () => {
    const dir = await root(); const path = join(dir, "a.safetensors"); await writeFile(path, fixture()); const index = await inspectFile(path, "a");
    index.tensors.push({ ...index.tensors[0], name: "layers.1.weight" });
    const page = tensorPage(index, { action: "tensors", limit: 1, sort: "name" }); expect(page.nextCursor).not.toBeNull();
    expect(tensorPage(index, { action: "tensors", limit: 1, sort: "name", cursor: page.nextCursor! }).tensors[0].name).toBe("layers.1.weight");
    expect(() => tensorPage(index, { action: "tensors", limit: 1, sort: "name", q: "layers", cursor: page.nextCursor! })).toThrow("STALE_CURSOR");
    for (const query of ["path=/etc/passwd", "url=https://evil", "limit=101", "limit=0", "q=x&q=y", "action=run", "inspectionId=fake"]) expect(() => parseInspectQuery(new URLSearchParams(query))).toThrow();
  });
  it("compares real sampled values and exports no filesystem path", async () => {
    const dir = await root(); await writeFile(join(dir, "a.safetensors"), fixture()); await writeFile(join(dir, "b.safetensors"), fixture("layers.0.weight", [2, 3]));
    const a: ArtifactSource = { kind: "tl", relative: "a.safetensors" }; const b: ArtifactSource = { kind: "tl", relative: "b.safetensors" };
    const summary = await inspectRequest(a, { action: "summary" }) as { inspectionId: string };
    const result = await inspectRequest(a, { action: "compare", inspectionId: summary.inspectionId, tensor: "layers.0.weight" }, b) as { counts: { same: number }; valueDiff: { meanAbsoluteDifference: number } };
    expect(result.counts.same).toBe(1); expect(result.valueDiff.meanAbsoluteDifference).toBe(1); expect(JSON.stringify(result)).not.toContain(dir);
  });
});
