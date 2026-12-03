"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Search, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  estimateGpuEngineMemoryBytes,
  formatGiB,
  type GpuEngineDeployStatus,
  type GpuEngineId,
  type HostCapacity,
} from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";

type BaseModelHit = {
  id: string;
  downloads: number;
  gated: boolean;
  params?: number | null;
};

const QUICK_MODELS: Array<{ id: string; paramsB: number }> = [
  { id: "Qwen/Qwen2.5-0.5B-Instruct", paramsB: 0.5 },
  { id: "Qwen/Qwen2.5-1.5B-Instruct", paramsB: 1.5 },
  { id: "Qwen/Qwen3-1.7B", paramsB: 1.7 },
  { id: "Qwen/Qwen2.5-3B-Instruct", paramsB: 3.0 },
];

const CTX_OPTIONS = [2048, 4096, 8192, 16384];
const QUANT_OPTIONS = [
  { value: "", label: "Auto (BF16/FP16)" },
  { value: "fp8", label: "FP8" },
  { value: "awq", label: "AWQ" },
  { value: "gptq", label: "GPTQ" },
  { value: "bitsandbytes", label: "4-bit BnB" },
];

type Props = {
  engine: GpuEngineId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  capacity: HostCapacity | null;
  currentStatus: GpuEngineDeployStatus | null;
  onDeployStarted: (status: GpuEngineDeployStatus) => void;
};

