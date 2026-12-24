"use client";

import { useState } from "react";

import { MODELS } from "@/modules/learn/figures/data";
import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { cacheGiB, cacheTone, fmtCtx, kvKiBPerToken, type Model } from "@/modules/learn/lib/catalog";

const TONE = { ok: "bg-success", mid: "bg-warning", high: "bg-danger" } as const;
const mechanism = (m: Model) => {
  const kind = m.attn?.kind ?? "–";
  return kind === "compressed-latent" ? "one compressed latent head" : kind === "sliding+full" ? `${m.attn?.ratio} sliding (${m.attn?.window}) to full` : m.n_kv === 1 ? "a single KV head" : m.n_kv ? `${m.n_kv} KV heads` : kind;
};
const ROWS = MODELS.map((m) => ({ m, k: kvKiBPerToken(m) }))
  .filter((r): r is { m: Model; k: { kb: number; how: string } } => r.k !== null)
  .sort((x, y) => x.k.kb - y.k.kb);

/** The key/value cache per token of every model whose shape the snapshot states, and what a conversation costs (lesson G4). */
export default function G4Cache() {
  const [ctx, setCtx] = useState(16384);
  const maxKb = Math.max(...ROWS.map((r) => r.k.kb));
  return (
    <FigureFrame
      id="g4-cache"
      title="What a conversation costs, model by model"
      tag="Computed live"
      caption="The key/value cache per token in 16-bit, computed from each model's own shape where the snapshot states it (KiB and GiB, powers of 1,024). Three mechanisms are drawn: **grouped-query** (fewer KV heads than query heads), **few KV heads** towards the limit, and **a compressed latent** instead of heads at all. The fourth, **sliding windows**, is Kolibri-1's — the snapshot does not state its head shape, so it cannot be drawn in bytes; the problem set works out the fraction of the cache it keeps."
    >
      <div className="space-y-4">
        <Slider label="conversation length" value={ctx} min={1024} max={131072} step={1024} digits={0} onChange={setCtx} labelWidth="w-36" />
        <ul className="space-y-3" data-testid="cache-rows">
          {ROWS.map(({ m, k }) => {
            const gib = cacheGiB(k.kb, ctx);
            return (
              <li key={m.id} className="grid items-center gap-x-4 gap-y-0.5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,13rem)]">
                <span className="text-[12.5px] text-ink">{m.name}</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <div className={`h-3 rounded-[3px] ${TONE[cacheTone(gib)]}`} style={{ width: `${Math.max(1.5, 78 * (k.kb / maxKb))}%` }} />
                    <span className="whitespace-nowrap font-mono text-[10.5px] text-ink-soft" data-testid="cache-nums">
                      {fmt(k.kb, 0)} KiB/token · {fmt(gib, 2)} GiB
                    </span>
                  </div>
                </div>
                <span className="text-[11.5px] text-ink-soft md:text-right">
                  {mechanism(m)} <span className="text-ink-faint">({k.how})</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-[11px] text-ink-soft">
          cache at {fmtCtx(ctx)} tokens. Green under 2 GiB · amber to 8 GiB · red beyond. Only models whose shape the snapshot states can be drawn here.
        </p>
      </div>
    </FigureFrame>
  );
}
