/** Pure helpers for the CPU / Edge tab: number formatting and the grouping of benchmark rows by model. */
import { benchGroupKey, type CpuBenchRecordBody } from "@/lib/cpu-bench";
import { formatGiB } from "@/lib/engine-deployer-types";

export type BenchRow = CpuBenchRecordBody & { id: string };

export function fmtRate(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return n >= 100 ? n.toFixed(0) : n.toFixed(1);
}

export function fmtMs(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`;
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return "—";
  return n >= 1024 ** 3 ? formatGiB(n, 1) : `${Math.round(n / 1024 ** 2)} MiB`;
}

export type RamCell = {
  bytes: number | null;
  /** estimate: weights + working memory; measured: the old container reading (page cache dependent); none: nothing recorded. */
  kind: "estimate" | "measured" | "none";
  tooltip: string;
};

/**
 * What the RAM column shows. New box results carry `ramNeededBytes` (file size + peak anonymous memory); results
 * stored before v0.59.1 only have the container reading, which swings with the page cache, so it is marked as such.
 */
export function ramCell(r: Pick<CpuBenchRecordBody, "model" | "result">): RamCell {
  const need = r.result.ramNeededBytes;
  if (need && need > 0) {
    const anon = r.result.peakAnonBytes;
    return {
      bytes: need,
      kind: "estimate",
      tooltip: `Estimate of the RAM an edge machine needs: the model weights (${fmtBytes(r.model.fileBytes)}, must stay resident for good speed) plus the working memory the benchmark used (${fmtBytes(anon)}: KV cache and buffers).`,
    };
  }
  const legacy = r.result.peakRamBytes;
  if (legacy && legacy > 0) {
    return {
      bytes: legacy,
      kind: "measured",
      tooltip: "Container memory measured by an older version. It can read low, because the model file's page cache is not always counted. Run the benchmark again for the RAM estimate.",
    };
  }
  return { bytes: null, kind: "none", tooltip: "No memory was recorded (results pasted from another machine have none)." };
}

export function fmtPct(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`;
}

/** The delta between the CPU run and the reference run in percentage points, signed ("−2.5 pts"). */
export function fmtDeltaPts(cpu: number, ref: number): string {
  const d = (cpu - ref) * 100;
  if (Math.abs(d) < 0.05) return "±0.0 pts";
  return `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts`;
}

export function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** How "when" reads in a machine card: "just now", "4 min ago", "3 h ago", "2 d ago". */
export function fmtAgo(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function machineKey(m: CpuBenchRecordBody["machine"]): string {
  return m.kind === "box" ? "box" : m.machineId;
}

export function machineName(m: CpuBenchRecordBody["machine"]): string {
  return m.kind === "box" ? "This box" : m.name;
}

export type MarkedRow = BenchRow & { fastest: boolean; bestAccuracy: boolean };
export type BenchGroup = { key: string; title: string; rows: MarkedRow[] };

/** A quant's place when the sizes are not known: smallest/fastest first. */
const QUANT_ORDER = ["Q2", "Q3", "Q4", "Q5", "Q6", "Q8", "F16", "BF16", "F32"];
const quantRank = (q: string | null) => {
  if (!q) return QUANT_ORDER.length;
  const i = QUANT_ORDER.findIndex((p) => q.startsWith(p) || q.startsWith(`I${p}`));
  return i === -1 ? QUANT_ORDER.length : i;
};

/**
 * Group results by model so the quantisations of one model sit next to each other (Q4_K_M, Q8_0, F16),
 * newest model first. Within a group the rows are ordered by machine (this box first), then by quant.
 * "Fastest" is the highest decode speed and "best accuracy" the highest CPU score, each judged only against
 * rows from the same machine, because speeds from different machines are not comparable.
 */
export function groupBenchmarks(records: BenchRow[]): BenchGroup[] {
  const groups = new Map<string, BenchRow[]>();
  for (const r of records) {
    const k = benchGroupKey(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: BenchGroup[] = [];
  for (const [key, rows] of groups) {
    const fastestBy = new Map<string, number>();
    const bestBy = new Map<string, number>();
    for (const r of rows) {
      const m = machineKey(r.machine);
      fastestBy.set(m, Math.max(fastestBy.get(m) ?? 0, r.result.decodeTokS));
      if (r.accuracy) bestBy.set(m, Math.max(bestBy.get(m) ?? -1, r.accuracy.cpuScore));
    }
    const sameMachineCount = (m: string) => rows.filter((r) => machineKey(r.machine) === m).length;
    const marked = rows
      .map((r): MarkedRow => {
        const m = machineKey(r.machine);
        const many = sameMachineCount(m) > 1;
        return {
          ...r,
          fastest: many && r.result.decodeTokS === fastestBy.get(m),
          bestAccuracy: r.accuracy !== undefined && r.accuracy.cpuScore === bestBy.get(m) && rows.filter((x) => machineKey(x.machine) === m && x.accuracy).length > 1,
        };
      })
      .sort((a, b) => {
        const ma = a.machine.kind === "box" ? 0 : 1;
        const mb = b.machine.kind === "box" ? 0 : 1;
        if (ma !== mb) return ma - mb;
        if (machineKey(a.machine) !== machineKey(b.machine)) return machineName(a.machine).localeCompare(machineName(b.machine));
        const qa = quantRank(a.model.quant);
        const qb = quantRank(b.model.quant);
        if (qa !== qb) return qa - qb;
        return b.createdAt - a.createdAt;
      });
    out.push({ key, title: rows[0].model.hfRepo ?? rows[0].model.fineTuneTag ?? rows[0].model.label, rows: marked });
  }
  return out.sort((a, b) => Math.max(...b.rows.map((r) => r.createdAt)) - Math.max(...a.rows.map((r) => r.createdAt)));
}
