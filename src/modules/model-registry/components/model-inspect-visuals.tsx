"use client";

import dynamic from "next/dynamic";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { EChartsCoreOption } from "echarts/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { humanBytes, TechnicalDetails } from "./model-inspect-ui";
import { fieldClassName, panelClassName } from "@/modules/model-registry/constants/model-registry-ui";
import type { Inspection, TensorInfo, TokenizerSummary, WeightProfile } from "@/lib/model-inspector";

const EChartsCanvas = dynamic(
  () => import("@/components/ui/echarts-canvas").then((m) => m.EChartsCanvas),
  {
    ssr: false,
    loading: () => <div className="h-[220px] w-full animate-pulse rounded-md bg-surface-2" />,
  }
);
import {
  matrixLayout,
  storageTreemap,
  type LayerMatrix,
  type LayerRole,
  type TileValue,
  type WeightTile,
} from "@/lib/model-inspector-visual";

export async function inspectGet<T>(
  modelId: string,
  params: Record<string, string | undefined>,
  signal?: AbortSignal
): Promise<T> {
  const q = new URLSearchParams({ modelId });
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") q.set(k, v);
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`/api/models/inspect?${q}`, { cache: "no-store", signal });
    const data = await res.json();
    if (res.status === 429 && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      continue;
    }
    if (!res.ok) throw new Error(data.error || `Inspection failed (${res.status})`);
    return data as T;
  }
}

const fmt = (v: TileValue) =>
  typeof v === "number" ? v.toLocaleString("en-US", { maximumSignificantDigits: 7 }) : v;

const SUPPORTED_GGUF = new Set(["F32", "F16", "BF16", "Q8_0", "Q4_0", "Q5_0", "Q4_K", "Q6_K"]);
const SUPPORTED_ST = new Set(["F32", "F16", "BF16"]);

/** Diverging blue-slate-red palette readable in both light and dark themes. */
function weightColor(v: TileValue, domain: number, dark: boolean) {
  if (typeof v !== "number") return v === "NaN" ? "#71717a" : v === "+Infinity" ? "#a21caf" : "#047857";
  const t = Math.min(1, Math.abs(v) / domain);
  const mid = dark ? [30, 41, 59] : [248, 250, 252];
  const end = v >= 0 ? [220, 38, 38] : [37, 99, 235];
  const r = Math.round(mid[0] + (end[0] - mid[0]) * t);
  const g = Math.round(mid[1] + (end[1] - mid[1]) * t);
  const b = Math.round(mid[2] + (end[2] - mid[2]) * t);
  return `rgb(${r},${g},${b})`;
}

export function ArchitectureDiagram({
  index,
}: {
  index: Pick<Inspection, "architecture" | "architectureFacts" | "completeness">;
}) {
  const facts = (index.architectureFacts ?? []).filter(
    (f) => index.architecture && f.key.startsWith(`${index.architecture}.`)
  );
  const height = Math.max(160, facts.length * 68);
  return (
    <section className={`${panelClassName} space-y-3 p-4`}>
      <h3 className="font-semibold">Model architecture</h3>
      <p className="text-xs text-ink-soft">
        The settings this model file says about itself (layers, heads, context length…). It is a list of facts, not a
        picture of how data flows through the model.
      </p>
      {!index.architecture && (
        <p role="status">The file doesn’t say which architecture this is, so no diagram is shown.</p>
      )}
      <TechnicalDetails>
        <p>
          Header declarations, not an execution graph. Lines mean “declares”, not tensor flow. Coverage:{" "}
          {index.completeness}. No inferred norm, activation, attention type or tied weights.
        </p>
        {!index.architecture && (
          <p>
            Architecture diagram unsupported: header does not establish architecture. Tensor names alone do not
            establish transformer layers or heads.
          </p>
        )}
      </TechnicalDetails>
      <svg
        role="img"
        aria-label="Architecture metadata declarations with exact source keys"
        viewBox={`0 0 900 ${height}`}
        className="w-full"
        style={{ maxHeight: 620 }}
      >
        <title>Actual header architecture and structural metadata</title>
        <rect
          x="8"
          y={height / 2 - 40}
          width="230"
          height="80"
          rx="8"
          fill="var(--color-surface, #f5f5f4)"
          stroke="currentColor"
        />
        <text x="24" y={height / 2 - 8} fill="currentColor" fontSize="17">
          {index.architecture ?? "Unknown architecture"}
        </text>
        <text x="24" y={height / 2 + 17} fill="currentColor" fontSize="11">
          general.architecture {index.architecture ? "(header)" : "not present"}
        </text>
        {facts.map((f, i) => (
          <g key={f.key}>
            <path
              d={`M238 ${height / 2} H270 V${i * 68 + 32} H300`}
              fill="none"
              stroke="currentColor"
              opacity="0.4"
            />
            <rect
              x="300"
              y={i * 68 + 4}
              width="585"
              height="56"
              rx="6"
              fill="var(--color-surface, #f5f5f4)"
              stroke="currentColor"
            />
            <text x="316" y={i * 68 + 26} fill="currentColor" fontSize="12">
              {f.key}
            </text>
            <text x="316" y={i * 68 + 47} fill="currentColor" fontSize="16">
              {f.value}
            </text>
            <title>
              {f.key}: {f.value}; source: GGUF header
            </title>
          </g>
        ))}
        {!facts.length && (
          <text x="310" y={height / 2} fill="currentColor" fontSize="14">
            No supported numeric architecture declarations.
          </text>
        )}
      </svg>
      <details className="text-xs">
        <summary className="cursor-pointer">Architecture facts (accessible alternative)</summary>
        <ul>
          {facts.map((f) => (
            <li key={f.key} className="break-all font-mono">
              {f.key}: {f.value}
            </li>
          ))}
        </ul>
        {!facts.length && <p>No facts available; counts remain unknown.</p>}
      </details>
    </section>
  );
}

