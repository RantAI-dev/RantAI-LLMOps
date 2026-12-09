"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardPaste, Gauge, Loader2, Play, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InfoTip } from "@/components/ui/tooltip";
import type { PeregrineBenchStatus } from "@/lib/cpu-bench";
import type { EdgeMachinePublic } from "@/lib/edge-machine-store";
import type { HostCapacity, PeregrineRuntimeConfig } from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";
import { BenchAccuracyDialog } from "@/modules/serve/components/bench-accuracy-dialog";
import { BenchPasteDialog } from "@/modules/serve/components/bench-paste-dialog";
import { BenchRunDialog } from "@/modules/serve/components/bench-run-dialog";
import {
  fmtBytes,
  fmtDate,
  fmtDeltaPts,
  fmtMs,
  fmtPct,
  fmtRate,
  groupBenchmarks,
  machineName,
  ramCell,
  type BenchRow,
} from "@/modules/serve/lib/edge-view";

type Props = {
  benchmarks: BenchRow[];
  loading: boolean;
  error: string | null;
  machines: EdgeMachinePublic[];
  capacity: HostCapacity | null;
  current: PeregrineRuntimeConfig | null;
  run: {
    configured: boolean | null;
    status: PeregrineBenchStatus | null;
    error: string | null;
    active: boolean;
    setStatus: (s: PeregrineBenchStatus) => void;
  };
  onChanged: () => void;
};

const th = "px-2.5 py-2 text-left text-[11px] font-medium whitespace-nowrap text-ink-soft";
const td = "px-2.5 py-1.5 whitespace-nowrap tabular-nums";

