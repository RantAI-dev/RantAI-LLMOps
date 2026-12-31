"use client";

import dynamic from "next/dynamic";
import { RefreshCw, Trophy } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { EChartsCoreOption } from "echarts/core";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LeaderboardEntry, LeaderboardSource } from "@/lib/benchmark-leaderboard";
import { cn } from "@/lib/utils";

const EChartsCanvas = dynamic(
  () => import("@/components/ui/echarts-canvas").then((m) => m.EChartsCanvas),
  {
    ssr: false,
    loading: () => <div className="h-[240px] w-full animate-pulse rounded-md bg-surface-2" />,
  }
);

type SortKey = "score" | "speed" | "ttft" | "recent";

const SOURCE_LABELS: Record<LeaderboardSource, string> = {
  "lm-eval": "LM-Eval",
  "cpu-bench": "CPU Bench",
  grounding: "Grounding",
};

function fmtRam(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "—";
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

export function BenchmarkLeaderboard() {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [sample, setSample] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [source, setSource] = useState<"all" | LeaderboardSource>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("score");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/evals/leaderboard", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Leaderboard returned HTTP ${res.status}`);
        return (await res.json()) as { entries: LeaderboardEntry[]; sample: boolean };
      })
      .then((d) => {
        if (!controller.signal.aborted) {
          setEntries(d.entries ?? []);
          setSample(Boolean(d.sample));
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Leaderboard unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = entries.filter(
      (e) =>
        (source === "all" || e.source === source) &&
        (!q || e.model.toLowerCase().includes(q) || e.suite.toLowerCase().includes(q))
    );
    return [...list].sort((a, b) => {
      if (sort === "score") return (b.primaryScore ?? -1) - (a.primaryScore ?? -1);
      if (sort === "speed") return (b.decodeTokS ?? -1) - (a.decodeTokS ?? -1);
      if (sort === "ttft") return (a.ttftMs ?? Number.MAX_SAFE_INTEGER) - (b.ttftMs ?? Number.MAX_SAFE_INTEGER);
      return b.timestamp - a.timestamp;
    });
  }, [entries, source, search, sort]);

  const chartOption = useMemo<EChartsCoreOption>(() => {
    const scored = filtered.filter((e) => e.primaryScore !== null).slice(0, 12);
    const scatter = scored.filter((e) => e.decodeTokS !== null);
    if (scatter.length >= 2) {
      return {
        tooltip: {
          trigger: "item",
          formatter: (p: { data?: { name?: string; value?: [number, number]; suite?: string } }) =>
            `${p.data?.name ?? ""}<br/>${p.data?.suite ?? ""}<br/>Speed: ${p.data?.value?.[0]} tok/s · Score: ${p.data?.value?.[1]}%`,
        },
        grid: { left: 52, right: 24, top: 24, bottom: 38 },
        xAxis: {
          type: "value",
          name: "Decode tok/s",
          nameLocation: "middle",
          nameGap: 24,
          axisLabel: { color: "#64748b", fontSize: 11 },
        },
        yAxis: {
          type: "value",
          name: "Score (%)",
          max: 100,
          axisLabel: { color: "#64748b", fontSize: 11 },
        },
        series: [
          {
            type: "scatter",
            symbolSize: 12,
            itemStyle: { color: "#2563eb" },
            data: scatter.map((e) => ({
              name: e.model,
              suite: e.suite,
              value: [e.decodeTokS, e.primaryScore],
            })),
          },
        ],
      };
    }
    return {
      tooltip: { trigger: "axis" },
      grid: { left: 160, right: 28, top: 16, bottom: 24 },
      xAxis: { type: "value", max: 100, axisLabel: { color: "#64748b", fontSize: 11 } },
      yAxis: {
        type: "category",
        data: scored.map((e) => `${e.model.slice(0, 22)} (${e.suite.slice(0, 12)})`),
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      series: [
        {
          type: "bar",
          data: scored.map((e) => e.primaryScore),
          itemStyle: { color: "#2563eb", borderRadius: [0, 3, 3, 0] },
        },
      ],
    };
  }, [filtered]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter model or suite…"
          className="h-9 max-w-[220px]"
        />
        <select
          aria-label="Filter leaderboard by source"
          value={source}
          onChange={(e) => setSource(e.target.value as "all" | LeaderboardSource)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-ink"
        >
          <option value="all">All sources</option>
          <option value="lm-eval">LM-Eval</option>
          <option value="cpu-bench">CPU Bench</option>
          <option value="grounding">Grounding</option>
        </select>
        <select
          aria-label="Sort leaderboard"
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm text-ink"
        >
          <option value="score">Highest score</option>
          <option value="speed">Fastest tok/s</option>
          <option value="ttft">Lowest TTFT</option>
          <option value="recent">Most recent</option>
        </select>
        {sample && (
          <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-medium text-warning">
            Demo sample data
          </span>
        )}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => {
            setLoading(true);
            setReloadTick((n) => n + 1);
          }}
          disabled={loading}
        >
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {filtered.some((e) => e.primaryScore !== null) && (
        <section className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-2 flex items-center gap-1.5">
            <Trophy className="size-4 text-primary" aria-hidden />
            <h2 className="text-sm font-semibold text-ink">Quality vs speed overview</h2>
          </div>
          <p className="mb-2 text-xs text-ink-soft">
            Compare runs only when suite, coverage, dtype/quant, and error flags match. Runs with partial coverage or
            missing stderr are flagged below.
          </p>
          <EChartsCanvas
            option={chartOption}
            height={240}
            ariaLabel="Chart comparing model benchmark scores and observed decoding throughput"
          />
        </section>
      )}

      <section className="rounded-xl border border-border bg-surface p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-ink-soft">
                <th className="p-2">Source</th>
                <th className="p-2">Model</th>
                <th className="p-2">Suite</th>
                <th className="p-2 text-right">Score</th>
                <th className="p-2 text-right">tok/s</th>
                <th className="p-2 text-right">TTFT</th>
                <th className="p-2 text-right">Peak RAM</th>
                <th className="p-2">Comparability contract</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-t border-hairline">
                  <td className="p-2">
                    <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">
                      {SOURCE_LABELS[e.source]}
                    </span>
                  </td>
                  <td className="max-w-52 break-all p-2 font-mono text-ink">{e.model}</td>
                  <td className="p-2 text-ink-soft">
                    <div>{e.suite}</div>
                    <div className="font-mono text-[10px] text-ink-faint">
                      {[e.engine, e.dtypeOrQuant, e.samples ? `n=${e.samples}` : null].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </td>
                  <td className="whitespace-nowrap p-2 text-right font-mono tabular-nums">
                    {e.primaryScore !== null ? (
                      <>
                        <strong>{e.primaryScore.toFixed(1)}%</strong>
                        {e.stderr !== null ? <span className="text-ink-soft"> ±{e.stderr.toFixed(1)}</span> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="p-2 text-right font-mono tabular-nums">
                    {e.decodeTokS !== null ? `${e.decodeTokS.toFixed(1)}` : "—"}
                  </td>
                  <td className="p-2 text-right font-mono tabular-nums">
                    {e.ttftMs !== null ? `${e.ttftMs} ms` : "—"}
                  </td>
                  <td className="p-2 text-right font-mono tabular-nums">{fmtRam(e.peakRamBytes)}</td>
                  <td className="p-2">
                    {e.comparabilityFlags.length ? (
                      <div className="flex flex-wrap gap-1">
                        {e.comparabilityFlags.map((flag) => (
                          <span
                            key={flag}
                            className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] text-warning"
                          >
                            {flag}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="rounded bg-success-soft px-1.5 py-0.5 text-[10px] text-success-bright">
                        Full contract
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && loading && (
            <p role="status" className="flex items-center justify-center gap-2 py-8 text-xs text-ink-soft">
              <RefreshCw className="size-3.5 animate-spin" aria-hidden />
              Loading benchmark runs…
            </p>
          )}
          {!filtered.length && !loading && (
            <p className="py-8 text-center text-xs text-ink-soft">
              No completed benchmark runs match the current filters.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
