// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asrEvalLimits, AsrEvalSetError, createAsrEvalSetFromZip, deleteAsrEvalSet, getAsrEvalSet, listAsrEvalSets, readAsrEvalAudio, readAsrEvalRows } from "@/lib/asr-eval-set-store";
import { clipName, makeAsrZip, wavOf } from "@/lib/asr-eval-test-helpers";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-asr-sets-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
});

let n = 0;
const uniq = () => `set ${++n}`;
const create = (zip: Uint8Array, over: Partial<Parameters<typeof createAsrEvalSetFromZip>[0]> = {}) => createAsrEvalSetFromZip({ name: uniq(), language: "id", zip, ...over });

const rejects = async (p: Promise<unknown>, status: number, message: RegExp) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(AsrEvalSetError);
  expect((err as AsrEvalSetError).status).toBe(status);
  expect((err as AsrEvalSetError).message).toMatch(message);
};

describe("createAsrEvalSetFromZip", () => {
  it("builds a set from a normalized ZIP", async () => {
    const set = await createAsrEvalSetFromZip({ name: "FLEURS Test!", language: "ID", zip: makeAsrZip({ n: 8, seconds: 1.5 }) });
    expect(set).toMatchObject({ id: "fleurs-test", name: "FLEURS Test!", language: "id", rows: 8, audioSeconds: 12, source: "upload" });
    expect(await getAsrEvalSet("fleurs-test")).toEqual(set);
    const rows = (await readAsrEvalRows("fleurs-test"))!;
    expect(rows).toHaveLength(8);
    expect(rows[3]).toEqual({ id: 3, audio: "audio/0003.wav", text: "kalimat nomor 3" });
    expect((await readAsrEvalAudio("fleurs-test", "audio/0003.wav"))!.byteLength).toBeGreaterThan(40_000);
    expect(await listAsrEvalSets()).toContainEqual(set);
    // no scratch folder is left behind
    expect(readdirSync(path.join(dir, "asr-eval-sets")).filter((f) => f.startsWith(".tmp-"))).toEqual([]);
  });

  it("reads test.jsonl before train.jsonl, and falls back to train.jsonl", async () => {
    const a = await create(makeAsrZip({ file: "test.jsonl", decoy: true }));
    expect((await readAsrEvalRows(a.id))![0]!.text).toBe("kalimat nomor 0");
    const b = await create(makeAsrZip({ file: "train.jsonl" }));
    expect((await readAsrEvalRows(b.id))![0]!.text).toBe("kalimat nomor 0");
    // decoy: train.jsonl holds "decoy" rows; with test.jsonl present they must not be used
    const c = await create(makeAsrZip({ file: "test.jsonl", decoy: true }));
    expect((await readAsrEvalRows(c.id))!.every((r) => !r.text.startsWith("decoy"))).toBe(true);
  });

  it("strips one wrapper folder", async () => {
    const s = await create(makeAsrZip({ wrapper: "my-set" }));
    expect(s.rows).toBe(8);
  });

  it("refuses a name that escapes the folder", async () => {
    await rejects(create(makeAsrZip(), { name: "   " }), 400, /name is required/i);
    await rejects(create(makeAsrZip(), { name: "../.." }), 400, /letters and numbers/i);
    // the name becomes a slug: slashes and dots never reach the filesystem
    const s = await create(makeAsrZip(), { name: "../../Evil Set" });
    expect(s.id).toBe("evil-set");
    expect(readdirSync(path.join(dir, "asr-eval-sets"))).toContain("evil-set");
    await expect(getAsrEvalSet("../x")).rejects.toBeInstanceOf(AsrEvalSetError);
    expect(await readAsrEvalAudio("evil-set", "audio/../../meta.json")).toBeNull();
    expect(await readAsrEvalAudio("evil-set", "/etc/passwd")).toBeNull();
    expect(await readAsrEvalAudio("evil-set", "audio/0000.mp3")).toBeNull();
    await expect(deleteAsrEvalSet("../x")).rejects.toBeInstanceOf(AsrEvalSetError);
  });

  it("refuses a row that points outside audio/ or at a clip that is not in the ZIP", async () => {
    const rows = [...Array(6)].map((_, i) => JSON.stringify({ audio: i === 0 ? "audio/../secret.wav" : clipName(i), text: `t ${i}` })).join("\n");
    const entries: Record<string, Uint8Array> = { "test.jsonl": new TextEncoder().encode(rows) };
    for (let i = 1; i < 6; i++) entries[clipName(i)] = wavOf(1);
    await rejects(create(zipSync(entries)), 400, /rows? (are|is)? ?invalid|not in the dataset|\.\./i);
    const missing = [...Array(6)].map((_, i) => JSON.stringify({ audio: clipName(i), text: `t ${i}` })).join("\n");
    await rejects(create(zipSync({ "test.jsonl": new TextEncoder().encode(missing), [clipName(0)]: wavOf(1) })), 400, /not in the dataset|invalid/i);
  });

  it("refuses a non-WAV clip", async () => {
    await rejects(create(makeAsrZip({ override: { 2: new TextEncoder().encode("ID3 definitely not a wav") } })), 400, /audio\/0002\.wav is not a usable WAV/);
  });

  it("refuses a WAV that is not 16 kHz mono PCM16", async () => {
    await rejects(create(makeAsrZip({ override: { 1: wavOf(1, 44_100) } })), 400, /must be WAV PCM16 mono 16 kHz.*44100 Hz/);
  });

  it("refuses a clip longer than 30 s and one shorter than 0.3 s", async () => {
    await rejects(create(makeAsrZip({ override: { 4: wavOf(31) } })), 400, /audio\/0004\.wav is 31\.0 s long/);
    await rejects(create(makeAsrZip({ override: { 4: wavOf(0.1) } })), 400, /at least 0\.3 s/);
  });

  it("a duplicate name is 409", async () => {
    await createAsrEvalSetFromZip({ name: "dup", language: "id", zip: makeAsrZip() });
    await rejects(createAsrEvalSetFromZip({ name: "Dup", language: "id", zip: makeAsrZip() }), 409, /already exists/);
  });

  it("a ZIP over the byte limit is 413 before inflating", async () => {
    const lim = { ...asrEvalLimits(), maxBytes: 1000 };
    await rejects(create(makeAsrZip(), { limits: lim }), 413, /larger than/);
    // not even a ZIP: still refused for its size first
    await rejects(create(new Uint8Array(5000), { limits: lim }), 413, /larger than/);
  });

  it("refuses too many rows, a clip over the per-clip cap, and a ZIP that is not a ZIP", async () => {
    await rejects(create(makeAsrZip({ n: 8 }), { limits: { ...asrEvalLimits(), maxRows: 5 } }), 413, /at most 5 are allowed/);
    await rejects(create(makeAsrZip(), { limits: { ...asrEvalLimits(), maxClipBytes: 1000 } }), 413, /larger than/);
    await rejects(create(new Uint8Array(200).fill(7)), 400, /not a valid ZIP/);
  });

  it("needs a rows file, at least 5 usable rows, and a language code", async () => {
    await rejects(create(zipSync({ "audio/a.wav": wavOf(1) })), 400, /no test\.jsonl or train\.jsonl/);
    await rejects(create(makeAsrZip({ n: 3 })), 400, /at least 5 are needed/);
    await rejects(create(makeAsrZip(), { language: "indonesian" }), 400, /Language must be a code/);
  });

  it("limits come from the environment", () => {
    expect(asrEvalLimits({})).toEqual({ maxRows: 1000, maxBytes: 300 * 1024 * 1024, maxClipBytes: 10 * 1024 * 1024 });
    expect(asrEvalLimits({ ASR_EVAL_MAX_ROWS: "50", ASR_EVAL_MAX_BYTES: "1000", ASR_EVAL_MAX_CLIP_BYTES: "bad" })).toEqual({ maxRows: 50, maxBytes: 1000, maxClipBytes: 10 * 1024 * 1024 });
  });
});
