"use client";

import dynamic from "next/dynamic";
import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts/core";

import { Button } from "@/components/ui/button";
import { hasEngineLoadData } from "@/lib/engine-history-util";
import type { EngineHistoryPoint } from "@/lib/engine-metrics-history";
import type { AnalyticsWindow, TracesAnalytics } from "@/lib/traces-analytics";
import { cn } from "@/lib/utils";

const EChartsCanvas = dynamic(
  () => import("@/components/ui/echarts-canvas").then((m) => m.EChartsCanvas),
  {
    ssr: false,
    loading: () => <div className="h-[260px] w-full animate-pulse rounded-md bg-surface-2" />,
  }
);

type AnalyticsPayload = {
  analytics: TracesAnalytics;
  engineHistory: EngineHistoryPoint[];
  sample: boolean;
};

const selectCls =
  "h-9 rounded-md border border-input bg-background px-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

const WINDOWS: Array<{ id: AnalyticsWindow; label: string }> = [
  { id: "1h", label: "Last 1 hour" },
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "all", label: "All logged (≤ 5,000)" },
];

const fmtMs = (ms: number | null): string =>
  ms === null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
const fmtNum = (n: number): string => new Intl.NumberFormat("id-ID").format(n);
const fmtTokS = (n: number | null): string => (n === null ? "—" : `${n.toFixed(1)} tok/s`);
const fmtPct = (r: number | null): string => (r === null ? "—" : `${Math.round(r * 100)}%`);

