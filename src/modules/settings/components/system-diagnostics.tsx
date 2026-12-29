"use client";

import { Activity, CheckCircle2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type DiagnosticsPayload = {
  ts: number;
  runtime: {
    platform: string;
    arch: string;
    nodeVersion: string;
    demoMode: boolean;
    deployerConfigured: boolean;
    dedicatedInspectorUrl: boolean;
  };
  swap: {
    totalBytes: number;
    freeBytes: number;
    usedRatio: number;
    warning: boolean;
  } | null;
  capacity: {
    memory: { totalBytes: number; availableBytes: number; allocatableBytes: number };
    cpu: { totalCores: number; load1m: number; load5m: number; load15m: number };
    disk: { totalBytes: number; freeBytes: number; ok: boolean };
    guardrails: { minFreeMemoryGiB: number; maxPeregrineCpus: number; minFreeDiskGiB: number };
  } | null;
  inspector: {
    ok: boolean;
    volumes: { tl: boolean; ollama: boolean; hf: boolean };
    dockerSocketMounted: boolean;
  } | null;
  engines: Array<{
    id: string;
    label: string;
    configured: boolean;
    available: boolean;
    loaded: string | null;
    modelCount: number;
    capabilities: { lora: boolean; reportsVision: boolean; gguf: boolean; metrics: boolean };
  }>;
};

function fmtGiB(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function BoolChip({ ok, yes = "Ready", no = "Absent" }: { ok: boolean; yes?: string; no?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        ok ? "bg-success-soft text-success-bright" : "bg-surface-2 text-ink-soft"
      )}
    >
      {ok ? <CheckCircle2 className="size-3" aria-hidden /> : <XCircle className="size-3" aria-hidden />}
      {ok ? yes : no}
    </span>
  );
}

export function SystemDiagnostics() {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/settings/diagnostics", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Diagnostics returned HTTP ${res.status}`);
        return (await res.json()) as DiagnosticsPayload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setData(payload);
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Diagnostics unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tick]);

  return (
    <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold text-primary">System diagnostics &amp; capability matrix</h2>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setLoading(true);
            setTick((n) => n + 1);
          }}
          disabled={loading}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          Re-probe
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {data && (
        <div className="space-y-4 text-xs">
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg bg-surface-2 p-2.5">
              <dt className="text-ink-soft">Runtime host</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink">
                {data.runtime.platform} / {data.runtime.arch}
              </dd>
              <dd className="font-mono text-[11px] text-ink-soft">Node {data.runtime.nodeVersion}</dd>
            </div>
            <div className="rounded-lg bg-surface-2 p-2.5">
              <dt className="text-ink-soft">Host RAM (avail / total)</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink">
                {data.capacity
                  ? `${fmtGiB(data.capacity.memory.availableBytes)} / ${fmtGiB(data.capacity.memory.totalBytes)}`
                  : "—"}
              </dd>
              <dd className="font-mono text-[11px] text-ink-soft">
                Allocatable: {fmtGiB(data.capacity?.memory.allocatableBytes)}
              </dd>
            </div>
            <div className="rounded-lg bg-surface-2 p-2.5">
              <dt className="text-ink-soft">Disk free / CPU load</dt>
              <dd className="mt-0.5 font-mono font-semibold text-ink">
                {data.capacity ? fmtGiB(data.capacity.disk.freeBytes) : "—"}
              </dd>
              <dd className="font-mono text-[11px] text-ink-soft">
                {data.capacity
                  ? `${data.capacity.cpu.totalCores} cores · load ${data.capacity.cpu.load1m.toFixed(2)}`
                  : "Deployer probe inactive"}
              </dd>
            </div>
            <div className="rounded-lg bg-surface-2 p-2.5">
              <dt className="text-ink-soft">Linux swap usage</dt>
              <dd className={cn("mt-0.5 font-mono font-semibold", data.swap?.warning ? "text-warning" : "text-ink")}>
                {data.swap ? `${Math.round(data.swap.usedRatio * 100)}% used` : "—"}
              </dd>
              <dd className="font-mono text-[11px] text-ink-soft">
                {data.swap ? `${fmtGiB(data.swap.freeBytes)} free of ${fmtGiB(data.swap.totalBytes)}` : "Not reported"}
              </dd>
            </div>
          </dl>

          {data.swap?.warning && (
            <div className="flex items-start gap-2 rounded-md border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Host swap is above 85% utilization. Avoid starting large model loads or unbudgeted background jobs
                without checking free RAM first.
              </span>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-hairline p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-ink">Model Inspector read-only boundary</h3>
              <span className="font-mono text-[11px] text-ink-soft">
                {data.runtime.dedicatedInspectorUrl ? "Dedicated inspector URL" : "Shared deployer fallback"}
              </span>
            </div>
            {data.inspector ? (
              <div className="flex flex-wrap gap-2">
                <BoolChip ok={data.inspector.volumes.ollama} yes="ollama_data :ro" no="ollama_data missing" />
                <BoolChip ok={data.inspector.volumes.tl} yes="tl_data :ro" no="tl_data missing" />
                <BoolChip ok={data.inspector.volumes.hf} yes="hf_cache :ro" no="hf_cache optional/absent" />
                <BoolChip
                  ok={!data.inspector.dockerSocketMounted}
                  yes="No Docker socket (isolated)"
                  no="Docker socket present on inspector"
                />
              </div>
            ) : (
              <p className="text-ink-soft">Inspector probe inactive in this environment.</p>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-hairline">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-2 text-[11px] text-ink-soft">
                <tr>
                  <th className="p-2">Engine</th>
                  <th className="p-2">Status</th>
                  <th className="p-2 text-right">Models</th>
                  <th className="p-2">GGUF</th>
                  <th className="p-2">LoRA</th>
                  <th className="p-2">Vision</th>
                  <th className="p-2">/metrics</th>
                </tr>
              </thead>
              <tbody>
                {data.engines.map((e) => (
                  <tr key={e.id} className="border-t border-hairline">
                    <td className="p-2 font-medium text-ink">{e.label}</td>
                    <td className="p-2">
                      <BoolChip
                        ok={e.configured && e.available}
                        yes="Online"
                        no={e.configured ? "Offline" : "Standby"}
                      />
                    </td>
                    <td className="p-2 text-right font-mono">{e.modelCount}</td>
                    <td className="p-2 font-mono">{e.capabilities.gguf ? "Yes" : "—"}</td>
                    <td className="p-2 font-mono">{e.capabilities.lora ? "Yes" : "—"}</td>
                    <td className="p-2 font-mono">{e.capabilities.reportsVision ? "Yes" : "—"}</td>
                    <td className="p-2 font-mono">{e.capabilities.metrics ? "Yes" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
