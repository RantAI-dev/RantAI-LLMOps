"use client";

import { Cpu, RefreshCw, Server } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type { ConsoleEngineRow } from "@/app/api/serve/console/route";
import { cn } from "@/lib/utils";

type ConsolePayload = {
  ts: number;
  engines: ConsoleEngineRow[];
  sample: boolean;
};

function fmtBytes(n: number | null): string {
  if (!n || n <= 0) return "—";
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GiB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MiB`;
  return `${n} B`;
}

const fmtPct = (v: number | null): string => (v === null ? "—" : `${Math.round(v * 100)}%`);
const fmtMs = (ms: number | null): string => (ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

export function RuntimeConsole() {
  const [data, setData] = useState<ConsolePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/serve/console", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Runtime console returned HTTP ${res.status}`);
        return (await res.json()) as ConsolePayload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setData(payload);
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Runtime console unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setReloadTick((n) => n + 1);
    }, 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh]);

  const triggerReload = () => {
    setLoading(true);
    setError("");
    setReloadTick((n) => n + 1);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-ink-soft">
          Read-only view of configured inference engines, resident models, context budgets, KV/prefix cache, and LoRA
          slots via authenticated LLMOps adapters.
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-ink-soft">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            Auto-refresh (10 s)
          </label>
          <Button variant="outline" size="sm" onClick={triggerReload} disabled={loading}>
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {data && (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.engines.map((e) => (
            <section key={e.id} className="space-y-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Server className="size-4 text-primary" aria-hidden />
                    <h2 className="text-sm font-semibold text-ink">{e.label}</h2>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                        !e.configured
                          ? "bg-surface-2 text-ink-soft"
                          : e.available
                            ? "bg-success-soft text-success-bright"
                            : "bg-danger-soft text-danger"
                      )}
                    >
                      {!e.configured ? "Standby" : e.available ? "Online" : "Offline"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">{e.blurb}</p>
                </div>
                <div className="flex flex-wrap gap-1 text-[10px]">
                  {e.capabilities.gguf && <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono">GGUF</span>}
                  {e.capabilities.lora && <span className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-primary">LoRA</span>}
                  {e.capabilities.reportsVision && <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono">Vision</span>}
                  {e.capabilities.metrics && <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono">/metrics</span>}
                </div>
              </div>

              {e.baseModel && (
                <p className="text-xs text-ink-soft">
                  Base model: <span className="font-mono text-ink">{e.baseModel}</span>
                </p>
              )}

              {e.metrics && (
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-3 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-[10px] uppercase text-ink-faint">Running / Queue</div>
                    <div className="font-mono font-semibold">
                      {e.metrics.running} / {e.metrics.waiting}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-ink-faint">KV cache</div>
                    <div className="font-mono font-semibold">{fmtPct(e.metrics.kvCacheUsage)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-ink-faint">Prefix hit</div>
                    <div className="font-mono font-semibold">{fmtPct(e.metrics.prefixCacheHitRate)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-ink-faint">Avg TTFT</div>
                    <div className="font-mono font-semibold">{fmtMs(e.metrics.avgTtftMs)}</div>
                  </div>
                  {e.metrics.loraSlots && (
                    <div className="col-span-2 text-[11px] text-ink-soft">
                      LoRA slots: <span className="font-mono">{e.metrics.loraSlots.used}/{e.metrics.loraSlots.total}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-ink">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="size-3.5 text-ink-soft" aria-hidden />
                    Resident / served models ({e.loadedModels.length})
                  </span>
                  <span className="text-[11px] font-normal text-ink-soft">
                    {e.availableModels.length} total available
                  </span>
                </div>
                {e.loadedModels.length ? (
                  <div className="overflow-x-auto rounded border border-hairline">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-surface-2 text-[11px] text-ink-soft">
                          <th className="p-1.5">Model</th>
                          <th className="p-1.5 text-right">Context</th>
                          <th className="p-1.5 text-right">Size / VRAM</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.loadedModels.map((m) => (
                          <tr key={m.name} className="border-t border-hairline font-mono text-[11px]">
                            <td className="max-w-52 break-all p-1.5">{m.name}</td>
                            <td className="p-1.5 text-right">{m.contextLength ? m.contextLength.toLocaleString("en-US") : "—"}</td>
                            <td className="p-1.5 text-right">
                              {m.sizeVramBytes ? `${fmtBytes(m.sizeVramBytes)} VRAM` : fmtBytes(m.sizeBytes)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-ink-soft">No model currently resident in memory on this engine.</p>
                )}
              </div>

              {e.availableModels.length > e.loadedModels.length && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-ink-soft">
                    Show all {e.availableModels.length} available models
                  </summary>
                  <ul className="mt-1.5 max-h-40 space-y-1 overflow-auto font-mono text-[11px]">
                    {e.availableModels.map((m) => (
                      <li key={m.id} className="flex justify-between gap-2 border-t border-hairline pt-1">
                        <span className="break-all">{m.id}</span>
                        <span className="shrink-0 text-ink-soft">
                          {m.contextLength ? `ctx ${m.contextLength}` : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
