"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BENCH_LIMITS, type BenchSource, type PeregrineBenchStatus } from "@/lib/cpu-bench";
import { estimatePeregrineMemoryBytes, formatGiB, type HostCapacity, type PeregrineRuntimeConfig } from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";
import { FineTuneExportPicker, HfGgufPicker, type ExportSelection, type HfSelection } from "@/modules/serve/components/model-pickers";

const SOURCES: Array<{ id: BenchSource; label: string }> = [
  { id: "hf", label: "Hugging Face GGUF" },
  { id: "finetune", label: "Fine-tune export" },
  { id: "served", label: "Currently served" },
];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  capacity: HostCapacity | null;
  current: PeregrineRuntimeConfig | null;
  onStarted: (status: PeregrineBenchStatus) => void;
};

const inputCls = "h-8 w-full rounded-md border border-border bg-background px-2 tabular-nums text-[12px] text-ink outline-none focus:border-ring";

export function BenchRunDialog({ open, onOpenChange, capacity, current, onStarted }: Props) {
  const maxCpus = capacity?.guardrails.maxPeregrineCpus ?? 8;
  const [source, setSource] = useState<BenchSource>("hf");
  const [hf, setHf] = useState<HfSelection | null>(null);
  const [ft, setFt] = useState<ExportSelection | null>(null);
  const [threadsInput, setThreads] = useState<number | null>(null);
  // Until the person types, the cores Peregrine uses now (the status may arrive after this mounts).
  const threads = threadsInput ?? Math.min(current?.threads ?? 4, maxCpus);
  const [promptTokens, setPromptTokens] = useState<number>(BENCH_LIMITS.promptTokens.default);
  const [tokens, setTokens] = useState<number>(BENCH_LIMITS.tokens.default);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const servedFile = current?.file ?? null;
  const fileBytes = source === "hf" ? (hf?.sizeBytes ?? null) : null;
  const estimate = fileBytes ? estimatePeregrineMemoryBytes(fileBytes, promptTokens + tokens, 1) : null;
  const allocatable = capacity ? Math.max(0, capacity.memory.availableBytes - capacity.memory.reservedBufferBytes) : null;
  const pgServing = Boolean(capacity?.engines.find((e) => e.id === "peregrine")?.running);

  const valid =
    Number.isInteger(threads) && threads >= 1 && threads <= maxCpus &&
    Number.isInteger(promptTokens) && promptTokens >= BENCH_LIMITS.promptTokens.min && promptTokens <= BENCH_LIMITS.promptTokens.max &&
    Number.isInteger(tokens) && tokens >= BENCH_LIMITS.tokens.min && tokens <= BENCH_LIMITS.tokens.max;
  const ready = valid && (source === "hf" ? hf !== null : source === "finetune" ? ft !== null : servedFile !== null);
  const fits = estimate === null || allocatable === null || estimate <= allocatable;

  async function run() {
    setSubmitting(true);
    setError(null);
    const common = { threads, promptTokens, tokens };
    const body =
      source === "hf"
        ? { source, hfRepo: hf!.repo, hfFile: hf!.file, fileSizeBytes: hf!.sizeBytes, ...common }
        : source === "finetune"
          ? { source, fineTuneJobId: ft!.jobId, quant: ft!.quant, ...common }
          : { source, ...common };
    try {
      const res = await fetch("/api/serve/peregrine/bench", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => null)) as (PeregrineBenchStatus & { error?: string }) | null;
      if (!res.ok) {
        setError(data?.error ?? `The benchmark was refused (${res.status})`);
        return;
      }
      if (data) onStarted(data);
      onOpenChange(false);
    } catch {
      setError("Network error while contacting the deployer.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Run a CPU benchmark</DialogTitle>
          <DialogDescription>
            Measures how fast Peregrine reads a prompt and writes tokens with this model on this server&apos;s CPU, and the memory it needs.
            It runs in a separate, sealed container; the model Peregrine serves is not touched.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(100dvh-16rem)] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          <div>
            <p className="mb-1 font-medium text-ink">1. Model</p>
            <div role="tablist" aria-label="Model source" className="mb-2 flex gap-1 rounded-lg border border-border bg-surface-2 p-1">
              {SOURCES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={source === s.id}
                  onClick={() => setSource(s.id)}
                  className={cn("flex-1 rounded-md px-2 py-1 text-[12px] font-medium transition", source === s.id ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink")}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {source === "hf" ? <HfGgufPicker onChange={setHf} /> : null}
            {source === "finetune" ? <FineTuneExportPicker onChange={setFt} /> : null}
            {source === "served" ? (
              servedFile ? (
                <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink">
                  Peregrine is serving <span className="font-mono">{current?.alias ?? servedFile}</span> (<span className="font-mono">{servedFile}</span>). That file is measured.
                </p>
              ) : (
                <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">Peregrine is not serving a model right now. Pick another source.</p>
              )
            ) : null}
          </div>

          <div>
            <p className="mb-1 font-medium text-ink">2. Test size</p>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="bench-threads" className="mb-1 block text-[11px] font-medium text-ink-soft" title="More cores are faster but leave fewer for the rest of the box">
                  CPU cores (≤ {maxCpus})
                </label>
                <input id="bench-threads" type="number" min={1} max={maxCpus} value={threads} onChange={(e) => setThreads(Number(e.target.value))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="bench-prompt" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Length of the prompt read before the first word">
                  Prompt tokens
                </label>
                <input id="bench-prompt" type="number" min={BENCH_LIMITS.promptTokens.min} max={BENCH_LIMITS.promptTokens.max} value={promptTokens} onChange={(e) => setPromptTokens(Number(e.target.value))} className={inputCls} />
              </div>
              <div>
                <label htmlFor="bench-tokens" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Number of words (tokens) the model writes">
                  Tokens to write
                </label>
                <input id="bench-tokens" type="number" min={BENCH_LIMITS.tokens.min} max={BENCH_LIMITS.tokens.max} value={tokens} onChange={(e) => setTokens(Number(e.target.value))} className={inputCls} />
              </div>
            </div>
          </div>

          {capacity && ready ? (
            <div className={cn("rounded-lg border p-3", fits ? "border-success/40 bg-success-soft/50 text-ink" : "border-destructive/40 bg-destructive/10 text-destructive")}>
              <div className="flex items-center gap-1.5 font-semibold">
                {fits ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
                <span>{fits ? "Fits on this host" : "Does not fit on this host"}</span>
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
                <li>
                  Memory needed: <strong>{estimate ? `~${formatGiB(estimate)}` : "checked when you run it"}</strong> · above the {capacity.guardrails.minFreeMemoryGiB} GiB buffer:{" "}
                  <strong>{formatGiB(allocatable ?? 0)}</strong>
                  {estimate && allocatable !== null && fits ? <> · left after: <strong>{formatGiB(allocatable - estimate)}</strong></> : null}
                </li>
              </ul>
            </div>
          ) : null}

          {pgServing ? (
            <p className="rounded-md bg-warning-soft px-2.5 py-1.5 text-[11px] leading-4 text-warning">
              Peregrine is serving right now and shares the CPU: results are lower while it handles traffic. For the cleanest numbers, run this when nobody is chatting.
            </p>
          ) : null}

          {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">{error}</div> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={!ready || !fits || submitting} onClick={() => void run()}>
            {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            Run benchmark
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