function fmtBucketTime(ts: number, window: AnalyticsWindow): string {
  const d = new Date(ts);
  if (window === "1h" || window === "24h") {
    return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit" });
}

function MetricCard({ label, main, sub }: { label: string; main: string; sub: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3.5">
      <div className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-ink">{main}</div>
      <div className="mt-0.5 text-xs tabular-nums text-ink-soft">{sub}</div>
    </div>
  );
}

export function MonitoringAnalytics() {
  const [window, setWindow] = useState<AnalyticsWindow>("24h");
  const [engine, setEngine] = useState("all");
  const [model, setModel] = useState("all");
  const [reloadTick, setReloadTick] = useState(0);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const q = new URLSearchParams({ window, engine, model });
    fetch(`/api/traces/analytics?${q}`, { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Analytics request returned HTTP ${res.status}`);
        return (await res.json()) as AnalyticsPayload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) setData(payload);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Analytics unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [window, engine, model, reloadTick]);

  const triggerReload = () => {
    setLoading(true);
    setError("");
    setReloadTick((n) => n + 1);
  };

  const analytics = data?.analytics;

  const throughputOption = useMemo<EChartsCoreOption>(() => {
    const series = analytics?.series ?? [];
    const labels = series.map((b) => fmtBucketTime(b.ts, window));
    return {
      tooltip: { trigger: "axis" },
      legend: { top: 0, textStyle: { color: "#64748b", fontSize: 11 } },
      grid: { left: 48, right: 54, top: 34, bottom: 28 },
      xAxis: { type: "category", data: labels, axisLabel: { color: "#64748b", fontSize: 11 } },
      yAxis: [
        { type: "value", name: "Reqs", nameTextStyle: { color: "#64748b", fontSize: 11 }, axisLabel: { color: "#64748b", fontSize: 11 } },
        { type: "value", name: "tok/s", nameTextStyle: { color: "#64748b", fontSize: 11 }, axisLabel: { color: "#64748b", fontSize: 11 } },
      ],
      series: [
        { name: "Requests", type: "bar", data: series.map((b) => b.requests), itemStyle: { color: "#3b82f6", borderRadius: [3, 3, 0, 0] } },
        { name: "Errors", type: "bar", data: series.map((b) => b.errors), itemStyle: { color: "#ef4444", borderRadius: [3, 3, 0, 0] } },
        { name: "Avg tok/s", type: "line", yAxisIndex: 1, smooth: true, connectNulls: true, data: series.map((b) => b.avgTokS), itemStyle: { color: "#10b981" } },
      ],
    };
  }, [analytics, window]);

  const latencyOption = useMemo<EChartsCoreOption>(() => {
    const series = analytics?.series ?? [];
    const labels = series.map((b) => fmtBucketTime(b.ts, window));
    return {
      tooltip: { trigger: "axis" },
      legend: { top: 0, textStyle: { color: "#64748b", fontSize: 11 } },
      grid: { left: 56, right: 20, top: 34, bottom: 28 },
      xAxis: { type: "category", data: labels, axisLabel: { color: "#64748b", fontSize: 11 } },
      yAxis: { type: "value", name: "ms", nameTextStyle: { color: "#64748b", fontSize: 11 }, axisLabel: { color: "#64748b", fontSize: 11 } },
      series: [
        { name: "p50 Total (ms)", type: "line", smooth: true, connectNulls: true, data: series.map((b) => b.p50TotalMs), itemStyle: { color: "#6366f1" } },
        { name: "p95 Total (ms)", type: "line", smooth: true, connectNulls: true, data: series.map((b) => b.p95TotalMs), itemStyle: { color: "#f59e0b" } },
        { name: "p50 TTFT (ms)", type: "line", smooth: true, connectNulls: true, data: series.map((b) => b.p50TtftMs), itemStyle: { color: "#06b6d4" } },
      ],
    };
  }, [analytics, window]);

  const engineHistoryOption = useMemo<EChartsCoreOption>(() => {
    const history = data?.engineHistory ?? [];
    const labels = history.map((p) =>
      new Date(p.ts).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    );
    const engineIds = [...new Set(history.flatMap((p) => p.engines.map((e) => e.id)))];
    const palette = ["#2563eb", "#10b981", "#f59e0b", "#a855f7"];
    const kvSeries = engineIds.map((id, i) => {
      const label = history.flatMap((p) => p.engines).find((e) => e.id === id)?.label ?? id;
      return {
        name: `${label} KV %`,
        type: "line",
        smooth: true,
        connectNulls: true,
        itemStyle: { color: palette[i % palette.length] },
        data: history.map((p) => {
          const kv = p.engines.find((e) => e.id === id)?.kvCacheUsage;
          return kv === null || kv === undefined ? null : Math.round(kv * 100);
        }),
      };
    });
    const outSeries = engineIds.map((id, i) => {
      const label = history.flatMap((p) => p.engines).find((e) => e.id === id)?.label ?? id;
      return {
        name: `${label} tok/s`,
        type: "line",
        yAxisIndex: 1,
        smooth: true,
        connectNulls: true,
        lineStyle: { type: "dashed" },
        itemStyle: { color: palette[(i + 2) % palette.length] },
        data: history.map((p) => p.engines.find((e) => e.id === id)?.outTokS ?? null),
      };
    });
    return {
      tooltip: { trigger: "axis" },
      legend: { top: 0, textStyle: { color: "#64748b", fontSize: 11 } },
      grid: { left: 48, right: 54, top: 34, bottom: 28 },
      xAxis: { type: "category", data: labels, axisLabel: { color: "#64748b", fontSize: 11 } },
      yAxis: [
        { type: "value", name: "KV %", max: 100, nameTextStyle: { color: "#64748b", fontSize: 11 }, axisLabel: { color: "#64748b", fontSize: 11 } },
        { type: "value", name: "tok/s", nameTextStyle: { color: "#64748b", fontSize: 11 }, axisLabel: { color: "#64748b", fontSize: 11 } },
      ],
      series: [...kvSeries, ...outSeries],
    };
  }, [data?.engineHistory]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Analytics time window"
          value={window}
          onChange={(e) => {
            setLoading(true);
            setError("");
            setWindow(e.target.value as AnalyticsWindow);
          }}
          className={selectCls}
        >
          {WINDOWS.map((w) => (
            <option key={w.id} value={w.id}>
              {w.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by engine"
          value={engine}
          onChange={(e) => {
            setLoading(true);
            setError("");
            setEngine(e.target.value);
          }}
          className={selectCls}
        >
          <option value="all">All engines</option>
          {(analytics?.engines ?? []).map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by model"
          value={model}
          onChange={(e) => {
            setLoading(true);
            setError("");
            setModel(e.target.value);
          }}
          className={cn(selectCls, "max-w-[260px]")}
        >
          <option value="all">All models</option>
          {(analytics?.models ?? []).map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        {data?.sample && (
          <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-medium text-warning">
            Demo sample data
          </span>
        )}

        <Button variant="outline" size="sm" className="ml-auto" onClick={triggerReload} disabled={loading}>
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          Refresh analytics
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {analytics && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="TTFT (first token)"
              main={fmtMs(analytics.ttftMs.p50)}
              sub={`p50 · p95 ${fmtMs(analytics.ttftMs.p95)} · p99 ${fmtMs(analytics.ttftMs.p99)}`}
            />
            <MetricCard
              label="End-to-end latency"
              main={fmtMs(analytics.totalMs.p50)}
              sub={`p50 · p95 ${fmtMs(analytics.totalMs.p95)} · p99 ${fmtMs(analytics.totalMs.p99)}`}
            />
            <MetricCard
              label="Generation speed"
              main={fmtTokS(analytics.tokS.p50)}
              sub={`p50 · avg ${fmtTokS(analytics.tokS.avg)} · p95 ${fmtTokS(analytics.tokS.p95)}`}
            />
            <MetricCard
              label="Volume & errors"
              main={`${fmtNum(analytics.totalRequests)} reqs`}
              sub={`${fmtNum(analytics.totalTokens)} tokens · ${fmtPct(analytics.errorRate)} errors`}
            />
          </div>

          <section className="rounded-xl border border-border bg-surface p-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Prefill vs decode phase split</h2>
              <span className="text-xs text-ink-soft">
                {analytics.phaseSplit.sampleCount > 0
                  ? `Computed from ${analytics.phaseSplit.sampleCount} requests with measured TTFT & total latency`
                  : "No requests with measured TTFT in this window"}
              </span>
            </div>
            {analytics.phaseSplit.prefillShare !== null && analytics.phaseSplit.decodeShare !== null ? (
              <div className="space-y-2">
                <div className="flex h-3 overflow-hidden rounded-full bg-surface-2">
                  <div
                    className="bg-info-solid"
                    style={{ width: `${Math.round(analytics.phaseSplit.prefillShare * 100)}%` }}
                    title={`Prefill (TTFT): ${fmtMs(analytics.phaseSplit.avgPrefillMs)}`}
                  />
                  <div
                    className="bg-primary"
                    style={{ width: `${Math.round(analytics.phaseSplit.decodeShare * 100)}%` }}
                    title={`Decode: ${fmtMs(analytics.phaseSplit.avgDecodeMs)}`}
                  />
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-ink-soft">
                  <span>
                    Prefill (TTFT): <strong className="text-ink">{fmtMs(analytics.phaseSplit.avgPrefillMs)}</strong> (
                    {fmtPct(analytics.phaseSplit.prefillShare)})
                  </span>
                  <span>
                    Decode: <strong className="text-ink">{fmtMs(analytics.phaseSplit.avgDecodeMs)}</strong> (
                    {fmtPct(analytics.phaseSplit.decodeShare)})
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-ink-soft">
                Phase split displays “—” until requests with both TTFT and total duration are recorded.
              </p>
            )}
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-xl border border-border bg-surface p-4">
              <h2 className="mb-2 text-sm font-semibold text-ink">Throughput &amp; request volume</h2>
              {analytics.series.length ? (
                <EChartsCanvas
                  option={throughputOption}
                  ariaLabel="Bar and line chart of inference requests, errors, and average tokens per second over time"
                />
              ) : (
                <p className="py-10 text-center text-xs text-ink-soft">No inference events in this time window.</p>
              )}
            </section>

            <section className="rounded-xl border border-border bg-surface p-4">
              <h2 className="mb-2 text-sm font-semibold text-ink">Latency distribution (p50 / p95 / TTFT)</h2>
              {analytics.series.length ? (
                <EChartsCanvas
                  option={latencyOption}
                  ariaLabel="Line chart of p50 total latency, p95 total latency, and p50 time to first token over time"
                />
              ) : (
                <p className="py-10 text-center text-xs text-ink-soft">No latency samples in this time window.</p>
              )}
            </section>
          </div>

          <section className="rounded-xl border border-border bg-surface p-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Engine load history (Prometheus /metrics ring buffer)</h2>
              <span className="text-xs text-ink-soft">
                {(data?.engineHistory ?? []).length} snapshot(s) retained in server memory
              </span>
            </div>
            {(data?.engineHistory ?? []).length >= 2 && hasEngineLoadData(data?.engineHistory ?? []) ? (
              <EChartsCanvas
                option={engineHistoryOption}
                height={240}
                ariaLabel="Line chart of engine KV cache utilization percentage and output tokens per second over recent polls"
              />
            ) : (data?.engineHistory ?? []).length >= 1 && !hasEngineLoadData(data?.engineHistory ?? []) ? (
              <p className="py-6 text-xs text-ink-soft">
                No engine metrics yet — vLLM, SGLang and Peregrine report load only while running (Ollama exposes none).
              </p>
            ) : (
              <p className="py-6 text-xs text-ink-soft">
                Waiting for at least two live <code>/metrics</code> snapshots from configured vLLM, SGLang, or Peregrine
                engines (Ollama does not expose Prometheus metrics).
              </p>
            )}
          </section>

          <section className="rounded-xl border border-border bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink">Breakdown by engine &amp; model</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-ink-soft">
                    <th className="p-2">Engine</th>
                    <th className="p-2">Model</th>
                    <th className="p-2 text-right">Requests</th>
                    <th className="p-2 text-right">Errors</th>
                    <th className="p-2 text-right">Avg tok/s</th>
                    <th className="p-2 text-right">p50 TTFT</th>
                    <th className="p-2 text-right">p50 Total</th>
                    <th className="p-2 text-right">p95 Total</th>
                    <th className="p-2 text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.byModel.map((row) => (
                    <tr key={`${row.engine}:${row.model}`} className="border-t border-hairline tabular-nums">
                      <td className="p-2 font-mono">{row.engine}</td>
                      <td className="max-w-72 break-all p-2 font-mono">{row.model}</td>
                      <td className="p-2 text-right">{fmtNum(row.requests)}</td>
                      <td className="p-2 text-right">
                        {row.errors} ({fmtPct(row.errorRate)})
                      </td>
                      <td className="p-2 text-right">{fmtTokS(row.avgTokS)}</td>
                      <td className="p-2 text-right">{fmtMs(row.p50TtftMs)}</td>
                      <td className="p-2 text-right">{fmtMs(row.p50TotalMs)}</td>
                      <td className="p-2 text-right">{fmtMs(row.p95TotalMs)}</td>
                      <td className="p-2 text-right">{fmtNum(row.totalTokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!analytics.byModel.length && (
                <p className="py-6 text-center text-xs text-ink-soft">No model traffic recorded in this window.</p>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
