/** Shared coordinate semantics, d3-hierarchy squarified treemap, and layer-role matrix.
 * No payload sampling, transpose, or inferred execution topology.
 */
import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";

export type TileValue = number | "NaN" | "+Infinity" | "-Infinity";
export type TileQuery = { row: string; col: string; plane: string; rows: number; cols: number };
export type WeightTile = TileQuery & {
  matrixRows: string;
  matrixCols: string;
  planes: string;
  rowAxis: number | null;
  colAxis: number | null;
  outerAxes: number[];
  outerIndices: string[];
  values: TileValue[];
  firstElement: string;
  rowStride: string;
  coverage: string;
  readBytes: number;
};

export function matrixLayout(shape: string[], gguf: boolean) {
  const colAxis = shape.length ? (gguf ? 0 : shape.length - 1) : null;
  const rowAxis = shape.length > 1 ? (gguf ? 1 : shape.length - 2) : null;
  const outerAxes = shape.map((_, i) => i).filter((i) => i !== rowAxis && i !== colAxis);
  return {
    matrixRows: rowAxis === null ? "1" : shape[rowAxis],
    matrixCols: colAxis === null ? "1" : shape[colAxis],
    planes: outerAxes.reduce((n, i) => n * BigInt(shape[i]), BigInt(1)).toString(),
    rowAxis,
    colAxis,
    outerAxes,
  };
}

export function planeIndices(shape: string[], gguf: boolean, plane: string) {
  const { outerAxes } = matrixLayout(shape, gguf);
  let rest = BigInt(plane);
  const result = outerAxes.map(() => "0");
  const order = gguf ? outerAxes.map((_, i) => i) : outerAxes.map((_, i) => i).reverse();
  for (const i of order) {
    const size = BigInt(shape[outerAxes[i]]);
    result[i] = (rest % size).toString();
    rest /= size;
  }
  return result;
}

export const encodeWeight = (v: number): TileValue =>
  Number.isNaN(v) ? "NaN" : v === Infinity ? "+Infinity" : v === -Infinity ? "-Infinity" : v;

export function differenceValues(base: TileValue[], candidate: TileValue[]): TileValue[] {
  return base.map((v, i) =>
    typeof v === "number" && typeof candidate[i] === "number"
      ? encodeWeight((candidate[i] as number) - v)
      : "NaN"
  );
}

export type MapRect = { label: string; bytes: string; x: number; y: number; width: number; height: number };

