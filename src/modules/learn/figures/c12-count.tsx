"use client";

import { useState } from "react";

import { FigButton, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { MICRO_CONFIG, microParamCount } from "@/modules/learn/lib/micro";

const int = (n: number) => n.toLocaleString("en-US");

type Setting = { vocab: number; dim: number; layers: number; ffn: number };
const OURS: Setting = { vocab: MICRO_CONFIG.vocab, dim: MICRO_CONFIG.dim, layers: MICRO_CONFIG.layers, ffn: MICRO_CONFIG.ffn };

function Field({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12px]">
      <span className="w-24 shrink-0 text-ink-soft">{label}</span>
      <input type="number" min={1} value={value} aria-label={label} onChange={(e) => onChange(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[12px] text-ink" />
    </label>
  );
}

/** Every weight array in the code listing of lesson 12, with its shape and how many numbers it holds. */
export default function C12Count() {
  const [s, setS] = useState<Setting>(OURS);
  const { vocab, dim, layers, ffn } = s;
  const lines: { name: string; shape: string; each: number; times: number }[] = [
    { name: "emb", shape: `${vocab} × ${dim}`, each: vocab * dim, times: 1 },
    { name: "norm1", shape: `${dim}`, each: dim, times: layers },
    { name: "wq", shape: `${dim} × ${dim}`, each: dim * dim, times: layers },
    { name: "wk", shape: `${dim} × ${dim}`, each: dim * dim, times: layers },
    { name: "wv", shape: `${dim} × ${dim}`, each: dim * dim, times: layers },
    { name: "wo", shape: `${dim} × ${dim}`, each: dim * dim, times: layers },
    { name: "norm2", shape: `${dim}`, each: dim, times: layers },
    { name: "w_gate", shape: `${dim} × ${ffn}`, each: dim * ffn, times: layers },
    { name: "w_up", shape: `${dim} × ${ffn}`, each: dim * ffn, times: layers },
    { name: "w_down", shape: `${ffn} × ${dim}`, each: ffn * dim, times: layers },
    { name: "final_norm", shape: `${dim}`, each: dim, times: 1 },
  ];
  const total = lines.reduce((a, l) => a + l.each * l.times, 0);
  const ours = microParamCount(MICRO_CONFIG);
  const isOurs = vocab === OURS.vocab && dim === OURS.dim && layers === OURS.layers && ffn === OURS.ffn;
  return (
    <FigureFrame
      id="c12-count"
      title="Counting every weight in the code"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Every array the code in this lesson creates, with its shape and how many numbers it holds. The output layer has no array of its own because it reuses the embedding. With the settings of the model we trained, the total is exactly the number of parameters in its weight file; change a setting to see which lines grow, and how fast."
    >
      <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Vocabulary" value={vocab} onChange={(n) => setS({ ...s, vocab: n })} />
        <Field label="Width (dim)" value={dim} onChange={(n) => setS({ ...s, dim: n })} />
        <Field label="Layers" value={layers} onChange={(n) => setS({ ...s, layers: n })} />
        <Field label="MLP width" value={ffn} onChange={(n) => setS({ ...s, ffn: n })} />
      </div>
      <div className="mt-2">
        <FigButton onClick={() => setS(OURS)} pressed={isOurs}>
          Settings of the trained model
        </FigButton>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-[12px]" data-testid="count-table">
          <thead className="text-ink-soft">
            <tr>
              <th className="py-1 pr-2 font-medium">Array</th>
              <th className="py-1 pr-2 font-medium">Shape</th>
              <th className="py-1 pr-2 text-right font-medium">Numbers each</th>
              <th className="py-1 pr-2 text-right font-medium">Copies</th>
              <th className="py-1 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.name} className="border-t border-hairline text-ink">
                <td className="py-1 pr-2 font-mono">{l.name}</td>
                <td className="py-1 pr-2 font-mono">{l.shape}</td>
                <td className="py-1 pr-2 text-right font-mono tabular-nums">{int(l.each)}</td>
                <td className="py-1 pr-2 text-right font-mono tabular-nums">{l.times}</td>
                <td className="py-1 text-right font-mono tabular-nums">{int(l.each * l.times)}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold text-ink">
              <td className="py-1 pr-2">Total</td>
              <td />
              <td />
              <td />
              <td className="py-1 text-right font-mono tabular-nums" data-testid="count-total">
                {int(total)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px] text-ink" aria-live="polite" data-testid="count-note">
        {isOurs
          ? `This is the trained model: ${int(ours)} parameters, the number stored in its weight file.`
          : total >= ours
            ? `${fmt(total / ours, 1)} times the ${int(ours)} parameters of the trained model.`
            : `${fmt(ours / total, 1)} times fewer than the ${int(ours)} parameters of the trained model.`}
      </p>
    </FigureFrame>
  );
}
