"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Plus, Square, Volume2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatGiB, TTS_MAX_MODELS, TTS_MEMORY_LIMIT_DEFAULT_BYTES, type HostCapacity, type TtsDeployStatus, type TtsDevice } from "@/lib/engine-deployer-types";
import type { SpeechModelRow, SpeechModelsResponse } from "@/lib/speech-models";
import { cn } from "@/lib/utils";
import { phaseBadge } from "@/modules/serve/components/speech-status";
import { ttsBusy, useTtsEngine, type TtsDeployModel } from "@/modules/serve/hooks/use-speech";

/** The voice that speaks Indonesian without any training (VITS, one speaker, 16 kHz). */
const TTS_DEFAULT_MODEL = "facebook/mms-tts-ind";
const HF_ID_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

type Slot = { key: number; source: "hf" | "finetune"; hfModel: string; jobId: string; servedName: string };

let slotKey = 0;
const newSlot = (over: Partial<Slot> = {}): Slot => ({ key: ++slotKey, source: "hf", hfModel: TTS_DEFAULT_MODEL, jobId: "", servedName: "mms-tts-ind", ...over });

function TtsDeployDialog({
  open,
  onOpenChange,
  capacity,
  current,
  onDeploy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  capacity: HostCapacity | null;
  current: TtsDeployStatus | null;
  onDeploy: ReturnType<typeof useTtsEngine>["deploy"];
}) {
  const [slots, setSlots] = useState<Slot[]>(() => [newSlot()]);
  const [rows, setRows] = useState<SpeechModelRow[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [device, setDevice] = useState<TtsDevice>("cpu");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Finished text-to-speech fine-tunes and the model each one saved, loaded when the dialog opens.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch("/api/serve/speech/models", { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => null)) as (Partial<SpeechModelsResponse> & { error?: string }) | null;
        if (!alive) return;
        setRows((d?.models ?? []).filter((m) => m.source === "finetune" && m.kind === "tts" && ["COMPLETE", "COMPLETED"].includes(m.status.toUpperCase())));
        setListError(d?.error ?? (r.ok ? null : `Could not list the fine-tunes (${r.status}).`));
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

  const update = (key: number, over: Partial<Slot>) => setSlots((all) => all.map((s) => (s.key === key ? { ...s, ...over } : s)));
  const firstJob = (rows ?? []).find((m) => m.path)?.jobId ?? "";
  const names = slots.map((s) => s.servedName.trim());
  const duplicate = names.some((n, i) => names.indexOf(n) !== i);
  const slotOk = (s: Slot) => NAME_RE.test(s.servedName) && (s.source === "hf" ? HF_ID_RE.test(s.hfModel.trim()) : Boolean(s.jobId || firstJob));

  // The engine is capped at its memory limit (4 GiB); what the running one holds is given back when it is replaced.
  const ttsService = capacity?.speech?.find((x) => x.id === "tts") ?? null;
  const need = ttsService && ttsService.reservedBytes > 0 ? ttsService.reservedBytes : TTS_MEMORY_LIMIT_DEFAULT_BYTES;
  const giveBack = ttsService?.running ? Math.max(ttsService.memoryBytes, ttsService.reservedBytes) : 0;
  const allocatable = capacity ? Math.max(0, capacity.memory.availableBytes + giveBack - capacity.memory.reservedBufferBytes) : null;
  const fits = allocatable === null || need <= allocatable;
  const canDeploy = slots.every(slotOk) && !duplicate && fits && !submitting;

  async function submit() {
    setSubmitting(true);
    setError(null);
    const models: TtsDeployModel[] = slots.map((s) =>
      s.source === "hf"
        ? { source: "hf", model: s.hfModel.trim(), servedName: s.servedName.trim() }
        : { source: "finetune", fineTuneJobId: s.jobId || firstJob, servedName: s.servedName.trim() }
    );
    const out = await onDeploy({ models, device });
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
          <DialogTitle>{current?.models?.length ? "Switch voices" : "Deploy a voice"}</DialogTitle>
          <DialogDescription>
            Runs a text-to-speech model that reads text aloud, from the Playground and through the API. It runs on the CPU, so it does not
            compete with the chat and speech-recognition models for GPU memory. The host is checked for room first, and if the new voices do
            not start the ones before come back.
            {current?.models?.length ? (
              <>
                {" "}It serves {current.models.map((m) => m.servedName).join(", ")} now; calls that use those names stop working during the switch.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(100dvh-15rem)] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          {slots.map((slot, i) => (
            <div key={slot.key} className="space-y-2 rounded-lg border border-border bg-surface-2/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">{slots.length > 1 ? `Voice ${i + 1}` : "1. Voice"}</span>
                {slots.length > 1 ? (
                  <button type="button" aria-label={`Remove voice ${i + 1}`} onClick={() => setSlots((all) => all.filter((s) => s.key !== slot.key))} className="rounded p-0.5 text-ink-soft hover:text-ink">
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
              <div role="group" aria-label={`Voice ${i + 1} source`} className="inline-flex rounded-md bg-surface-2 p-0.5">
                {(
                  [
                    { id: "hf", label: "Hugging Face" },
                    { id: "finetune", label: "Fine-tuned voice" },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={slot.source === o.id}
                    onClick={() => update(slot.key, o.id === "finetune" && slot.servedName === "mms-tts-ind" ? { source: o.id, servedName: "mms-tts-ind-ft" } : { source: o.id })}
                    className={cn("rounded px-2.5 py-1 text-[12px] font-medium transition", slot.source === o.id ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink")}
                  >
                    {o.label}
                  </button>
                ))}
              </div>

              {slot.source === "hf" ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => update(slot.key, { hfModel: TTS_DEFAULT_MODEL })}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                        slot.hfModel === TTS_DEFAULT_MODEL ? "border-primary bg-primary/10 text-primary" : "border-border bg-surface-2 text-ink-soft hover:text-ink"
                      )}
                    >
                      MMS Indonesian (36M, recommended)
                    </button>
                  </div>
                  <input
                    type="text"
                    value={slot.hfModel}
                    onChange={(e) => update(slot.key, { hfModel: e.target.value })}
                    aria-label={`Hugging Face model id ${i + 1}`}
                    placeholder="owner/name"
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-ink outline-none focus:border-ring"
                  />
                </div>
              ) : rows === null ? (
                <p className="flex items-center gap-2 text-ink-soft">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden /> Loading fine-tunes…
                </p>
              ) : (
                <>
                  {listError ? (
                    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive">
                      {listError}
                    </p>
                  ) : null}
                  {rows.length === 0 ? (
                    listError ? null : (
                      <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
                        No finished text-to-speech fine-tunes yet. Train one in Fine-tune (Text to speech), then come back.
                      </p>
                    )
                  ) : (
                    <select
                      value={slot.jobId || firstJob}
                      onChange={(e) => update(slot.key, { jobId: e.target.value })}
                      aria-label={`Fine-tuned voice ${i + 1}`}
                      className="h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink"
                    >
                      {rows.map((m) => (
                        <option key={m.jobId ?? m.name} value={m.jobId ?? ""} disabled={!m.path}>
                          {m.name} · {m.base || "MMS"}
                          {m.path ? "" : " · No saved model found for this job"}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}

              <div>
                <label htmlFor={`tts-name-${slot.key}`} className="mb-1 block text-[11px] font-medium text-ink-soft" title="The name clients put in the model field">
                  {slots.length > 1 ? "Name for clients" : "2. Name for clients"}
                </label>
                <input
                  id={`tts-name-${slot.key}`}
                  type="text"
                  value={slot.servedName}
                  onChange={(e) => update(slot.key, { servedName: e.target.value })}
                  className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px] text-ink outline-none focus:border-ring"
                />
                {!NAME_RE.test(slot.servedName) ? <p className="mt-0.5 text-[11px] text-destructive">Letters, digits, . _ - only (up to 64).</p> : null}
              </div>
            </div>
          ))}
          {duplicate ? <p className="text-[11px] text-destructive">Each voice needs its own name.</p> : null}

          {slots.length < TTS_MAX_MODELS ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSlots((all) => [...all, newSlot({ source: "finetune", servedName: all.some((s) => s.servedName === "mms-tts-ind-ft") ? `voice-${all.length + 1}` : "mms-tts-ind-ft" })])}
            >
              <Plus className="size-3.5" aria-hidden />
              Add a second model (up to {TTS_MAX_MODELS})
            </Button>
          ) : null}

          <div>
            <label htmlFor="tts-device" className="mb-1 block text-[11px] font-medium text-ink-soft">
              Runs on
            </label>
            <select
              id="tts-device"
              value={device}
              onChange={(e) => setDevice(e.target.value as TtsDevice)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 text-[12px] text-ink"
            >
              <option value="cpu">CPU (recommended)</option>
              <option value="cuda">GPU (advanced)</option>
            </select>
          </div>

          <p className="rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-ink-soft">
            MMS models are CC-BY-NC 4.0 (non-commercial). A fine-tune keeps that licence. Use them for research, demos and internal work.
          </p>

          {capacity ? (
            <div className={cn("rounded-lg border p-3", fits ? "border-success/40 bg-success-soft/50 text-ink" : "border-destructive/40 bg-destructive/10 text-destructive")}>
              <div className="flex items-center gap-1.5 font-semibold">
                {fits ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
                {fits ? "Fits on this host" : "Does not fit on this host"}
              </div>
              <p className="mt-1 text-[11px] tabular-nums">
                Memory it may use: <strong>up to {formatGiB(need)}</strong> · allocatable now: <strong>{formatGiB(allocatable ?? 0)}</strong> (buffer{" "}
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
            {current?.models?.length ? "Switch voices" : "Deploy voice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Deploy → Speech → Text to speech: the card for `rantai-tts`, with its status, the voices it serves and Deploy / Switch /
 * Stop. Only shown when the deployer is connected (the parent decides), so it never offers something that cannot run.
 */
export function TtsCard({ capacity }: { capacity: HostCapacity | null }) {
  const { configured, status, error, loading, deploy, stop } = useTtsEngine();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!loading && !configured) return null;
  const badge = phaseBadge(status?.phase);
  const busy = ttsBusy(status);
  const hasModels = Boolean(status?.models?.length);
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
    <div>
      <div className="rounded-xl border border-border bg-surface p-4" data-testid="tts-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
              <Volume2 className="size-4.5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">Text to speech</p>
              <p className="text-[12px] text-ink-soft">A small voice model on the CPU: text in, audio out. Used by the Playground and the API.</p>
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

        {hasModels ? (
          <dl className="mt-3 space-y-1 text-[12px]">
            {status?.models?.map((m) => (
              <div key={m.servedName} className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="sr-only">Model</dt>
                  <dd className="truncate font-mono text-ink" title={m.model}>
                    {m.model.startsWith("/root/.transformerlab/") ? `Fine-tune job ${/jobs\/([^/]+)\//.exec(m.model)?.[1] ?? ""}` : m.model}
                  </dd>
                </div>
                <div>
                  <dt className="sr-only">Name for clients</dt>
                  <dd className="font-mono text-ink-soft">{m.servedName}</dd>
                </div>
              </div>
            ))}
            {status?.device ? <p className="text-[11px] text-ink-soft">Runs on the {status.device === "cuda" ? "GPU" : "CPU"}</p> : null}
          </dl>
        ) : null}

        {busy || status?.message ? <p className="mt-2 text-[12px] text-ink-soft">{busy ? status?.message : status?.phase === "ready" || status?.phase === "stopped" ? status?.message : null}</p> : null}
        {status?.phase === "failed" && status.error ? (
          <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{status.error}</p>
        ) : null}
        {error || actionError ? <p className="mt-2 text-[12px] text-destructive">{actionError ?? error}</p> : null}
        <p className="mt-2 text-[11px] text-ink-faint">The MMS voices are CC-BY-NC 4.0 (non-commercial): for research, demos and internal use.</p>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="default" disabled={busy || loading} onClick={() => setDialogOpen(true)}>
            {hasModels && status?.phase !== "failed" ? "Switch voices" : "Deploy voice"}
          </Button>
          {canStop ? (
            <Button size="sm" variant="outline" disabled={stopping} aria-label="Stop text to speech" onClick={() => void doStop()}>
              {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Square className="size-3.5" aria-hidden />}
              Stop
            </Button>
          ) : null}
        </div>
      </div>

      <TtsDeployDialog key={dialogOpen ? "open" : "closed"} open={dialogOpen} onOpenChange={setDialogOpen} capacity={capacity} current={status} onDeploy={deploy} />
    </div>
  );
}
