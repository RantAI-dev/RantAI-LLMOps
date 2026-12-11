import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TtsPanel } from "@/modules/playground/components/tts-panel";

type Info = { configured: boolean; available: boolean; models: { id: string }[]; error?: string };
let engines: { asr: Info; tts: Info };
let calls: Array<{ url: string; method: string; body?: BodyInit | null }>;
let speakAnswer: () => Response;
let transcribeAnswer: () => Response;
const WAV = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);

beforeEach(() => {
  calls = [];
  engines = {
    asr: { configured: true, available: true, models: [{ id: "whisper-small-id" }] },
    tts: { configured: true, available: true, models: [{ id: "mms-tts-ind" }, { id: "mms-tts-ind-ft" }] },
  };
  speakAnswer = () => new Response(WAV as BodyInit, { headers: { "Content-Type": "audio/wav", "X-Audio-Seconds": "4", "X-Synth-Ms": "800", "X-Dropped-Chars": "0" } });
  transcribeAnswer = () => Response.json({ text: "selamat pagi hari ini cuaca cerah dan saya akan pergi ke pasar", audioSeconds: 4, latencyMs: 500, rtf: 0.1 });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:speech"), revokeObjectURL: vi.fn() }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (url === "/api/speech/engines") return Response.json(engines);
      if (url === "/api/speech/speak") return speakAnswer();
      if (url === "/api/speech/transcribe") return transcribeAnswer();
      return Response.json({}, { status: 404 });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TtsPanel", () => {
  it("not configured links to Deploy", async () => {
    engines.tts = { configured: false, available: false, models: [] };
    render(<TtsPanel />);
    expect(await screen.findByText("Text to speech is not set up")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Deploy → Speech/ }).getAttribute("href")).toBe("/deploy?tab=speech");
  });

  it("says so when the engine is configured but not answering, and when no voice is served", async () => {
    engines.tts = { configured: true, available: false, models: [], error: "The speech engine is not reachable (is it deployed and running?)." };
    const { unmount } = render(<TtsPanel />);
    expect(await screen.findByText("The text-to-speech engine is not answering")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    unmount();
    engines.tts = { configured: true, available: true, models: [] };
    render(<TtsPanel />);
    expect(await screen.findByText("No voice is being served")).toBeTruthy();
  });

  it("speak plays the returned audio and shows RTF", async () => {
    render(<TtsPanel />);
    const box = (await screen.findByLabelText("Text to speak")) as HTMLTextAreaElement;
    expect(box.value).toMatch(/^Selamat pagi/);
    await userEvent.selectOptions(screen.getByLabelText("Voice model"), "mms-tts-ind-ft");
    await userEvent.type(screen.getByLabelText("Seed"), "7");
    await userEvent.click(screen.getByRole("button", { name: "Speak" }));
    const player = (await screen.findByLabelText("Spoken audio")) as HTMLAudioElement;
    expect(player.getAttribute("src")).toBe("blob:speech");
    expect(screen.getByText((_, el) => el?.tagName === "P" && /Took 0\.8 s for 4\.0 s of audio \(RTF 0\.20\)/.test(el.textContent ?? ""))).toBeTruthy();
    const sent = JSON.parse(String(calls.find((c) => c.url === "/api/speech/speak")!.body));
    expect(sent).toMatchObject({ model: "mms-tts-ind-ft", speed: 1, seed: 7 });
    expect(sent.input).toMatch(/^Selamat pagi/);
    expect(screen.getByRole("link", { name: /Download/ }).getAttribute("download")).toBe("speech.wav");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("warns when characters were skipped", async () => {
    speakAnswer = () => new Response(WAV as BodyInit, { headers: { "Content-Type": "audio/wav", "X-Audio-Seconds": "1", "X-Synth-Ms": "100", "X-Dropped-Chars": "3" } });
    render(<TtsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Speak" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/3 characters were skipped/);
  });

  it("will not send empty text or more than 1000 characters", async () => {
    render(<TtsPanel />);
    const box = (await screen.findByLabelText("Text to speak")) as HTMLTextAreaElement;
    const speak = screen.getByRole("button", { name: "Speak" }) as HTMLButtonElement;
    await userEvent.clear(box);
    expect(speak.disabled).toBe(true);
    await userEvent.click(box);
    await userEvent.paste("a".repeat(1001));
    expect(speak.disabled).toBe(true);
    expect(screen.getByText("1001 / 1000")).toBeTruthy();
    expect(calls.some((c) => c.url === "/api/speech/speak")).toBe(false);
  });

  it("shows the server's message when speaking fails", async () => {
    speakAnswer = () => Response.json({ error: "The model could not speak this text" }, { status: 502 });
    render(<TtsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Speak" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The model could not speak this text");
    expect(screen.queryByLabelText("Spoken audio")).toBeNull();
  });

  it("check with speech recognition shows CER", async () => {
    render(<TtsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Speak" }));
    await screen.findByLabelText("Spoken audio");
    await userEvent.click(screen.getByRole("button", { name: "Check with speech recognition" }));
    await waitFor(() => expect(screen.getByText(/Character error rate/)).toBeTruthy());
    expect(screen.getByText(/selamat pagi hari ini cuaca cerah/)).toBeTruthy();
    // identical after normalisation (case and punctuation), so 0.0%
    expect(screen.getByText("0.0%")).toBeTruthy();
    const sent = calls.find((c) => c.url === "/api/speech/transcribe")!.body as FormData;
    expect(sent.get("model")).toBe("whisper-small-id");
    expect(sent.get("language")).toBe("id");
    expect((sent.get("file") as File).type).toBe("audio/wav");
  });

  it("offers no check when speech recognition is not served", async () => {
    engines.asr = { configured: false, available: false, models: [] };
    render(<TtsPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Speak" }));
    await screen.findByLabelText("Spoken audio");
    expect(screen.queryByRole("button", { name: "Check with speech recognition" })).toBeNull();
  });
});
