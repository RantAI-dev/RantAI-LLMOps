"use client";

import { Cpu, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { PeregrineDeployStatus } from "@/lib/engine-deployer-types";
import { exportModelWithProgress } from "@/lib/export-progress";

// The quant used when the fine-tune has no GGUF yet. An existing export is reused as is
// (the deployer picks q4_k_m, then q5_k_m, q8_0, f16, bf16).
const TYPES = [
  { value: "q4_k_m", label: "Q4_K_M (smallest, fastest on CPU)" },
  { value: "q5_k_m", label: "Q5_K_M" },
  { value: "q8_0", label: "Q8_0 (closest to the original)" },
] as const;
type OutType = (typeof TYPES)[number]["value"];

const POLL_MS = 3000;

type DeployReply = PeregrineDeployStatus & { error?: string | null };

async function requestDeploy(jobId: string): Promise<{ ok: boolean; status: number; data: DeployReply }> {
  const res = await fetch("/api/serve/peregrine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fineTuneJobId: jobId }),
  });
  const data = (await res.json().catch(() => ({}))) as DeployReply;
  return { ok: res.ok, status: res.status, data };
}

/**
 * Serve a finished text fine-tune on Peregrine (the CPU engine): export it to GGUF when it has no export yet,
 * then have rantai-deployer copy that file into Peregrine and restart it on it. Peregrine serves one model, so
 * this replaces whatever it was serving.
 */
export function PeregrineServe({ jobId }: { jobId: string }) {
  const [outtype, setOuttype] = useState<OutType>("q4_k_m");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [served, setServed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function finish(err: string | null, alias: string | null = null) {
    setBusy(false);
    setStage(null);
    setError(err);
    setServed(alias);
  }

  function poll() {
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch("/api/serve/peregrine", { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as { status?: PeregrineDeployStatus | null; error?: string };
        const s = data.status;
        if (!s) return finish(data.error ?? "Lost track of the deploy");
        if (s.phase === "ready") return finish(null, s.target?.alias ?? s.current?.alias ?? null);
        if (s.phase === "error") return finish(s.error ?? "Deploy failed");
        setStage(s.message ?? (s.phase === "fetching" ? "Copying the GGUF…" : "Restarting Peregrine…"));
        poll();
      } catch {
        poll();
      }
    }, POLL_MS);
  }

  async function run() {
    setBusy(true);
    setError(null);
    setServed(null);
    setStage("Checking for a GGUF export…");
    try {
      let r = await requestDeploy(jobId);
      if (r.status === 404 && /no GGUF export/i.test(r.data.error ?? "")) {
        await exportModelWithProgress(
          jobId,
          (message, percent) => setStage(`Exporting: ${percent != null ? `${message} ${percent}%` : message}`),
          outtype
        );
        setStage("Starting the deploy…");
        r = await requestDeploy(jobId);
      }
      if (!r.ok) return finish(r.data.error ?? `Deploy rejected (${r.status})`);
      setStage(r.data.message ?? "Deploying…");
      poll();
    } catch (err) {
      finish((err as Error).message || "Deploy failed");
    }
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border bg-surface-2/40 p-2.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`peregrine-type-${jobId}`} className="text-ink-soft">
          Serve on Peregrine (CPU)
        </label>
        <select
          id={`peregrine-type-${jobId}`}
          value={outtype}
          disabled={busy}
          onChange={(e) => setOuttype(e.target.value as OutType)}
          title="GGUF type, used only when the fine-tune has not been exported yet"
          className="rounded-md border border-input bg-background px-2 py-1 text-[12px]"
        >
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={run}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Cpu className="size-3.5" aria-hidden />}
          Serve on Peregrine
        </Button>
      </div>
      {stage ? <p className="text-ink-soft">{stage}</p> : null}
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
      {served ? (
        <p className="text-ink">
          Peregrine now serves <code className="rounded bg-surface-2 px-1">{served}</code>. Pick it under Peregrine
          in the Playground; it replaced the model Peregrine served before.
        </p>
      ) : null}
    </div>
  );
}
