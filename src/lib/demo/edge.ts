/**
 * DEMO fixtures for Deploy -> CPU / Edge: the benchmark history and two edge machines.
 * The four benchmark rows are real measurements (Peregrine on the CPU of an NVIDIA GB10, 9 Dec 2026); file sizes were not recorded, so they are left empty. The accuracy
 * link is left out on purpose: there is no real CPU-vs-GPU accuracy pair to show, and a made-up one would be a claim.
 * The machines are synthetic and use example.com names, never a private address.
 */
import type { CpuBenchRecord } from "@/lib/cpu-bench-store";
import type { EdgeMachine, EdgeMachinePublic } from "@/lib/edge-machine-store";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const MEASURED_AT = Date.UTC(2026, 11, 9, 5, 0, 0); // 9 Dec 2026, 12:00 UTC+7

type Row = {
  id: string;
  minutesLater: number;
  label: string;
  source: "hf" | "finetune";
  hfRepo?: string;
  fineTuneTag?: string;
  file: string;
  quant: string;
  fileBytes: null;
  prefill: number;
  decode: number;
  peakAnonBytes: number;
};

const ROWS: Row[] = [
  { id: "bench-demo-01", minutesLater: 0, label: "Qwen2.5-0.5B-Instruct", source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q4_k_m.gguf", quant: "Q4_K_M", fileBytes: null, prefill: 731.6, decode: 180.5, peakAnonBytes: 503 * MB },
  { id: "bench-demo-02", minutesLater: 6, label: "Qwen2.5-0.5B-Instruct", source: "hf", hfRepo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q8_0.gguf", quant: "Q8_0", fileBytes: null, prefill: 1147.8, decode: 158.6, peakAnonBytes: 617 * MB },
  { id: "bench-demo-03", minutesLater: 14, label: "Qwen3-1.7B", source: "hf", hfRepo: "Qwen/Qwen3-1.7B-GGUF", file: "Qwen3-1.7B-Q4_K_M.gguf", quant: "Q4_K_M", fileBytes: null, prefill: 291.1, decode: 60.1, peakAnonBytes: Math.round(1.29 * GB) },
  { id: "bench-demo-04", minutesLater: 22, label: "Fine-tune export (0.5B)", source: "finetune", fineTuneTag: "ft-demo", file: "ft-demo.q4_k_m.gguf", quant: "Q4_K_M", fileBytes: null, prefill: 732.7, decode: 171.1, peakAnonBytes: 479 * MB },
];

export function demoBenchmarks(): CpuBenchRecord[] {
  return ROWS.map((r) => {
    const createdAt = MEASURED_AT + r.minutesLater * 60_000;
    return {
      id: r.id,
      status: "done",
      updatedAt: createdAt,
      createdAt,
      // The host label is the only machine detail that was measured; nothing else is added to it.
      machine: { kind: "box" },
      model: {
        label: r.label,
        source: r.source,
        ...(r.hfRepo ? { hfRepo: r.hfRepo } : {}),
        file: r.file,
        quant: r.quant,
        ...(r.fineTuneTag ? { fineTuneTag: r.fineTuneTag } : {}),
        fileBytes: r.fileBytes,
      },
      result: {
        prefillTokS: r.prefill,
        decodeTokS: r.decode,
        ttftMsApprox: null,
        peakRamBytes: null,
        peakAnonBytes: r.peakAnonBytes,
        ramNeededBytes: null,
        simdTier: null,
        threads: null,
        promptTokens: 0,
        tokens: 0,
      },
    } satisfies CpuBenchRecord;
  }).sort((a, b) => b.createdAt - a.createdAt);
}

export function demoBenchmark(id: string): CpuBenchRecord | null {
  return demoBenchmarks().find((b) => b.id === id) ?? null;
}

function machines(): EdgeMachine[] {
  const SEEN = Date.now() - 90_000; // "last seen" always reads as a minute or two ago
  return [
  {
    id: "machine-demo-01",
    status: "ok",
    updatedAt: SEEN,
    createdAt: Date.UTC(2026, 11, 9, 6, 0, 0),
    name: "store-kiosk-01",
    url: "https://edge-01.example.com:8201",
    notes: "Counter kiosk, runs the Q4_K_M export.",
    hasToken: true,
    lastSeenAt: SEEN,
    lastProbe: { at: SEEN, ok: true, latencyMs: 38, models: ["qwen2.5-0.5b-q4_k_m"] },
  },
  {
    id: "machine-demo-02",
    status: "ok",
    updatedAt: SEEN,
    createdAt: Date.UTC(2026, 11, 9, 6, 30, 0),
    name: "field-laptop-02",
    url: "https://edge-02.example.com:8201",
    notes: "Field laptop, often offline.",
    hasToken: false,
    lastProbe: { at: SEEN, ok: false, latencyMs: null, models: [], error: "No answer within 3 s" },
  },
  ];
}

export function demoMachines(): EdgeMachinePublic[] {
  return machines().map((m) => {
    const { token: _t, status: _s, updatedAt: _u, error: _e, ...pub } = m;
    void _t;
    void _s;
    void _u;
    void _e;
    return pub;
  });
}

/** An example of the one-hour link the console hands out. It points nowhere real: downloads are off in the demo. */
export function demoSignedLink(origin: string, tag: string, quant: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + 3600;
  const url = `${origin}/api/edge/artifacts/download?tag=${encodeURIComponent(tag)}&quant=${encodeURIComponent(quant)}&exp=${exp}&sig=demo-link-not-valid`;
  return { url, expiresAt: exp * 1000, ttlSeconds: 3600, tag, quant };
}
