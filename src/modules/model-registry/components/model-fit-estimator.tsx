"use client";

import { Cpu, HardDrive } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { CapacityApiResponse, HostCapacity } from "@/lib/engine-deployer-types";
import {
  estimateModelFit,
  extractArchDimensions,
  parseSizeToBytes,
} from "@/lib/model-fit";
import { panelClassName } from "@/modules/model-registry/constants/model-registry-ui";
import { TechnicalDetails } from "@/modules/model-registry/components/model-inspect-ui";
import type { RegistryModel } from "@/modules/model-registry/types";
import { cn } from "@/lib/utils";

type HeaderFactsResponse = {
  format?: string;
  fileBytes?: string;
  architecture?: string | null;
  architectureFacts?: Array<{ key: string; value: string }>;
};

const WEIGHT_SOURCE_LABEL: Record<string, string> = {
  "inspected-file": "from file",
  "registry-metadata": "from registry",
  unknown: "unknown size",
};

const CONTEXT_OPTIONS = [2048, 4096, 8192, 16384, 32768, 65536] as const;

function fmtGiB(bytes: number | null): string {
  if (bytes === null || bytes <= 0) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  return `${(bytes / 1024 ** 2).toFixed(0)} MiB`;
}

export function ModelFitEstimator({ model }: { model: RegistryModel }) {
  const [capacity, setCapacity] = useState<HostCapacity | null>(null);
  const [capNote, setCapNote] = useState("");
  const [inspected, setInspected] = useState<HeaderFactsResponse | null>(null);
  const [targetContext, setTargetContext] = useState<number>(
    model.contextLength > 0 ? Math.min(8192, model.contextLength) : 4096
  );
  const [kvDtypeBytes, setKvDtypeBytes] = useState<1 | 2>(2);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/serve/capacity", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<CapacityApiResponse>) : null))
      .then((d) => {
        if (controller.signal.aborted || !d) return;
        if (d.capacity) setCapacity(d.capacity);
        else setCapNote(d.error || "Host capacity probe inactive on this environment.");
      })
      .catch(() => {
        if (!controller.signal.aborted) setCapNote("Host capacity probe unavailable.");
      });

    fetch(`/api/models/inspect?${new URLSearchParams({ modelId: model.id, action: "summary" })}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((r) => (r.ok ? (r.json() as Promise<HeaderFactsResponse>) : null))
      .then((d) => {
        if (!controller.signal.aborted && d?.fileBytes) setInspected(d);
      })
      .catch(() => {
        /* fallback cleanly to registry metadata */
      });

    return () => controller.abort();
  }, [model.id]);

  const result = useMemo(() => {
    const inspectedBytes = inspected?.fileBytes ? Number(inspected.fileBytes) : null;
    const registryBytes = parseSizeToBytes(model.totalModelSize);
    const weightBytes =
      inspectedBytes && Number.isFinite(inspectedBytes) && inspectedBytes > 0
        ? inspectedBytes
        : registryBytes;
    const weightSource =
      inspectedBytes && Number.isFinite(inspectedBytes) && inspectedBytes > 0
        ? ("inspected-file" as const)
        : registryBytes !== null
          ? ("registry-metadata" as const)
          : ("unknown" as const);

    const dims = extractArchDimensions(inspected?.architecture, inspected?.architectureFacts);
    return estimateModelFit({
      weightBytes,
      weightSource,
      format: inspected?.format || model.modelFormat || "Unknown",
      dims,
      targetContext,
      kvDtypeBytes,
      capacity,
    });
  }, [inspected, model.totalModelSize, model.modelFormat, targetContext, kvDtypeBytes, capacity]);

  const badgeCls =
    result.verdict === "fits"
      ? "bg-success-soft text-success-bright"
      : result.verdict === "tight"
        ? "bg-warning-soft text-warning"
        : result.verdict === "exceeds"
          ? "bg-danger-soft text-danger"
          : "bg-surface-2 text-ink-soft";

  return (
    <section className={cn(panelClassName, "space-y-4 p-4")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Cpu className="size-4 text-primary" aria-hidden />
            Hardware fit &amp; engine compatibility
          </h4>
          <p className="mt-0.5 text-xs text-ink-soft">
            <strong>Estimate</strong> of whether this model fits in this server’s memory. Not a measured benchmark.
          </p>
        </div>
        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", badgeCls)}>
          {result.verdictLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs">
        <label className="flex items-center gap-2">
          <span className="text-ink-soft">Target context</span>
          <select
            aria-label="Target context length for fit estimation"
            value={targetContext}
            onChange={(e) => setTargetContext(Number(e.target.value))}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-ink"
          >
            {CONTEXT_OPTIONS.map((ctx) => (
              <option key={ctx} value={ctx}>
                {ctx.toLocaleString("en-US")} tokens
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2">
          <span className="text-ink-soft">Cache precision</span>
          <select
            aria-label="KV cache precision"
            value={kvDtypeBytes}
            onChange={(e) => setKvDtypeBytes(Number(e.target.value) as 1 | 2)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-ink"
          >
            <option value={2}>FP16 / BF16 (2 B)</option>
            <option value={1}>FP8 / Q8 (1 B)</option>
          </select>
        </label>
      </div>

      <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg bg-surface-2 p-2.5">
          <dt className="text-ink-soft">Model weights ({WEIGHT_SOURCE_LABEL[result.weightSource] ?? result.weightSource})</dt>
          <dd className="mt-0.5 font-mono text-sm font-semibold text-ink">{fmtGiB(result.weightBytes)}</dd>
        </div>
        <div className="rounded-lg bg-surface-2 p-2.5">
          <dt className="text-ink-soft">Est. chat memory (1 request)</dt>
          <dd className="mt-0.5 font-mono text-sm font-semibold text-ink">{fmtGiB(result.kvCacheBytes)}</dd>
        </div>
        <div className="rounded-lg bg-surface-2 p-2.5">
          <dt className="text-ink-soft">Est. total needed</dt>
          <dd className="mt-0.5 font-mono text-sm font-semibold text-ink">{fmtGiB(result.totalEstimatedBytes)}</dd>
        </div>
        <div className="rounded-lg bg-surface-2 p-2.5">
          <dt className="flex items-center gap-1 text-ink-soft">
            <HardDrive className="size-3" aria-hidden />
            Server memory free / usable
          </dt>
          <dd className="mt-0.5 font-mono text-sm font-semibold text-ink">
            {fmtGiB(result.hostAvailableBytes)} / {fmtGiB(result.hostAllocatableBytes)}
          </dd>
        </div>
      </dl>

      {capNote && <p className="text-[11px] text-ink-soft">{capNote}</p>}
      <TechnicalDetails>
        <p>
          <strong>Estimated</strong> from actual artifact size, header dimensions (when present), and live host memory —
          not a guaranteed runtime benchmark. Weights source: {result.weightSource}. Est. KV cache is for 1 sequence;
          total includes overhead; host memory is available / allocatable.
        </p>
        <p>
          KV formula: <span className="font-mono">{result.kvFormulaNote}</span>
        </p>
      </TechnicalDetails>

      <div className="overflow-x-auto rounded border border-hairline">
        <table className="w-full text-left text-xs">
          <thead className="bg-surface-2 text-[11px] text-ink-soft">
            <tr>
              <th className="p-2">Engine</th>
              <th className="p-2">Format compatibility</th>
              <th className="p-2">Notes</th>
            </tr>
          </thead>
          <tbody>
            {result.engines.map((row) => (
              <tr key={row.engine} className="border-t border-hairline">
                <td className="p-2 font-medium text-ink">{row.engine}</td>
                <td className="p-2">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium",
                      row.status === "compatible"
                        ? "bg-success-soft text-success-bright"
                        : row.status === "conversion-needed"
                          ? "bg-warning-soft text-warning"
                          : "bg-surface-2 text-ink-soft"
                    )}
                  >
                    {row.status === "compatible"
                      ? "Compatible"
                      : row.status === "conversion-needed"
                        ? "Conversion needed"
                        : "Inspect required"}
                  </span>
                </td>
                <td className="p-2 text-ink-soft">{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
