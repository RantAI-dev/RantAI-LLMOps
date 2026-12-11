// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => mocks.denied) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

import { GET as getAudio } from "@/app/api/evals/tts/[id]/audio/route";
import { PATCH as rateCase } from "@/app/api/evals/tts/[id]/cases/[n]/route";
import { DELETE as deleteRun, GET as getRun } from "@/app/api/evals/tts/[id]/route";
import { GET as compare } from "@/app/api/evals/tts/compare/route";
import { GET as listRuns, POST as startRun } from "@/app/api/evals/tts/route";
import { DELETE as deleteSet } from "@/app/api/evals/tts/sets/[id]/route";
import { GET as listSets, POST as addSet } from "@/app/api/evals/tts/sets/route";
import { scoreUtterance } from "@/lib/speech-metrics";
import { buildTtsReport, failedTtsCase, type TtsCase } from "@/lib/tts-eval";
import { createTtsEvalRun, readTtsEvalRun, saveTtsEvalAudio, saveTtsEvalRun } from "@/lib/tts-eval-store";
import { jsonl, sentences, sineWav } from "@/lib/tts-eval-test-helpers";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-tts-routes-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

let voices: string[];
let judges: string[];
beforeEach(() => {
  mocks.denied = null;
  voices = ["mms-tts-ind"];
  judges = ["whisper-small-id"];
  vi.stubEnv("SPEECH_TTS_BASE_URL", "http://tts:8300/v1");
  vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      if (u === "http://tts:8300/v1/models") return Response.json({ data: voices.map((id) => ({ id })) });
      if (u === "http://asr:8000/v1/models") return Response.json({ data: judges.map((id) => ({ id })) });
      if (u.endsWith("/audio/speech")) {
        return new Response(sineWav(2), { headers: { "Content-Type": "audio/wav", "X-Audio-Seconds": "2", "X-Dropped-Chars": "0" } });
      }
      if (u.endsWith("/audio/transcriptions")) return Response.json({ text: "kalimat nomor" });
      return new Response("nope", { status: 404 });
    })
  );
});