/** Squarified treemap via d3-hierarchy with bigint-safe relative weighting. */
export function storageTreemap(
  items: { label: string; bytes: string }[],
  x = 0,
  y = 0,
  width = 900,
  height = 320
): MapRect[] {
  const rows = items.filter((r) => BigInt(r.bytes) > BigInt(0));
  if (!rows.length) return [];
  if (rows.length === 1) return [{ ...rows[0], x, y, width, height }];

  const total = rows.reduce((n, r) => n + BigInt(r.bytes), BigInt(0));
  const scale = BigInt(1_000_000_000);
  type TreeDatum = { label: string; bytes: string; weight?: number; children?: TreeDatum[] };
  const root = hierarchy<TreeDatum>({
    label: "__root__",
    bytes: total.toString(),
    children: rows.map((r) => ({
      ...r,
      weight: Math.max(1e-9, Number((BigInt(r.bytes) * scale) / total) / 1e9),
    })),
  })
    .sum((d) => d.weight ?? 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  const laid = treemap<TreeDatum>().tile(treemapSquarify).size([width, height]).round(false)(root);

  return laid.leaves().map((leaf) => ({
    label: leaf.data.label,
    bytes: leaf.data.bytes,
    x: x + leaf.x0,
    y: y + leaf.y0,
    width: Math.max(0, leaf.x1 - leaf.x0),
    height: Math.max(0, leaf.y1 - leaf.y0),
  }));
}

export const LAYER_ROLES = [
  "attn_q",
  "attn_k",
  "attn_v",
  "attn_o",
  "attn_norm",
  "ffn_gate",
  "ffn_up",
  "ffn_down",
  "ffn_norm",
  "other",
] as const;

export type LayerRole = (typeof LAYER_ROLES)[number];

export type LayerMatrixCell = {
  tensorName: string;
  dtype: string;
  storedBytes: string | null;
  tensorCount: number;
};

export type LayerMatrixRow = {
  layer: number;
  group: string;
  cells: Partial<Record<LayerRole, LayerMatrixCell>>;
};

export type LayerMatrix = {
  roles: LayerRole[];
  rows: LayerMatrixRow[];
  totalLayers: number;
  truncatedLayers: boolean;
  nonLayerCount: number;
};

const LAYER_RE = /(?:^|\.)(?:layers|layer|blk|blocks|h)\.(\d+)\.(.+)$/;

export function classifyLayerRole(suffix: string): LayerRole {
  const s = suffix.toLowerCase();
  if (/(?:^|\.)(attn_q|q_proj|wq|query)(?:\.|$)/.test(s)) return "attn_q";
  if (/(?:^|\.)(attn_k|k_proj|wk|key)(?:\.|$)/.test(s)) return "attn_k";
  if (/(?:^|\.)(attn_v|v_proj|wv|value)(?:\.|$)/.test(s)) return "attn_v";
  if (/(?:^|\.)(attn_output|attn_o|o_proj|wo|out_proj)(?:\.|$)/.test(s)) return "attn_o";
  if (/(?:^|\.)(attn_norm|input_layernorm|ln_1|self_attn_layer_norm|pre_attention_layernorm|attn_q_norm|attn_k_norm)(?:\.|$)/.test(s))
    return "attn_norm";
  if (/(?:^|\.)(ffn_gate|gate_proj|w1|ffn_gate_exps)(?:\.|$)/.test(s)) return "ffn_gate";
  if (/(?:^|\.)(ffn_up|up_proj|w3|fc1|ffn_up_exps)(?:\.|$)/.test(s)) return "ffn_up";
  if (/(?:^|\.)(ffn_down|down_proj|w2|fc2|ffn_down_exps)(?:\.|$)/.test(s)) return "ffn_down";
  if (/(?:^|\.)(ffn_norm|post_attention_layernorm|ln_2|final_layer_norm|pre_feedforward_layernorm|post_feedforward_layernorm)(?:\.|$)/.test(s))
    return "ffn_norm";
  return "other";
}

/** Build a compact Layer x Role matrix purely from already-indexed tensor metadata (zero extra disk I/O). */
export function buildLayerMatrix(
  tensors: Array<{ name: string; dtype: string; storedBytes: string | null; group: string }>,
  maxLayers = 256
): LayerMatrix {
  const byLayer = new Map<number, LayerMatrixRow>();
  const usedRoles = new Set<LayerRole>();
  let nonLayerCount = 0;

  for (const t of tensors) {
    const match = LAYER_RE.exec(t.name);
    if (!match) {
      nonLayerCount++;
      continue;
    }
    const layer = Number(match[1]);
    if (!Number.isSafeInteger(layer) || layer < 0) {
      nonLayerCount++;
      continue;
    }
    const role = classifyLayerRole(match[2]);
    usedRoles.add(role);
    let row = byLayer.get(layer);
    if (!row) {
      row = { layer, group: t.group, cells: {} };
      byLayer.set(layer, row);
    }
    const prev = row.cells[role];
    if (!prev) {
      row.cells[role] = {
        tensorName: t.name,
        dtype: t.dtype,
        storedBytes: t.storedBytes,
        tensorCount: 1,
      };
    } else {
      const prevBytes = prev.storedBytes === null ? BigInt(-1) : BigInt(prev.storedBytes);
      const nextBytes = t.storedBytes === null ? BigInt(-1) : BigInt(t.storedBytes);
      const sumBytes =
        prev.storedBytes !== null && t.storedBytes !== null
          ? (BigInt(prev.storedBytes) + BigInt(t.storedBytes)).toString()
          : prev.storedBytes ?? t.storedBytes;
      row.cells[role] = {
        // Keep the primary (largest, usually .weight rather than .bias) tensor clickable.
        tensorName: nextBytes > prevBytes ? t.name : prev.tensorName,
        dtype: nextBytes > prevBytes ? t.dtype : prev.dtype,
        storedBytes: sumBytes,
        tensorCount: prev.tensorCount + 1,
      };
    }
  }

  const sortedLayers = [...byLayer.keys()].sort((a, b) => a - b);
  const rows = sortedLayers.slice(0, maxLayers).map((l) => byLayer.get(l)!);
  const roles = LAYER_ROLES.filter((r) => usedRoles.has(r));
  return {
    roles,
    rows,
    totalLayers: sortedLayers.length,
    truncatedLayers: sortedLayers.length > maxLayers,
    nonLayerCount,
  };
}
