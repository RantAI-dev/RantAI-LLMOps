"use client";

import { useState } from "react";

import { MODELS } from "@/modules/learn/figures/data";
import { FigButton, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { COUNT_WORDS, activeFraction, fmtB, sparseRows, type Model } from "@/modules/learn/lib/catalog";

const expertsText = (m: Model) => {
  const e = m.experts;
  return e && e.routed ? `${e.routed} routed${e.shared ? ` + ${e.shared} shared` : ""}, top-${e.topk} · ${e.routing}${e.latent ? ` · latent ${e.latent}` : ""}` : "expert counts not stated in the snapshot";
};

/** Every mixture of experts in the snapshot: the bar is the whole model, the lit part is what one token touches (lesson G3). */
export default function G3Sparse() {
  const [sort, setSort] = useState<"total" | "sparsity">("total");
  const rows = sparseRows(MODELS).sort((x, y) => (sort === "total" ? y.params_b - x.params_b : (activeFraction(x) ?? 2) - (activeFraction(y) ?? 2)));
  const maxLog = Math.log10(Math.max(...rows.map((m) => m.params_b)));
  const word = COUNT_WORDS[rows.length] ?? String(rows.length);
  return (
    <FigureFrame
      id="g3-sparse"
      title={`${word} ways to be sparse`}
      tag="Precomputed"
      caption="Every mixture of experts in the snapshot, by how much of itself it uses per token. The bar is the whole model; the lit part is what a single token touches. **The design space is wide**: six experts of 384, or twenty-two of 512, or eight of 128, with or without a shared expert that every token always uses."
    >
      <div className="space-y-3">
        <div className="flex items-center gap-1.5" role="group" aria-label="order">
          <span className="text-[13px] text-ink-soft">order</span>
          <FigButton pressed={sort === "total"} onClick={() => setSort("total")}>
            by size
          </FigButton>
          <FigButton pressed={sort === "sparsity"} onClick={() => setSort("sparsity")}>
            by sparsity
          </FigButton>
        </div>
        <ul className="space-y-2.5" data-testid="sparse-rows">
          {rows.map((m) => {
            const wTot = (100 * (Math.log10(m.params_b) + 1)) / (maxLog + 1);
            const fr = activeFraction(m);
            return (
              <li key={m.id} className="grid items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,17rem)]">
                <span className="text-[12.5px] text-ink" data-testid="sparse-name">
                  {m.name}
                </span>
                <div className="min-w-0">
                  <div className="relative h-3.5" style={{ width: `${wTot}%` }}>
                    <div className={`absolute inset-0 rounded-[3px] ${fr == null ? "border border-dashed border-ink-soft" : "bg-border"}`} />
                    {fr != null ? <div className="absolute inset-y-0 left-0 rounded-[3px] bg-primary" style={{ width: `${Math.max(2, 100 * Math.max(0.012, fr))}%` }} /> : null}
                  </div>
                  <p className="mt-0.5 font-mono text-[10.5px] text-ink-soft" data-testid="sparse-nums">
                    {m.active_b != null ? `${fmtB(m.active_b)} of ${fmtB(m.params_b)}${fr != null ? ` · ${fmt(100 * fr, fr < 0.1 ? 1 : 0)} %` : ""}` : `? of ${fmtB(m.params_b)}`}
                  </p>
                </div>
                <span className={`text-[11.5px] ${m.experts?.routed ? "text-ink" : "text-ink-soft"}`}>{expertsText(m)}</span>
              </li>
            );
          })}
        </ul>
        <p className="text-[11px] text-ink-soft">Bar length is a log scale; the lit fraction is the real ratio; a dashed bar means the active count is not stated.</p>
      </div>
    </FigureFrame>
  );
}
