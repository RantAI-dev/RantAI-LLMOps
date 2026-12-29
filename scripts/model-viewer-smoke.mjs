// Run only inside dedicated UGM staging frontend; secrets remain in process memory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
const base = `http://${hostname()}:3000`;
const cookie = createHash("sha256").update(`rantai::${process.env.AUTH_SECRET || "rantai-default-secret"}::${process.env.APP_PASSWORD}`).digest("hex");
const headers = { Cookie: `rantai_auth=${cookie}` };
const unauthorized = await fetch(`${base}/api/models/inspect?modelId=x`);
assert.equal(unauthorized.status, 401);
const invalid = await fetch(`${base}/api/models/inspect?modelId=x&path=/etc/passwd`, { headers });
assert.equal(invalid.status, 400);
const catalog = await (await fetch(`${base}/api/models/catalog`, { headers })).json();
const speech = await (await fetch(`${base}/api/serve/speech/models`, { headers })).json();
const ids = [...(catalog.servable ?? []).slice(0, 2).map(m => m.id), ...(catalog.downloaded ?? []).slice(0, 3).map(m => `tl:${m.id}`), ...(speech.models ?? []).filter(m => m.source === "hf" || m.path).slice(0, 3).map(m => m.source === "hf" ? `speech-hf-${m.base.replace(/[/:]/g, "--")}` : `speech-ft-${m.jobId}`)];
assert.ok(ids.length, "No real registered model available");
let successful = 0;
const inspected = [];
for (const modelId of ids.slice(0, 12)) {
  const q = new URLSearchParams({ modelId });
  const response = await fetch(`${base}/api/models/inspect?${q}`, { headers });
  const summary = await response.json();
  if (!response.ok) { console.log(JSON.stringify({ modelId, status: response.status, error: summary.error })); continue; }
  assert.ok(summary.tensorCount > 0); assert.match(summary.inspectionId, /^[a-f0-9]{64}$/); assert.equal(summary.dynamic.supported, false);
  q.set("action", "tensors"); q.set("artifactId", summary.selected); q.set("inspectionId", summary.inspectionId);
  const pageResponse = await fetch(`${base}/api/models/inspect?${q}`, { headers }); assert.equal(pageResponse.status, 200);
  const page = await pageResponse.json(); assert.ok(page.tensors.length > 0); assert.equal(page.total, summary.tensorCount);
  const supported = page.tensors.find(t => t.shape.length >= 2 && ["F32", "F16", "BF16", "Q8_0"].includes(t.dtype)) ?? page.tensors.find(t => ["F32", "F16", "BF16", "Q8_0"].includes(t.dtype));
  if (supported) {
    q.set("action", "sample"); q.set("tensor", supported.name); const sampled = await fetch(`${base}/api/models/inspect?${q}`, { headers }); assert.equal(sampled.status, 200); const data = await sampled.json(); assert.ok(data.sample.sampleCount > 0); assert.ok(data.sample.sampleCount <= 2048); assert.equal(data.sample.finiteCount + data.sample.nonfinite.nan + data.sample.nonfinite.positiveInfinity + data.sample.nonfinite.negativeInfinity, data.sample.sampleCount);
  }
  if (supported) {
    const shape = supported.shape.map(BigInt); const gguf = summary.format.startsWith("GGUF"); const width = shape.length ? shape[gguf ? 0 : shape.length - 1] : 1n; const height = shape.length > 1 ? shape[gguf ? 1 : shape.length - 2] : 1n;
    q.set("action", "tile"); q.set("row", height > 2n ? "1" : "0"); q.set("col", width > 2n ? "1" : "0"); q.set("plane", "0"); q.set("rows", String(height > 4n ? 3 : 1)); q.set("cols", String(width > 4n ? 3 : 1));
    const result = await fetch(`${base}/api/models/inspect?${q}`, { headers }); assert.equal(result.status, 200); const { tile } = await result.json(); assert.equal(tile.values.length, Number(q.get("rows")) * Number(q.get("cols"))); assert.ok(tile.readBytes <= 16384);
    const point = new URLSearchParams(q); point.set("rows", "1"); point.set("cols", "1"); const single = await (await fetch(`${base}/api/models/inspect?${point}`, { headers })).json(); assert.equal(single.tile.values[0], tile.values[0]);
    for (const [key, value, status] of [["rows", "65", 400], ["row", "9007199254740993", 400], ["inspectionId", "0".repeat(64), 409]]) { const bad = new URLSearchParams(q); bad.set(key, value); assert.equal((await fetch(`${base}/api/models/inspect?${bad}`, { headers })).status, status); }
    console.log(JSON.stringify({ tile: "passed", modelId, tensor: supported.name, rows: tile.rows, cols: tile.cols, row: tile.row, col: tile.col, firstElement: tile.firstElement, readBytes: tile.readBytes }));
    for (const k of ["row", "col", "plane", "rows", "cols"]) q.delete(k);
  }
  q.set("action", "summary"); q.delete("tensor"); const after = await (await fetch(`${base}/api/models/inspect?${q}`, { headers })).json(); assert.equal(after.inspectionId, summary.inspectionId, "Read-only inspection changed artifact identity");
  inspected.push({ modelId, summary, tensor: supported?.name });
  console.log(JSON.stringify({ modelId, format: summary.format, completeness: summary.completeness, tensorCount: summary.tensorCount, storedBytes: summary.storedBytes, inspectionId: summary.inspectionId, firstTensor: page.tensors[0].name, sample: supported ? "passed" : "no supported tensor on first page" })); successful++;
}
const compatible = inspected.filter(m => m.summary.format === "SafeTensors" && m.summary.tensorCount === 762);
if (compatible.length >= 2) {
  const [a, b] = compatible; const q = new URLSearchParams({ modelId: a.modelId, artifactId: a.summary.selected, inspectionId: a.summary.inspectionId, candidateId: b.modelId, candidateArtifactId: b.summary.selected, candidateInspectionId: b.summary.inspectionId, action: "tile", tensor: "decoder.conv_post.weight", plane: "0", row: "1", col: "2", rows: "3", cols: "3" });
  const response = await fetch(`${base}/api/models/inspect?${q}`, { headers }); assert.equal(response.status, 200); const data = await response.json(); assert.equal(data.difference.length, 9); data.difference.forEach((d, i) => assert.equal(d, data.candidateTile.values[i] - data.tile.values[i]));
  console.log(JSON.stringify({ tileComparison: "passed", tensor: "decoder.conv_post.weight", cells: 9, convention: "candidate minus base", difference: data.difference }));
}
assert.ok(successful > 0, "No real artifact inspection succeeded");
if (inspected.length > 1) {
  const [a, b] = inspected; const q = new URLSearchParams({ modelId: a.modelId, candidateId: b.modelId, action: "compare", inspectionId: a.summary.inspectionId, candidateInspectionId: b.summary.inspectionId });
  const response = await fetch(`${base}/api/models/inspect?${q}`, { headers }); assert.equal(response.status, 200); const result = await response.json(); assert.equal(Object.values(result.counts).reduce((n, v) => n + v, 0), result.total); assert.notEqual(a.summary.artifactIdentity, b.summary.artifactIdentity); console.log(JSON.stringify({ comparison: "passed", counts: result.counts }));
}
const write = await fetch(`${base}/api/models/load`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" }); assert.equal(write.status, 403);
console.log(JSON.stringify({ auth: "passed", inputBoundary: "passed", actualArtifactsInspected: successful }));