const req = (url: string, init?: RequestInit) => new NextRequest(`http://x${url}`, init);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const caseCtx = (id: string, n: string) => ({ params: Promise.resolve({ id, n }) });
const json = (url: string, body: unknown, method = "POST") => req(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function upload(name: string, over: { jsonl?: Uint8Array; language?: string } = {}) {
  const form = new FormData();
  form.set("name", name);
  if (over.language) form.set("language", over.language);
  form.set("file", new File([(over.jsonl ?? jsonl(sentences(6))) as BlobPart], "set.jsonl"));
  return addSet(req("/api/evals/tts/sets", { method: "POST", body: form }));
}

describe("tts eval routes", () => {
  it("401 signed out, everywhere", async () => {
    mocks.denied = new Response("no", { status: 401 });
    expect((await listRuns(req("/api/evals/tts"))).status).toBe(401);
    expect((await startRun(json("/api/evals/tts", { model: "m", setId: "x", judgeModel: "j" }))).status).toBe(401);
    expect((await getRun(req("/x"), ctx("x"))).status).toBe(401);
    expect((await deleteRun(req("/x"), ctx("x"))).status).toBe(401);
    expect((await getAudio(req("/x?n=0"), ctx("x"))).status).toBe(401);
    expect((await rateCase(json("/x", { rating: 3 }, "PATCH"), caseCtx("x", "0"))).status).toBe(401);
    expect((await listSets(req("/api/evals/tts/sets"))).status).toBe(401);
    expect((await upload("a")).status).toBe(401);
    expect((await deleteSet(req("/x"), ctx("a"))).status).toBe(401);
    expect((await compare(req("/api/evals/tts/compare?a=1&b=2"))).status).toBe(401);
  });

  it("adds a set, lists it with its digit warning, and deletes it", async () => {
    const res = await upload("Route Set", { language: "id", jsonl: jsonl([{ text: "Harganya 25 ribu rupiah." }, { text: "Selamat pagi semuanya." }]) });
    expect(res.status).toBe(200);
    const { set, warning } = await res.json();
    expect(set).toMatchObject({ id: "route-set", rows: 2, language: "id", rowsWithDigits: 1 });
    expect(warning).toMatch(/numbers are spoken as words but scored as written/);
    expect((await (await listSets(req("/api/evals/tts/sets"))).json()).sets.map((s: { id: string }) => s.id)).toContain("route-set");
    expect((await (await listRuns(req("/api/evals/tts"))).json()).sets.map((s: { id: string }) => s.id)).toContain("route-set");
    expect((await deleteSet(req("/x"), ctx("route-set"))).status).toBe(200);
    expect((await deleteSet(req("/x"), ctx("../etc"))).status).toBe(400);
  });

  it("refuses a bad upload with the reason", async () => {
    const bad = await upload("Bad Set", { jsonl: jsonl(["{nope"]) });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/Line 1 is not valid JSON/);
    const many = await upload("Many Set", { jsonl: jsonl(sentences(501)) });
    expect(many.status).toBe(413);
    expect((await upload("Bad Lang", { language: "indonesian" })).status).toBe(400);
    await upload("Twice");
    expect((await upload("Twice")).status).toBe(409);
    const noName = new FormData();
    noName.set("file", new File([jsonl(sentences(2)) as BlobPart], "a.jsonl"));
    expect((await addSet(req("/api/evals/tts/sets", { method: "POST", body: noName }))).status).toBe(400);
    const noFile = new FormData();
    noFile.set("name", "no file");
    expect((await addSet(req("/api/evals/tts/sets", { method: "POST", body: noFile }))).status).toBe(400);
  });

  it("413 from the declared length before the body is read", async () => {
    const r = await addSet(req("/api/evals/tts/sets", { method: "POST", headers: { "content-length": String(50 * 1024 * 1024) }, body: new FormData() }));
    expect(r.status).toBe(413);
  });

  it("POST 503 when ASR is not configured", async () => {
    vi.stubEnv("SPEECH_ASR_BASE_URL", "");
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const r = await startRun(json("/api/evals/tts", { model: "mms-tts-ind", setId: "x", judgeModel: "whisper-small-id" }));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/speech recognition model/);
  });

  it("POST 503 when TTS is not configured", async () => {
    vi.stubEnv("SPEECH_TTS_BASE_URL", "");
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const r = await startRun(json("/api/evals/tts", { model: "mms-tts-ind", setId: "x", judgeModel: "whisper-small-id" }));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/Text to speech is not set up/);
  });

  it("POST validates its input, the set, and that the voice and the judge are served", async () => {
    await upload("Run Set");
    const post = (b: unknown) => startRun(json("/api/evals/tts", b));
    expect((await post({ setId: "run-set", judgeModel: "whisper-small-id" })).status).toBe(400);
    expect((await post({ model: "mms-tts-ind", judgeModel: "whisper-small-id" })).status).toBe(400);
    expect((await post({ model: "mms-tts-ind", setId: "run-set" })).status).toBe(400);
    expect((await startRun(req("/api/evals/tts", { method: "POST", body: "{" }))).status).toBe(400);
    for (const seed of [-1, 1.5, "abc", 2_147_483_648]) {
      expect((await post({ model: "mms-tts-ind", setId: "run-set", judgeModel: "whisper-small-id", seed })).status).toBe(400);
    }
    expect((await post({ model: "mms-tts-ind", setId: "nope", judgeModel: "whisper-small-id" })).status).toBe(404);
    expect((await post({ model: "mms-tts-ind", setId: "../x", judgeModel: "whisper-small-id" })).status).toBe(400);
    const voice = await post({ model: "other", setId: "run-set", judgeModel: "whisper-small-id" });
    expect(voice.status).toBe(400);
    expect((await voice.json()).error).toMatch(/not served.*Served: mms-tts-ind/);
    const judge = await post({ model: "mms-tts-ind", setId: "run-set", judgeModel: "whisper-large" });
    expect(judge.status).toBe(400);
    expect((await judge.json()).error).toMatch(/judge "whisper-large" is not served.*Served: whisper-small-id/);
    voices = [];
    expect((await (await post({ model: "mms-tts-ind", setId: "run-set", judgeModel: "whisper-small-id" })).json()).error).toMatch(/Nothing is served/);
  });

  it("POST returns a runId, the run finishes with audio and ratings, and delete removes it", async () => {
    await upload("Finish Set");
    const res = await startRun(json("/api/evals/tts", { model: "mms-tts-ind", setId: "finish-set", judgeModel: "whisper-small-id", seed: 7 }));
    expect(res.status).toBe(200);
    const { runId } = await res.json();
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await (await listRuns(req("/api/evals/tts"))).json()).runs.some((r: { id: string }) => r.id === runId)).toBe(true);
    // the run is detached: wait for it
    for (let i = 0; i < 200; i++) {
      const run = (await (await getRun(req("/x"), ctx(runId))).json()).run;
      if (run.status !== "running") {
        expect(run.status).toBe("done");
        expect(run.report).toMatchObject({ rows: 6, scored: 6, errors: 0 });
        expect(run).toMatchObject({ language: "id", seed: 7, judgeModel: "whisper-small-id", model: "mms-tts-ind" });
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect((await readTtsEvalRun(runId))!.status).toBe("done");

    // the audio
    const audio = await getAudio(req("/x?n=2"), ctx(runId));
    expect(audio.status).toBe(200);
    expect(audio.headers.get("content-type")).toBe("audio/wav");
    expect((await audio.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    for (const n of ["-1", "1.5", "abc", "", "../1", "9999999"]) {
      expect((await getAudio(req(`/x?n=${encodeURIComponent(n)}`), ctx(runId))).status).toBe(400);
    }
    expect((await getAudio(req("/x?n=99"), ctx(runId))).status).toBe(404);
    expect((await getAudio(req("/x?n=0"), ctx("../bad"))).status).toBe(400);
    expect((await getAudio(req("/x?n=0"), ctx("00000000-0000-0000-0000-000000000000"))).status).toBe(404);

    // ratings
    const rated = await rateCase(json("/x", { rating: 4 }, "PATCH"), caseCtx(runId, "1"));
    expect(rated.status).toBe(200);
    expect((await rated.json()).report.mosLite).toEqual({ mean: 4, n: 1 });
    expect((await (await rateCase(json("/x", { rating: null }, "PATCH"), caseCtx(runId, "1"))).json()).report.mosLite).toBeUndefined();

    expect((await deleteRun(req("/x"), ctx(runId))).status).toBe(200);
    expect((await getRun(req("/x"), ctx(runId))).status).toBe(404);
    expect((await getAudio(req("/x?n=2"), ctx(runId))).status).toBe(404);
    expect((await getRun(req("/x"), ctx("../bad"))).status).toBe(400);
  });

  it("rating outside 1..5 is 400", async () => {
    const run = await finished("rate-set", "mms-tts-ind", ["satu dua tiga empat lima", "satu dua", "tiga", "satu", "dua", "lima"]);
    for (const rating of [0, 6, 2.5, "3", undefined, true]) {
      expect((await rateCase(json("/x", { rating }, "PATCH"), caseCtx(run, "0"))).status).toBe(400);
    }
    expect((await rateCase(req("/x", { method: "PATCH", body: "{" }), caseCtx(run, "0"))).status).toBe(400);
    expect((await rateCase(json("/x", { rating: 3 }, "PATCH"), caseCtx(run, "abc"))).status).toBe(400);
    expect((await rateCase(json("/x", { rating: 3 }, "PATCH"), caseCtx(run, "99"))).status).toBe(404);
    expect((await rateCase(json("/x", { rating: 3 }, "PATCH"), caseCtx("00000000-0000-0000-0000-000000000000", "0"))).status).toBe(404);
    expect((await rateCase(json("/x", { rating: 3 }, "PATCH"), caseCtx(run, "0"))).status).toBe(200);
  });
});

