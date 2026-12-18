"use client";

import { useMemo, useState } from "react";

import { FigButton, Select, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { CFG, META, PARAMS, PRESET_SENTENCES, parseSentence, runText, word } from "@/modules/learn/figures/micro/model";
import { SentencePicker } from "@/modules/learn/figures/micro/sentence-picker";
import { ledgerPositions } from "@/modules/learn/lib/corpus";
import { accuracyAt, forward } from "@/modules/learn/lib/micro";

type Key = `${number}.${number}`;
const keyOf = (l: number, h: number): Key => `${l}.${h}`;

/** All eight heads of the trained micro transformer: what each is measured to do, and what happens to copying when it is switched off. */
export default function C4Heads() {
  const [text, setText] = useState(PRESET_SENTENCES[0].text);
  const [off, setOff] = useState<Key[]>([]);
  const [showHead, setShowHead] = useState<Key>("1.1");
  const parsed = useMemo(() => parseSentence(text), [text]);
  const words = useMemo(() => (parsed.ok ? parsed.words : []), [parsed]);
  const T = words.length;
  const tr = runText(text);
  const isLedger = words[0] === "ledger" && words.includes(";");
  const copy = useMemo(() => {
    if (!isLedger || !parsed.ok) return null;
    const lp = ledgerPositions(words);
    if (lp.n < 2) return null;
    const ablate = off.map((k) => k.split(".").map(Number) as [number, number]);
    return { positions: lp.copy.length, now: accuracyAt(CFG, PARAMS, parsed.ids, lp.copy, { ablate }), all: accuracyAt(CFG, PARAMS, parsed.ids, lp.copy) };
  }, [isLedger, parsed, words, off]);
  const toggle = (k: Key) => setOff((cur) => (cur.includes(k) ? cur.filter((c) => c !== k) : [...cur, k]));
  const [sl, sh] = showHead.split(".").map(Number);
  const nowTrace = useMemo(() => (off.length && parsed.ok ? forward(CFG, PARAMS, parsed.ids, { ablate: off.map((k) => k.split(".").map(Number) as [number, number]) }) : tr), [off, parsed, tr]);
  const rows = Array.from({ length: T }, (_, q) => Array.from({ length: T }, (_, k) => nowTrace.layers[sl].att[(sh * T + q) * T + k]));
  const cell = Math.max(10, Math.min(22, Math.floor(340 / Math.max(T, 1))));
  const heads = META.heads;
  return (
    <FigureFrame
      id="c4-heads"
      title="The eight heads of one small transformer"
      tag="Computed live"
      bodyClassName="leading-5"
      caption="Every head in this model has its own queries, keys and values, so each ends up with its own pattern of looking. The three scores come from a script run once after training (averages over many ledger sentences): how much weight a head puts on the previous word, on the word that followed the earlier copy of the current word, and on the first word. Switch heads off to see how much copying depends on each; a switched-off head still has its pattern computed, but its output is not used."
    >
      <SentencePicker text={text} onChange={setText} />
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="The eight heads">
        {heads.map((h) => {
          const k = keyOf(h.layer, h.head);
          const abl = META.ablation.find((a) => a.layer === h.layer && a.head === h.head)!;
          const isOff = off.includes(k);
          return (
            <div key={k} className={`rounded-md border px-2.5 py-2 text-[12px] ${showHead === k ? "border-ink" : "border-border"} ${isOff ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink">
                  Layer {h.layer}, head {h.head}
                </span>
              </div>
              {(
                [
                  ["previous", h.previousToken],
                  ["induction", h.induction],
                  ["first", h.firstToken],
                ] as const
              ).map(([label, v]) => (
                <div key={label} className="mt-1 grid grid-cols-[58px_minmax(0,1fr)_32px] items-center gap-1.5">
                  <span className="text-ink-soft">{label}</span>
                  <span className="h-1.5 rounded-full bg-border">
                    <span className="block h-1.5 rounded-full bg-info" style={{ width: `${v * 100}%` }} />
                  </span>
                  <span className="text-right font-mono text-ink">{fmt(v, 2)}</span>
                </div>
              ))}
              <p className="mt-1.5 text-ink-soft">
                Copy without it: <span className="font-mono text-ink">{fmt(abl.copyAccuracy * 100, 0)} %</span>
              </p>
              <div className="mt-2 flex flex-col gap-1.5">
                <FigButton pressed={isOff} onClick={() => toggle(k)} label={`Switch off layer ${h.layer} head ${h.head}`}>
                  Switch off
                </FigButton>
                <FigButton pressed={showHead === k} onClick={() => setShowHead(k)} label={`Show pattern of layer ${h.layer} head ${h.head}`}>
                  Show pattern
                </FigButton>
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-[13px] text-ink" aria-live="polite" data-testid="heads-copy">
        {copy ? (
          <>
            Copying in this sentence is counted on the {copy.positions} items of the second list after its first item (the first item after the semicolon and the final full stop are left out of this count). The model&rsquo;s top guess is the right item for {fmt(copy.all * 100, 0)} % of them with every head on, and for {fmt(copy.now * 100, 0)} % with the {off.length} head{off.length === 1 ? "" : "s"} you switched off. Heads off: {off.length ? off.map((k) => `L${k.replace(".", "H")}`).join(", ") : "none"}.
          </>
        ) : (
          <>Copying is measured on ledger sentences with a list of two or more items; choose one of the ledger sentences above to see how switching heads off changes it.</>
        )}
      </p>
      <div className="mt-3">
        <Select
          label="Pattern"
          value={showHead}
          options={heads.map((h) => ({ id: keyOf(h.layer, h.head), label: `layer ${h.layer}, head ${h.head}` }))}
          onChange={setShowHead}
          labelWidth="w-14"
        />
        <div className="mt-2 overflow-x-auto" data-testid="heads-pattern">
          <div className="inline-grid gap-px" style={{ gridTemplateColumns: `repeat(${T}, ${cell}px)` }} aria-label={`Attention pattern of layer ${sl}, head ${sh}, rows are the asking word`}>
            {rows.map((r, q) =>
              r.map((a, k) => (
                <div
                  key={`${q}-${k}`}
                  title={k <= q ? `${word(tr.tokens[q])} looks at ${word(tr.tokens[k])}: ${fmt(a, 2)}` : undefined}
                  style={{ height: cell, backgroundColor: k > q ? "transparent" : `color-mix(in oklab, var(--info) ${Math.max(8, Math.round(a * 100))}%, var(--card))`, boxShadow: k > q ? undefined : "inset 0 0 0 1px var(--border)" }}
                />
              )),
            )}
          </div>
        </div>
        <p className="mt-1 text-[12px] text-ink-soft">
          Rows are the asking words (first at the top), columns the words looked at, in the order: {words.join(" ")}
        </p>
      </div>
    </FigureFrame>
  );
}
