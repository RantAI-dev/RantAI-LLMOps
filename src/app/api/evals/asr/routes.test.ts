// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => mocks.denied) }));
vi.mock("@/lib/log", () => ({ logServerError: vi.fn() }));

import { GET as compare } from "@/app/api/evals/asr/compare/route";
import { DELETE as deleteRun, GET as getRun } from "@/app/api/evals/asr/[id]/route";
import { GET as listRuns, POST as startRun } from "@/app/api/evals/asr/route";
import { GET as getAudio } from "@/app/api/evals/asr/sets/[id]/audio/route";
import { DELETE as deleteSet } from "@/app/api/evals/asr/sets/[id]/route";
import { GET as listSets, POST as addSet } from "@/app/api/evals/asr/sets/route";
import { makeAsrZip } from "@/lib/asr-eval-test-helpers";
import { createAsrEvalRun, readAsrEvalRun, saveAsrEvalRun } from "@/lib/asr-eval-store";
import { buildAsrReport, failedCase, type AsrCase } from "@/lib/asr-eval";
import { scoreUtterance } from "@/lib/speech-metrics";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rantai-asr-routes-"));
  process.env.RANTAI_DATA_DIR = dir;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RANTAI_DATA_DIR;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

let served: string[];
beforeEach(() => {
  mocks.denied = null;
  served = ["whisper"];
  vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (String(url).endsWith("/models") ? Response.json({ data: served.map((id) => ({ id })) }) : Response.json({ text: "kalimat nomor 0" })))
  );
});

