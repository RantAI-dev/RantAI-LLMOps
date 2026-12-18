"use client";

import { useState } from "react";

import { Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, HEAD_DIM, PRESET_SENTENCES, parseSentence, runText, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";

/** One query against every earlier key in the trained micro model: dot products, the scaling, the softmax and the mix of values. */
export default function C2Qkv() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [layer, setLayer] = useState(1);
  const [head, setHead] = useState(1);
  const [pos, setPos] = useState(7);
  const parsed = parseSentence(text);
  const words = parsed.ok ? parsed.words : [];
  const T = words.length;
  const t = Math.min(pos, T - 1);
  const tr = runText(text);
  const L = tr.layers[layer];
  const D = CFG.dim;
  const hd = HEAD_DIM;
  const rows = Array.from({ length: t + 1 }, (_, s) => {
    let dot = 0;
    for (let d = 0; d < hd; d++) dot += L.q[t * D + head * hd + d] * L.k[s * D + head * hd + d];
    return { s, dot, scaled: dot / Math.sqrt(hd), w: L.att[(head * T + t) * T + s] };
  });
  const sum = rows.reduce((a, r) => a + r.w, 0);
  const out = Array.from({ length: hd }, (_, d) => L.ctx[t * D + head * hd + d]);
  const outMax = Math.max(1e-9, ...out.map(Math.abs));
  const best = rows.reduce((a, r) => (r.w > a.w ? r : a), rows[0]);
  return (
    <FigureFrame
      id="c2-qkv"
      title="One word asks, every earlier word answers"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="This runs the small transformer we trained for this course. The chosen word makes a query; every word up to and including it offers a key. A key's score is its dot product with the query, divided by the square root of the head's width (8 numbers here, so by 2.83). A softmax turns the scores into weights that add up to 1, and the head's output is the weighted blend of the words' values."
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
        <Select label="Head" value={String(head) as "0" | "1" | "2" | "3"} options={[0, 1, 2, 3].map((h) => ({ id: String(h) as "0", label: `head ${h}` }))} onChange={(v) => setHead(Number(v))} labelWidth="w-12" />
        <Select
          label="Query word"
          value={String(t)}
          options={words.map((w, i) => ({ id: String(i), label: `${i + 1}. ${w}` }))}
          onChange={(v) => setPos(Number(v))}
          labelWidth="w-20"
        />
      </div>
      <div className="mt-3 overflow-x-auto rounded-md bg-surface-2 px-3 py-3" data-testid="qkv-table">
        <p className="mb-2 text-[13px] text-ink">
          The query from “<span className="font-mono">{words[t]}</span>” (word {t + 1}) against each key up to word {t + 1}, in layer {layer}, head {head}:
        </p>
        <table className="w-full min-w-[420px] text-left text-[12px]">
          <thead className="text-ink-soft">
            <tr>
              <th className="py-1 pr-2 font-medium">Key from</th>
              <th className="py-1 pr-2 text-right font-medium">q · k</th>
              <th className="py-1 pr-2 text-right font-medium">÷ √8</th>
              <th className="py-1 pr-2 font-medium">Weight after softmax</th>
              <th className="py-1 text-right font-medium">Weight</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.s} className={r === best ? "font-semibold text-ink" : "text-ink"}>
                <td className="py-0.5 pr-2 font-mono">
                  {r.s + 1}. {word(tr.tokens[r.s])}
                </td>
                <td className="py-0.5 pr-2 text-right font-mono tabular-nums">{fmt(r.dot, 2)}</td>
                <td className="py-0.5 pr-2 text-right font-mono tabular-nums">{fmt(r.scaled, 2)}</td>
                <td className="py-0.5 pr-2">
                  <span className="block h-2 rounded-full bg-border">
                    <span className="block h-2 rounded-full bg-info" style={{ width: `${r.w * 100}%` }} />
                  </span>
                </td>
                <td className="py-0.5 text-right font-mono tabular-nums">{fmt(r.w, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[13px] text-ink" data-testid="qkv-sum" aria-live="polite">
          The weights add up to <span className="font-mono">{fmt(sum, 2)}</span>. Most weight goes to word {best.s + 1}, “{word(tr.tokens[best.s])}”.
        </p>
      </div>
      <div className="mt-3">
        <p className="mb-1 text-[12px] text-ink-soft">The head&rsquo;s output at this word: the values blended with those weights (8 numbers)</p>
        <div className="grid grid-cols-8 gap-1" aria-label="The head's 8 output numbers">
          {out.map((a, i) => (
            <div key={i} className="text-center">
              <div className="relative mx-auto h-14 w-5">
                <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
                <div className={`absolute inset-x-0 rounded-sm ${a >= 0 ? "bg-info" : "bg-danger"}`} style={a >= 0 ? { bottom: "50%", height: `${(a / outMax) * 50}%` } : { top: "50%", height: `${(-a / outMax) * 50}%` }} />
              </div>
              <span className="font-mono text-[10px] text-ink-soft">{fmt(a, 2)}</span>
            </div>
          ))}
        </div>
      </div>
    </FigureFrame>
  );
}