export function TokenizerCard({ tokenizer }: { tokenizer: TokenizerSummary | null | undefined }) {
  return (
    <section className={`${panelClassName} space-y-3 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Tokenizer &amp; chat template</h3>
        <span className="text-xs text-ink-soft">
          {tokenizer ? `Source: ${tokenizer.source}` : "Not declared in inspected artifact"}
        </span>
      </div>
      {!tokenizer ? (
        <>
          <p className="text-xs text-ink-soft">No tokenizer information found for this model.</p>
          <TechnicalDetails>
            <p>
              No tokenizer metadata or adjacent read-only <code>tokenizer_config.json</code> found for this artifact.
            </p>
          </TechnicalDetails>
        </>
      ) : (
        <>
          <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Tokenizer model", tokenizer.model ?? "—"],
              ["Pre-tokenizer", tokenizer.pre ?? "—"],
              ["Vocabulary size (count only)", tokenizer.vocabSize !== null ? tokenizer.vocabSize.toLocaleString("en-US") : "—"],
              ["BOS / EOS token", `${tokenizer.bosTokenId ?? "—"} / ${tokenizer.eosTokenId ?? "—"}`],
              ["PAD / UNK token", `${tokenizer.padTokenId ?? "—"} / ${tokenizer.unkTokenId ?? "—"}`],
              ["Add BOS / EOS", `${tokenizer.addBosToken ?? "—"} / ${tokenizer.addEosToken ?? "—"}`],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-ink-soft">{k}</dt>
                <dd className="break-all font-mono font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {tokenizer.chatTemplate ? (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">
                Sanitized chat template preview{tokenizer.chatTemplateTruncated ? " (truncated)" : ""}
              </summary>
              <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-surface-2 p-3 font-mono text-[11px]">
                {tokenizer.chatTemplate}
              </pre>
            </details>
          ) : (
            <p className="text-xs text-ink-soft">This model file has no chat template.</p>
          )}
        </>
      )}
    </section>
  );
}

const ROLE_LABELS: Record<LayerRole, string> = {
  attn_q: "Attn Q",
  attn_k: "Attn K",
  attn_v: "Attn V",
  attn_o: "Attn O",
  attn_norm: "Attn Norm",
  ffn_gate: "FFN Gate",
  ffn_up: "FFN Up",
  ffn_down: "FFN Down",
  ffn_norm: "FFN Norm",
  other: "Other",
};

function fmtCompactBytes(bytes: string | null): string {
  if (bytes === null) return "—";
  const n = Number(bytes);
  if (!Number.isFinite(n)) return `${bytes} B`;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)}G`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)}M`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)}K`;
  return `${n}B`;
}

