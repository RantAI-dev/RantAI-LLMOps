"use client";

import { useState } from "react";

import { Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, PARAMS, PRESET_SENTENCES, parseSentence, runText, topWords, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";

const rms = (a: ArrayLike<number>, off: number, n: number) => {
  let s = 0;
  for (let i = 0; i < n; i++) s += a[off + i] * a[off + i];
  return Math.sqrt(s / n);
};

/** What the output layer would predict if it read the residual stream at this point (the "logit lens"). */
export function readOut(x: ArrayLike<number>, off: number): { id: number; p: number }[] {
  const D = CFG.dim;
  const scale = 1 / Math.sqrt(rms(x, off, D) ** 2 + CFG.eps);
  const logits = new Float64Array(CFG.vocab);
  for (let v = 0; v < CFG.vocab; v++) {
    let s = 0;
    for (let d = 0; d < D; d++) s += x[off + d] * scale * PARAMS.finalNorm[d] * PARAMS.emb[v * D + d];
    logits[v] = s;
  }
  let max = -Infinity;
  for (const l of logits) max = Math.max(max, l);
  const e = logits.map((l) => Math.exp(l - max));
  const sum = e.reduce((a, b) => a + b, 0);
  return topWords(e.map((a) => a / sum), 3);
}

/** The residual stream of the trained micro model, stage by stage, with what each stage adds and what the model would guess at that point. */
export default function C6Resid() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [pos, setPos] = useState(7);
  const parsed = parseSentence(text);
  const words = parsed.ok ? parsed.words : [];
  const t = Math.min(pos, words.length - 1);
  const tr = runText(text);
  const D = CFG.dim;
  const o = t * D;
  const [l0, l1] = tr.layers;
  const stages: { name: string; stream: ArrayLike<number>; addition: ArrayLike<number> | null; adds: string }[] = [
    { name: "Embedding of the word", stream: tr.x0, addition: null, adds: "starting point" },
    { name: "After attention, block 1 (layer 0)", stream: l0.x1, addition: l0.attnOut, adds: "added by attention" },
    { name: "After the MLP, block 1 (layer 0)", stream: l0.x2, addition: l0.mlpOut, adds: "added by the MLP" },
    { name: "After attention, block 2 (layer 1)", stream: l1.x1, addition: l1.attnOut, adds: "added by attention" },
    { name: "After the MLP, block 2 (layer 1)", stream: l1.x2, addition: l1.mlpOut, adds: "added by the MLP" },
  ];
  const rows = stages.map((s) => ({ ...s, size: rms(s.stream, o, D), added: s.addition ? rms(s.addition, o, D) : null, guess: readOut(s.stream, o) }));
  const maxSize = Math.max(...rows.map((r) => Math.max(r.size, r.added ?? 0)));
  return (
    <FigureFrame
      id="c6-resid"
      title="The residual stream, one addition at a time"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Every sublayer adds its result to a running vector instead of replacing it. For the chosen word, each row shows how big the running vector is (root mean square of its 32 numbers), how much the sublayer just added, and what the output layer would guess next if it read the stream right there, a trick usually called the logit lens. Early guesses are poor; the last row is the model's real prediction."
    >
      <SentencePicker
        text={text}
        onChange={(t2) => {
          setText(t2);
          setPos((p) => Math.min(p, t2.split(/\s+/).length - 1));
        }}
      />
      <div className="mt-3">
        <Select label="Word" value={String(t)} options={words.map((w, i) => ({ id: String(i), label: `${i + 1}. ${w}` }))} onChange={(v) => setPos(Number(v))} labelWidth="w-12" />
      </div>
      <ol className="mt-3 space-y-2" data-testid="resid-stages">
        {rows.map((r, i) => (
          <li key={i} className="grid gap-x-3 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-[12px] md:grid-cols-[215px_minmax(0,1fr)_minmax(0,1.1fr)]">
            <span className="font-semibold text-ink">{r.name}</span>
            <div className="space-y-1">
              <div className="grid grid-cols-[88px_minmax(0,1fr)_40px] items-center gap-1.5">
                <span className="text-ink-soft">stream size</span>
                <span className="h-2 rounded-full bg-border">
                  <span className="block h-2 rounded-full bg-ink-soft" style={{ width: `${(r.size / maxSize) * 100}%` }} />
                </span>
                <span className="text-right font-mono text-ink">{fmt(r.size, 2)}</span>
              </div>
              {r.added !== null ? (
                <div className="grid grid-cols-[88px_minmax(0,1fr)_40px] items-center gap-1.5">
                  <span className="text-ink-soft">{r.adds}</span>
                  <span className="h-2 rounded-full bg-border">
                    <span className="block h-2 rounded-full bg-info" style={{ width: `${(r.added / maxSize) * 100}%` }} />
                  </span>
                  <span className="text-right font-mono text-ink">{fmt(r.added, 2)}</span>
                </div>
              ) : (
                <p className="text-ink-soft">{r.adds}</p>
              )}
            </div>
            <p className="text-ink" data-testid={`resid-guess-${i}`}>
              <span className="text-ink-soft">Would guess next: </span>
              {r.guess.map((g, j) => (
                <span key={j} className={j === 0 ? "font-semibold" : ""}>
                  {j ? ", " : ""}
                  <span className="font-mono">{word(g.id)}</span> {fmt(g.p * 100, 0)} %
                </span>
              ))}
            </p>
          </li>
        ))}
      </ol>
    </FigureFrame>
  );
}