export function GpuModelDialog({
  engine,
  open,
  onOpenChange,
  capacity,
  currentStatus,
  onDeployStarted,
}: Props) {
  const label = engine === "vllm" ? "vLLM" : "SGLang";
  const otherGpuId: GpuEngineId = engine === "vllm" ? "sglang" : "vllm";
  const otherGpuRunning = Boolean(capacity?.engines.find((e) => e.id === otherGpuId)?.running);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<BaseModelHit[]>([]);

  const [baseModel, setBaseModel] = useState(currentStatus?.current.baseModel ?? "");
  const [estimatedParamsB, setEstimatedParamsB] = useState<number | null>(null);
  const [servedName, setServedName] = useState(currentStatus?.current.servedName ?? "base");
  const [gpuUtil, setGpuUtil] = useState(
    currentStatus?.current.gpuUtil ?? (engine === "vllm" ? 0.14 : 0.45)
  );
  const [maxModelLen, setMaxModelLen] = useState(currentStatus?.current.maxModelLen ?? 4096);
  const [quant, setQuant] = useState(currentStatus?.current.quant ?? "");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    if (submitting) return;
    if (!next) setSubmitError(null);
    onOpenChange(next);
  }

  async function runSearch() {
    const q = query.trim();
    if (!q) return;
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(q)) {
      setBaseModel(q);
      setEstimatedParamsB(null);
      setSubmitError(null);
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/hub/base-models?search=${encodeURIComponent(q)}&sort=downloads`, {
        cache: "no-store",
      });
      const data = (await res.json()) as { models?: BaseModelHit[] };
      setHits(Array.isArray(data.models) ? data.models.slice(0, 8) : []);
    } catch {
      setHits([]);
    } finally {
      setSearching(false);
    }
  }

  const currentEngine = capacity?.engines.find((e) => e.id === engine);
  const freedRam = currentEngine?.running ? currentEngine.memoryBytes : 0;
  const effectiveAvailable = capacity ? capacity.memory.availableBytes + freedRam : 0;
  const effectiveAllocatable = capacity
    ? Math.max(0, effectiveAvailable - capacity.memory.reservedBufferBytes)
    : null;

  const estimatedRamBytes = capacity
    ? estimateGpuEngineMemoryBytes({
        engine,
        gpuUtil,
        totalHostBytes: capacity.memory.totalBytes,
        effectiveAvailableBytes: effectiveAvailable,
        quant,
        estimatedParamsBillions: estimatedParamsB,
      })
    : 0;

  const memoryFits = effectiveAllocatable === null || estimatedRamBytes <= effectiveAllocatable;
  const diskFits = !capacity || capacity.disk.ok;
  const utilValid = Number.isFinite(gpuUtil) && gpuUtil >= 0.05 && gpuUtil <= 0.85;
  const repoValid = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(baseModel.trim());
  const canDeploy = Boolean(repoValid && servedName.trim() && utilValid && memoryFits && diskFits && !submitting);

  async function handleDeploy() {
    if (!canDeploy) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/serve/gpu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          baseModel: baseModel.trim(),
          servedName: servedName.trim(),
          gpuUtil,
          maxModelLen,
          quant,
          estimatedParamsBillions: estimatedParamsB,
        }),
      });
      const data = (await res.json().catch(() => null)) as (GpuEngineDeployStatus & { error?: string }) | null;
      if (!res.ok) {
        setSubmitError(data?.error ?? `Deploy rejected (${res.status})`);
        return;
      }
      if (data) onDeployStarted(data);
      onOpenChange(false);
    } catch {
      setSubmitError("Network error while contacting deployer.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {currentEngine?.exists ? `Switch ${label} model` : `Deploy ${label} model`}
          </DialogTitle>
          <DialogDescription>
            Pick a Hugging Face Safetensors model. <span className="font-mono text-ink">rantai-deployer</span> checks
            unified-memory guardrails, launches <span className="font-mono text-ink">{currentEngine?.containerName ?? `rantai-${engine}-managed`}</span>{" "}
            with GPU access, and rolls back automatically if startup fails.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          {otherGpuRunning ? (
            <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft p-2.5 text-[11px] text-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {otherGpuId === "vllm" ? "vLLM" : "SGLang"} is currently running on the same GPU/unified memory. Stop it
                first if you need more memory headroom.
              </span>
            </div>
          ) : null}

          {/* 1. Search / pick HF model */}
          <div>
            <label className="mb-1 block font-medium text-ink">1. Hugging Face model (Safetensors)</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void runSearch();
                  }
                }}
                placeholder="Search (e.g. qwen2.5) or paste owner/model…"
                className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-[12px] text-ink outline-none focus:border-ring"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={searching || !query.trim()}
                onClick={() => void runSearch()}
              >
                {searching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Search className="size-3.5" aria-hidden />}
                Search
              </Button>
            </div>

            <div className="mt-1.5 flex flex-wrap gap-1">
              {QUICK_MODELS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setBaseModel(m.id);
                    setEstimatedParamsB(m.paramsB);
                    setSubmitError(null);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors",
                    baseModel === m.id
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-surface-2 text-ink-soft hover:text-ink"
                  )}
                >
                  <Sparkles className="size-2.5" aria-hidden />
                  {m.id}
                </button>
              ))}
            </div>

            {hits.length > 0 ? (
              <div className="mt-2 max-h-32 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background">
                {hits.map((hit) => {
                  const pB = hit.params ? Math.round((hit.params / 1e9) * 10) / 10 : null;
                  return (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => {
                        setBaseModel(hit.id);
                        setEstimatedParamsB(pB);
                        setSubmitError(null);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between px-2.5 py-1.5 text-left font-mono text-[11px] hover:bg-surface-2",
                        baseModel === hit.id && "bg-primary/10 text-primary"
                      )}
                    >
                      <span className="truncate">{hit.id}</span>
                      <span className="ml-2 shrink-0 text-ink-faint">
                        {pB ? `${pB}B · ` : ""}
                        {hit.downloads.toLocaleString()} dl
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="mt-2">
              <label className="mb-1 block text-[11px] font-medium text-ink-soft">Selected repo id</label>
              <input
                type="text"
                value={baseModel}
                onChange={(e) => {
                  setBaseModel(e.target.value);
                  setEstimatedParamsB(null);
                }}
                placeholder="owner/model-name"
                className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-ink outline-none focus:border-ring"
              />
            </div>
          </div>

          {/* 2. Runtime parameters */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-soft">Served name</label>
              <input
                type="text"
                value={servedName}
                onChange={(e) => setServedName(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px] text-ink outline-none focus:border-ring"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-ink-soft">
                {engine === "vllm" ? "GPU util (0.05–0.85)" : "Free mem frac (0.05–0.85)"}
              </label>
              <input
                type="number"
                step={0.02}
                min={0.05}
                max={0.85}
                value={gpuUtil}
                onChange={(e) => setGpuUtil(Number(e.target.value))}
                className="h-8 w-full rounded-md border border-border bg-background px-2 tabular-nums text-[12px] text-ink outline-none focus:border-ring"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="mb-1 block text-[11px] font-medium text-ink-soft">Quantization</label>
              <select
                value={quant}
                onChange={(e) => setQuant(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink outline-none focus:border-ring"
              >
                {QUANT_OPTIONS.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <label className="mb-1 block text-[11px] font-medium text-ink-soft">Max context length</label>
              <div className="flex flex-wrap gap-1.5">
                {CTX_OPTIONS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setMaxModelLen(v)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 tabular-nums text-[11px]",
                      maxModelLen === v
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-surface-2 text-ink-soft hover:text-ink"
                    )}
                  >
                    {v.toLocaleString()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Live preflight guardrail box */}
          {capacity ? (
            <div
              className={cn(
                "rounded-lg border p-3",
                memoryFits && diskFits && utilValid
                  ? "border-success/40 bg-success-soft/50 text-ink"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              )}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {memoryFits && diskFits && utilValid ? (
                  <>
                    <CheckCircle2 className="size-4 text-success" aria-hidden />
                    <span>Preflight guardrail check passed</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="size-4" aria-hidden />
                    <span>Blocked by host guardrail</span>
                  </>
                )}
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
                <li>
                  Unified memory needed: <strong>~{formatGiB(estimatedRamBytes)}</strong> · allocatable after swap:{" "}
                  <strong>{formatGiB(effectiveAllocatable ?? 0)}</strong> (buffer{" "}
                  {capacity.guardrails.minFreeMemoryGiB} GiB)
                </li>
                <li>
                  Disk free now: <strong>{formatGiB(capacity.disk.freeBytes)}</strong> (min{" "}
                  {capacity.guardrails.minFreeDiskGiB} GiB)
                </li>
              </ul>
            </div>
          ) : null}

          {submitError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
              {submitError}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="default" size="sm" disabled={!canDeploy} onClick={() => void handleDeploy()}>
            {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {currentEngine?.exists ? `Switch ${label}` : `Deploy ${label}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
