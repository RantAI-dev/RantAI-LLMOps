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
  defaultPeregrineAlias,
  estimatePeregrineMemoryBytes,
  formatGiB,
  type HostCapacity,
  type PeregrineDeployStatus,
} from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";

type HubSearchHit = { id: string; downloads: number; gated: boolean };
type HubQuantItem = { file: string; quant: string; sizeBytes?: number | null };

const QUICK_REPOS = [
  "unsloth/Qwen3-1.7B-GGUF",
  "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
  "unsloth/Qwen3-4B-GGUF",
];

const CTX_OPTIONS = [2048, 4096, 8192, 16384];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  capacity: HostCapacity | null;
  currentStatus: PeregrineDeployStatus | null;
  onDeployStarted: (status: PeregrineDeployStatus) => void;
};

export function PeregrineModelDialog({ open, onOpenChange, capacity, currentStatus, onDeployStarted }: Props) {
  const maxCpus = capacity?.guardrails.maxPeregrineCpus ?? 8;
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<HubSearchHit[]>([]);
  const [selectedRepo, setSelectedRepo] = useState("");

  const [loadingQuants, setLoadingQuants] = useState(false);
  const [quants, setQuants] = useState<HubQuantItem[]>([]);
  const [quantError, setQuantError] = useState<string | null>(null);
  const [selectedQuant, setSelectedQuant] = useState<HubQuantItem | null>(null);

  const [alias, setAlias] = useState("");
  const [threads, setThreads] = useState(Math.min(currentStatus?.current.threads ?? 6, maxCpus));
  const [ctx, setCtx] = useState(currentStatus?.current.ctx ?? 8192);
  const [slots, setSlots] = useState(currentStatus?.current.slots ?? 4);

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
      await pickRepo(q);
      return;
    }
    setSearching(true);
    setQuantError(null);
    try {
      const res = await fetch(`/api/hub/models?search=${encodeURIComponent(q)}&sort=downloads`, { cache: "no-store" });
      const data = (await res.json()) as { models?: HubSearchHit[] };
      setSearchHits(Array.isArray(data.models) ? data.models.slice(0, 8) : []);
    } catch {
      setSearchHits([]);
    } finally {
      setSearching(false);
    }
  }

  async function pickRepo(repo: string) {
    setSelectedRepo(repo);
    setQuants([]);
    setSelectedQuant(null);
    setQuantError(null);
    setSubmitError(null);
    setLoadingQuants(true);
    try {
      const res = await fetch(`/api/hub/model?repo=${encodeURIComponent(repo)}`, { cache: "no-store" });
      const data = (await res.json()) as { quants?: HubQuantItem[]; error?: string };
      if (!res.ok || !Array.isArray(data.quants)) {
        setQuantError(data.error ?? "Could not list GGUF files in this repo.");
        return;
      }
      if (data.quants.length === 0) {
        setQuantError("No .gguf files found in this Hugging Face repo.");
        return;
      }
      setQuants(data.quants);
      const preferred =
        data.quants.find((q) => q.quant === "Q4_K_M") ??
        data.quants.find((q) => q.quant === "Q4_K_S") ??
        data.quants[0];
      setSelectedQuant(preferred);
      setAlias(defaultPeregrineAlias(preferred.file));
    } catch {
      setQuantError("Failed to contact Hugging Face Hub.");
    } finally {
      setLoadingQuants(false);
    }
  }

  // Live preflight check (mirrors deployer's hard guardrails)
  const fileSizeBytes = selectedQuant?.sizeBytes ?? 0;
  const estimatedRamBytes = selectedQuant ? estimatePeregrineMemoryBytes(fileSizeBytes || 2 * 1024 ** 3, ctx, slots) : 0;
  const currentPg = capacity?.engines.find((e) => e.id === "peregrine");
  const freedRam = currentPg?.running ? currentPg.memoryBytes : 0;
  const effectiveAllocatable = capacity
    ? Math.max(0, capacity.memory.availableBytes + freedRam - capacity.memory.reservedBufferBytes)
    : null;
  const memoryFits = effectiveAllocatable === null || estimatedRamBytes <= effectiveAllocatable;
  const diskFits =
    !capacity ||
    capacity.disk.freeBytes === 0 ||
    capacity.disk.freeBytes - fileSizeBytes >= capacity.disk.minFreeBytes;
  const cpuFits = threads >= 1 && threads <= maxCpus;
  const canDeploy = Boolean(selectedRepo && selectedQuant && alias.trim() && memoryFits && diskFits && cpuFits && !submitting);

  async function handleDeploy() {
    if (!selectedRepo || !selectedQuant) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/serve/peregrine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hfRepo: selectedRepo,
          hfFile: selectedQuant.file,
          alias: alias.trim(),
          threads,
          ctx,
          slots,
          fileSizeBytes: selectedQuant.sizeBytes ?? null,
        }),
      });
      const data = (await res.json().catch(() => null)) as (PeregrineDeployStatus & { error?: string }) | null;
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
          <DialogTitle>Switch Peregrine model</DialogTitle>
          <DialogDescription>
            Peregrine runs one model at a time on the CPU, from a GGUF file on Hugging Face. The file is downloaded
            once, the host is checked for room first, and if the new model does not start Peregrine goes back to
            the one it ran before.
            {currentStatus?.current.alias ? (
              <>
                {" "}It runs <span className="font-mono text-ink">{currentStatus.current.alias}</span> now; chats and API
                calls that use that name stop working after the switch.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(100dvh-15rem)] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          {/* Search HF GGUF repos */}
          <div>
            <label className="mb-1 block font-medium text-ink">1. Model (a Hugging Face repository with GGUF files)</label>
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
                placeholder="Search (e.g. qwen3) or paste owner/repo…"
                className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-[12px] text-ink outline-none focus:border-ring"
              />
              <Button type="button" variant="outline" size="sm" disabled={searching || !query.trim()} onClick={() => void runSearch()}>
                {searching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Search className="size-3.5" aria-hidden />}
                Search
              </Button>
            </div>

            <div className="mt-1.5 flex flex-wrap gap-1">
              {QUICK_REPOS.map((repo) => (
                <button
                  key={repo}
                  type="button"
                  onClick={() => void pickRepo(repo)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors",
                    selectedRepo === repo
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-surface-2 text-ink-soft hover:text-ink"
                  )}
                >
                  <Sparkles className="size-2.5" aria-hidden />
                  {repo}
                </button>
              ))}
            </div>

            {searchHits.length > 0 ? (
              <div className="mt-2 max-h-32 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border">
                {searchHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => void pickRepo(hit.id)}
                    className={cn(
                      "flex w-full items-center justify-between px-2.5 py-1.5 text-left font-mono text-[11px] hover:bg-surface-2",
                      selectedRepo === hit.id && "bg-primary/10 text-primary"
                    )}
                  >
                    <span className="truncate">{hit.id}</span>
                    <span className="ml-2 shrink-0 text-ink-faint">{hit.downloads.toLocaleString()} dl</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Quant picker */}
          {selectedRepo ? (
            <div>
              <label className="mb-1 block font-medium text-ink">
                2. Size and quality <span className="font-mono font-normal text-ink-soft">({selectedRepo})</span>
              </label>
              <p className="mb-1 text-[11px] text-ink-soft">
                Lower numbers (Q4) are smaller and faster; higher (Q8) are closer to the original. Q4_K_M is a good default.
              </p>
              {loadingQuants ? (
                <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Loading .gguf files…
                </div>
              ) : quantError ? (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                  {quantError}
                </p>
              ) : (
                <div className="grid max-h-36 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-border bg-background p-1.5">
                  {/* The recommended size first, so the preselected one is in view without scrolling the list. */}
                  {[...quants]
                    .sort((a, b) => Number(b.quant === "Q4_K_M") - Number(a.quant === "Q4_K_M"))
                    .map((q) => {
                    const active = selectedQuant?.file === q.file;
                    return (
                      <button
                        key={q.file}
                        type="button"
                        onClick={() => {
                          setSelectedQuant(q);
                          setAlias(defaultPeregrineAlias(q.file));
                        }}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] transition-colors",
                          active ? "bg-primary text-primary-foreground" : "hover:bg-surface-2 text-ink"
                        )}
                      >
                        <span className="truncate font-mono">{q.file}</span>
                        <span className={cn("shrink-0 tabular-nums", active ? "text-primary-foreground/90" : "text-ink-soft")}>
                          {q.quant}
                          {q.quant === "Q4_K_M" ? " · recommended" : ""}
                          {q.sizeBytes ? ` · ${formatGiB(q.sizeBytes)}` : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {/* Runtime config */}
          {selectedQuant ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-ink-soft" title="The name clients put in the model field">
                  Model name for clients
                </label>
                <input
                  type="text"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px] text-ink outline-none focus:border-ring"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-soft" title="More cores answer faster but leave fewer for the rest of the box">
                  CPU cores (≤ {maxCpus})
                </label>
                <input
                  type="number"
                  min={1}
                  max={maxCpus}
                  value={threads}
                  onChange={(e) => setThreads(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 tabular-nums text-[12px] text-ink outline-none focus:border-ring"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-soft" title="How many requests are answered at the same time; each one takes more memory">
                  Parallel requests
                </label>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={slots}
                  onChange={(e) => setSlots(Number(e.target.value))}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 tabular-nums text-[12px] text-ink outline-none focus:border-ring"
                />
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-ink-soft">
                  Longest conversation (tokens) <span className="font-normal">— longer takes more memory</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {CTX_OPTIONS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setCtx(v)}
                      className={cn(
                        "rounded-md border px-2.5 py-1 tabular-nums text-[11px]",
                        ctx === v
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
          ) : null}

          {/* Preflight guardrail box */}
          {selectedQuant && capacity ? (
            <div
              className={cn(
                "rounded-lg border p-3",
                memoryFits && diskFits && cpuFits
                  ? "border-success/40 bg-success-soft/50 text-ink"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              )}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {memoryFits && diskFits && cpuFits ? (
                  <>
                    <CheckCircle2 className="size-4 text-success" aria-hidden />
                    <span>Fits on this host</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="size-4" aria-hidden />
                    <span>Does not fit on this host</span>
                  </>
                )}
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
                <li>
                  Memory needed: <strong>~{formatGiB(estimatedRamBytes)}</strong> · available after the switch:{" "}
                  <strong>{formatGiB(effectiveAllocatable ?? 0)}</strong> (buffer {capacity.guardrails.minFreeMemoryGiB} GiB)
                </li>
                <li>
                  Download: <strong>{fileSizeBytes ? formatGiB(fileSizeBytes) : "size checked on deploy"}</strong> ·
                  free now: <strong>{formatGiB(capacity.disk.freeBytes)}</strong> (min {capacity.guardrails.minFreeDiskGiB} GiB)
                </li>
                <li>
                  CPU cores: <strong>{threads}</strong> of at most <strong>{maxCpus}</strong>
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
            {currentStatus?.current.alias ? "Switch model" : "Start model"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
