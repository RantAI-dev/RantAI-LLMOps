"use client";

import { useState } from "react";

import { FigButton, Select, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LinePlot } from "@/modules/learn/figures/line-plot";
import { KV_MODELS, kvPerToken, weightBytesQ4 } from "@/modules/learn/lib/serving";

const ctxLabel = (c: number) => (c >= 1024 ? `${fmt(c / 1024, 0)}k` : String(c));

/** What the key-value cache of a conversation costs, from a model's shape and the length so far (lesson E2). */
export default function E2Kv() {
  const [model, setModel] = useState("4b");
  const [ctx, setCtx] = useState(8192);
  const [bits, setBits] = useState<16 | 8>(16);
  const m = KV_MODELS.find((x) => x.id === model)!;
  const per = kvPerToken(m, bits / 8);
  const cacheGB = (ctx * per) / 1e9;
  const weightsGB = weightBytesQ4(m.params) / 1e9;
  const rivals = cacheGB > weightsGB * 0.5;
  const pts: [number, number][] = Array.from({ length: 65 }, (_, k) => [(k / 64) * ctx, (((k / 64) * ctx) * per) / 1e9]);
  const top = Math.max(0.1, cacheGB) * 1.1;
  const rows: [string, string][] = [
    ["layers", String(m.layers)],
    ["key/value heads", String(m.kvHeads)],
    ["head width", String(m.headDim)],
    ["per token", `${fmt(per / 1024, 1)} KiB`],
    [`at ${ctxLabel(ctx)} tokens`, `${fmt(cacheGB, 2)} GB`],
    ["weights at 4.5 bits", `${fmt(weightsGB, 2)} GB`],
  ];
  return (
    <FigureFrame
      id="e2-kv"
      title="The cache, and what a long chat costs"
      tag="Computed live"
      caption="Keys and values for every earlier token are kept so they need not be recomputed. That turns generation from quadratic into linear — and turns memory into the thing that runs out. **The numbers are the standard arithmetic**, computed from the configuration you pick."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_auto]">
          <Select label="model" value={model} options={KV_MODELS.map((x) => ({ id: x.id, label: x.label }))} onChange={setModel} labelWidth="w-12" />
          <Slider label="context" value={ctx} min={512} max={131072} step={512} digits={0} onChange={setCtx} labelWidth="w-16" />
          <div className="flex items-center gap-1.5" role="group" aria-label="cache precision">
            <span className="text-[13px] text-ink-soft">cache</span>
            <FigButton pressed={bits === 16} onClick={() => setBits(16)}>
              16-bit
            </FigButton>
            <FigButton pressed={bits === 8} onClick={() => setBits(8)}>
              8-bit
            </FigButton>
          </div>
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <LinePlot
            frame={{ w: 460, h: 230, l: 52, r: 14, t: 16, b: 34 }}
            x={[0, ctx]}
            y={[0, top]}
            xTicks={[0, ctx / 2, ctx]}
            yTicks={[0, top / 2, top].map((v) => Number(v.toPrecision(2)))}
            xFormat={(v) => ctxLabel(Math.round(v))}
            yFormat={(v) => (v < 10 ? fmt(v, 2) : fmt(v, 0))}
            xLabel="tokens in the conversation"
            yLabel="GB of cache"
            label="Cache size against conversation length"
            series={[{ points: pts, className: "stroke-warning" }]}
          />
          <div>
            <dl className="space-y-1.5 text-[13px]" data-testid="kv-rows">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="font-mono whitespace-nowrap text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-[11px] leading-5 text-ink-soft">2 × layers × kv-heads × head width × bytes, per token — the whole formula. {m.source}.</p>
            <p className={`mt-2 text-[12px] ${rivals ? "text-danger dark:text-danger-solid" : "text-success"}`} data-testid="kv-verdict">
              {rivals ? "the cache now rivals the weights themselves" : "the weights still dominate at this length"}
            </p>
          </div>
        </div>
      </div>
    </FigureFrame>
  );
}