const req = (url: string, init?: RequestInit) => new NextRequest(`http://x${url}`, init);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (url: string, body: unknown) => req(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function upload(name: string, over: { zip?: Uint8Array; language?: string } = {}) {
  const form = new FormData();
  form.set("name", name);
  if (over.language) form.set("language", over.language);
  form.set("zip", new File([(over.zip ?? makeAsrZip({ n: 6 })) as BlobPart], "set.zip"));
  return addSet(req("/api/evals/asr/sets", { method: "POST", body: form }));
}

describe("speech eval routes", () => {
  it("401 signed out, everywhere", async () => {
    mocks.denied = new Response("no", { status: 401 });
    expect((await listRuns(req("/api/evals/asr"))).status).toBe(401);
    expect((await startRun(json("/api/evals/asr", { model: "whisper", setId: "x" }))).status).toBe(401);
    expect((await getRun(req("/api/evals/asr/x"), ctx("x"))).status).toBe(401);
    expect((await deleteRun(req("/api/evals/asr/x"), ctx("x"))).status).toBe(401);
    expect((await listSets(req("/api/evals/asr/sets"))).status).toBe(401);
    expect((await upload("a")).status).toBe(401);
    expect((await deleteSet(req("/x"), ctx("a"))).status).toBe(401);
    expect((await getAudio(req("/x?path=audio/0000.wav"), ctx("a"))).status).toBe(401);
    expect((await compare(req("/api/evals/asr/compare?a=1&b=2"))).status).toBe(401);
  });

  it("adds a set from a ZIP, lists it, serves its audio and deletes it", async () => {
    const res = await upload("Route Set", { language: "id" });
    expect(res.status).toBe(200);
    const { set } = await res.json();
    expect(set).toMatchObject({ id: "route-set", rows: 6, language: "id" });
    expect((await (await listSets(req("/api/evals/asr/sets"))).json()).sets.map((s: { id: string }) => s.id)).toContain("route-set");
    expect((await (await listRuns(req("/api/evals/asr"))).json()).sets.map((s: { id: string }) => s.id)).toContain("route-set");
    const audio = await getAudio(req("/api/evals/asr/sets/route-set/audio?path=audio/0001.wav"), ctx("route-set"));
    expect(audio.status).toBe(200);
    expect(audio.headers.get("content-type")).toBe("audio/wav");
    expect((await audio.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect((await deleteSet(req("/x"), ctx("route-set"))).status).toBe(200);
    expect((await getAudio(req("/x?path=audio/0001.wav"), ctx("route-set"))).status).toBe(404);
  });

  it("the audio route refuses ../ and other paths", async () => {
    await upload("Audio Guard");
    for (const p of ["../../meta.json", "audio/../meta.json", "/etc/passwd", "audio/0001.mp3", "", "rows.jsonl"]) {
      expect((await getAudio(req(`/x?path=${encodeURIComponent(p)}`), ctx("audio-guard"))).status).toBe(404);
    }
    expect((await getAudio(req("/x?path=audio/0001.wav"), ctx("../etc"))).status).toBe(400);
  });

  it("refuses a bad upload with the reason", async () => {
    const bad = await upload("Bad Set", { zip: new Uint8Array(100).fill(1) });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/not a valid ZIP/);
    expect((await upload("Route Set 2", { language: "indonesian" })).status).toBe(400);
    await upload("Twice");
    expect((await upload("Twice")).status).toBe(409);
    const noName = new FormData();
    noName.set("zip", new File([makeAsrZip() as BlobPart], "a.zip"));
    expect((await addSet(req("/api/evals/asr/sets", { method: "POST", body: noName }))).status).toBe(400);
  });

  it("413 from the declared length before the body is read", async () => {
    const r = await addSet(req("/api/evals/asr/sets", { method: "POST", headers: { "content-length": String(500 * 1024 * 1024) }, body: new FormData() }));
    expect(r.status).toBe(413);
  });

  it("POST 503 when ASR is not configured", async () => {
    vi.stubEnv("SPEECH_ASR_BASE_URL", "");
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const r = await startRun(json("/api/evals/asr", { model: "whisper", setId: "route-set" }));
    expect(r.status).toBe(503);
  });

  it("POST validates its input, the set, and that the model is served", async () => {
    await upload("Run Set");
    expect((await startRun(json("/api/evals/asr", { setId: "run-set" }))).status).toBe(400);
    expect((await startRun(json("/api/evals/asr", { model: "whisper" }))).status).toBe(400);
    expect((await startRun(req("/api/evals/asr", { method: "POST", body: "{" }))).status).toBe(400);
    expect((await startRun(json("/api/evals/asr", { model: "whisper", setId: "nope" }))).status).toBe(404);
    expect((await startRun(json("/api/evals/asr", { model: "whisper", setId: "../x" }))).status).toBe(400);
    const notServed = await startRun(json("/api/evals/asr", { model: "other", setId: "run-set" }));
    expect(notServed.status).toBe(400);
    expect((await notServed.json()).error).toMatch(/not served.*Served: whisper/);
  });

  it("POST returns a runId and the run appears in GET and finishes", async () => {
    await upload("Finish Set");
    const res = await startRun(json("/api/evals/asr", { model: "whisper", setId: "finish-set" }));
    expect(res.status).toBe(200);
    const { runId } = await res.json();
    expect(runId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await (await listRuns(req("/api/evals/asr"))).json()).runs.some((r: { id: string }) => r.id === runId)).toBe(true);
    // the run is detached: wait for it
    for (let i = 0; i < 100; i++) {
      const run = (await (await getRun(req("/x"), ctx(runId))).json()).run;
      if (run.status !== "running") {
        expect(run.status).toBe("done");
        expect(run.report).toMatchObject({ rows: 6, scored: 6, errors: 0 });
        expect(run.language).toBe("id");
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect((await readAsrEvalRun(runId))!.status).toBe("done");
    expect((await deleteRun(req("/x"), ctx(runId))).status).toBe(200);
    expect((await getRun(req("/x"), ctx(runId))).status).toBe(404);
    expect((await getRun(req("/x"), ctx("../bad"))).status).toBe(400);
  });
});

describe("GET /api/evals/asr/compare", () => {
  const mk = (id: number, gold: string, pred: string): AsrCase => ({ id, audio: `audio/${id}.wav`, gold, pred, ...scoreUtterance(gold, pred), audioSeconds: 1, latencyMs: 10 });
  async function finished(setId: string, model: string, preds: string[], extra: AsrCase[] = []) {
    const cases = preds.map((p, i) => mk(i, "satu dua tiga empat lima", p)).concat(extra);
    const run = await createAsrEvalRun({ setId, setName: setId, model, language: "id", total: cases.length });
    await saveAsrEvalRun({ ...run, status: "done", finishedAt: Date.now(), report: buildAsrReport(cases), cases });
    return run.id;
  }

  it("needs two runs, both found and finished", async () => {
    expect((await compare(req("/x?a=1"))).status).toBe(400);
    expect((await compare(req("/x?a=1&b=2"))).status).toBe(404);
    const done = await finished("s-a", "base", ["satu dua", "satu", "dua tiga", "satu dua tiga", "empat lima"]);
    const running = (await createAsrEvalRun({ setId: "s-a", setName: "s-a", model: "x", language: "id", total: 5 })).id;
    expect((await compare(req(`/x?a=${done}&b=${running}`))).status).toBe(409);
  });

  it("refuses runs on different sets", async () => {
    const a = await finished("set-one", "base", ["satu", "dua", "tiga", "empat", "lima"]);
    const b = await finished("set-two", "ft", ["satu", "dua", "tiga", "empat", "lima"]);
    const r = await compare(req(`/x?a=${a}&b=${b}`));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/different test sets/);
  });

  it("answers the delta, its interval and a verdict in words", async () => {
    const worse = ["satu", "dua tiga", "empat", "lima", "satu dua", "tiga empat", "satu", "dua", "tiga", "empat", "lima", "satu"];
    const base = await finished("cmp", "base", worse);
    const ft = await finished("cmp", "ft", worse.map(() => "satu dua tiga empat lima"));
    const out = await (await compare(req(`/x?a=${base}&b=${ft}`))).json();
    expect(out.comparison.verdict).toBe("better");
    expect(out.comparison.deltaWer).toBeLessThan(0);
    expect(out.comparison.ci.high).toBeLessThan(0);
    expect(out.comparison.rows).toBe(12);
    expect(out.a.model).toBe("base");
    expect(out.b.model).toBe("ft");
    // failed clips are dropped from both sides
    const f = failedCase({ id: 99, audio: "audio/99.wav", gold: "x" }, "boom", 1);
    const withError = await finished("cmp", "ft2", worse.map(() => "satu dua tiga empat lima"), [f]);
    expect((await (await compare(req(`/x?a=${base}&b=${withError}`))).json()).comparison.rows).toBe(12);
  });
});
