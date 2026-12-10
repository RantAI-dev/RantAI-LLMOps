"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, AudioLines, CheckCircle2, CircleAlert, CircleDashed, Loader2, Square } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ASR_DEFAULT_MODEL, ASR_MODELS } from "@/lib/asr-models";
import {
  ASR_GPU_UTIL_DEFAULT,
  ASR_GPU_UTIL_MAX,
  ASR_GPU_UTIL_MIN,
  formatGiB,
  type AsrDeployStatus,
  type HostCapacity,
} from "@/lib/engine-deployer-types";
import type { SpeechModelRow, SpeechModelsResponse } from "@/lib/speech-models";
import { cn } from "@/lib/utils";
import { asrBusy, useAsrEngine } from "@/modules/serve/hooks/use-speech";

const GIB = 1024 ** 3;

type Badge = { label: string; tone: "ok" | "off" | "warn" | "busy"; icon: typeof CheckCircle2 };

function badgeOf(s: AsrDeployStatus | null): Badge {
  switch (s?.phase) {
    case "ready":
      return { label: "Ready", tone: "ok", icon: CheckCircle2 };
    case "pulling":
    case "starting":
      return { label: s.phase === "pulling" ? "Pulling image" : "Starting", tone: "busy", icon: Loader2 };
    case "failed":
      return { label: "Failed", tone: "warn", icon: CircleAlert };
    case "stopped":
      return { label: "Stopped", tone: "off", icon: CircleDashed };
    default:
      return { label: "Not deployed", tone: "off", icon: CircleDashed };
  }
}

/** " · WER 17.2% → 14.9%" when the trainer recorded both numbers. */
const werLabel = (m: SpeechModelRow) =>
  m.werBefore !== null && m.werAfter !== null ? ` · WER ${(m.werBefore * 100).toFixed(1)}% → ${(m.werAfter * 100).toFixed(1)}%` : "";

/** Host memory the speech container reserves: its GPU share of total memory plus about 1 GiB (the deployer's estimate). */
export const asrMemoryEstimate = (gpuUtil: number, totalBytes: number) => Math.ceil(gpuUtil * totalBytes + GIB);

