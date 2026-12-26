"use client";

import { useMemo, useState } from "react";

import { Seg, Select, Slider } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { PixelCanvas, sceneRgb, toRgba } from "@/modules/learn/figures/vision-parts";
import { LMS, TILE, VIT_TOKENS, vlmBill, type LmId } from "@/modules/learn/lib/vision";

const fmtInt = (v: number) => Math.round(v).toLocaleString("en-GB");
function fmtBig(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)} T`;
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)} G`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)} M`;
  return fmtInt(v);
}
function fmtBytes(b: number): string {
  if (b >= 2 ** 30) return `${(b / 2 ** 30).toFixed(2)} GiB`;
  if (b >= 2 ** 20) return `${(b / 2 ** 20).toFixed(1)} MiB`;
  if (b >= 2 ** 10) return `${(b / 2 ** 10).toFixed(1)} KiB`;
  return `${fmtInt(b)} B`;
}

/** What one image costs a language model: tokens, KV cache and FLOPs for a LLaVA-style pipeline (lesson M4). */
export default function M4Vlm() {
  const [side, setSide] = useState(672);
  const [mode, setMode] = useState<"one" | "any">("one");
  const [merge, setMerge] = useState<"1" | "2">("1");
  const [lm, setLm] = useState<LmId>("vic7");
  const [ctx, setCtx] = useState<"4096" | "8192" | "32768">("4096");
  const [kv, setKv] = useState<"f16" | "q8_0">("f16");
  const pal = useThemeColors();
  const rgb = useMemo(() => sceneRgb(TILE, pal), [pal]);
  const rgba = useMemo(() => toRgba(TILE * TILE, (i) => [rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]]), [rgb]);
  const model = LMS[lm];
  const b = vlmBill({ side, anyres: mode === "any", merge: Number(merge), lm, ctx: Number(ctx), kv });
  const g = b.g;
  const fits = b.share <= 1;
  const boxes: [string, string, string, string][] = [
    ["vision encoder", `ViT-L/14 at ${TILE} px`, `${b.tiles} pass${b.tiles > 1 ? "es" : ""} × ${VIT_TOKENS - 1} features`, "text-info"],
    ["projector (mmproj)", `MLP 1024 → ${model.d} → ${model.d}`, `${(b.proj / 1e6).toFixed(1)} M weights`, "text-purple"],
    ["image tokens", `${fmtInt(b.tokens)} × ${model.d}`, merge === "2" ? `2×2 merged: ${b.perTile} per tile` : `${b.perTile} per tile`, "text-primary"],
  ];
  const note = mode === "any" && g > 1 ? `${g}×${g} tiles + a ${TILE}-px thumbnail` : side > TILE ? `resized to ${TILE}: detail lost` : side < TILE ? `upscaled to ${TILE}` : `one ${TILE}-px tile`;
  const rows: [string, string][] = [
    ["KV cache per token", fmtBytes(b.kvTok)],
    ["KV cache for this image", fmtBytes(b.kvImage)],
    ["encoder FLOPs ≈ 2 · 304 M · 577 per tile", fmtBig(b.enc)],
    ["LM prefill FLOPs for the image ≈ 2 · N · tokens", fmtBig(b.prefill)],
  ];
  return (
    <FigureFrame
      id="m4-vlm"
      title="What one image costs a language model"
      tag="Computed live"
      caption="A LLaVA-style pipeline. LLaVA-1.5 resizes the image to one 336-pixel tile (576 tokens); any-resolution models such as LLaVA-NeXT cut it into a grid of tiles plus a thumbnail. Each tile goes through a ViT-L/14 encoder (576 patch features), a small MLP **projector** maps each feature to the language model's width, and the results sit in the context as ordinary tokens. Every one of them takes KV cache like a word does. The model shapes are real; the arithmetic is the lesson's formula."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="image side" value={side} min={224} max={1344} step={112} format={(v) => `${v} px`} onChange={setSide} labelWidth="w-28" />
          <Seg label="tiling" value={mode} onChange={setMode} options={[{ id: "one", label: "resize to one tile" }, { id: "any", label: "any-res tiles" }]} labelWidth="w-28" />
          <Seg label="merge" value={merge} onChange={setMerge} options={[{ id: "1", label: "none" }, { id: "2", label: "2×2" }]} labelWidth="w-28" />
          <Select label="language model" value={lm} onChange={setLm} options={(Object.keys(LMS) as LmId[]).map((id) => ({ id, label: LMS[id].name }))} labelWidth="w-28" className="md:col-span-2" />
          <Seg label="context" value={ctx} onChange={setCtx} options={[{ id: "4096", label: "4k" }, { id: "8192", label: "8k" }, { id: "32768", label: "32k" }]} labelWidth="w-28" />
          <Seg label="KV cache" value={kv} onChange={setKv} options={[{ id: "f16", label: "f16" }, { id: "q8_0", label: "q8_0" }]} labelWidth="w-28" />
        </div>
        <div className="grid items-start gap-5 md:grid-cols-[150px_minmax(0,1fr)]">
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-ink">{`${side}×${side} image`}</p>
            <div className="relative aspect-square w-[150px] border border-border">
              <PixelCanvas w={TILE} h={TILE} rgba={rgba} label="The image, with the tile grid drawn over it" className="absolute inset-0 h-full w-full" />
              <svg viewBox="0 0 150 150" className="absolute inset-0 h-full w-full" aria-hidden="true">
                {Array.from({ length: g * g }, (_, q) => (
                  <rect key={q} x={(q % g) * (150 / g) + 0.75} y={Math.floor(q / g) * (150 / g) + 0.75} width={150 / g - 1.5} height={150 / g - 1.5} fill="none" className="stroke-primary" strokeWidth={1.5} />
                ))}
              </svg>
            </div>
            {mode === "any" && g > 1 ? (
              <div className="flex items-start gap-2">
                <PixelCanvas w={TILE} h={TILE} rgba={rgba} label="The thumbnail" className="h-[57px] w-[57px] shrink-0 border border-primary" />
                <p className="text-[10px] text-ink-soft">{note}</p>
              </div>
            ) : (
              <p className="text-[10px] text-ink-soft">{note}</p>
            )}
          </div>
          <div className="space-y-4">
            <div className="grid items-stretch gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
              {boxes.map(([h1, l2, l3, col], i) => (
                <div key={h1} className="contents">
                  <div className="rounded-md border border-border bg-surface-2 px-3 py-2" data-testid={`m4-box-${i}`}>
                    <p className={`text-[11px] font-bold ${col}`}>{h1}</p>
                    <p className="mt-1 text-[10.5px] text-ink">{l2}</p>
                    <p className="mt-0.5 text-[10px] text-ink-soft">{l3}</p>
                  </div>
                  {i < 2 ? <span aria-hidden="true" className="self-center text-ink-soft">→</span> : null}
                </div>
              ))}
            </div>
            <dl className="grid gap-x-8 gap-y-1 text-[12px] md:grid-cols-2" data-testid="m4-rows">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="font-mono font-semibold text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        <div className="space-y-1.5" data-testid="m4-ctx">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
            <span className="font-semibold text-ink">{`context window: ${fmtInt(Number(ctx))} tokens`}</span>
            <span className={fits ? (b.share > 0.5 ? "text-warning" : "text-ink-soft") : "text-danger"}>
              {fits ? `${(100 * b.share).toFixed(1)} % taken by one image; ${fmtInt(Number(ctx) - b.tokens)} left for text` : `needs ${fmtInt(b.tokens)}: does not fit`}
            </span>
          </div>
          <div className="h-4 w-full rounded bg-surface-2">
            <div className={`h-4 rounded ${fits ? "bg-primary" : "bg-danger"}`} style={{ width: `${Math.max(1, 100 * Math.min(1, b.share))}%` }} />
          </div>
          <p className="text-[10px] text-ink-soft">{`a full ${fmtInt(Number(ctx))}-token cache on ${model.name}: ${fmtBytes(b.kvCtx)} (${model.layers} layers · ${model.kvh} KV heads × ${model.hd})`}</p>
        </div>
      </div>
    </FigureFrame>
  );
}
