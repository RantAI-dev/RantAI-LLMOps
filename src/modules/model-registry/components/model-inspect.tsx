"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useModelRegistry } from "@/modules/model-registry/hooks/use-model-registry";
import { fieldClassName, panelClassName } from "@/modules/model-registry/constants/model-registry-ui";
import type { HealthScanResult, Inspection, Sample, TensorInfo } from "@/lib/model-inspector";
import type { LayerMatrix } from "@/lib/model-inspector-visual";
import {
  ArchitectureDiagram,
  inspectGet as get,
  LayerRoleMatrix,
  TensorTreemap,
  TokenizerCard,
  WeightHeatmap,
  WeightProfilePanel,
} from "./model-inspect-visuals";
import { humanBytes, TechnicalDetails } from "./model-inspect-ui";

type Bar = { label: string; bytes: string; count: number; unknown: number };
type Summary = Omit<Inspection, "tensors"> & {
  available: { id: string; name: string }[];
  selected: string;
  dtypeChart: Bar[];
  groupChart: Bar[];
  layerMatrix?: LayerMatrix;
  largest: TensorInfo[];
  dynamic: { supported: false; reason: string };
};
type Page = { tensors: TensorInfo[]; total: number; nextCursor: string | null };
type Comparison = {
  counts: Record<string, number>;
  rows: { name: string; base: TensorInfo | null; candidate: TensorInfo | null; status: string }[];
  total: number;
  nextCursor: string | null;
  candidateInspectionId: string;
  candidateCompleteness: string;
  candidateWarnings: string[];
  metadataDiff: { base: Inspection["metadata"]; candidate: Inspection["metadata"] };
  valueDiff: {
    compared: number;
    nonfinitePairs: number;
    meanAbsoluteDifference: number | null;
    maxAbsoluteDifference: number | null;
    scope: string;
  } | null;
  valueUnsupported: string | null;
  note: string;
};

const number = (v: string) => BigInt(v).toLocaleString("en-US");
const exactBytes = (v: string) => `${number(v)} B`;
// Readable size (e.g. "1.8 GB"); exact byte counts stay in Technical details.
const bytes = (v: string) => humanBytes(Number(v));
// Fixed caveats the inspector attaches to every summary; shown under Technical details, not as warnings.
const SUMMARY_CAVEATS = new Set([
  "File identity uses device/inode/size/mtime/ctime, not a full-content integrity checksum.",
  "Header metadata does not prove inference support or resident RAM.",
]);
const numeric = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumSignificantDigits: 6 });
const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : `${(v * 100).toFixed(2)}%`;
const inputClass = `${fieldClassName} min-w-0`;

function StorageChart({ title, rows, detail }: { title: string; rows: Bar[]; detail?: string }) {
  const max = rows.reduce((n, r) => (BigInt(r.bytes) > n ? BigInt(r.bytes) : n), BigInt(1));
  return (
    <section className={`${panelClassName} min-w-0 p-4`}>
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-xs text-ink-soft">How much of the file each item takes up on disk (not memory use).</p>
      <div className="mb-3">
        <TechnicalDetails>
          {detail && <p>{detail}</p>}
          <p>Known tensor stored bytes (B). Unknown layouts counted separately; not resident RAM.</p>
        </TechnicalDetails>
      </div>
      <table className="w-full text-xs">
        <caption className="sr-only">
          {title}: actual header-derived storage, bytes and unknown tensor counts
        </caption>
        <thead>
          <tr>
            <th scope="col" className="text-left">Group</th>
            <th scope="col" className="text-right">Bytes / tensors</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="max-w-48 break-all py-2 pr-2 text-left font-normal">
                {r.label}
              </th>
              <td className="w-1/2 py-2 text-right tabular-nums">
                <span>
                  {bytes(r.bytes)} / {r.count}
                  {r.unknown ? ` · ${r.unknown} unknown` : ""}
                </span>
                <div aria-hidden="true" className="mt-1 h-2 rounded bg-primary-soft">
                  <div
                    className="h-2 rounded bg-primary"
                    style={{ width: `${Number((BigInt(r.bytes) * BigInt(10000)) / max) / 100}%` }}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No tensor storage available.</p>}
    </section>
  );
}

