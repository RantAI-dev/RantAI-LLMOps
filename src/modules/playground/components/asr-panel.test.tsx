import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const audio = vi.hoisted(() => ({
  normalizeClip: vi.fn(async (bytes: Uint8Array) => ({ wav: bytes, durationSec: 2.5 })),
  micSupported: vi.fn(() => false),
  recordMic: vi.fn(),
}));
vi.mock("@/lib/audio-browser", async (orig) => ({ ...(await orig<typeof import("@/lib/audio-browser")>()), ...audio }));

import { AsrPanel } from "@/modules/playground/components/asr-panel";

type Engines = { asr: { configured: boolean; available: boolean; models: { id: string }[]; error?: string }; tts: { configured: boolean; available: boolean; models: [] } };
let engines: Engines;
let calls: Array<{ url: string; method: string; body?: BodyInit | null }>;
let transcribeAnswer: () => Response;

beforeEach(() => {
  calls = [];
  engines = { asr: { configured: true, available: true, models: [{ id: "whisper" }, { id: "whisper-ft" }] }, tts: { configured: false, available: false, models: [] } };
  transcribeAnswer = () => Response.json({ text: "halo dunia", audioSeconds: 2.5, latencyMs: 400, rtf: 0.14 });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:clip"), revokeObjectURL: vi.fn() }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (url === "/api/speech/engines") return Response.json(engines);
      if (url === "/api/speech/transcribe") return transcribeAnswer();
      return Response.json({}, { status: 404 });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const wavFile = () => new File([new Uint8Array([82, 73, 70, 70])], "ucapan.wav", { type: "audio/wav" });

describe("AsrPanel", () => {
  it("shows the not-configured message with a link to Deploy", async () => {
    engines.asr = { configured: false, available: false, models: [] };
    render(<AsrPanel />);
    expect(await screen.findByText("Speech recognition is not set up")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Deploy → Speech/ }).getAttribute("href")).toBe("/deploy?tab=speech");
  });

  it("says so when the engine is configured but not answering, and offers to check again", async () => {
    engines.asr = { configured: true, available: false, models: [], error: "The speech engine is not reachable (is it deployed and running?)." };
    render(<AsrPanel />);
    expect(await screen.findByText("The speech engine is not answering")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("uploading a file calls transcribe and shows the transcript with its timing", async () => {
    render(<AsrPanel />);
    const input = (await screen.findByLabelText("Audio file")) as HTMLInputElement;
    expect((screen.getByRole("button", { name: "Transcribe" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.upload(input, wavFile());
    expect(await screen.findByLabelText("Audio to transcribe")).toBeTruthy();
    expect(audio.normalizeClip).toHaveBeenCalledWith(expect.any(Uint8Array), 16000);
    await userEvent.click(screen.getByRole("button", { name: "Transcribe" }));
    const box = (await screen.findByLabelText("Transcript")) as HTMLTextAreaElement;
    expect(box.value).toBe("halo dunia");
    expect(box.readOnly).toBe(true);
    expect(screen.getByText((_, el) => el?.tagName === "P" && /2\.5 s audio · 0\.4 s · RTF 0\.14/.test(el.textContent ?? ""))).toBeTruthy();
    const sent = calls.find((c) => c.url === "/api/speech/transcribe")!.body as FormData;
    expect(sent.get("model")).toBe("whisper");
    expect(sent.get("language")).toBe("id");
    expect((sent.get("file") as File).type).toBe("audio/wav");
  });

  it("sends the chosen model and language", async () => {
    render(<AsrPanel />);
    await userEvent.selectOptions(await screen.findByLabelText("Speech model"), "whisper-ft");
    await userEvent.selectOptions(screen.getByLabelText("Spoken language"), "auto");
    await userEvent.upload(screen.getByLabelText("Audio file"), wavFile());
    await userEvent.click(await screen.findByRole("button", { name: "Transcribe" }));
    await screen.findByLabelText("Transcript");
    const sent = calls.find((c) => c.url === "/api/speech/transcribe")!.body as FormData;
    expect(sent.get("model")).toBe("whisper-ft");
    expect(sent.get("language")).toBe("auto");
  });

  it("shows the server's message when transcription fails", async () => {
    transcribeAnswer = () => Response.json({ error: "decoder blew up" }, { status: 502 });
    render(<AsrPanel />);
    await userEvent.upload(await screen.findByLabelText("Audio file"), wavFile());
    await userEvent.click(await screen.findByRole("button", { name: "Transcribe" }));
    expect((await screen.findByRole("alert")).textContent).toBe("decoder blew up");
  });

  it("says what is wrong when the audio cannot be read", async () => {
    audio.normalizeClip.mockRejectedValueOnce(new Error("Unable to decode audio data"));
    render(<AsrPanel />);
    await userEvent.upload(await screen.findByLabelText("Audio file"), wavFile());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Unable to decode/));
    expect(calls.some((c) => c.url === "/api/speech/transcribe")).toBe(false);
  });

  it("hides Record where the browser cannot record", async () => {
    render(<AsrPanel />);
    await screen.findByLabelText("Audio file");
    expect(screen.queryByRole("button", { name: /Record/ })).toBeNull();
    expect(screen.getByText(/cannot record/)).toBeTruthy();
  });

  it("starts a recording, stops it and sends what was recorded", async () => {
    audio.micSupported.mockReturnValue(true);
    audio.recordMic.mockResolvedValue({ stop: async () => new Uint8Array([1, 2, 3]), cancel: vi.fn() });
    render(<AsrPanel />);
    await userEvent.click(await screen.findByRole("button", { name: /Record/ }));
    await userEvent.click(await screen.findByRole("button", { name: /Stop/ }));
    expect(await screen.findByLabelText("Audio to transcribe")).toBeTruthy();
    expect(screen.getByText(/Recording · 2\.5 s/)).toBeTruthy();
  });
});
