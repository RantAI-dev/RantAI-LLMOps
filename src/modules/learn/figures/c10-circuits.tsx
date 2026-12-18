"use client";

import { useState } from "react";

import { Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, PARAMS, PRESET_SENTENCES, parseSentence, probsAt, runText, topWords, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";
import { forward } from "@/modules/learn/lib/micro";

/** Where one head looks (its query-key side) and what depends on what it moves (the model's answer with and without it). */
export default function C10Circuits() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [layer, setLayer] = useState(1);
  const [head, setHead] = useState(1);
  const [pos, setPos] = useState(6);
  const parsed = parseSentence(text);
  const words = parsed.ok ? parsed.words : [];
  const T = words.length;
  const t = Math.min(pos, T - 1);
  const tr = runText(text);
  const off = parsed.ok ? forward(CFG, PARAMS, parsed.ids, { ablate: [[layer, head]] }) : tr;
  const weights = Array.from({ length: t + 1 }, (_, s) => tr.layers[layer].att[(head * T + t) * T + s]);
  const pOn = probsAt(tr, t);
  const pOff = probsAt(off, t);
  const nextId = t + 1 < T ? tr.tokens[t + 1] : null;
  const topOn = topWords(pOn, 3);
  const topOff = topWords(pOff, 3);
  const list = (xs: { id: number; p: number }[]) => xs.map((g) => `${word(g.id)} ${fmt(g.p * 100, 0)} %`).join(", ");
  return (
    <FigureFrame
      id="c10-circuits"
      title="Where a head looks, and what depends on what it moves"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Computed from the trained weights. The left half is the query-key side of one head: which earlier words the asking word attends to. The right half asks what the rest of the model gets from that head: it runs the whole model twice, once as trained and once with this head's output removed, and compares the probability of the word that really follows. A head whose removal changes little is not needed for this word, which is common because the work is shared."
    >
      <SentencePicker
        text={text}
        onChange={(t2) => {
          setText(t2);
          setPos((p) => Math.min(p, t2.split(/\s+/).length - 1));
        }}
      />
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Select label="Layer" value={String(layer) as "0" | "1"} options={[{ id: "0", label: "0 (first block)" }, { id: "1", label: "1 (second block)" }]} onChange={(v) => setLayer(Number(v))} labelWidth="w-12" />
        <Select label="Head" value={String(head) as "0"} options={[0, 1, 2, 3].map((h) => ({ id: String(h) as "0", label: `head ${h}` }))} onChange={(v) => setHead(Number(v))} labelWidth="w-12" />
        <Select label="Asking word" value={String(t)} options={words.map((w, i) => ({ id: String(i), label: `${i + 1}. ${w}` }))} onChange={(v) => setPos(Number(v))} labelWidth="w-24" />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-md bg-surface-2 px-3 py-3">
          <p className="text-[13px] font-semibold text-ink">Where to look (queries and keys)</p>
          <ul className="mt-2 space-y-1" data-testid="circuit-look">
            {weights.map((w, s) => (
              <li key={s} className="grid grid-cols-[84px_minmax(0,1fr)_40px] items-center gap-2 text-[12px]">
                <span className="font-mono text-ink">
                  {s + 1}. {word(tr.tokens[s])}
                </span>
                <span className="h-2 rounded-full bg-border">
                  <span className="block h-2 rounded-full bg-info" style={{ width: `${w * 100}%` }} />
                </span>
                <span className="text-right font-mono text-ink">{fmt(w, 2)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-md bg-surface-2 px-3 py-3" data-testid="circuit-move">
          <p className="text-[13px] font-semibold text-ink">What depends on what it moves</p>
          <dl className="mt-2 space-y-2 text-[12px] text-ink">
            <div>
              <dt className="text-ink-soft">The model as trained guesses</dt>
              <dd className="font-mono">{list(topOn)}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">
                With layer {layer} head {head} switched off it guesses
              </dt>
              <dd className="font-mono">{list(topOff)}</dd>
            </div>
            {nextId !== null ? (
              <div className="border-t border-hairline pt-2">
                <dt className="text-ink-soft">
                  Probability of the word that really follows, “{word(nextId)}”
                </dt>
                <dd className="font-mono" data-testid="circuit-prob">
                  {fmt(pOn[nextId] * 100, 0)} % as trained, {fmt(pOff[nextId] * 100, 0)} % without this head
                </dd>
              </div>
            ) : (
              <p className="border-t border-hairline pt-2 text-ink-soft">This is the last word, so there is no real next word to compare with.</p>
            )}
          </dl>
        </div>
      </div>
    </FigureFrame>
  );
}