const mk = (id: number, text: string, hyp: string): TtsCase => ({
  ...failedTtsCase({ id, text }, ""),
  error: undefined,
  hyp,
  ...scoreUtterance(text, hyp),
  audioSeconds: 2,
  synthMs: 100,
  asrMs: 50,
  rms: 0.2,
  peak: 0.4,
  charsPerSecond: 10,
});

async function finished(setId: string, model: string, hyps: string[], opts: { judge?: string; extra?: TtsCase[] } = {}) {
  const cases = hyps.map((h, i) => mk(i, "satu dua tiga empat lima", h)).concat(opts.extra ?? []);
  const run = await createTtsEvalRun({ setId, setName: setId, model, judgeModel: opts.judge ?? "whisper-small-id", language: "id", seed: 0, total: cases.length });
  await saveTtsEvalRun({ ...run, status: "done", finishedAt: Date.now(), report: buildTtsReport(cases), cases });
  await saveTtsEvalAudio(run.id, 0, sineWav(1));
  return run.id;
}

describe("GET /api/evals/tts/compare", () => {
  it("needs two runs, both found and finished", async () => {
    expect((await compare(req("/x?a=1"))).status).toBe(400);
    expect((await compare(req("/x?a=1&b=2"))).status).toBe(404);
    const done = await finished("s-a", "base", ["satu dua", "satu", "dua tiga", "satu dua tiga", "empat lima"]);
    const running = (await createTtsEvalRun({ setId: "s-a", setName: "s-a", model: "x", judgeModel: "whisper-small-id", language: "id", seed: 0, total: 5 })).id;
    expect((await compare(req(`/x?a=${done}&b=${running}`))).status).toBe(409);
    expect((await compare(req("/x?a=../x&b=1"))).status).toBe(400);
  });

  it("refuses runs on different sets and runs with different judges", async () => {
    const hyps = ["satu", "dua", "tiga", "empat", "lima"];
    const a = await finished("set-one", "base", hyps);
    const b = await finished("set-two", "ft", hyps);
    const r = await compare(req(`/x?a=${a}&b=${b}`));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/different text sets/);
    const c = await finished("set-one", "ft", hyps, { judge: "whisper-small" });
    const r2 = await compare(req(`/x?a=${a}&b=${c}`));
    expect(r2.status).toBe(400);
    expect((await r2.json()).error).toMatch(/different speech recognition models/);
  });

  it("answers the CER delta, its interval and a verdict", async () => {
    const worse = ["satu", "dua tiga", "empat", "lima", "satu dua", "tiga empat", "satu", "dua", "tiga", "empat", "lima", "satu"];
    const base = await finished("cmp", "base", worse);
    const ft = await finished("cmp", "ft", worse.map(() => "satu dua tiga empat lima"));
    const out = await (await compare(req(`/x?a=${base}&b=${ft}`))).json();
    expect(out.comparison.verdict).toBe("better");
    expect(out.comparison.deltaCer).toBeLessThan(0);
    expect(out.comparison.ci.high).toBeLessThan(0);
    expect(out.comparison.rows).toBe(12);
    expect(out.a).toMatchObject({ model: "base", judgeModel: "whisper-small-id" });
    expect(out.b.model).toBe("ft");
    // failed sentences are dropped from both sides
    const f = failedTtsCase({ id: 99, text: "x" }, "boom");
    const withError = await finished("cmp", "ft2", worse.map(() => "satu dua tiga empat lima"), { extra: [f] });
    expect((await (await compare(req(`/x?a=${base}&b=${withError}`))).json()).comparison.rows).toBe(12);
  });
});
