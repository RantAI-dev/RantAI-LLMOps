"use client";

import { useMemo, useRef, useState } from "react";

import { Seg, Timeline, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { useThemeColors } from "@/modules/learn/figures/use-theme-colors";
import { PixelCanvas, grayOf, sceneRgb, toRgba } from "@/modules/learn/figures/vision-parts";
import { D_VIT, vitCosts } from "@/modules/learn/lib/vision";

const DURATION = 16;
const fmtInt = (v: number) => Math.round(v).toLocaleString("en-GB");
function fmtBig(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)} T`;
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)} G`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)} M`;
  return fmtInt(v);
}

/** A scene cut into patches, and what each patch becomes (lesson M2). */
export default function M2Patches() {
  const [res, setRes] = useState<"224" | "336" | "448">("224");
  const [patch, setPatch] = useState<"8" | "14" | "16" | "32">("16");
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, false, DURATION * 0.52);
  const pal = useThemeColors();
  const R = Number(res);
  const P = Number(patch);
  const c = vitCosts(R, P, D_VIT);
  const { n, Np, N, len } = c;
  const rgb = useMemo(() => sceneRgb(R, pal), [R, pal]);
  const sceneRgba = useMemo(() => toRgba(R * R, (i) => [rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]]), [R, rgb]);
  const k = Math.min(Np - 1, Math.floor((tl.t / DURATION) * Np));
  const pr = Math.floor(k / n);
  const pc = k % n;
  const zoom = toRgba(P * P, (i) => {
    const y = Math.floor(i / P);
    const x = i % P;
    const o = 3 * ((pr * P + y) * R + pc * P + x);
    return [rgb[o], rgb[o + 1], rgb[o + 2]];
  });
  const strip = (() => {
    const g = grayOf(pal);
    return toRgba(len, (q) => {
      const px = Math.floor(q / 3);
      const ch = q % 3;
      const y = Math.floor(px / P);
      const x = px % P;
      return g(rgb[3 * ((pr * P + y) * R + pc * P + x) + ch] / 255);
    });
  })();
  const mx = Math.max(c.attn, c.lin);
  const rows: [string, string][] = [
    ["tokens: patches + 1 CLS", fmtInt(N)],
    ["attention scores per head", fmtInt(c.scores)],
    ["attention FLOPs per layer, 4N²d", fmtBig(c.attn)],
    ["projections + MLP per layer, 24Nd²", fmtBig(c.lin)],
    ["patch-embedding weights", fmtInt(c.embedWeights)],
  ];
  const lines = Array.from({ length: n + 1 }, (_, i) => i * P);
  return (
    <FigureFrame
      id="m2-patches"
      title="An image cut into patches, and what each patch becomes"
      tag="Computed live"
      caption="The scene on the left is rasterised in this page at the chosen resolution. A ViT cuts it into P×P patches, flattens each into P·P·3 numbers (the strip on the right is the real pixel vector of the highlighted patch) and multiplies by one learned matrix to get a token. Attention then compares every token with every other: its cost grows with the **square** of the token count. Widths are ViT-B (d = 768)."
    >
      <div ref={root} className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Seg label="resolution" value={res} onChange={setRes} options={[{ id: "224", label: "224" }, { id: "336", label: "336" }, { id: "448", label: "448" }]} labelWidth="w-20" />
          <Seg label="patch" value={patch} onChange={setPatch} options={[{ id: "8", label: "8" }, { id: "14", label: "14" }, { id: "16", label: "16" }, { id: "32", label: "32" }]} labelWidth="w-20" />
        </div>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} label="Patch" />
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,330px)_minmax(0,1fr)]">
          <div>
            <p className="mb-1 text-[11px] font-semibold text-ink" data-testid="m2-head">{`${R}×${R} px → ${n}×${n} patches of ${P}×${P}`}</p>
            <div className="relative aspect-square w-full border border-border">
              <PixelCanvas w={R} h={R} rgba={sceneRgba} label="A small landscape scene" className="absolute inset-0 h-full w-full" />
              <svg viewBox={`0 0 ${R} ${R}`} className="absolute inset-0 h-full w-full" aria-hidden="true">
                {c.dropped > 0 ? <rect x={n * P} y={0} width={R - n * P} height={R} className="fill-card" opacity={0.7} /> : null}
                {c.dropped > 0 ? <rect x={0} y={n * P} width={n * P} height={R - n * P} className="fill-card" opacity={0.7} /> : null}
                <g className="stroke-card" strokeOpacity={n > 30 ? 0.45 : 0.8} strokeWidth={R / 330}>
                  {lines.map((v) => (
                    <g key={v}>
                      <line x1={v} y1={0} x2={v} y2={n * P} />
                      <line x1={0} y1={v} x2={n * P} y2={v} />
                    </g>
                  ))}
                </g>
                <rect x={pc * P} y={pr * P} width={P} height={P} fill="none" className="stroke-primary" strokeWidth={(R / 330) * 2.2} />
              </svg>
            </div>
          </div>
          <div className="space-y-3 text-[12px]">
            <p className="font-semibold text-ink" data-testid="m2-patch">{`patch ${fmtInt(k + 1)} of ${fmtInt(Np)} (row ${pr + 1}, column ${pc + 1})`}</p>
            <div className="flex items-center gap-3">
              <PixelCanvas w={P} h={P} rgba={zoom} label="The highlighted patch, enlarged" className="h-14 w-14 shrink-0 border border-primary" />
              <span aria-hidden="true" className="text-ink-soft">→</span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[10.5px] text-ink-soft">{`flattened: ${P}·${P}·3 = ${fmtInt(len)} numbers`}</p>
                <PixelCanvas w={len} h={1} rgba={strip} label="The flattened pixel vector of the patch" className="block h-4 w-full border border-border" />
                <p className="text-[10.5px] text-ink-soft">{`× E (${fmtInt(len)} × ${D_VIT}) + position → token ${fmtInt(k + 2)} of ${fmtInt(N)}`}</p>
              </div>
            </div>
            <dl className="space-y-1" data-testid="m2-rows">
              {rows.map(([kk, v]) => (
                <div key={kk} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{kk}</dt>
                  <dd className="font-mono font-semibold text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            {(
              [
                ["attention", c.attn, "bg-purple"],
                ["linear", c.lin, "bg-info"],
              ] as const
            ).map(([nm, v, col]) => (
              <div key={nm} className="flex items-center gap-2 text-[10.5px]">
                <span className="w-16 text-ink-soft">{nm}</span>
                <span className={`h-2.5 rounded-sm ${col}`} style={{ width: `${Math.max(1, (100 * v) / mx)}%` }} />
              </div>
            ))}
            <p className={`text-[10.5px] ${c.share > 0.5 || c.dropped > 0 ? "text-danger" : "text-ink-soft"}`} data-testid="m2-note">
              {`Attention is ${(100 * c.share).toFixed(0)} % of a layer's FLOPs; it overtakes the rest past N = 6d = ${fmtInt(c.crossover)}.${c.dropped > 0 ? ` ${R} is not a multiple of ${P}: ${c.dropped} px are dropped.` : ""}`}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
