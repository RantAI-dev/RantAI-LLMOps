"use client";

import { useState } from "react";

import { MODELS } from "@/modules/learn/figures/data";
import { Select } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { fmtB, fmtCtx, type Model } from "@/modules/learn/lib/catalog";

const rowsOf = (m: Model): [string, string][] => [
  ["parameters", fmtB(m.params_b)],
  ["active per token", fmtB(m.active_b)],
  ["layers", m.layers != null ? String(m.layers) : "–"],
  ["residual width", m.d_model != null ? String(m.d_model) : "–"],
  ["query / KV heads", m.n_head != null ? `${m.n_head} / ${m.n_kv}` : m.n_kv != null ? `– / ${m.n_kv}` : "–"],
  ["attention", m.attn ? m.attn.kind : "–"],
  ["context", fmtCtx(m.context)],
  ["licence", m.licence],
];
const sourceOf = (m: Model) => `detail from the ${m.source === "catalogue" ? "snapshot's own description" : m.source === "card" ? "publisher's model card" : "snapshot"}`;

function Column({ m }: { m: Model }) {
  return (
    <div className="min-w-0" data-testid="recipe-col">
      <p className="text-[14px] font-bold text-ink">{m.name}</p>
      <p className="text-[12px] text-ink-soft">
        {m.publisher} · {m.arch}
      </p>
      <dl className="mt-3 space-y-1.5 text-[12.5px]">
        {rowsOf(m).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="shrink-0 text-ink-soft">{k}</dt>
            <dd className="min-w-0 text-right font-mono text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <ul className="mt-3 space-y-1.5 text-[12px] text-ink">
        {m.notes.slice(0, 4).map((n) => (
          <li key={n} className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
            {n}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-ink-soft">{sourceOf(m)}</p>
    </div>
  );
}

/** Two models from the snapshot side by side: the differences are a short list (lesson G2). */
export default function G2Recipe() {
  const [a, setA] = useState("llama-3.2-3b-instruct");
  const [b, setB] = useState("qwen3-4b");
  const opts = MODELS.map((m) => ({ id: m.id, label: m.name }));
  const A = MODELS.find((m) => m.id === a) ?? MODELS[0];
  const B = MODELS.find((m) => m.id === b) ?? MODELS[1];
  return (
    <FigureFrame
      id="g2-recipe"
      title="Two models, side by side"
      tag="Precomputed"
      caption="Nearly every dense open model since 2023 is the same block: **pre-norm RMSNorm, rotary positions, SwiGLU, grouped-query attention**. Pick any two and the differences are a short list — which is the point. The architecture stopped being where the progress was."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
          <Select label="left" value={a} options={opts} onChange={setA} labelWidth="w-10" />
          <Select label="right" value={b} options={opts} onChange={setB} labelWidth="w-10" />
        </div>
        <div className="grid gap-x-10 gap-y-6 md:grid-cols-2 md:divide-x md:divide-hairline [&>*:first-child]:md:pr-8 [&>*:last-child]:md:pl-8">
          <Column m={A} />
          <Column m={B} />
        </div>
      </div>
    </FigureFrame>
  );
}
