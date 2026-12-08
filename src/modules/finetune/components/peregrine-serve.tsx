"use client";

import { CheckCircle2, Cpu, Loader2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { PeregrineDeployStatus } from "@/lib/engine-deployer-types";
import { exportModelWithProgress } from "@/lib/export-progress";
import {
  estimateGgufBytes,
  exportMinutes,
  formatSize,
  isTagForJob,
  PEREGRINE_QUALITIES,
  type PeregrineQuality,
} from "@/modules/finetune/lib/peregrine-serve";

const POLL_MS = 3000;

type DeployReply = PeregrineDeployStatus & { error?: string | null };
type StatusReply = { configured?: boolean; status?: PeregrineDeployStatus | null; error?: string };

// Every finished fine-tune card reads the same status: share one request between them (per ~1 s).
let shared: { at: number; reply: Promise<StatusReply | null> } | null = null;

export function _resetPeregrineStatusCacheForTest() {
  shared = null;
}

function readStatus(): Promise<StatusReply | null> {
  if (shared && Date.now() - shared.at < 1000) return shared.reply;
  const reply = fetch("/api/serve/peregrine", { cache: "no-store" })
    .then((res) => res.json() as Promise<StatusReply>)
    .catch(() => null);
  shared = { at: Date.now(), reply };
  return reply;
}

async function requestDeploy(jobId: string): Promise<{ ok: boolean; status: number; data: DeployReply }> {
  const res = await fetch("/api/serve/peregrine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fineTuneJobId: jobId }),
  });
  const data = (await res.json().catch(() => ({}))) as DeployReply;
  return { ok: res.ok, status: res.status, data };
}

const isSwitching = (s: PeregrineDeployStatus | null | undefined) => s?.phase === "fetching" || s?.phase === "recreating";

/**
 * Run a finished text fine-tune on the CPU with Peregrine: export it to GGUF when it has none yet, then have
 * rantai-deployer copy the file into Peregrine and restart it on it. Peregrine runs one model at a time, so
 * this asks first and names the model it replaces. The switch itself runs on the server: leaving the page
 * does not stop it, and the progress shows again on return (read from /api/serve/peregrine).
 */
export function PeregrineServe({ jobId, baseModel }: { jobId: string; baseModel?: string }) {
  const [status, setStatus] = useState<PeregrineDeployStatus | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [quality, setQuality] = useState<PeregrineQuality>("q4_k_m");
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const r = await readStatus();
    if (!alive.current || !r) return;
    setConfigured(r.configured !== false);
    setStatus(r.status ?? null);
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  // Poll while Peregrine is switching (to this fine-tune or to another model), so the card stays current.
  // Every reply is a new status object, so this runs again until the switch is over.
  useEffect(() => {
    if (!isSwitching(status)) return;
    const t = setTimeout(() => void refresh(), POLL_MS);
    return () => clearTimeout(t);
  }, [status, refresh]);

  async function run() {
    setConfirming(false);
    setError(null);
    setExporting("Checking for an earlier export…");
    try {
      let r = await requestDeploy(jobId);
      if (r.status === 404 && /no GGUF export/i.test(r.data.error ?? "")) {
        await exportModelWithProgress(
          jobId,
          (message, percent) => setExporting(`Preparing the model for the CPU: ${percent != null ? `${message} ${percent}%` : message}`),
          quality
        );
        setExporting("Starting Peregrine on it…");
        r = await requestDeploy(jobId);
      }
      if (!r.ok) throw new Error(r.data.error ?? `The switch was refused (${r.status})`);
      setStatus(r.data);
    } catch (err) {
      setError((err as Error).message || "The switch failed");
      void refresh();
    } finally {
      setExporting(null);
    }
  }

  if (configured === false) return null;

  const current = status?.current ?? null;
  const switching = isSwitching(status);
  const mineSwitching = switching && isTagForJob(status?.target?.fineTuneTag, jobId);
  const otherSwitching = switching && !mineSwitching;
  const serving = !switching && isTagForJob(current?.alias, jobId);
  const mineFailed = status?.phase === "error" && isTagForJob(status.target?.fineTuneTag, jobId);
  const busy = exporting !== null || mineSwitching;
  const size = estimateGgufBytes(baseModel, quality);
  const minutes = exportMinutes(baseModel);

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border bg-surface-2/40 p-2.5 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-ink">
            <Cpu className="size-3.5 shrink-0" aria-hidden />
            Run on CPU (Peregrine)
          </p>
          <p className="text-ink-soft">Use this fine-tune without the GPU, in Playground and through the API.</p>
        </div>
        {serving ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
            <CheckCircle2 className="size-3" aria-hidden />
            Running on CPU
          </span>
        ) : !confirming && !busy ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={otherSwitching || status === null}
            onClick={() => setConfirming(true)}
          >
            <Cpu className="size-3.5" aria-hidden />
            Run on CPU…
          </Button>
        ) : null}
      </div>

      {otherSwitching ? (
        <p className="text-ink-soft">Peregrine is switching to another model right now; try again when it is done.</p>
      ) : null}

      {confirming ? (
        <div className="space-y-2 rounded-md border border-border bg-background p-2.5">
          {current?.alias ? (
            <p className="flex gap-1.5 text-ink">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              <span>
                Peregrine runs one model at a time. This replaces <code className="rounded bg-surface-2 px-1">{current.alias}</code>,
                so chats and API calls that use it stop working until it is switched back on the{" "}
                <Link href="/deploy" className="font-medium text-primary hover:underline">
                  Deploy
                </Link>{" "}
                page.
              </span>
            </p>
          ) : null}
          <fieldset className="space-y-1">
            <legend className="mb-1 font-medium text-ink">Quality</legend>
            {PEREGRINE_QUALITIES.map((q) => (
              <label key={q.value} className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name={`peregrine-quality-${jobId}`}
                  value={q.value}
                  checked={quality === q.value}
                  onChange={() => setQuality(q.value)}
                  className="mt-0.5"
                />
                <span>
                  <span className="text-ink">{q.label}</span> <span className="text-ink-soft">— {q.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-ink-soft">
            {size ? `File ${formatSize(size)}. ` : ""}
            The first time, the model is converted for the CPU{minutes ? ` (${minutes})` : ""}: keep this page open
            while it converts. The switch after that goes on even if you leave. If this fine-tune was converted
            before, that file is used and the quality above does not apply.
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={() => void run()}>
              {current?.alias ? "Replace and run" : "Run on CPU"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {busy ? (
        <p className="flex items-center gap-1.5 text-ink-soft" role="status">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          {exporting ?? status?.message ?? "Switching Peregrine…"}
        </p>
      ) : null}

      {error || mineFailed ? (
        <p role="alert" className="text-danger">
          {error ?? status?.error ?? "The switch failed"}
          {mineFailed ? " Peregrine kept the model it ran before." : ""}
        </p>
      ) : null}

      {serving && current ? (
        <p className="text-ink">
          <Link
            href={`/playground?engine=peregrine&model=${encodeURIComponent(current.alias ?? "")}`}
            className="font-medium text-primary hover:underline"
          >
            Chat with it in Playground
          </Link>{" "}
          (Peregrine, <code className="rounded bg-surface-2 px-1">{current.alias}</code>), or call that name through the
          Peregrine gateway.
        </p>
      ) : null}
    </div>
  );
}
