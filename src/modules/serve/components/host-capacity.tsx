"use client";

import { AlertTriangle, AudioLines, Cpu, HardDrive, MemoryStick, RefreshCw, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/tooltip";
import { formatGiB, type HostCapacity } from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";

type Props = {
  configured: boolean;
  reachable: boolean;
  capacity: HostCapacity | null;
  error: string | null;
  loading: boolean;
  onRefresh: () => void;
};

function pct(part: number, total: number): number {
  if (!total || part <= 0) return 0;
  return Math.min(100, Math.max(0, (part / total) * 100));
}

/**
 * Host capacity & guardrail summary card on `/deploy`.
 * Only shown when `rantai-deployer` is configured (DEPLOYER_URL / DUO_DEPLOYER_URL).
 */
export function HostCapacityPanel({ configured, reachable, capacity, error, loading, onRefresh }: Props) {
  // Hold the panel's place while the first reading loads, so the engine cards below do not jump down.
  if (loading) {
    return (
      <div className="min-h-[200px] rounded-xl border border-border bg-surface p-4" aria-busy="true">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold text-ink">Host capacity & guardrails</h2>
        </div>
        <p className="mt-2 text-[12px] text-ink-soft">Reading the host&apos;s memory, CPU and disk…</p>
        <div className="mt-3 h-3 w-full animate-pulse rounded-full bg-surface-2" />
      </div>
    );
  }
  if (!configured) return null;

  if (!reachable || !capacity) {
    return (
      <div className="rounded-xl border border-warning/40 bg-warning-soft/40 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            <span>Host capacity unavailable</span>
          </div>
          <Button variant="outline" size="xs" onClick={onRefresh}>
            <RefreshCw className="size-3" aria-hidden />
            Retry
          </Button>
        </div>
        <p className="mt-1.5 text-[12px] text-ink-soft">
          {error ?? "Could not reach rantai-deployer. Start/stop engine controls are paused until it responds."}
        </p>
      </div>
    );
  }

  const { memory, cpu, disk, guardrails } = capacity;
  const speechBytes = memory.speechMemoryBytes ?? 0;
  const speechServices = (capacity.speech ?? []).filter((s) => s.exists);
  /** What one speech service counts against the host: the larger of what it uses and what it reserves, 0 when stopped. */
  const countedBytes = (s: { running: boolean; memoryBytes: number; reservedBytes: number }) => (s.running ? Math.max(s.memoryBytes, s.reservedBytes) : 0);
  const speechParts = speechServices.filter((s) => countedBytes(s) > 0).map((s) => ({ name: s.id === "asr" ? "speech recognition" : "text to speech", bytes: countedBytes(s) }));
  const otherPct = pct(memory.otherHostMemoryBytes, memory.totalBytes);
  const enginesPct = pct(memory.enginesMemoryBytes, memory.totalBytes);
  const allocPct = pct(memory.allocatableBytes, memory.totalBytes);
  const bufferPct = pct(Math.min(memory.reservedBufferBytes, memory.availableBytes), memory.totalBytes);

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold text-ink">Host capacity & guardrails</h2>
          <InfoTip label="About host capacity">
            Live host telemetry from rantai-deployer. Starting an engine is hard-blocked if remaining memory would drop
            below the {guardrails.minFreeMemoryGiB} GiB safety buffer, disk space is below {guardrails.minFreeDiskGiB}{" "}
            GiB, or Peregrine exceeds {guardrails.maxPeregrineCpus} CPU cores.
          </InfoTip>
        </div>
        <Button variant="ghost" size="xs" onClick={onRefresh} title="Refresh host capacity">
          <RefreshCw className="size-3" aria-hidden />
          Refresh
        </Button>
      </div>

      {/* Unified memory segmented bar */}
      <div className="mt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <MemoryStick className="size-3.5 text-ink-soft" aria-hidden />
            Unified memory (RAM / VRAM)
          </span>
          <span className="tabular-nums text-ink-soft">
            <strong className="font-semibold text-ink">{formatGiB(memory.allocatableBytes)}</strong> allocatable ·{" "}
            {formatGiB(memory.usedBytes)} / {formatGiB(memory.totalBytes)} used
          </span>
        </div>

        <div
          className="mt-1.5 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-2"
          role="img"
          aria-label={`Memory usage: ${formatGiB(memory.otherHostMemoryBytes)} other services, ${formatGiB(memory.enginesMemoryBytes)} inference engines${speechBytes > 0 ? ` (including ${speechParts.map((p) => `${formatGiB(p.bytes)} for ${p.name}`).join(", ")})` : ""}, ${formatGiB(memory.allocatableBytes)} allocatable, ${formatGiB(memory.reservedBufferBytes)} safety buffer`}
        >
          {otherPct > 0 ? (
            <div
              className="h-full bg-ink-faint/50"
              style={{ width: `${otherPct}%` }}
              title={`Other host services (OS, Socratic, Agents): ${formatGiB(memory.otherHostMemoryBytes)}`}
            />
          ) : null}
          {enginesPct > 0 ? (
            <div
              className="h-full bg-primary"
              style={{ width: `${enginesPct}%` }}
              title={`LLMOps inference engines: ${formatGiB(memory.enginesMemoryBytes)}${speechBytes > 0 ? ` (including ${speechParts.map((p) => `${p.name} ${formatGiB(p.bytes)}`).join(", ")})` : ""}`}
            />
          ) : null}
          {allocPct > 0 ? (
            <div
              className="h-full bg-success/50"
              style={{ width: `${allocPct}%` }}
              title={`Allocatable for engines: ${formatGiB(memory.allocatableBytes)}`}
            />
          ) : null}
          {bufferPct > 0 ? (
            <div
              className="h-full bg-warning/60"
              style={{ width: `${bufferPct}%` }}
              title={`Mandatory safety buffer: ${guardrails.minFreeMemoryGiB} GiB`}
            />
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-soft">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-ink-faint/50" />
            Other host: <span className="tabular-nums text-ink">{formatGiB(memory.otherHostMemoryBytes)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary" />
            Engines: <span className="tabular-nums text-ink">{formatGiB(memory.enginesMemoryBytes)}</span>
            {speechBytes > 0 ? <span className="text-ink-faint"> (incl. {speechParts.map((p) => `${p.name} ${formatGiB(p.bytes)}`).join(" · ")})</span> : null}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-success/70" />
            Allocatable: <span className="tabular-nums text-ink">{formatGiB(memory.allocatableBytes)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-warning/80" />
            Buffer: <span className="tabular-nums text-ink">{guardrails.minFreeMemoryGiB} GiB min</span>
          </span>
        </div>
      </div>

      {speechServices.length > 0 ? (
        <div className="mt-3 space-y-1.5" data-testid="speech-capacity">
          {speechServices.map((speech) => (
            <div key={speech.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-[12px]">
              <span className="inline-flex items-center gap-1.5 text-ink-soft">
                <AudioLines className="size-3.5" aria-hidden />
                {speech.label}
                {speech.servedName ? <span className="font-mono text-ink">{speech.servedName}</span> : null}
              </span>
              <span className="tabular-nums text-ink">
                {speech.running ? (
                  <>
                    Running · <strong className="font-medium">{formatGiB(countedBytes(speech))}</strong> counted
                    {speech.reservedBytes > 0 ? <span className="text-ink-soft"> ({formatGiB(speech.memoryBytes)} in use, {formatGiB(speech.reservedBytes)} reserved)</span> : null}
                  </>
                ) : (
                  <span className="text-ink-soft">{speech.state === "exited" ? "Stopped" : speech.state}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {/* CPU & Disk summary */}
      <div className="mt-3 grid gap-2 border-t border-border pt-3 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-lg bg-surface-2/60 px-3 py-2 text-[12px]">
          <span className="inline-flex items-center gap-1.5 text-ink-soft">
            <Cpu className="size-3.5" aria-hidden />
            CPU ({cpu.totalCores} cores)
          </span>
          <span className="tabular-nums text-ink">
            load {cpu.load1m.toFixed(2)} · Peregrine cap {cpu.peregrineMaxCores}c
          </span>
        </div>

        <div
          className={cn(
            "flex items-center justify-between rounded-lg px-3 py-2 text-[12px]",
            disk.ok ? "bg-surface-2/60" : "bg-warning-soft text-warning"
          )}
        >
          <span className="inline-flex items-center gap-1.5 text-ink-soft">
            <HardDrive className="size-3.5" aria-hidden />
            Disk free
          </span>
          <span className="tabular-nums text-ink">
            {disk.totalBytes > 0 ? (
              <>
                <strong className="font-medium">{formatGiB(disk.freeBytes)}</strong> / {formatGiB(disk.totalBytes)} ·
                min {guardrails.minFreeDiskGiB} GiB
              </>
            ) : (
              "Unavailable"
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
