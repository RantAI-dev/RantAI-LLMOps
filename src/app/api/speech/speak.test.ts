// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ denied: null as Response | null }));
vi.mock("@/lib/auth", () => ({ guardApi: vi.fn(async () => m.denied) }));

import { POST as speak } from "@/app/api/speech/speak/route";
import { encodeWavPcm16 } from "@/lib/wav";

const call = (body: unknown, raw?: string) =>
  speak(new NextRequest("http://x/api/speech/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: raw ?? JSON.stringify(body) }));

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[];
let engineAnswer: (url: string, init?: RequestInit) => Response;
const WAV = encodeWavPcm16(new Float32Array(1600).fill(0.1), 16000);

beforeEach(() => {
  m.denied = null;
  calls = [];
  vi.stubEnv("SPEECH_TTS_BASE_URL", "http://tts:8300/v1");
  engineAnswer = (url) =>
    url.endsWith("/models")
      ? Response.json({ data: [{ id: "mms-tts-ind" }] })
      : new Response(WAV as BodyInit, { headers: { "Content-Type": "audio/wav", "X-Audio-Seconds": "0.1", "X-Dropped-Chars": "2" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return engineAnswer(String(url), init);
    })
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/speech/speak", () => {
  it("speak 401 signed out", async () => {
    m.denied = new Response("no", { status: 401 });
    expect((await call({ model: "mms-tts-ind", input: "halo" })).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("speak 503 when TTS is not configured", async () => {
    vi.stubEnv("SPEECH_TTS_BASE_URL", "");
    vi.stubEnv("DEPLOYER_URL", "");
    vi.stubEnv("DEPLOYER_TOKEN", "");
    vi.stubEnv("DUO_DEPLOYER_URL", "");
    vi.stubEnv("DUO_DEPLOYER_TOKEN", "");
    const res = await call({ model: "mms-tts-ind", input: "halo" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not set up/);
    expect(calls).toHaveLength(0);
  });

  it("speak 400 for empty input", async () => {
    expect((await call({ model: "mms-tts-ind", input: "   " })).status).toBe(400);
    expect((await call({ model: "mms-tts-ind" })).status).toBe(400);
    expect((await call({ model: "", input: "halo" })).status).toBe(400);
    expect((await call(null, "{nope")).status).toBe(400);
    expect((await call({ model: "mms-tts-ind", input: "halo", speed: 3 })).status).toBe(400);
    expect((await call({ model: "mms-tts-ind", input: "halo", speed: 0.4 })).status).toBe(400);
    expect((await call({ model: "mms-tts-ind", input: "halo", seed: -1 })).status).toBe(400);
    expect((await call({ model: "mms-tts-ind", input: "halo", seed: 1.5 })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("speak 413 above 1000 characters", async () => {
    expect((await call({ model: "mms-tts-ind", input: "a".repeat(1000) })).status).toBe(200);
    const res = await call({ model: "mms-tts-ind", input: "a".repeat(1001) });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/1001 characters/);
  });

  it("speak 400 for a model that is not served", async () => {
    const res = await call({ model: "nope", input: "halo" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not served.*mms-tts-ind/);
    expect(calls.every((c) => !c.url.endsWith("/audio/speech"))).toBe(true);
  });

  it("speak 503 when the engine does not answer its model list", async () => {
    engineAnswer = () => new Response("x", { status: 500 });
    expect((await call({ model: "mms-tts-ind", input: "halo" })).status).toBe(503);
  });

  it("speak streams audio/wav with the timing headers", async () => {
    const res = await call({ model: "mms-tts-ind", input: " Selamat pagi. ", speed: 1.25, seed: 7 });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/wav");
    expect(res.headers.get("X-Audio-Seconds")).toBe("0.1");
    expect(res.headers.get("X-Dropped-Chars")).toBe("2");
    expect(Number(res.headers.get("X-Synth-Ms"))).toBeGreaterThanOrEqual(0);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes).toEqual(WAV);
    const post = calls.find((c) => c.url.endsWith("/audio/speech"))!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ model: "mms-tts-ind", input: "Selamat pagi.", response_format: "wav", speed: 1.25, seed: 7 });
  });

  it("engine error is 502 with its message", async () => {
    engineAnswer = (url) => (url.endsWith("/models") ? Response.json({ data: [{ id: "mms-tts-ind" }] }) : Response.json({ error: { message: "The model could not speak this text" } }, { status: 500 }));
    const res = await call({ model: "mms-tts-ind", input: "halo" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("The model could not speak this text");
  });
});
