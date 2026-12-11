// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { engineErrorMessage, listSpeechModels, SpeechEngineError, speechEngine, synthesize, transcribe } from "@/lib/speech-engines";

const clearEnv = () => {
  for (const k of ["SPEECH_ASR_BASE_URL", "SPEECH_ASR_API_KEY", "SPEECH_TTS_BASE_URL", "DEPLOYER_URL", "DEPLOYER_TOKEN", "DUO_DEPLOYER_URL", "DUO_DEPLOYER_TOKEN"]) vi.stubEnv(k, "");
};

beforeEach(clearEnv);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("speechEngine", () => {
  it("is not configured with neither a base URL nor a deployer", () => {
    expect(speechEngine("asr")).toEqual({ configured: false, v1BaseUrl: "", headers: {} });
  });

  it("defaults to http://asr:8000/v1 when only the deployer is configured", () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "t".repeat(32));
    expect(speechEngine("asr")).toMatchObject({ configured: true, v1BaseUrl: "http://asr:8000/v1" });
  });

  it("tts defaults to http://tts:8300/v1 with the deployer", () => {
    expect(speechEngine("tts").configured).toBe(false);
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "t".repeat(32));
    expect(speechEngine("tts")).toMatchObject({ configured: true, v1BaseUrl: "http://tts:8300/v1" });
    vi.stubEnv("SPEECH_TTS_BASE_URL", "http://voice:9/v1/");
    vi.stubEnv("SPEECH_TTS_API_KEY", "k2");
    expect(speechEngine("tts")).toEqual({ configured: true, v1BaseUrl: "http://voice:9/v1", headers: { Authorization: "Bearer k2" } });
  });

  it("an explicit SPEECH_ASR_BASE_URL wins, loses its trailing slash and may carry a key", () => {
    vi.stubEnv("DEPLOYER_URL", "http://deployer:8097");
    vi.stubEnv("DEPLOYER_TOKEN", "t".repeat(32));
    vi.stubEnv("SPEECH_ASR_BASE_URL", "http://gpu-box:9000/v1/");
    vi.stubEnv("SPEECH_ASR_API_KEY", "k1");
    expect(speechEngine("asr")).toEqual({ configured: true, v1BaseUrl: "http://gpu-box:9000/v1", headers: { Authorization: "Bearer k1" } });
  });
});

describe("listSpeechModels", () => {
  beforeEach(() => vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1"));

  it("lists the served model ids", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ id: "whisper" }, { id: "whisper-ft" }, { nope: 1 }] })));
    expect(await listSpeechModels("asr")).toEqual({ available: true, models: [{ id: "whisper" }, { id: "whisper-ft" }] });
  });

  it("never throws: an unreachable engine is not available", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    expect(await listSpeechModels("asr")).toMatchObject({ available: false, models: [] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { status: 500 })));
    expect(await listSpeechModels("asr")).toMatchObject({ available: false });
  });
});

describe("transcribe", () => {
  beforeEach(() => vi.stubEnv("SPEECH_ASR_BASE_URL", "http://asr:8000/v1"));

  it("posts the file, model, language and json format, and returns the trimmed text", async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ text: " halo dunia " }));
    vi.stubGlobal("fetch", f);
    const out = await transcribe({ model: "whisper", wav: new Uint8Array([1, 2, 3]), language: "id", prompt: "nama" });
    expect(out.text).toBe("halo dunia");
    expect(out.latencyMs).toBeGreaterThanOrEqual(0);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("http://asr:8000/v1/audio/transcriptions");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper");
    expect(form.get("language")).toBe("id");
    expect(form.get("prompt")).toBe("nama");
    expect(form.get("response_format")).toBe("json");
    expect(form.get("temperature")).toBe("0");
    expect((form.get("file") as File).type).toBe("audio/wav");
  });

  it("omits language and prompt when not given", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => Response.json({ text: "x" }));
    vi.stubGlobal("fetch", f);
    await transcribe({ model: "whisper", wav: new Uint8Array([1]) });
    const form = f.mock.calls[0]![1].body as FormData;
    expect(form.has("language")).toBe(false);
    expect(form.has("prompt")).toBe(false);
  });

  it("passes the engine's error message through", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { message: "audio too long" } }, { status: 400 })));
    await expect(transcribe({ model: "whisper", wav: new Uint8Array([1]) })).rejects.toMatchObject({ message: "audio too long", status: 502 });
  });

  it("is a 502 when the engine is unreachable or answers without text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    await expect(transcribe({ model: "w", wav: new Uint8Array([1]) })).rejects.toBeInstanceOf(SpeechEngineError);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ nothing: true })));
    await expect(transcribe({ model: "w", wav: new Uint8Array([1]) })).rejects.toMatchObject({ status: 502 });
  });
});

describe("engineErrorMessage", () => {
  it("reads the three shapes and falls back to the text", () => {
    expect(engineErrorMessage('{"error":{"message":"a"}}', 400)).toBe("a");
    expect(engineErrorMessage('{"message":"b"}', 400)).toBe("b");
    expect(engineErrorMessage('{"detail":"c"}', 400)).toBe("c");
    expect(engineErrorMessage("plain", 500)).toBe("plain");
    expect(engineErrorMessage("", 503)).toMatch(/503/);
  });
});

describe("synthesize", () => {
  beforeEach(() => vi.stubEnv("SPEECH_TTS_BASE_URL", "http://tts:8300/v1"));
  const wav = () => new Uint8Array(44 + 100);

  it("posts JSON and returns the WAV with the timing headers", async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(wav(), { headers: { "Content-Type": "audio/wav", "X-Audio-Seconds": "1.5", "X-Dropped-Chars": "2" } }));
    vi.stubGlobal("fetch", f);
    const out = await synthesize({ model: "mms-tts-ind", input: "Halo.", speed: 1.2, seed: 7 });
    expect(out.wav.byteLength).toBe(144);
    expect(out).toMatchObject({ audioSeconds: 1.5, droppedChars: 2 });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("http://tts:8300/v1/audio/speech");
    expect(JSON.parse(String(init.body))).toEqual({ model: "mms-tts-ind", input: "Halo.", response_format: "wav", speed: 1.2, seed: 7 });
  });

  it("is a 503 when not configured and a 502 with the engine message on an error", async () => {
    vi.stubEnv("SPEECH_TTS_BASE_URL", "");
    await expect(synthesize({ model: "m", input: "x" })).rejects.toMatchObject({ status: 503 });
    vi.stubEnv("SPEECH_TTS_BASE_URL", "http://tts:8300/v1");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { message: "model_not_found" } }, { status: 404 })));
    await expect(synthesize({ model: "m", input: "x" })).rejects.toMatchObject({ status: 502, message: "model_not_found" });
  });
});