/** CPU benchmarks: the run button and its progress, the history table grouped by model, paste and accuracy dialogs. */
export function CpuBenchSection({ benchmarks, loading, error, machines, capacity, current, run, onChanged }: Props) {
  const [runOpen, setRunOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [accuracyRow, setAccuracyRow] = useState<BenchRow | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const groups = useMemo(() => groupBenchmarks(benchmarks), [benchmarks]);

  async function remove(id: string) {
    setRemoving(id);
    try {
      await fetch(`/api/edge/benchmarks?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      onChanged();
    } finally {
      setRemoving(null);
    }
  }

  const status = run.status;
  const failed = status?.phase === "failed" && status.finishedAt !== dismissed;
  const deployerOff = run.configured === false;

  return (
    <section aria-labelledby="cpu-bench-title" className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Gauge className="size-4 text-primary" aria-hidden />
          <h2 id="cpu-bench-title" className="text-sm font-semibold text-ink">
            CPU benchmarks
          </h2>
          <InfoTip label="About CPU benchmarks">
            How fast Peregrine runs a model on a CPU: how quickly it reads a prompt (prefill), how fast it writes (decode), the time to the first word (≈, prompt plus one step), and the memory it
            needs. Run the same model in several sizes (Q4, Q8, F16) to see what each costs. Numbers from this box are this box&apos;s numbers: measure on the target machine and paste the
            result to compare.
          </InfoTip>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setPasteOpen(true)}>
            <ClipboardPaste className="size-3.5" aria-hidden />
            Paste result from another machine
          </Button>
          <Button size="sm" disabled={deployerOff || run.active} onClick={() => setRunOpen(true)} title={deployerOff ? "Needs rantai-deployer (DEPLOYER_URL, DEPLOYER_TOKEN)" : undefined}>
            <Play className="size-3.5" aria-hidden />
            Run benchmark
          </Button>
        </div>
      </div>

      {deployerOff ? (
        <p className="rounded-md bg-warning-soft px-2.5 py-1.5 text-[12px] text-warning">
          Running benchmarks here needs rantai-deployer (set DEPLOYER_URL and DEPLOYER_TOKEN). You can still paste results measured on another machine.
        </p>
      ) : null}

      {run.active && status ? (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-[12px] text-ink">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong className="font-medium">{status.phase === "running" ? "Benchmarking" : status.phase === "copying" ? "Copying the model" : "Downloading the model"}</strong>
            {status.target ? <span className="font-mono"> {status.target.file}</span> : null}
            {status.message ? <span className="text-ink-soft"> — {status.message}</span> : null}
          </span>
        </div>
      ) : null}
      {failed && status ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 break-words">The last benchmark failed: {status.error}</span>
          <button type="button" className="shrink-0 underline" onClick={() => setDismissed(status.finishedAt)}>
            Dismiss
          </button>
        </div>
      ) : null}
      {error ? <p className="text-[12px] text-destructive">{error}</p> : null}

      {loading ? (
        <p className="text-[12px] text-ink-soft">Loading benchmarks…</p>
      ) : groups.length === 0 ? (
        <EmptyState
          icon={Gauge}
          title="No benchmarks yet"
          description="Run one to see how fast a model is on this CPU, or paste a result measured on another machine."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-[12px]">
            <thead className="border-b border-border bg-surface-2/60">
              <tr>
                <th className={th}>Quant</th>
                <th className={th}>Size</th>
                <th className={th}>Prefill tok/s</th>
                <th className={th}>Decode tok/s</th>
                <th className={th} title="Time to read the prompt plus one step: close to, not exactly, the first token">
                  TTFT ≈
                </th>
                <th className={th} title="Estimate for sizing an edge machine: the model weights plus the working memory (KV cache, buffers) the benchmark used">
                  RAM needed (est.)
                </th>
                <th className={th}>Threads</th>
                <th className={th}>CPU tier</th>
                <th className={th}>Accuracy (CPU vs ref)</th>
                <th className={th}>Machine</th>
                <th className={th}>Date</th>
                <th className={th} />
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.key} className="divide-y divide-border border-b border-border last:border-b-0">
                <tr className="bg-surface-2/30">
                  <th colSpan={12} scope="colgroup" className="px-2.5 py-1.5 text-left font-mono text-[12px] font-semibold text-ink">
                    {g.title}
                    <span className="ml-2 font-sans font-normal text-ink-faint">{g.rows.length} result{g.rows.length === 1 ? "" : "s"}</span>
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-2/40">
                    <td className={cn(td, "font-mono")}>{r.model.quant ?? "—"}</td>
                    <td className={td}>{fmtBytes(r.model.fileBytes)}</td>
                    <td className={td}>{fmtRate(r.result.prefillTokS)}</td>
                    <td className={td}>
                      {fmtRate(r.result.decodeTokS)}
                      {r.fastest ? <span className="ml-1.5 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-medium text-success">fastest</span> : null}
                    </td>
                    <td className={td}>{fmtMs(r.result.ttftMsApprox)}</td>
                    <td className={td}>
                      {(() => {
                        const ram = ramCell(r);
                        return (
                          <span title={ram.tooltip}>
                            {fmtBytes(ram.bytes)}
                            {ram.kind === "measured" ? <span className="ml-1 text-[10px] text-ink-faint">(measured, legacy)</span> : null}
                          </span>
                        );
                      })()}
                    </td>
                    <td className={td}>{r.result.threads ?? "—"}</td>
                    <td className={cn(td, "font-mono")}>{r.result.simdTier ?? "—"}</td>
                    <td className={td}>
                      {r.accuracy ? (
                        <span title={`${r.accuracy.metric} on ${r.accuracy.dataset}`}>
                          {fmtPct(r.accuracy.cpuScore)} vs {fmtPct(r.accuracy.refScore)}{" "}
                          <span className={cn("font-medium", r.accuracy.cpuScore >= r.accuracy.refScore ? "text-success" : "text-warning")}>
                            ({fmtDeltaPts(r.accuracy.cpuScore, r.accuracy.refScore)})
                          </span>
                          {r.bestAccuracy ? <span className="ml-1.5 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-medium text-success">best accuracy</span> : null}
                        </span>
                      ) : (
                        <button type="button" className="text-primary hover:underline" onClick={() => setAccuracyRow(r)}>
                          Link accuracy
                        </button>
                      )}
                    </td>
                    <td className={td}>{machineName(r.machine)}</td>
                    <td className={td}>{fmtDate(r.createdAt)}</td>
                    <td className={cn(td, "text-right")}>
                      {r.accuracy ? (
                        <button type="button" className="mr-2 text-[11px] text-ink-soft hover:text-ink hover:underline" onClick={() => setAccuracyRow(r)}>
                          Change link
                        </button>
                      ) : null}
                      <button
                        type="button"
                        aria-label={`Delete the ${r.model.quant ?? r.model.file} result`}
                        disabled={removing === r.id}
                        className="inline-grid size-6 place-items-center rounded text-ink-faint hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                        onClick={() => void remove(r.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {groups.length > 0 && benchmarks.some((b) => b.accuracy) ? (
        <p className="flex items-center gap-1 text-[11px] text-ink-faint">
          <CheckCircle2 className="size-3" aria-hidden />
          Accuracy compares an eval run on Peregrine with a reference run on the same eval set; the difference is in percentage points.
        </p>
      ) : null}

      <BenchRunDialog open={runOpen} onOpenChange={setRunOpen} capacity={capacity} current={current} onStarted={run.setStatus} />
      <BenchPasteDialog open={pasteOpen} onOpenChange={setPasteOpen} machines={machines} onSaved={onChanged} />
      <BenchAccuracyDialog open={accuracyRow !== null} onOpenChange={(o) => !o && setAccuracyRow(null)} row={accuracyRow} onChanged={onChanged} />
    </section>
  );
}
