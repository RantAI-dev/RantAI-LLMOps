"use client";

import { useState } from "react";

import { Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { ROUTERS, ROUTER_BASE, routeTopK } from "@/modules/learn/lib/catalog";

/** Three routing functions turn the same eight scores into weights; the top-k are kept (lesson G3). */
export default function G3Routing() {
  const [topk, setTopk] = useState(2);
  const [spread, setSpread] = useState(1);
  const z = ROUTER_BASE.map((x) => x * spread);
  return (
    <FigureFrame
      id="g3-routing"
      title="Three routing functions, one set of scores"
      tag="Computed live"
      caption="The router produces a score per expert; how those become weights is a design choice, and the snapshot contains three. **Softmax** makes them compete — raising one lowers the rest. **Sigmoid** scores each expert on its own, so several can be confidently chosen. **Square-root softplus** sits between. All three are computed here on the same scores."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Slider label="top-k" value={topk} min={1} max={6} step={1} digits={0} onChange={setTopk} labelWidth="w-32" />
          <Slider label="how decisive the router is" value={spread} min={0.2} max={3} step={0.05} digits={2} onChange={setSpread} labelWidth="w-48" />
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {ROUTERS.map((r) => {
            const w = r.fn(z);
            const { chosen, pct } = routeTopK(w, topk);
            const mx = Math.max(...w);
            const sum = w.reduce((p, q) => p + q, 0);
            return (
              <div key={r.id} data-testid={`router-${r.id}`}>
                <p className="text-[13px] font-bold text-ink">{r.label}</p>
                <p className="mb-2 text-[11px] text-ink-soft">{r.who}</p>
                <ul className="space-y-1">
                  {w.map((v, i) => {
                    const on = chosen.includes(i);
                    return (
                      <li key={i} className="flex items-center gap-2 text-[11px]">
                        <span className={`w-5 ${on ? "text-ink" : "text-ink-soft"}`}>e{i + 1}</span>
                        <div className="h-2.5 flex-1">
                          <div className={`h-full rounded-sm ${on ? r.cls.replace("fill-", "bg-") : "bg-border"}`} style={{ width: `${Math.max(1.5, 100 * (v / mx))}%` }} />
                        </div>
                        <span className="w-9 text-right font-mono text-ink-soft" data-testid="router-pct">
                          {on ? `${fmt(pct[i], 0)}%` : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-[11px] text-ink-soft">
                  all eight add to {fmt(sum, 2)} {r.note}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </FigureFrame>
  );
}
