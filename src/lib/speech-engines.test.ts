// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { engineErrorMessage, listSpeechModels, SpeechEngineError, speechEngine, transcribe } from "@/lib/speech-engines";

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
    // there is no managed text-to-speech container to default to
    expect(speechEngine("tts").configured).toBe(false);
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
