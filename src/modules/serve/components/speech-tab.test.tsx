import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const params = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(params.value),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/deploy",
}));

import { SpeechTab } from "@/modules/serve/components/speech-tab";

const GIB = 1024 ** 3;
const capacity = {
  ts: "x",
  memory: { totalBytes: 120 * GIB, availableBytes: 40 * GIB, usedBytes: 80 * GIB, reservedBufferBytes: 8 * GIB, allocatableBytes: 32 * GIB, enginesMemoryBytes: 0, otherHostMemoryBytes: 0 },
  cpu: { totalCores: 20, load1m: 0, load5m: 0, load15m: 0, allocatedEngineCores: 0, peregrineMaxCores: 8 },
  disk: { totalBytes: 900 * GIB, freeBytes: 500 * GIB, minFreeBytes: 20 * GIB, ok: true },
  guardrails: { minFreeMemoryGiB: 8, maxPeregrineCpus: 8, minFreeDiskGiB: 20 },
  engines: [],
};

const idle = { phase: "idle", message: null, error: null, model: null, servedName: null, gpuUtil: null, startedAt: null, finishedAt: null, container: { exists: false, running: false } };
const ready = { ...idle, phase: "ready", message: 'Serving openai/whisper-small as "whisper"', model: "openai/whisper-small", servedName: "whisper", gpuUtil: 0.05, container: { exists: true, running: true } };

let status: Record<string, unknown>;
let calls: Array<{ url: string; method: string; body?: unknown }>;

beforeEach(() => {
  params.value = "";
  status = idle;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith("/api/serve/speech/asr/stop")) return Response.json({ ...status, phase: "stopped" });
      if (url.startsWith("/api/serve/speech/asr")) {
        if (init?.method === "POST") return Response.json({ ...idle, phase: "starting", model: "openai/whisper-small", servedName: "whisper" }, { status: 202 });
        return Response.json({ configured: true, status });
      }
      if (url.startsWith("/api/finetune/jobs")) {
        return Response.json({ jobs: [{ id: "42", name: "whisper-id", status: "COMPLETE", progress: 100, kind: "asr", model: "openai/whisper-small" }, { id: "7", name: "chat", status: "COMPLETE", progress: 100 }] });
      }
      return Response.json({}, { status: 404 });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("SpeechTab", () => {
  it("shows Not deployed with a Deploy button", async () => {
    render(<SpeechTab capacity={capacity} />);
    expect(await screen.findByText("Not deployed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deploy model" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.queryByText(/text to speech/i)).toBeNull();
  });

  it("shows the served model when ready, with Switch and Stop", async () => {
    status = ready;
    render(<SpeechTab capacity={capacity} />);
    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(screen.getByText("openai/whisper-small")).toBeTruthy();
    expect(screen.getByText("whisper")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Switch model" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/serve/speech/asr/stop" && c.method === "POST")).toBe(true));
  });

  it("deploys a Hugging Face Whisper with the chosen name and GPU share", async () => {
    render(<SpeechTab capacity={capacity} />);
    await userEvent.click(await screen.findByRole("button", { name: "Deploy model" }));
    expect(await screen.findByText("Fits on this host")).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: "Deploy model" }).at(-1)!);
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ source: "hf", model: "openai/whisper-small", servedName: "whisper", gpuUtil: 0.05 }));
  });

  it("opens on a fine-tune from ?job= and lists only finished ASR jobs", async () => {
    params.value = "job=42";
    render(<SpeechTab capacity={capacity} />);
    const select = (await screen.findByLabelText("Fine-tuned model")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("42"));
    expect(select.options).toHaveLength(1);
    await userEvent.click(screen.getAllByRole("button", { name: "Deploy model" }).at(-1)!);
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ source: "finetune", fineTuneJobId: "42" }));
  });

  it("blocks Deploy when the host cannot fit it", async () => {
    render(<SpeechTab capacity={{ ...capacity, memory: { ...capacity.memory, availableBytes: 10 * GIB } }} />);
    await userEvent.click(await screen.findByRole("button", { name: "Deploy model" }));
    expect(await screen.findByText("Does not fit on this host")).toBeTruthy();
    expect((screen.getAllByRole("button", { name: "Deploy model" }).at(-1) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says so when the deployer is not connected", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ configured: false, status: null })));
    render(<SpeechTab capacity={null} />);
    expect(await screen.findByText(/needs the RantAI deployer/)).toBeTruthy();
  });
});
