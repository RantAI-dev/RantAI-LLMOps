// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));

import { GET as engines } from "@/app/api/speech/engines/route";
import { POST as transcribeRoute } from "@/app/api/speech/transcribe/route";
import { encodeWavPcm16 } from "@/lib/wav";

const wav = (seconds: number, rate = 16000) => encodeWavPcm16(new Float32Array(Math.round(seconds * rate)), rate);

function post(fields: Record<string, string | Uint8Array | undefined>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    form.set(k, typeof v === "string" ? v : new File([v as BlobPart], "audio.wav", { type: "audio/wav" }));
  }
  return transcribeRoute(new NextRequest("http://x/api/speech/transcribe", { method: "POST", body: form, headers }));
}

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[];
let engineAnswer: (url: string, init?: RequestInit) => Response;

beforeEach(() => {
  m.denied = null;
  calls = [];
  vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1");
  vi.stubEnv("SPEECH_MAX_UPLOAD_BYTES", "");
  vi.stubEnv("SPEECH_MAX_SECONDS", "");
  engineAnswer = (url) => (url.endsWith("/models") ? Response.json({ data: [{ id: "whisper" }] }) : Response.json({ text: "halo dunia" }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return engineAnswer(String(url), init);
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/speech/transcribe", () => {
  it("401 when signed out", async () => {
    m.denied = new Response("no", { status: 401 });
    expect((await post({ file: wav(1), model: "whisper" })).status).toBe(401);
    expect((await engines(new NextRequest("http://x/api/speech/engines"))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("503 when ASR is not configured", async () => {
    vi.stubEnv("SPEECH_ASR_BASE_URL", "");
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    const res = await post({ file: wav(1), model: "whisper" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/Deploy/);
  });

  it("415 for a non-WAV upload", async () => {
    const res = await post({ file: new TextEncoder().encode("ID3 not a wav file at all"), model: "whisper" });
    expect(res.status).toBe(415);
    expect((await res.json()).error).toMatch(/Convert to WAV first/);
    expect(calls).toHaveLength(0);
  });

  it("413 above the size limit and above the duration limit", async () => {
    vi.stubEnv("SPEECH_MAX_UPLOAD_BYTES", "1000");
    expect((await post({ file: wav(1), model: "whisper" })).status).toBe(413);
    vi.stubEnv("SPEECH_MAX_UPLOAD_BYTES", "");
    vi.stubEnv("SPEECH_MAX_SECONDS", "2");
    expect((await post({ file: wav(3), model: "whisper" })).status).toBe(413);
  });

  it("413 from the declared length before reading the body", async () => {
    vi.stubEnv("SPEECH_MAX_UPLOAD_BYTES", "1000");
    expect((await post({ file: wav(0.1), model: "whisper" }, { "content-length": "999999" })).status).toBe(413);
  });

  it("400 when the model is not served, missing, or the language is not a code", async () => {
    const res = await post({ file: wav(1), model: "other" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not served/);
    expect((await post({ file: wav(1) })).status).toBe(400);
    expect((await post({ file: wav(1), model: "whisper", language: "Indonesian" })).status).toBe(400);
    expect((await post({ model: "whisper" })).status).toBe(400);
  });

  it("503 when the engine does not answer", async () => {
    engineAnswer = () => new Response("down", { status: 500 });
    expect((await post({ file: wav(1), model: "whisper" })).status).toBe(503);
  });

  it("forwards file, model, language and response_format json and returns text with rtf", async () => {
    const res = await post({ file: wav(2), model: "whisper", language: "id" });
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ text: "halo dunia", model: "whisper", language: "id", audioSeconds: 2 });
    expect(out.rtf).toBeGreaterThanOrEqual(0);
    const sent = calls.find((c) => c.url.endsWith("/audio/transcriptions"))!.init!.body as FormData;
    expect(sent.get("language")).toBe("id");
    expect(sent.get("model")).toBe("whisper");
    expect(sent.get("response_format")).toBe("json");
  });

  it("language auto is not forwarded", async () => {
    const res = await post({ file: wav(1), model: "whisper", language: "auto" });
    expect((await res.json()).language).toBe("auto");
    expect((calls.find((c) => c.url.endsWith("/audio/transcriptions"))!.init!.body as FormData).has("language")).toBe(false);
  });

  it("passes the engine error message through as 502", async () => {
    engineAnswer = (url) => (url.endsWith("/models") ? Response.json({ data: [{ id: "whisper" }] }) : Response.json({ error: { message: "decoder blew up" } }, { status: 500 }));
    const res = await post({ file: wav(1), model: "whisper" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("decoder blew up");
  });
});

describe("GET /api/speech/engines", () => {
  it("has the shape the Playground reads, with no text-to-speech engine", async () => {
    const out = await (await engines(new NextRequest("http://x/api/speech/engines"))).json();
    expect(out.asr).toEqual({ configured: true, available: true, models: [{ id: "whisper" }] });
    expect(out.tts).toEqual({ configured: false, available: false, models: [] });
  });

  it("says why when the engine is configured but not answering", async () => {
    engineAnswer = () => new Response("x", { status: 502 });
    const out = await (await engines(new NextRequest("http://x/api/speech/engines"))).json();
    expect(out.asr).toMatchObject({ configured: true, available: false, models: [] });
    expect(out.asr.error).toBeTruthy();
  });
});
