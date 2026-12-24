"use client";

import { useRef, useState } from "react";

import { Slider, Timeline, fmt, useTimeline } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { KV_PER_FULL_LAYER_KIB, STACKS, attentionLayers, cacheGiB, cacheTone, fmtCtx, type LayerKind } from "@/modules/learn/lib/catalog";

const DURATION = 11;
const FILL: Record<LayerKind, string> = { attn: "fill-purple", linear: "fill-pink", window: "fill-info", ssm: "fill-success", mlp: "fill-border" };
const KEY: [LayerKind, string][] = [
  ["attn", "full attention — caches"],
  ["linear", "linear"],
  ["window", "window"],
  ["ssm", "state space"],
  ["mlp", "feed-forward"],
];
const PW = 190;
const SH = 190;
const ease = (x: number) => x * x * (3 - 2 * x);

/** Four stacks, one token rising through each; the cache only grows where a full-attention layer is (lesson G5). */
export default function G5Hybrid() {
  const [ctx, setCtx] = useState(65536);
  const root = useRef<HTMLDivElement>(null);
  const tl = useTimeline(DURATION, root, true, DURATION);
  const mx = Math.max(...STACKS.map((s) => cacheGiB(attentionLayers(s) * KV_PER_FULL_LAYER_KIB, ctx)));
  return (
    <FigureFrame
      id="g5-hybrid"
      title="Stacks that are not all attention"
      tag="Computed live"
      caption="Three hybrids in the snapshot and one pure transformer for comparison. A token travels up each stack; **the cache only grows where a full-attention layer is**. That is the whole bargain: give up some of the exact recall that attention provides, and the memory of a long conversation stops growing with it."
    >
      <div ref={root} className="space-y-3">
        <Slider label="conversation length" value={ctx} min={1024} max={262144} step={1024} digits={0} onChange={setCtx} labelWidth="w-36" />
        <p className="text-[11px] text-ink-soft">
          Every full-attention layer is drawn with 8 KV heads of width 128 (Qwen3 4B&apos;s real shape); the other models&apos; shapes are assumed to match, so this compares stacks, not products. Meter: cache so far, as the token climbs ({fmtCtx(ctx)} tokens).
        </p>
        <svg viewBox={`0 0 ${4 * PW + 20} ${SH + 110}`} role="img" aria-label="Four layer stacks with their cache meters" className="w-full">
          {STACKS.map((st, k) => {
            const x0 = 24 + k * PW;
            const top = 38;
            const bot = top + SH;
            const lh = SH / st.layers;
            const nAttn = attentionLayers(st);
            const total = cacheGiB(nAttn * KV_PER_FULL_LAYER_KIB, ctx);
            const at = Math.min(st.layers - 1, Math.floor(ease(Math.min(1, tl.t / DURATION + k * 0.02)) * st.layers));
            let grown = 0;
            for (let i = 0; i <= at; i++) if (st.pattern(i) === "attn") grown++;
            const soFar = cacheGiB(grown * KV_PER_FULL_LAYER_KIB, ctx);
            const mh = SH;
            const fh = mh * (soFar / (mx || 1));
            const tone = cacheTone(total);
            return (
              <g key={st.name} data-testid="hybrid-stack">
                <text x={x0} y={12} className="fill-ink text-[11.5px] font-bold">
                  {st.name}
                </text>
                <text x={x0} y={26} className="fill-ink-soft text-[9px]">
                  {st.sub}
                </text>
                {Array.from({ length: st.layers }, (_, i) => {
                  const kind = st.pattern(i);
                  return <rect key={i} x={x0} y={bot - (i + 1) * lh} width={PW - 60} height={Math.max(1.6, lh - 1.4)} rx={2} className={FILL[kind]} opacity={kind === "mlp" ? 0.45 : 0.9} />;
                })}
                <circle cx={x0 - 9} cy={bot - (at + 1) * lh + lh / 2} r={4} className="fill-primary" />
                <rect x={x0 + PW - 52} y={top} width={12} height={mh} rx={3} className="fill-border" />
                <rect x={x0 + PW - 52} y={bot - fh} width={12} height={fh} rx={3} className={tone === "high" ? "fill-danger" : tone === "mid" ? "fill-warning" : "fill-success"} />
                <text x={x0} y={bot + 16} className="fill-ink-soft text-[9.5px]">
                  {nAttn} attention layers
                </text>
                <text x={x0} y={bot + 30} className={`${tone === "high" ? "fill-danger" : "fill-ink"} font-mono text-[10.5px]`} data-testid="hybrid-gb">
                  {fmt(total, 2)} GiB of cache
                </text>
                <text x={x0} y={bot + 43} className="fill-ink-soft text-[8.5px]">
                  {st.shapeNote}
                </text>
              </g>
            );
          })}
        </svg>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-soft" aria-label="key">
          {KEY.map(([k, label]) => (
            <li key={k} className="flex items-center gap-1.5">
              <span className={`size-2.5 rounded-sm ${FILL[k].replace("fill-", "bg-")}`} />
              {label}
            </li>
          ))}
        </ul>
        <Timeline t={tl.t} duration={DURATION} playing={tl.playing} onToggle={tl.toggle} onSeek={tl.seek} reduced={tl.reduced} />
      </div>
    </FigureFrame>
  );
}