function TensorDetails({ tensor }: { tensor: TensorInfo }) {
  return (
    <div className="space-y-2">
      <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries({
          Name: tensor.name,
          Shape: `[${tensor.shape.join(", ")}]`,
          "Data type / quantization": tensor.dtype,
          "Number of values": number(tensor.elements),
          "Size on disk": tensor.storedBytes === null ? "Unknown layout" : bytes(tensor.storedBytes),
          Group: tensor.group,
        }).map(([k, v]) => (
          <div key={k}>
            <dt className="text-ink-soft">{k}</dt>
            <dd className="break-all font-mono">{v}</dd>
          </div>
        ))}
      </dl>
      <TechnicalDetails>
        <p className="break-all font-mono">
          Validated file offset: {exactBytes(tensor.offset)} · Source file / shard: {tensor.file}
        </p>
        <p>
          Header dtype / quant, logical elements and logical stored bytes as declared in the file header. GGUF dimensions
          use file order (fastest dimension first); SafeTensors shape uses declared format order. Cross-format
          matching requires identical declared shape; no transpose inferred.
        </p>
      </TechnicalDetails>
    </div>
  );
}

function Histogram({ sample }: { sample: Sample }) {
  const max = Math.max(1, ...sample.histogram.map((b) => b.count));
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-soft">
        Based on a sample of {sample.sampleCount} of {number(sample.totalElements)} values — not the whole tensor.
      </p>
      <dl className="grid gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Smallest", numeric(sample.min)],
          ["Largest", numeric(sample.max)],
          ["Average", numeric(sample.mean)],
          ["Spread (std dev)", numeric(sample.std)],
          ["Near zero (|x|<1e-6)", `${sample.nearZeroCount} (${pct(sample.nearZeroFraction)})`],
          ["Extreme values (>4σ)", String(sample.outlierCount)],
          ["Bits per weight", sample.effectiveBitsPerWeight !== null ? `${sample.effectiveBitsPerWeight.toFixed(2)} bpw` : "—"],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-ink-soft">{k}</dt>
            <dd className="font-mono">{v}</dd>
          </div>
        ))}
      </dl>
      <TechnicalDetails>
        <p>
          Deterministic sample: {sample.sampleCount} of {number(sample.totalElements)} logical elements. {sample.method}.
          Not full model statistics.
        </p>
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            ["Population std", numeric(sample.std)],
            ["RMS", numeric(sample.rms)],
            ["L2 norm (sample)", numeric(sample.l2Norm)],
            ["Outliers (>4σ)", String(sample.outlierCount)],
            ["Effective bpw", sample.effectiveBitsPerWeight !== null ? `${sample.effectiveBitsPerWeight.toFixed(2)} bpw` : "—"],
            ["p05 / p50 / p95", sample.quantiles ? `${numeric(sample.quantiles.p05)} / ${numeric(sample.quantiles.p50)} / ${numeric(sample.quantiles.p95)}` : "—"],
            ["p01 / p99", sample.quantiles ? `${numeric(sample.quantiles.p01)} / ${numeric(sample.quantiles.p99)}` : "—"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      </TechnicalDetails>
      <p className="text-xs">
        Normal values: {sample.finiteCount} · NaN (not a number): {sample.nonfinite.nan} · +Infinity:{" "}
        {sample.nonfinite.positiveInfinity} · −Infinity: {sample.nonfinite.negativeInfinity}
      </p>
      <svg
        role="img"
        aria-label="Histogram of decoded sampled weight values; bar height is sample count"
        viewBox="0 0 600 160"
        className="h-40 w-full border-b border-border"
      >
        <title>Decoded sampled weight histogram</title>
        {sample.histogram.map((b, i) => (
          <rect
            key={i}
            x={i * (600 / sample.histogram.length) + 1}
            y={155 - (b.count / max) * 150}
            width={Math.max(1, 600 / sample.histogram.length - 2)}
            height={(b.count / max) * 150}
            fill="currentColor"
            className="text-primary"
          >
            <title>
              {numeric(b.lower)} to {numeric(b.upper)}: {b.count} sampled values
            </title>
          </rect>
        ))}
      </svg>
      <p className="flex justify-between text-xs">
        <span>{numeric(sample.min)} (decoded value)</span>
        <span>{numeric(sample.max)}</span>
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer">Histogram data table (accessible alternative)</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr>
              <th>Lower value</th>
              <th>Upper value</th>
              <th>Sample count</th>
            </tr>
          </thead>
          <tbody>
            {sample.histogram.map((b, i) => (
              <tr key={i}>
                <td>{numeric(b.lower)}</td>
                <td>{numeric(b.upper)}</td>
                <td>{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function MetadataTable({ rows }: { rows: Inspection["metadata"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr>
            <th className="p-2">Key</th>
            <th className="p-2">Type</th>
            <th className="p-2">Preview</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m, i) => (
            <tr key={i} className="border-t border-border">
              <th scope="row" className="max-w-80 break-all p-2 font-mono font-normal">
                {m.key}
              </th>
              <td className="p-2">{m.type}</td>
              <td className="max-w-96 break-all p-2">
                {m.preview}
                {m.truncated && " (truncated/redacted)"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ModelInspect({ modelId }: { modelId: string }) {
  const { models } = useModelRegistry();
  const [artifactId, updateArtifactId] = useState("");
  const [refresh, updateRefresh] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [dtype, setDtype] = useState("");
  const [group, setGroup] = useState("");
  const [sort, setSort] = useState("name");
  const [cursor, setCursor] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [pageError, setPageError] = useState("");
  const [pageLoading, setPageLoading] = useState(false);
  const [selected, setSelected] = useState<TensorInfo | null>(null);
  const [sample, setSample] = useState<Sample | null>(null);
  const [sampleError, setSampleError] = useState("");
  const [sampling, setSampling] = useState(false);
  const [health, setHealth] = useState<HealthScanResult | null>(null);
  const [healthError, setHealthError] = useState("");
  const [scanningHealth, setScanningHealth] = useState(false);
  const [candidateId, updateCandidateId] = useState("");
  const [candidateSummary, setCandidateSummary] = useState<Summary | null>(null);
  const [candidateArtifact, updateCandidateArtifact] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [compareError, setCompareError] = useState("");
  const [comparing, setComparing] = useState(false);
  const [compareQuery, setCompareQuery] = useState("");
  const [compareHistory, setCompareHistory] = useState<string[]>([]);
  const [compareCursor, setCompareCursor] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    get<Summary>(modelId, { artifactId, action: "summary" }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSummary(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [modelId, artifactId, refresh]);

  useEffect(() => {
    if (!summary) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPageLoading(true);
      setPageError("");
      get<Page>(
        modelId,
        { action: "tensors", artifactId: summary.selected, inspectionId: summary.inspectionId, q, dtype, group, sort, cursor },
        controller.signal
      )
        .then((data) => {
          if (!controller.signal.aborted) setPage(data);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setPageError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setPageLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [modelId, summary, q, dtype, group, sort, cursor]);

  useEffect(() => {
    if (!candidateId) return;
    const controller = new AbortController();
    get<Summary>(candidateId, { action: "summary", artifactId: candidateArtifact }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setCandidateSummary(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setCompareError(e.message);
      });
    return () => controller.abort();
  }, [candidateId, candidateArtifact]);

  const resetInspection = () => {
    setLoading(true);
    setError("");
    setSummary(null);
    setPage(null);
    setSelected(null);
    setSample(null);
    setHealth(null);
    setHealthError("");
    setComparison(null);
    setCursor("");
    setHistory([]);
    setGroup("");
  };
  const setArtifactId = (value: string) => {
    resetInspection();
    updateArtifactId(value);
  };
  const setRefresh = (value: (n: number) => number) => {
    resetInspection();
    updateRefresh(value);
  };
  const resetCandidate = () => {
    setCandidateSummary(null);
    setComparison(null);
    setCompareError("");
    setCompareHistory([]);
  };
  const setCandidateId = (value: string) => {
    resetCandidate();
    updateCandidateId(value);
  };
  const setCandidateArtifact = (value: string) => {
    resetCandidate();
    updateCandidateArtifact(value);
  };
  const filter = (setter: (v: string) => void, value: string) => {
    setter(value);
    setCursor("");
    setHistory([]);
  };
  const chooseTensor = (t: TensorInfo) => {
    setSelected(t);
    setSample(null);
    setSampleError("");
  };

  const selectTensorByName = async (tensorName: string) => {
    const existing = page?.tensors.find((t) => t.name === tensorName) ?? summary?.largest.find((t) => t.name === tensorName);
    if (existing) {
      chooseTensor(existing);
      return;
    }
    if (!summary) return;
    try {
      const res = await get<{ tensor: TensorInfo }>(modelId, {
        action: "tensor",
        artifactId: summary.selected,
        inspectionId: summary.inspectionId,
        tensor: tensorName,
      });
      chooseTensor(res.tensor);
    } catch (e) {
      setSampleError(e instanceof Error ? e.message : "TENSOR_LOOKUP_FAILED");
    }
  };

  const readSample = async () => {
    if (!summary || !selected) return;
    setSampling(true);
    setSample(null);
    setSampleError("");
    try {
      const result = await get<{ sample: Sample }>(modelId, {
        action: "sample",
        artifactId: summary.selected,
        inspectionId: summary.inspectionId,
        tensor: selected.name,
      });
      setSample(result.sample);
    } catch (e) {
      setSampleError(e instanceof Error ? e.message : "Sampling failed");
    } finally {
      setSampling(false);
    }
  };

  const runHealthScan = async () => {
    if (!summary) return;
    setScanningHealth(true);
    setHealthError("");
    try {
      const result = await get<{ health: HealthScanResult }>(modelId, {
        action: "health",
        artifactId: summary.selected,
        inspectionId: summary.inspectionId,
      });
      setHealth(result.health);
    } catch (e) {
      setHealthError(e instanceof Error ? e.message : "Health scan failed");
    } finally {
      setScanningHealth(false);
    }
  };

  const compare = async (next = "", values = false) => {
    if (!summary || !candidateSummary) return;
    setComparing(true);
    setCompareError("");
    try {
      setComparison(
        await get<Comparison>(modelId, {
          action: "compare",
          artifactId: summary.selected,
          inspectionId: summary.inspectionId,
          candidateId,
          candidateArtifactId: candidateSummary.selected,
          candidateInspectionId: candidateSummary.inspectionId,
          q: compareQuery,
          cursor: next,
          tensor: values ? selected?.name : undefined,
        })
      );
      setCompareCursor(next);
    } catch (e) {
      setCompareError(e instanceof Error ? e.message : "Comparison failed");
    } finally {
      setComparing(false);
    }
  };

  const exportSummary = () => {
    if (!summary) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(summary, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "model-inspection-summary.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const isDemoNotice = error === "INSPECTION_UNAVAILABLE_IN_DEMO";

  return (
    <div className="space-y-4 text-sm">
      <section className={`${panelClassName} space-y-3 p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Inspect model</h2>
            <p className="text-xs text-ink-soft">
              A read-only look inside this model’s files. Nothing is run or changed.
            </p>
            <TechnicalDetails>
              <p>Read-only · CPU-only · actual GGUF / SafeTensors files · no inference or model code execution</p>
            </TechnicalDetails>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRefresh((n) => n + 1)}
              disabled={loading || sampling || comparing || scanningHealth}
            >
              Re-read files
            </Button>
            <Button variant="outline" size="sm" onClick={exportSummary} disabled={!summary}>
              Export summary (JSON)
            </Button>
          </div>
        </div>
        {loading && <p role="status">Reading the model file headers…</p>}
        {error && isDemoNotice && (
          <div role="status" className="rounded-md border border-border bg-surface-2 p-3 text-xs text-ink-soft">
            <p className="font-medium text-ink">Static demo environment</p>
            <p className="mt-1">Inspection reads real model files on a server, so it is switched off in the demo.</p>
            <div className="mt-1">
              <TechnicalDetails>
                <p>
                  Artifact inspection reads real self-hosted GGUF and SafeTensors files over read-only volumes and is
                  disabled in the static demo build.
                </p>
              </TechnicalDetails>
            </div>
          </div>
        )}
        {error && !isDemoNotice && (
          <div role="alert">
            <p className="font-mono text-danger">{error}</p>
            <p className="mt-1 text-xs">Couldn’t read this model’s files. No placeholder data is shown.</p>
            <div className="mt-1">
              <TechnicalDetails>
                <p>
                  No fabricated fallback. Verify internal inspector deployment, read-only model volume mounts and
                  current registry entry. Remote backend container-layer files are not automatically available to
                  frontend or inspector.
                </p>
              </TechnicalDetails>
            </div>
          </div>
        )}
        {summary && (
          <label className="block max-w-xl text-xs">
            Model file
            <select
              className={`${inputClass} mt-1 w-full`}
              value={summary.selected}
              onChange={(e) => setArtifactId(e.target.value)}
              disabled={sampling || comparing || scanningHealth}
            >
              {summary.available.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      {summary && (
        <>
          <section className={`${panelClassName} space-y-3 p-4`}>
            <h3 className="font-semibold">Model summary · {summary.completeness}</h3>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries({
                Format: summary.format,
                Architecture: summary.architecture ?? "Unknown from header",
                "File size": bytes(summary.fileBytes),
                Tensors: summary.tensorCount.toLocaleString(),
                "Number of values (not unique parameters)": number(summary.elements),
                "Weights size on disk": bytes(summary.storedBytes),
                "Bits per weight (average)":
                  summary.effectiveBitsPerWeight !== null ? `${summary.effectiveBitsPerWeight.toFixed(2)} bpw` : "—",
                "Tensors with unknown size": String(summary.unknownStorageCount),
                "Metadata entries": String(summary.metadataCount),
              }).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-ink-soft">{k}</dt>
                  <dd className="break-words font-medium">{v}</dd>
                </div>
              ))}
            </dl>
            <details className="text-xs">
              <summary className="cursor-pointer">Technical details</summary>
              <p className="mt-2 text-ink-soft">
                File size = actual file bytes (present files). Number of values = logical elements, not unique trainable
                parameters. Weights size on disk = known tensor stored bytes. Bits per weight = effective bits per
                weight. Tensors with unknown size = unknown storage layout.
              </p>
              <p className="mt-2 font-mono">
                File size: {exactBytes(summary.fileBytes)} · Weights size on disk: {exactBytes(summary.storedBytes)}
              </p>
              <ul className="mt-2 list-inside list-disc text-ink-soft">
                {summary.warnings
                  .filter((w) => SUMMARY_CAVEATS.has(w))
                  .map((w) => (
                    <li key={w}>{w}</li>
                  ))}
              </ul>
              <p className="mt-2 break-all font-mono">
                Inspection: {summary.inspectionId}
                <br />
                Artifact identity: {summary.artifactIdentity}
                <br />
                Source file: {summary.source}
              </p>
            </details>
            <ul className="list-inside list-disc text-xs text-ink-soft">
              {summary.warnings
                .filter((w) => !SUMMARY_CAVEATS.has(w))
                .map((w) => (
                  <li key={w}>{w}</li>
                ))}
            </ul>
          </section>

          <ArchitectureDiagram index={summary} />
          <TokenizerCard tokenizer={summary.tokenizer} />
          <LayerRoleMatrix
            matrix={summary.layerMatrix}
            selectedTensor={selected?.name ?? null}
            onSelectTensor={(name) => void selectTensorByName(name)}
          />

          <TensorTreemap
            title="Layer / group storage treemap"
            rows={summary.groupChart}
            note="Shows the 20 biggest groups; the rest are lumped into “Other groups”."
            detail="Largest twenty groups plus exact aggregate remainder; remaining groups reachable through global search."
            onChoose={(label) => {
              if (label !== "Other groups") filter(setGroup, label);
            }}
          />

          <div className="grid gap-4 xl:grid-cols-2">
            <StorageChart title="Storage by layer / group" rows={summary.groupChart} />
            <StorageChart title="Actual dtype / quant storage" rows={summary.dtypeChart} />
          </div>

          <StorageChart
            title="Largest tensors (top 10)"
            detail="Not pruning recommendations."
            rows={summary.largest.map((t) => ({
              label: t.name,
              bytes: t.storedBytes ?? "0",
              count: 1,
              unknown: t.storedBytes === null ? 1 : 0,
            }))}
          />

          <section className={`${panelClassName} space-y-3 p-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold">Layer health scan (optional)</h3>
                <p className="text-xs text-ink-soft">
                  A quick spot-check of up to 64 tensors for broken or extreme values. It reads only a small sample, so
                  it is not a full quality check.
                </p>
                <TechnicalDetails>
                  <p>
                    Strided uniform sample across at most 64 supported tensors (256 positions/tensor, ≤ 8 MiB physical
                    read cap). Checks finite bounds, RMS, sparsity and outliers without loading the model.
                  </p>
                </TechnicalDetails>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={scanningHealth || sampling || comparing}
                onClick={() => void runHealthScan()}
              >
                {scanningHealth ? "Scanning…" : "Run health scan"}
              </Button>
            </div>
            {healthError && (
              <p role="alert" className="font-mono text-xs text-danger">
                {healthError}
              </p>
            )}
            {health && (
              <div className="space-y-2 text-xs">
                <p>
                  Checked <strong>{health.scannedTensors}</strong> of {health.totalTensors} tensors (read{" "}
                  {humanBytes(health.totalReadBytes)}) · Tensors with NaN/∞ values:{" "}
                  <strong>{health.nonfiniteTensors}</strong>
                  {health.stoppedByBudget ? " · stopped early at the read limit" : ""}
                </p>
                <p className="text-ink-soft">Sample only — not a full quality check.</p>
                <TechnicalDetails>
                  <p>
                    Scanned {health.scannedTensors} of {health.supportedTensors} supported tensors ({health.totalTensors}{" "}
                    total) · Physical read:{" "}
                    <span className="font-mono">{health.totalReadBytes.toLocaleString("en-US")} B</span> /{" "}
                    {health.budgetBytes.toLocaleString("en-US")} B · Nonfinite tensors: {health.nonfiniteTensors}
                    {health.stoppedByBudget ? " · stopped at read/time budget" : ""}
                  </p>
                  <p>{health.note}</p>
                </TechnicalDetails>
                <div className="max-h-72 overflow-auto rounded border border-border">
                  <table className="w-full text-left">
                    <thead className="sticky top-0 bg-surface-2">
                      <tr>
                        <th className="p-2">Tensor</th>
                        <th className="p-2">Dtype</th>
                        <th className="p-2 text-right" title="Root mean square: typical weight size">RMS</th>
                        <th className="p-2 text-right" title="Standard deviation: how spread out the weights are">Std</th>
                        <th className="p-2 text-right" title="Share of values very close to zero">Near zero</th>
                        <th className="p-2 text-right" title="Values far outside the normal range (>4σ)">Outliers</th>
                        <th className="p-2 text-right" title="NaN or infinite values">NaN / ∞</th>
                      </tr>
                    </thead>
                    <tbody>
                      {health.rows.map((r) => (
                        <tr key={r.name} className="border-t border-border">
                          <th scope="row" className="max-w-72 break-all p-2 font-mono font-normal">
                            <button
                              type="button"
                              className="text-left text-primary underline"
                              onClick={() => void selectTensorByName(r.name)}
                            >
                              {r.name}
                            </button>
                          </th>
                          <td className="p-2">{r.dtype}</td>
                          <td className="p-2 text-right font-mono">{numeric(r.rms)}</td>
                          <td className="p-2 text-right font-mono">{numeric(r.std)}</td>
                          <td className="p-2 text-right font-mono">{pct(r.nearZeroFraction)}</td>
                          <td className="p-2 text-right font-mono">{r.outlierCount}</td>
                          <td className={`p-2 text-right font-mono ${r.nonfiniteCount > 0 ? "text-danger font-semibold" : ""}`}>
                            {r.nonfiniteCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          <section className={`${panelClassName} space-y-4 p-4`}>
            <h3 className="font-semibold">Tensor browser</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs">
                Search all tensor names
                <input
                  className={`${inputClass} mt-1 w-full`}
                  value={q}
                  maxLength={512}
                  onChange={(e) => filter(setQ, e.target.value)}
                  placeholder="e.g. layers.0 or attn"
                />
              </label>
              <label className="text-xs">
                Data type
                <select
                  className={`${inputClass} mt-1 w-full`}
                  value={dtype}
                  onChange={(e) => filter(setDtype, e.target.value)}
                >
                  <option value="">All dtypes</option>
                  {summary.dtypeChart
                    .filter((r) => r.label !== "Other groups")
                    .map((r) => (
                      <option key={r.label}>{r.label}</option>
                    ))}
                </select>
              </label>
              <label className="text-xs">
                Sort
                <select
                  className={`${inputClass} mt-1 w-full`}
                  value={sort}
                  onChange={(e) => filter(setSort, e.target.value)}
                >
                  <option value="name">Name</option>
                  <option value="size">Stored bytes, largest first</option>
                </select>
              </label>
            </div>
            <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
              <nav aria-label="Tensor layer groups" className="space-y-1">
                <p className="mb-2 text-xs text-ink-soft">
                  Biggest layer groups. Search covers all groups.
                </p>
                <Button size="sm" variant="outline" className="w-full" onClick={() => filter(setGroup, "")}>
                  All groups
                </Button>
                {summary.groupChart
                  .filter((r) => r.label !== "Other groups")
                  .map((r) => (
                    <details key={r.label} className="rounded border border-border p-2 text-xs">
                      <summary className="cursor-pointer break-all font-mono">
                        {r.label} ({r.count})
                      </summary>
                      <button
                        className="mt-2 text-primary underline focus-visible:outline-2"
                        onClick={() => filter(setGroup, r.label)}
                        aria-pressed={group === r.label}
                      >
                        Browse group
                      </button>
                    </details>
                  ))}
                {group && <p className="break-all text-xs">Filtered: {group}</p>}
              </nav>
              <div className="min-w-0 space-y-3" aria-busy={pageLoading}>
                {pageLoading && <p role="status">Reading tensor page…</p>}
                {pageError && (
                  <p role="alert" className="font-mono text-danger">
                    {pageError}. Refresh identity if artifact changed.
                  </p>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">
                      Validated tensor metadata; select tensor for detail and bounded weight sample
                    </caption>
                    <thead>
                      <tr>
                        {["Tensor", "Shape", "Dtype / quant", "Stored bytes", "Shard"].map((h) => (
                          <th key={h} className="p-2">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {page?.tensors.map((t) => (
                        <tr key={t.name} className="border-t border-border">
                          <th scope="row" className="max-w-96 break-all p-2 font-mono font-normal">
                            <button
                              disabled={sampling || comparing}
                              className="text-left text-primary underline focus-visible:outline-2"
                              onClick={() => chooseTensor(t)}
                            >
                              {t.name}
                            </button>
                          </th>
                          <td className="p-2 font-mono">[{t.shape.join(", ")}]</td>
                          <td className="p-2">{t.dtype}</td>
                          <td className="whitespace-nowrap p-2 tabular-nums">
                            {t.storedBytes === null ? "Unknown" : bytes(t.storedBytes)}
                          </td>
                          <td className="max-w-40 break-all p-2">{t.file}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {page && !page.tensors.length && <p>No matching tensors.</p>}
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!history.length || pageLoading}
                    onClick={() => {
                      setCursor(history.at(-1)!);
                      setHistory((h) => h.slice(0, -1));
                    }}
                  >
                    Previous
                  </Button>
                  <span className="text-xs">
                    Page {history.length + 1} · {page?.total ?? 0} matched · 50 per page
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!page?.nextCursor || pageLoading}
                    onClick={() => {
                      setHistory((h) => [...h, cursor]);
                      setCursor(page!.nextCursor!);
                    }}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {page && (
            <TensorTreemap
              title="Current tensor page treemap"
              rows={page.tensors.map((t) => ({ label: t.name, bytes: t.storedBytes ?? "0" }))}
              note={`Only the ${page.tensors.length} tensors on this page${group ? ` of ${group}` : ""}, not the whole model.`}
              detail={`Page ${history.length + 1}: ${page.tensors.length} of ${page.total} matched tensors${group ? ` in ${group}` : ""}; not whole-model storage distribution. Select leaf for weight detail.`}
              onChoose={(label) => {
                const t = page.tensors.find((x) => x.name === label);
                if (t) chooseTensor(t);
              }}
            />
          )}

          <section className={`${panelClassName} space-y-4 p-4`}>
            <h3 className="font-semibold">Tensor detail &amp; value histogram</h3>
            {!selected ? (
              <p className="text-ink-soft">Select tensor from browser or Layer × role matrix.</p>
            ) : (
              <>
                <TensorDetails tensor={selected} />
                <Button size="sm" variant="outline" disabled={sampling || comparing} onClick={() => void readSample()}>
                  {sampling ? "Reading sample…" : "Sample values"}
                </Button>
                <p className="text-xs text-ink-soft">
                  Reads up to 2,048 values spread across this tensor — a sample, never the whole tensor. Works for the
                  common data types.
                </p>
                <TechnicalDetails>
                  <p>
                    Supported: F32, F16, BF16; GGUF Q8_0, Q6_K, Q5_K, Q5_1, Q5_0, Q4_K, Q4_1, Q4_0, Q3_K, Q2_K. Other quant decoders explicitly
                    unsupported. Maximum 2,048 deterministic positions; no full tensor read.
                  </p>
                </TechnicalDetails>
                {sampleError && (
                  <p role="alert" className="font-mono text-danger">
                    {sampleError}
                  </p>
                )}
                {sample && <Histogram sample={sample} />}
              </>
            )}
          </section>

          {selected && (
            <>
              <WeightHeatmap
                key={`${summary.inspectionId}:${selected.name}:${candidateSummary?.inspectionId ?? ""}`}
                base={{ modelId, artifactId: summary.selected, inspectionId: summary.inspectionId }}
                tensor={selected}
                format={summary.format}
                candidate={
                  candidateSummary
                    ? { modelId: candidateId, artifactId: candidateSummary.selected, inspectionId: candidateSummary.inspectionId }
                    : undefined
                }
              />
              <WeightProfilePanel
                key={`profile:${summary.inspectionId}:${selected.name}`}
                base={{ modelId, artifactId: summary.selected, inspectionId: summary.inspectionId }}
                tensor={selected}
                format={summary.format}
              />
            </>
          )}

          <section className={`${panelClassName} p-4`}>
            <h3 className="font-semibold">File metadata</h3>
            <p className="my-2 text-xs text-ink-soft">
              Showing {summary.metadata.length} of {summary.metadataCount} entries. Sensitive or very long values are
              hidden.
            </p>
            <div className="mb-2">
              <TechnicalDetails>
                <p>
                  Typed, bounded previews: {summary.metadata.length} displayed of {summary.metadataCount}.
                  Secret/path-like values and non-allowlisted values withheld. No tokenizer vocabulary dump.
                </p>
              </TechnicalDetails>
            </div>
            <MetadataTable rows={summary.metadata} />
          </section>

          <section className={`${panelClassName} space-y-3 p-4`}>
            <h3 className="font-semibold">Compare actual model structures</h3>
            <p className="text-xs text-ink-soft">
              Compare the layout of this model with another one. A matching layout does not mean the weights or the
              quality are the same.
            </p>
            <TechnicalDetails>
              <p>
                Base stays read-only. Names map exactly; matching structure does not prove equal weights, inference
                support or quality.
              </p>
            </TechnicalDetails>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs">
                Compare with model
                <select
                  className={`${inputClass} mt-1 w-full`}
                  value={candidateId}
                  disabled={comparing || sampling}
                  onChange={(e) => {
                    setCandidateArtifact("");
                    setCandidateId(e.target.value);
                    setCompareHistory([]);
                  }}
                >
                  <option value="">Select a model</option>
                  {models
                    .filter((m) => m.id !== modelId)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.modelName} · {m.id}
                      </option>
                    ))}
                </select>
              </label>
              {candidateSummary && (
                <label className="text-xs">
                  File of that model
                  <select
                    className={`${inputClass} mt-1 w-full`}
                    value={candidateSummary.selected}
                    disabled={comparing}
                    onChange={(e) => {
                      setCandidateArtifact(e.target.value);
                      setCompareHistory([]);
                    }}
                  >
                    {candidateSummary.available.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="text-xs">
                Search comparison names
                <input
                  className={`${inputClass} mt-1 w-full`}
                  value={compareQuery}
                  maxLength={512}
                  onChange={(e) => {
                    setCompareQuery(e.target.value);
                    setComparison(null);
                    setCompareHistory([]);
                  }}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!candidateSummary || comparing || sampling}
                onClick={() => {
                  setCompareHistory([]);
                  void compare();
                }}
              >
                {comparing ? "Comparing…" : "Compare structures"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!candidateSummary || !selected || comparing || sampling}
                onClick={() => {
                  setCompareHistory([]);
                  void compare("", true);
                }}
              >
                Compare sample values of selected tensor
              </Button>
            </div>
            {compareError && (
              <p role="alert" className="font-mono text-danger">
                {compareError}
              </p>
            )}
            {comparison && (
              <div className="space-y-3">
                <p>
                  This model: {summary.completeness} · Other model: {comparison.candidateCompleteness}
                </p>
                <ul className="list-inside list-disc text-xs">
                  {comparison.candidateWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
                <p>
                  {Object.entries(comparison.counts)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ")}
                </p>
                <TechnicalDetails>
                  <p>{comparison.note}</p>
                  {comparison.valueDiff && <p>{comparison.valueDiff.scope}</p>}
                </TechnicalDetails>
                {comparison.valueUnsupported && (
                  <p role="status">Sample comparison unsupported: {comparison.valueUnsupported}</p>
                )}
                {comparison.valueDiff && (
                  <div className="rounded border border-border p-3 text-xs">
                    <p className="font-semibold">Sampled value difference: {selected?.name}</p>
                    <p>
                      Value pairs compared: {comparison.valueDiff.compared} · Pairs with NaN/∞:{" "}
                      {comparison.valueDiff.nonfinitePairs}
                    </p>
                    <p>
                      Average difference: {numeric(comparison.valueDiff.meanAbsoluteDifference)} · Largest:{" "}
                      {numeric(comparison.valueDiff.maxAbsoluteDifference)}
                    </p>
                    <p className="text-ink-soft">Sample only, not the whole tensor.</p>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th className="p-2">Tensor</th>
                        <th className="p-2">Change</th>
                        <th className="p-2">This model (type / shape / size)</th>
                        <th className="p-2">Other model (type / shape / size)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.rows.map((r) => (
                        <tr key={r.name} className="border-t border-border">
                          <th scope="row" className="break-all p-2 font-mono font-normal">
                            {r.name}
                          </th>
                          <td className="p-2">{r.status}</td>
                          {[r.base, r.candidate].map((t, i) => (
                            <td key={i} className="p-2">
                              {t
                                ? `${t.dtype} [${t.shape.join(", ")}] · ${t.storedBytes === null ? "unknown bytes" : bytes(t.storedBytes)}`
                                : "Absent"}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex gap-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!compareHistory.length || comparing}
                    onClick={() => {
                      const prior = compareHistory.at(-1)!;
                      setCompareHistory((h) => h.slice(0, -1));
                      void compare(prior);
                    }}
                  >
                    Previous diff page
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!comparison.nextCursor || comparing}
                    onClick={() => {
                      setCompareHistory((h) => [...h, compareCursor]);
                      void compare(comparison.nextCursor!);
                    }}
                  >
                    Next diff page
                  </Button>
                </div>
              </div>
            )}
          </section>

          <section className={`${panelClassName} space-y-2 p-4`}>
            <h3 className="font-semibold">Dynamic activations &amp; attention</h3>
            <p className="text-xs text-ink-soft">
              <strong>Not available:</strong> live activations and attention only exist while a model is running, and this
              viewer never runs one.
            </p>
            <TechnicalDetails>
              <p>
                <strong>Explicitly unsupported:</strong> {summary.dynamic.reason}
              </p>
            </TechnicalDetails>
          </section>
        </>
      )}
    </div>
  );
}