function DeployDialog({
  open,
  onOpenChange,
  capacity,
  current,
  presetJobId,
  onDeploy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  capacity: HostCapacity | null;
  current: AsrDeployStatus | null;
  presetJobId: string | null;
  onDeploy: ReturnType<typeof useAsrEngine>["deploy"];
}) {
  const [source, setSource] = useState<"hf" | "finetune">(presetJobId ? "finetune" : "hf");
  const [hfModel, setHfModel] = useState(ASR_DEFAULT_MODEL);
  const [rows, setRows] = useState<SpeechModelRow[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [jobId, setJobId] = useState(presetJobId ?? "");
  const [servedName, setServedName] = useState(current?.servedName ?? "whisper");
  const [gpuUtil, setGpuUtil] = useState(current?.gpuUtil ?? ASR_GPU_UTIL_DEFAULT);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Finished speech-recognition fine-tunes and the model each one saved, loaded when the dialog opens.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch("/api/serve/speech/models", { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => null)) as (Partial<SpeechModelsResponse> & { error?: string }) | null;
        if (!alive) return;
        const done = (d?.models ?? []).filter((m) => m.source === "finetune" && m.kind === "asr" && ["COMPLETE", "COMPLETED"].includes(m.status.toUpperCase()));
        setRows(done);
        setListError(d?.error ?? (r.ok ? null : `Could not list the fine-tunes (${r.status}).`));
        // Keep a job chosen before (or from ?job=) if it can be deployed, otherwise pick the first one that can.
        setJobId((prev) => (done.some((m) => m.jobId === prev && m.path) ? prev : (done.find((m) => m.path)?.jobId ?? "")));
      })
      .catch(() => {
        if (!alive) return;
        setRows([]);
        setListError("Could not reach the server to list the fine-tunes.");
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const total = capacity?.memory.totalBytes ?? 0;
  const need = total ? asrMemoryEstimate(gpuUtil, total) : 0;
  const allocatable = capacity ? Math.max(0, capacity.memory.availableBytes - capacity.memory.reservedBufferBytes) : null;
  const fits = allocatable === null || need <= allocatable;
  const nameOk = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(servedName);
  const modelOk = source === "hf" ? /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(hfModel.trim()) : Boolean(jobId);
  const canDeploy = modelOk && nameOk && fits && !submitting;

  async function submit() {
    setSubmitting(true);
    setError(null);
    const common = { servedName: servedName.trim(), gpuUtil };
    const out = await onDeploy(source === "hf" ? { source: "hf", model: hfModel.trim(), ...common } : { source: "finetune", fineTuneJobId: jobId, ...common });
    setSubmitting(false);
    if (!out.ok) {
      setError(out.error);
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (!submitting ? onOpenChange(o) : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{current?.model ? "Switch speech model" : "Deploy speech model"}</DialogTitle>
          <DialogDescription>
            Runs a Whisper model that turns audio into text, from the Playground and through the API. The model is downloaded
            once, the host is checked for room first, and if the new model does not start the one before it comes back.
            {current?.servedName ? (
              <>
                {" "}It serves <span className="font-mono text-ink">{current.servedName}</span> now; calls that use that name stop working during
                the switch.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(100dvh-15rem)] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          <div>
            <span className="mb-1 block font-medium text-ink">1. Model</span>
            <div role="group" aria-label="Model source" className="inline-flex rounded-md bg-surface-2 p-0.5">
              {(
                [
                  { id: "hf", label: "Hugging Face" },
                  { id: "finetune", label: "Fine-tuned model" },
                ] as const
              ).map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={source === o.id}
                  onClick={() => setSource(o.id)}
                  className={cn(
                    "rounded px-2.5 py-1 text-[12px] font-medium transition",
                    source === o.id ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink"
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>

            {source === "hf" ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex flex-wrap gap-1">
                  {ASR_MODELS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setHfModel(m.id)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                        hfModel === m.id ? "border-primary bg-primary/10 text-primary" : "border-border bg-surface-2 text-ink-soft hover:text-ink"
                      )}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={hfModel}
                  onChange={(e) => setHfModel(e.target.value)}
                  aria-label="Hugging Face model id"
                  placeholder="owner/name"
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-ink outline-none focus:border-ring"
                />
              </div>
            ) : (
              <div className="mt-2">
                {rows === null ? (
                  <p className="flex items-center gap-2 text-ink-soft">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden /> Loading fine-tunes…
                  </p>
                ) : (
                  <>
                    {listError ? (
                      <p role="alert" className="mb-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive">
                        {listError}
                      </p>
                    ) : null}
                    {rows.length === 0 ? (
                      listError ? null : (
                        <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
                          No finished speech-recognition fine-tunes yet. Train one in Fine-tune (Speech recognition), then come back.
                        </p>
                      )
                    ) : (
                      <select
                        value={jobId}
                        onChange={(e) => setJobId(e.target.value)}
                        aria-label="Fine-tuned model"
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink"
                      >
                        {rows.map((m) => (
                          <option key={m.jobId ?? m.name} value={m.jobId ?? ""} disabled={!m.path}>
                            {m.name} · {m.base || "Whisper"}
                            {m.path ? werLabel(m) : " · No saved model found for this job"}
                          </option>
                        ))}
                      </select>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor="asr-served-name" className="mb-1 block text-[11px] font-medium text-ink-soft" title="The name clients put in the model field">
                2. Model name for clients
              </label>
              <input
                id="asr-served-name"
                type="text"
                value={servedName}
                onChange={(e) => setServedName(e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px] text-ink outline-none focus:border-ring"
              />
              {!nameOk ? <p className="mt-0.5 text-[11px] text-destructive">Letters, digits, . _ - only (up to 64).</p> : null}
            </div>
            <div>
              <label htmlFor="asr-gpu-util" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Share of the GPU memory this engine may reserve">
                3. GPU share · {Math.round(gpuUtil * 100)}%
                {total ? ` · ~${formatGiB(asrMemoryEstimate(gpuUtil, total))}` : ""}
              </label>
              <input
                id="asr-gpu-util"
                type="range"
                min={ASR_GPU_UTIL_MIN}
                max={ASR_GPU_UTIL_MAX}
                step={0.01}
                value={gpuUtil}
                onChange={(e) => setGpuUtil(Math.round(Number(e.target.value) * 100) / 100)}
                className="w-full accent-primary"
              />
            </div>
          </div>

          {capacity ? (
            <div className={cn("rounded-lg border p-3", fits ? "border-success/40 bg-success-soft/50 text-ink" : "border-destructive/40 bg-destructive/10 text-destructive")}>
              <div className="flex items-center gap-1.5 font-semibold">
                {fits ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
                {fits ? "Fits on this host" : "Does not fit on this host"}
              </div>
              <p className="mt-1 text-[11px] tabular-nums">
                Memory needed: <strong>~{formatGiB(need)}</strong> · allocatable now: <strong>{formatGiB(allocatable ?? 0)}</strong> (buffer{" "}
                {capacity.guardrails.minFreeMemoryGiB} GiB stays free)
              </p>
            </div>
          ) : null}

          {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">{error}</div> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="default" size="sm" disabled={!canDeploy} onClick={() => void submit()}>
            {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {current?.model ? "Switch model" : "Deploy model"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Deploy → Speech: the speech recognition engine. One card with its status and Deploy / Switch / Stop; the dialog
 * picks a Hugging Face Whisper or one of your fine-tunes. `?job=<id>` (from a finished fine-tune) opens the dialog
 * on that fine-tune. A text-to-speech card is not here: it appears when that engine exists.
 */
export function SpeechTab({ capacity }: { capacity: HostCapacity | null }) {
  const { configured, status, error, loading, deploy, stop } = useAsrEngine();
  const preset = useSearchParams().get("job");
  const presetJobId = preset && /^[A-Za-z0-9-]{1,64}$/.test(preset) ? preset : null;
  const [dialogOpen, setDialogOpen] = useState(Boolean(presetJobId));
  const [stopping, setStopping] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const badge = badgeOf(status);
  const busy = asrBusy(status);
  const hasModel = Boolean(status?.model);
  const canStop = status?.container.running === true && !busy;
  const Icon = badge.icon;

  async function doStop() {
    setStopping(true);
    setActionError(null);
    const out = await stop();
    setStopping(false);
    if (!out.ok) setActionError(out.error);
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="mb-2 text-sm font-semibold text-primary">Speech engines</h2>
        {!loading && !configured ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13px] text-ink-soft">
            Deploying speech models needs the RantAI deployer (set DEPLOYER_URL and DEPLOYER_TOKEN). It is not connected on this server.
          </p>
        ) : (
          <div className="rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                  <AudioLines className="size-4.5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">Speech recognition</p>
                  <p className="text-[12px] text-ink-soft">Whisper on the GPU: audio in, text out. Used by the Playground and the API.</p>
                </div>
              </div>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  badge.tone === "ok" && "bg-emerald-50 text-emerald-700",
                  badge.tone === "busy" && "bg-primary-soft text-primary",
                  badge.tone === "warn" && "bg-danger-soft text-danger",
                  badge.tone === "off" && "bg-surface-2 text-ink-soft"
                )}
              >
                <Icon className={cn("size-3", badge.tone === "busy" && "animate-spin")} aria-hidden />
                {badge.label}
              </span>
            </div>

            {hasModel ? (
              <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-[12px] sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-ink-soft">Model</dt>
                  <dd className="truncate font-mono text-ink" title={status?.model ?? undefined}>
                    {status?.model?.startsWith("/root/.transformerlab/") ? `Fine-tune job ${/jobs\/([^/]+)\//.exec(status.model)?.[1] ?? ""}` : status?.model}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-soft">Name for clients</dt>
                  <dd className="font-mono text-ink">{status?.servedName ?? "—"}</dd>
                </div>
              </dl>
            ) : null}

            {busy || status?.message ? <p className="mt-2 text-[12px] text-ink-soft">{busy ? status?.message : status?.phase === "ready" || status?.phase === "stopped" ? status?.message : null}</p> : null}
            {status?.phase === "failed" && status.error ? (
              <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{status.error}</p>
            ) : null}
            {error || actionError ? <p className="mt-2 text-[12px] text-destructive">{actionError ?? error}</p> : null}

            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="default" disabled={busy || loading} onClick={() => setDialogOpen(true)}>
                {hasModel && status?.phase !== "failed" ? "Switch model" : "Deploy model"}
              </Button>
              {canStop ? (
                <Button size="sm" variant="outline" disabled={stopping} onClick={() => void doStop()}>
                  {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Square className="size-3.5" aria-hidden />}
                  Stop
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      <DeployDialog
        key={dialogOpen ? "open" : "closed"}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        capacity={capacity}
        current={status}
        presetJobId={presetJobId}
        onDeploy={deploy}
      />
    </div>
  );
}
