// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { jsonl, sentences } from "@/lib/tts-eval-test-helpers";
import { createTtsEvalSet, deleteTtsEvalSet, getTtsEvalSet, listTtsEvalSets, readTtsEvalRows, TtsEvalSetError, ttsEvalLimits, ttsEvalSetWarning } from "@/lib/tts-eval-set-store";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-tts-sets-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
});

let n = 0;
const uniq = () => `text set ${++n}`;

const rejects = async (p: Promise<unknown>, status: number, message: RegExp) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(TtsEvalSetError);
  expect((err as TtsEvalSetError).status).toBe(status);
  expect((err as TtsEvalSetError).message).toMatch(message);
};

describe("createTtsEvalSet", () => {
  it("accepts {text} and {id,text}", async () => {
    const set = await createTtsEvalSet({
      name: "Mixed Lines!",
      language: "ID",
      jsonl: jsonl([{ text: "Selamat pagi semuanya." }, { id: "fleurs-7", text: "Apa kabar hari ini?" }, { id: 12, text: "Terima kasih banyak." }]),
    });
    expect(set).toMatchObject({ id: "mixed-lines", name: "Mixed Lines!", language: "id", rows: 3, rowsWithDigits: 0 });
    expect(set.chars).toBe("Selamat pagi semuanya.".length + "Apa kabar hari ini?".length + "Terima kasih banyak.".length);
    expect(await getTtsEvalSet("mixed-lines")).toEqual(set);
    const rows = (await readTtsEvalRows("mixed-lines"))!;
    expect(rows).toEqual([
      { id: 0, text: "Selamat pagi semuanya." },
      { id: 1, text: "Apa kabar hari ini?", sourceId: "fleurs-7" },
      { id: 2, text: "Terima kasih banyak.", sourceId: "12" },
    ]);
    expect((await listTtsEvalSets()).map((s) => s.id)).toContain("mixed-lines");
  });

  it("refuses more than 500 rows", async () => {
    expect(ttsEvalLimits({}).maxRows).toBe(500);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl(sentences(501)) }), 413, /more than 500 sentences/);
    // 500 is fine
    await expect(createTtsEvalSet({ name: uniq(), jsonl: jsonl(sentences(500)) })).resolves.toMatchObject({ rows: 500 });
  });

  it("TTS_EVAL_MAX_ROWS lowers the limit", async () => {
    const limits = ttsEvalLimits({ TTS_EVAL_MAX_ROWS: "3" });
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl(sentences(4)), limits }), 413, /more than 3 sentences/);
  });

  it("refuses a 301-character text and a 1-character one", async () => {
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ text: "a".repeat(301) }]) }), 400, /Line 1: the text is 301 characters; at most 300/);
    await expect(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ text: "a".repeat(300) }]) })).resolves.toMatchObject({ rows: 1 });
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ text: "ya" }, { text: " a " }]) }), 400, /Line 2: the text must be at least 2/);
  });

  it("warns about digits without refusing", async () => {
    const set = await createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ text: "Harganya 25 ribu rupiah." }, { text: "Tanpa angka sama sekali." }]) });
    expect(set.rowsWithDigits).toBe(1);
    expect(ttsEvalSetWarning(set)).toMatch(/1 sentence has numbers in them: numbers are spoken as words but scored as written/);
    expect(ttsEvalSetWarning({ rowsWithDigits: 0 })).toBeNull();
    expect(ttsEvalSetWarning({ rowsWithDigits: 2 })).toMatch(/2 sentences have numbers/);
  });

  it("names the first bad line and writes nothing", async () => {
    const before = readdirSync(path.join(dir, "tts-eval-sets")).length;
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ text: "Kalimat yang baik." }, "{not json"]) }), 400, /Line 2 is not valid JSON/);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl(["[1,2]"]) }), 400, /Line 1 must be a JSON object/);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ id: "x" }]) }), 400, /no "text" string/);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: jsonl([{ id: { a: 1 }, text: "Halo dunia." }]) }), 400, /"id" must be/);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: new TextEncoder().encode("\n\n") }), 400, /no sentences/);
    expect(readdirSync(path.join(dir, "tts-eval-sets")).length).toBe(before);
  });

  it("refuses a duplicate name, a bad name or language, and an oversized file", async () => {
    const name = uniq();
    await createTtsEvalSet({ name, jsonl: jsonl(sentences(2)) });
    await rejects(createTtsEvalSet({ name, jsonl: jsonl(sentences(2)) }), 409, /already exists/);
    await rejects(createTtsEvalSet({ name: "  ", jsonl: jsonl(sentences(2)) }), 400, /name is required/);
    await rejects(createTtsEvalSet({ name: "!!!", jsonl: jsonl(sentences(2)) }), 400, /name is required/);
    await rejects(createTtsEvalSet({ name: uniq(), language: "indonesian", jsonl: jsonl(sentences(2)) }), 400, /Language must be a code/);
    await rejects(createTtsEvalSet({ name: uniq(), jsonl: new Uint8Array(1024 * 1024 + 1) }), 413, /larger than 1024 KB/);
  });

  it("rejects ids that could leave the folder, and deletes a set", async () => {
    await expect(getTtsEvalSet("../etc")).rejects.toBeInstanceOf(TtsEvalSetError);
    await expect(readTtsEvalRows("a/b")).rejects.toBeInstanceOf(TtsEvalSetError);
    const set = await createTtsEvalSet({ name: uniq(), jsonl: jsonl(sentences(2)) });
    await deleteTtsEvalSet(set.id);
    expect(await getTtsEvalSet(set.id)).toBeNull();
    expect(await readTtsEvalRows(set.id)).toBeNull();
  });
});