export function LayerRoleMatrix({
  matrix,
  selectedTensor,
  onSelectTensor,
}: {
  matrix: LayerMatrix | undefined;
  selectedTensor: string | null;
  onSelectTensor: (tensorName: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rows = matrix?.rows ?? [];
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 34,
    overscan: 8,
  });

  if (!matrix || !matrix.rows.length || !matrix.roles.length) {
    return (
      <section className={`${panelClassName} space-y-2 p-4`}>
        <h3 className="font-semibold">Layer × role matrix</h3>
        <p className="text-xs text-ink-soft">
          No per-layer tensors were found in this model. Use the tensor browser below to look at every tensor.
        </p>
        <TechnicalDetails>
          <p>
            No indexed layer-numbered tensors (e.g. <code>blk.0.*</code> or <code>layers.0.*</code>) detected in this
            artifact. Use the tensor browser below to inspect all tensors.
          </p>
        </TechnicalDetails>
      </section>
    );
  }

  return (
    <section className={`${panelClassName} space-y-3 p-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-semibold">Layer × role matrix</h3>
          <p className="text-xs text-ink-soft">
            {matrix.totalLayers} layer(s) and the weights inside each. Click a cell to look at its values.
          </p>
        </div>
        {matrix.truncatedLayers && (
          <span className="text-xs text-warning">Showing first {matrix.rows.length} of {matrix.totalLayers} layers</span>
        )}
      </div>

      <TechnicalDetails>
        <p>
          {matrix.totalLayers} numbered layer(s) mapped from tensor names (zero extra disk reads); {matrix.nonLayerCount}{" "}
          non-layer tensor(s) remain in the browser below.
        </p>
      </TechnicalDetails>

      <div className="overflow-x-auto rounded border border-border">
        <div className="min-w-[680px]">
          <div
            className="grid border-b border-border bg-surface-2 px-2 py-1.5 text-[11px] font-semibold text-ink-soft"
            style={{ gridTemplateColumns: `84px repeat(${matrix.roles.length}, minmax(74px, 1fr))` }}
          >
            <div>Layer</div>
            {matrix.roles.map((r) => (
              <div key={r} className="truncate px-1 text-center">
                {ROLE_LABELS[r]}
              </div>
            ))}
          </div>
          <div ref={scrollRef} className="max-h-80 overflow-y-auto">
            <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
              {virtualizer.getVirtualItems().map((vRow) => {
                const row = rows[vRow.index];
                return (
                  <div
                    key={row.layer}
                    className="grid items-center border-b border-hairline px-2 text-[11px]"
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: vRow.size,
                      transform: `translateY(${vRow.start}px)`,
                      gridTemplateColumns: `84px repeat(${matrix.roles.length}, minmax(74px, 1fr))`,
                    }}
                  >
                    <div className="truncate font-mono text-ink-soft">L{row.layer}</div>
                    {matrix.roles.map((role) => {
                      const cell = row.cells[role];
                      if (!cell) {
                        return (
                          <div key={role} className="px-0.5 text-center text-ink-faint">
                            —
                          </div>
                        );
                      }
                      const active = selectedTensor === cell.tensorName;
                      return (
                        <div key={role} className="px-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectTensor(cell.tensorName)}
                            title={`${cell.tensorName}\n${cell.dtype} · ${fmtCompactBytes(cell.storedBytes)}${cell.tensorCount > 1 ? ` (${cell.tensorCount} tensors)` : ""}`}
                            className={`w-full truncate rounded px-1 py-0.5 font-mono text-[10px] transition ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "bg-primary-soft text-primary hover:bg-primary/20"
                            }`}
                          >
                            {cell.dtype} {fmtCompactBytes(cell.storedBytes)}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function TensorTreemap({
  title,
  rows,
  onChoose,
  note,
  detail,
}: {
  title: string;
  rows: { label: string; bytes: string }[];
  onChoose: (label: string) => void;
  note: string;
  detail?: string;
}) {
  const rects = storageTreemap(rows);
  return (
    <section className={`${panelClassName} space-y-3 p-4`}>
      <h3 className="font-semibold">{title}</h3>
      <p className="text-xs text-ink-soft">
        {note} A bigger box means more disk space (not RAM). Click a box to open it.
      </p>
      <TechnicalDetails>
        {detail && <p>{detail}</p>}
        <p>
          Squarified layout (d3-hierarchy): area = known stored bytes, not logical elements or runtime RAM.
          Zero/unknown storage has no area. Click or focus and press Enter to navigate.
        </p>
      </TechnicalDetails>
      <svg viewBox="0 0 900 320" className="w-full" role="group" aria-label={title}>
        {rects.map((r, i) => (
          <g
            key={r.label}
            role="button"
            tabIndex={r.label === "Other groups" ? -1 : 0}
            aria-label={`${r.label}: ${r.bytes} bytes`}
            onClick={() => onChoose(r.label)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onChoose(r.label);
              }
            }}
            className="cursor-pointer focus:outline-2"
          >
            <rect
              x={r.x + 1}
              y={r.y + 1}
              width={Math.max(0, r.width - 2)}
              height={Math.max(0, r.height - 2)}
              rx={3}
              fill={`hsl(${(198 + (i * 29) % 140)} 46% ${34 + (i % 3) * 8}%)`}
            />
            <title>
              {r.label}: {BigInt(r.bytes).toLocaleString()} B
            </title>
            {r.width > 82 && r.height > 32 && (
              <text x={r.x + 7} y={r.y + 20} fill="white" fontSize="12" pointerEvents="none">
                {r.label.length > Math.floor(r.width / 8)
                  ? `${r.label.slice(0, Math.max(4, Math.floor(r.width / 8) - 2))}…`
                  : r.label}
              </text>
            )}
          </g>
        ))}
      </svg>
      {!rects.length && <p>No known nonzero storage to lay out.</p>}
      <details className="text-xs">
        <summary className="cursor-pointer">Treemap values and navigation</summary>
        <ul className="max-h-64 overflow-auto">
          {rows.map((r) => (
            <li key={r.label}>
              <button
                className="break-all text-primary underline"
                disabled={r.label === "Other groups"}
                onClick={() => onChoose(r.label)}
              >
                {r.label}
              </button>
              : {BigInt(r.bytes).toLocaleString()} B
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

type Identity = { modelId: string; artifactId: string; inspectionId: string };
type TileResult = {
  inspectionId: string;
  tile: WeightTile;
  candidateTile: WeightTile | null;
  candidateInspectionId: string | null;
  difference: TileValue[] | null;
  differenceConvention: string;
};

function HeatCanvas({
  title,
  tile,
  values,
  domain,
}: {
  title: string;
  tile: WeightTile;
  values: TileValue[];
  domain: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cell, setCell] = useState(0);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const check = () => setDark(document.documentElement.classList.contains("dark"));
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, 640, 320);
    for (let r = 0; r < tile.rows; r++) {
      for (let c = 0; c < tile.cols; c++) {
        ctx.fillStyle = weightColor(values[r * tile.cols + c], domain, dark);
        ctx.fillRect(
          (c * 640) / tile.cols,
          (r * 320) / tile.rows,
          Math.ceil(640 / tile.cols),
          Math.ceil(320 / tile.rows)
        );
      }
    }
    // Canvas2D only: never acquire WebGL context, no shared-context fallback hazard.
  }, [tile, values, domain, dark]);

  const selected = Math.min(cell, values.length - 1);
  const row = Math.floor(selected / tile.cols);
  const col = selected % tile.cols;
  const zeroColor = dark ? "#1e293b" : "#f8fafc";

  return (
    <div className="min-w-0 space-y-2">
      <h4 className="font-semibold">{title}</h4>
      <canvas
        ref={canvas}
        width={640}
        height={320}
        className="w-full border border-border"
        tabIndex={0}
        title={`row ${BigInt(tile.row) + BigInt(row)}, col ${BigInt(tile.col) + BigInt(col)} = ${fmt(values[selected])}`}
        aria-label={`${title}: arrow keys inspect tile cells; decoded values also available in table`}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setCell(
            Math.min(tile.rows - 1, Math.max(0, Math.floor(((e.clientY - b.top) / b.height) * tile.rows))) *
              tile.cols +
              Math.min(tile.cols - 1, Math.max(0, Math.floor(((e.clientX - b.left) / b.width) * tile.cols)))
          );
        }}
        onKeyDown={(e) => {
          const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -tile.cols, ArrowDown: tile.cols }[e.key];
          if (delta) {
            e.preventDefault();
            setCell((n) => Math.max(0, Math.min(values.length - 1, n + delta)));
          }
        }}
      >
        Canvas2D unavailable. Use decoded values table below.
      </canvas>
      <p className="font-mono text-xs" role="status">
        row {(BigInt(tile.row) + BigInt(row)).toString()}, col {(BigInt(tile.col) + BigInt(col)).toString()} ={" "}
        {fmt(values[selected])} (element #
        {(BigInt(tile.firstElement) + BigInt(row) * BigInt(tile.rowStride) + BigInt(col)).toString()})
      </p>
      <p className="text-xs">
        Columns {tile.col}–{(BigInt(tile.col) + BigInt(tile.cols - 1)).toString()} · Rows {tile.row}–
        {(BigInt(tile.row) + BigInt(tile.rows - 1)).toString()} (top to bottom)
      </p>
      <div
        className="h-3 border border-border"
        aria-hidden="true"
        style={{ background: `linear-gradient(to right,#2563eb,${zeroColor},#dc2626)` }}
      />
      <p className="flex justify-between text-xs">
        <span>−{fmt(domain)}</span>
        <span>0</span>
        <span>+{fmt(domain)}</span>
      </p>
      <p className="text-xs">Gray = not a number · purple = +∞ · green = −∞.</p>
      <details className="text-xs">
        <summary className="cursor-pointer">{title} decoded values table (all tile cells)</summary>
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th>Row</th>
                <th>Column</th>
                <th>Logical element</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {values.map((v, i) => (
                <tr key={i}>
                  <td>{(BigInt(tile.row) + BigInt(Math.floor(i / tile.cols))).toString()}</td>
                  <td>{(BigInt(tile.col) + BigInt(i % tile.cols)).toString()}</td>
                  <td>
                    {(BigInt(tile.firstElement) + BigInt(Math.floor(i / tile.cols)) * BigInt(tile.rowStride) + BigInt(i % tile.cols)).toString()}
                  </td>
                  <td>{fmt(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function WeightHeatmap({
  base,
  candidate,
  tensor,
  format,
}: {
  base: Identity;
  candidate?: Identity;
  tensor: TensorInfo;
  format: string;
}) {
  const layout = matrixLayout(tensor.shape, format.startsWith("GGUF"));
  const [row, setRow] = useState("0");
  const [col, setCol] = useState("0");
  const [plane, setPlane] = useState("0");
  const [size, setSize] = useState(32);
  const [data, setData] = useState<TileResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [diff, setDiff] = useState(false);
  const request = useRef<AbortController | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const supported = format.startsWith("GGUF") ? SUPPORTED_GGUF.has(tensor.dtype) : SUPPORTED_ST.has(tensor.dtype);

  const read = async (r = row, c = col, s = size) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setData(null);
    setError("");
    setLoading(true);
    try {
      if (![r, c, plane].every((v) => /^(0|[1-9]\d{0,19})$/.test(v))) {
        throw new Error("INVALID_TILE: use exact nonnegative decimal coordinates");
      }
      const remainingRows = BigInt(layout.matrixRows) - BigInt(r);
      const remainingCols = BigInt(layout.matrixCols) - BigInt(c);
      if (remainingRows <= BigInt(0) || remainingCols <= BigInt(0) || BigInt(plane) >= BigInt(layout.planes)) {
        throw new Error("TILE_OUT_OF_BOUNDS");
      }
      const rows = Number(remainingRows < BigInt(s) ? remainingRows : BigInt(s));
      const cols = Number(remainingCols < BigInt(s) ? remainingCols : BigInt(s));
      const result = await inspectGet<TileResult>(
        base.modelId,
        {
          action: "tile",
          artifactId: base.artifactId,
          inspectionId: base.inspectionId,
          tensor: tensor.name,
          row: r,
          col: c,
          plane,
          rows: String(rows),
          cols: String(cols),
          ...(diff && candidate
            ? {
                candidateId: candidate.modelId,
                candidateArtifactId: candidate.artifactId,
                candidateInspectionId: candidate.inspectionId,
              }
            : {}),
        },
        controller.signal
      );
      if (!controller.signal.aborted) {
        setData(result);
        setRow(r);
        setCol(c);
        setSize(s);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "TILE_READ_FAILED");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const move = (dr: number, dc: number) => {
    if (!data) return;
    const t = data.tile;
    const clamp = (n: bigint, max: string) =>
      (n < BigInt(0) ? BigInt(0) : n >= BigInt(max) ? BigInt(max) - BigInt(1) : n).toString();
    void read(clamp(BigInt(t.row) + BigInt(dr), t.matrixRows), clamp(BigInt(t.col) + BigInt(dc), t.matrixCols));
  };
  const zoom = (factor: number) => {
    if (data) void read(data.tile.row, data.tile.col, Math.max(1, Math.min(64, Math.round(size * factor))));
  };

  const finite = data
    ? [...data.tile.values, ...(data.candidateTile?.values ?? [])].filter((v): v is number => typeof v === "number")
    : [];
  const domain = Math.max(...finite.map(Math.abs), 0) || 1;
  const diffDomain =
    Math.max(...(data?.difference ?? []).filter((v): v is number => typeof v === "number").map(Math.abs), 0) || 1;

  return (
    <section className={`${panelClassName} space-y-4 p-4`}>
      <h3 className="font-semibold">Weight heatmap</h3>
      <p className="break-all font-mono text-xs">
        {tensor.name} · {tensor.dtype} [{tensor.shape.join(", ")}]
      </p>
      <p className="text-xs text-ink-soft">
        Shows the real values of a {size}×{size} block of this tensor (up to 64×64). Red = positive, blue = negative.
      </p>
      <p className="text-xs">
        This tensor is laid out as {layout.matrixRows} rows × {layout.matrixCols} columns
        {layout.planes !== "1" ? ` (${layout.planes} planes)` : ""}.
      </p>
      <TechnicalDetails>
        <p>
          Actual bounded rectangular tile; maximum 64×64 exact cells. No histogram reshaping or overview downsampling.
          Canvas2D CPU renderer; no WebGL or inference. Zero-based coordinates.
        </p>
        <p>
          Matrix: {layout.matrixRows} rows × {layout.matrixCols} columns; {layout.planes} planes. Row axis:{" "}
          {layout.rowAxis ?? "synthetic scalar/vector row"}; column axis: {layout.colAxis ?? "synthetic scalar column"}.{" "}
          {format.startsWith("GGUF")
            ? "GGUF dimension 0 fastest; outer axes unravel first-fastest."
            : "SafeTensors last dimension fastest; outer axes unravel last-fastest."}
        </p>
        <p>
          Domain uses finite values in displayed tiles only. Gray: NaN / undefined difference · purple: +Infinity ·
          green: −Infinity.
        </p>
        <p>Decoder supports F32/F16/BF16 and GGUF Q8_0/Q6_K/Q5_0/Q4_K/Q4_0 only.</p>
      </TechnicalDetails>
      {!supported ? (
        <p role="status">Heatmap isn’t available for {tensor.dtype} data yet.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {(
              [
                ["Row start", row, setRow],
                ["Column start", col, setCol],
                ["Plane", plane, setPlane],
              ] as const
            ).map(([label, value, setter]) => (
              <label key={label} className="text-xs">
                {label}
                <input
                  className={`${fieldClassName} mt-1 w-full`}
                  inputMode="numeric"
                  maxLength={20}
                  value={value}
                  onChange={(e) => {
                    setter(e.target.value);
                    setData(null);
                  }}
                />
              </label>
            ))}
            <label className="text-xs">
              Block size (cells, max 64)
              <input
                type="number"
                min="1"
                max="64"
                className={`${fieldClassName} mt-1 w-full`}
                value={size}
                onChange={(e) => {
                  setSize(Number(e.target.value));
                  setData(null);
                }}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={diff}
              disabled={!candidate || loading}
              onChange={(e) => {
                setDiff(e.target.checked);
                setData(null);
              }}
            />
            Also show the comparison model and the difference (pick a model under “Compare” below)
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={loading || !Number.isInteger(size) || size < 1 || size > 64}
              onClick={() => void read()}
            >
              {loading ? "Reading…" : "Show weights"}
            </Button>
            <Button size="sm" variant="outline" disabled={!data || loading || size <= 1} onClick={() => zoom(0.5)}>
              Zoom in
            </Button>
            <Button size="sm" variant="outline" disabled={!data || loading || size >= 64} onClick={() => zoom(2)}>
              Zoom out
            </Button>
            {(
              [
                [-1, 0, "Pan up"],
                [1, 0, "Pan down"],
                [0, -1, "Pan left"],
                [0, 1, "Pan right"],
              ] as const
            ).map(([r, c, label]) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                disabled={!data || loading}
                onClick={() => move(r * (data?.tile.rows ?? 1), c * (data?.tile.cols ?? 1))}
              >
                {label}
              </Button>
            ))}
          </div>
          {error && (
            <p role="alert" className="break-all font-mono text-danger">
              {error}. If the file changed, use “Re-read files” at the top of this page.
            </p>
          )}
          {data && (
            <>
              <p className="text-xs">
                Reading {data.tile.values.length.toLocaleString("en-US")} of {BigInt(tensor.elements).toLocaleString("en-US")}{" "}
                values ({humanBytes(data.tile.readBytes + (data.candidateTile?.readBytes ?? 0))}). Zoom, pan or drag to
                move around; arrow keys inspect single cells.
              </p>
              <TechnicalDetails>
                <p className="break-all">
                  {data.tile.coverage}. Physical read: base {data.tile.readBytes} B
                  {data.candidateTile && `; candidate ${data.candidateTile.readBytes} B`}. Plane {data.tile.plane}; outer
                  coordinates{" "}
                  {data.tile.outerAxes.map((a, i) => `axis ${a}=${data.tile.outerIndices[i]}`).join(", ") || "none"}.
                  Logical first element {data.tile.firstElement}; row stride {data.tile.rowStride} elements.
                </p>
                <p className="break-all font-mono">
                  Base identity {data.inspectionId}
                  {data.candidateInspectionId && `; candidate ${data.candidateInspectionId}`}
                </p>
                <p>
                  Zoom reads smaller/larger exact tile from current origin; pan buttons or drag translate origin and
                  read another bounded tile. Arrow keys on each canvas inspect cells. Shared base/candidate color
                  domain; difference has separate symmetric domain.
                </p>
                {data.difference && (
                  <p>
                    {data.differenceConvention}. Only displayed coordinates compared; not full-tensor equality or model
                    quality.
                  </p>
                )}
              </TechnicalDetails>
              <div
                className="grid gap-5"
                style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))" }}
                onPointerDown={(e) => {
                  if (e.target instanceof HTMLCanvasElement) {
                    drag.current = { x: e.clientX, y: e.clientY };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                }}
                onPointerUp={(e) => {
                  const start = drag.current;
                  drag.current = null;
                  if (start) {
                    const dx = e.clientX - start.x;
                    const dy = e.clientY - start.y;
                    if (Math.abs(dx) + Math.abs(dy) > 12) {
                      const bounds = e.currentTarget.querySelector("canvas")!.getBoundingClientRect();
                      move(
                        -Math.round((dy / bounds.height) * data.tile.rows),
                        -Math.round((dx / bounds.width) * data.tile.cols)
                      );
                    }
                  }
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
              >
                <HeatCanvas title="Base weights" tile={data.tile} values={data.tile.values} domain={domain} />
                {data.candidateTile && (
                  <HeatCanvas
                    title="Candidate weights"
                    tile={data.candidateTile}
                    values={data.candidateTile.values}
                    domain={domain}
                  />
                )}
                {data.difference && (
                  <HeatCanvas
                    title="Difference: candidate − base"
                    tile={data.tile}
                    values={data.difference}
                    domain={diffDomain}
                  />
                )}
              </div>
              {data.difference && (
                <p className="text-xs">
                  Difference = comparison model − this model, for the cells shown only (not the whole tensor).
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export function WeightProfilePanel({
  base,
  tensor,
  format,
}: {
  base: Identity;
  tensor: TensorInfo;
  format: string;
}) {
  const [profile, setProfile] = useState<WeightProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const supported = format.startsWith("GGUF") ? SUPPORTED_GGUF.has(tensor.dtype) : SUPPORTED_ST.has(tensor.dtype);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await inspectGet<{ profile: WeightProfile }>(base.modelId, {
        action: "profile",
        artifactId: base.artifactId,
        inspectionId: base.inspectionId,
        tensor: tensor.name,
      });
      setProfile(res.profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "PROFILE_FAILED");
    } finally {
      setLoading(false);
    }
  };

  const makeOption = (axisLabel: string, points: WeightProfile["rowProfile"]): EChartsCoreOption => ({
    tooltip: { trigger: "axis" },
    legend: { top: 0, textStyle: { color: "#64748b", fontSize: 11 } },
    grid: { left: 52, right: 20, top: 30, bottom: 26 },
    xAxis: {
      type: "category",
      name: axisLabel,
      data: points.map((p) => p.index),
      axisLabel: { color: "#64748b", fontSize: 10 },
    },
    yAxis: { type: "value", axisLabel: { color: "#64748b", fontSize: 10 } },
    series: [
      {
        name: "RMS",
        type: "bar",
        data: points.map((p) => (p.rms !== null ? Number(p.rms.toPrecision(4)) : null)),
        itemStyle: { color: "#2563eb" },
      },
      {
        name: "Max |w|",
        type: "line",
        smooth: true,
        connectNulls: true,
        data: points.map((p) => (p.maxAbs !== null ? Number(p.maxAbs.toPrecision(4)) : null)),
        itemStyle: { color: "#f59e0b" },
      },
    ],
  });

  const rowOption = useMemo(
    () => (profile ? makeOption("Row", profile.rowProfile) : null),
    [profile]
  );
  const colOption = useMemo(
    () => (profile ? makeOption("Col", profile.colProfile) : null),
    [profile]
  );

  return (
    <section className={`${panelClassName} space-y-3 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Row / column size profile (norm &amp; outliers)</h3>
          <p className="text-xs text-ink-soft">
            Shows which rows and columns hold the biggest weights, from a sample of up to 64×64 cells.
          </p>
          <TechnicalDetails>
            <p>
              Bounded strided 2D sample (at most 64×64 cells at plane 0) — Canvas2D only, no 3D WebGL or activation run.
            </p>
          </TechnicalDetails>
        </div>
        {supported && (
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
            {loading ? "Computing…" : "Compute profile"}
          </Button>
        )}
      </div>

      {!supported ? (
        <p role="status" className="text-xs text-ink-soft">
          The profile isn’t available for {tensor.dtype} data yet.
        </p>
      ) : null}

      {error && (
        <p role="alert" className="font-mono text-xs text-danger">
          {error}
        </p>
      )}

      {profile && rowOption && colOption && (
        <div className="space-y-3 text-xs">
          <p className="text-ink-soft">
            Sample only, not every cell · read {humanBytes(profile.readBytes)}.
          </p>
          <TechnicalDetails>
            <p>
              {profile.coverage} · Physical read: <span className="font-mono">{profile.readBytes} B</span>
            </p>
          </TechnicalDetails>
          <div className="grid gap-4 xl:grid-cols-2">
            <div>
              <h4 className="mb-1 font-medium">Row profile ({profile.sampledRows} of {profile.matrixRows} rows)</h4>
              <EChartsCanvas
                option={rowOption}
                height={220}
                ariaLabel="Bar and line chart of sampled row RMS and maximum absolute weight magnitude"
              />
            </div>
            <div>
              <h4 className="mb-1 font-medium">Column profile ({profile.sampledCols} of {profile.matrixCols} cols)</h4>
              <EChartsCanvas
                option={colOption}
                height={220}
                ariaLabel="Bar and line chart of sampled column RMS and maximum absolute weight magnitude"
              />
            </div>
          </div>
          <details>
            <summary className="cursor-pointer">Profile table (accessible alternative)</summary>
            <div className="mt-2 max-h-56 overflow-auto">
              <table className="w-full text-left">
                <thead>
                  <tr>
                    <th className="p-1">Axis</th>
                    <th className="p-1">Index</th>
                    <th className="p-1 text-right">RMS</th>
                    <th className="p-1 text-right">Max |w|</th>
                    <th className="p-1 text-right">Nonfinite</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.rowProfile.map((p) => (
                    <tr key={`r:${p.index}`} className="border-t border-hairline font-mono">
                      <td className="p-1">row</td>
                      <td className="p-1">{p.index}</td>
                      <td className="p-1 text-right">{p.rms !== null ? p.rms.toPrecision(5) : "—"}</td>
                      <td className="p-1 text-right">{p.maxAbs !== null ? p.maxAbs.toPrecision(5) : "—"}</td>
                      <td className="p-1 text-right">{p.nonfinite}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
