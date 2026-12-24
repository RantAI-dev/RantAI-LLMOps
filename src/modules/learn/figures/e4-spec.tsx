"use client";

import { useMemo, useState } from "react";

import { FigButton, Slider, fmt } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { PARAMS } from "@/modules/learn/figures/micro/model";
import { microEncode } from "@/modules/learn/lib/corpus";
import { SPEC_PROMPTS, greedyContinue, specRuns, speculateGreedy, type SpecMode } from "@/modules/learn/lib/speculative";

const SHOWN = 6;
const CHECK_WORDS = 24;

/** A trigram table guesses ahead; the course's transformer checks all the guesses in one pass (lesson E4). */
export default function E4Spec() {
  const [k, setK] = useState(4);
  const [mode, setMode] = useState<SpecMode>("greedy");
  const [run, setRun] = useState(5);
  const res = useMemo(() => specRuns(PARAMS, k, mode, run), [k, mode, run]);
  const check = useMemo(() => {
    const ids = microEncode(SPEC_PROMPTS[0]);
    const spec = speculateGreedy(PARAMS, ids, CHECK_WORDS, k, 9);
    const plain = greedyContinue(PARAMS, ids, CHECK_WORDS);
    return { same: spec.words.join(" ") === plain.join(" "), passes: spec.passes };
  }, [k]);
  return (
    <FigureFrame
      id="e4-spec"
      title="A cheap model guesses; the real one checks"
      tag="Computed live"
      caption="The drafter here is a real trigram table built from the course's corpus; the target is the course's transformer. The drafter proposes several tokens, the target scores all of them **in one pass**, and the matching prefix is kept. The output is identical to plain decoding — this is a speed technique, not an approximation."
    >
      <div className="space-y-4">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <Slider label="tokens drafted" value={k} min={1} max={8} step={1} digits={0} onChange={setK} labelWidth="w-28" />
          <div className="flex items-center gap-1.5" role="group" aria-label="acceptance">
            <span className="text-[13px] text-ink-soft">acceptance</span>
            <FigButton pressed={mode === "greedy"} onClick={() => setMode("greedy")}>
              greedy match
            </FigButton>
            <FigButton pressed={mode === "sampled"} onClick={() => setMode("sampled")}>
              ratio test
            </FigButton>
          </div>
          <Slider label="run" value={run} min={1} max={20} step={1} digits={0} onChange={setRun} labelWidth="w-10" />
        </div>
        <div>
          <p className="mb-1.5 text-[12px] font-semibold text-ink">the drafter&apos;s guesses, and the target&apos;s verdict</p>
          <ul className="space-y-1.5" data-testid="spec-rows">
            {res.runs.slice(0, SHOWN).map((r, i) => (
              <li key={i} className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
                <span className="mr-2 w-44 shrink-0 text-ink-soft">{r.prompt}</span>
                {r.pass.marks.map((m, j) => (
                  <span key={j} className="flex items-center gap-1">
                    <span className={`rounded border px-1.5 py-0.5 text-ink ${m.ok ? "border-success bg-success-soft" : "border-danger bg-danger-soft"}`}>{m.word}</span>
                    {!m.ok ? <span className="text-danger dark:text-danger-solid">{mode === "sampled" ? "rejected" : `→ ${m.want}`}</span> : null}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[13px] text-ink" aria-live="polite" data-testid="spec-readout">
          {`${fmt(res.perPass, 2)} tokens committed per pass of the target, against ${k + 1} if every guess were right and 1 with no drafter`}
        </p>
        <p className="text-[12px] leading-5 text-ink-soft">
          {mode === "sampled"
            ? `the ratio test: each guess is kept with probability min(1, p_target/p_draft), so the stream is distributed exactly as the target's own sampling. A speed-up of about ${fmt(res.perPass, 2)}×, if the drafter is cheap enough that its own cost does not eat it.`
            : `greedy matching: the kept prefix is what greedy decoding would have produced. A speed-up of about ${fmt(res.perPass, 2)}×, if the drafter is cheap enough that its own cost does not eat it.`}
          {` The rows above are the first ${SHOWN} of 14 runs; the number averages all 14.`}
        </p>
        <p className="rounded-md bg-surface-2 px-3 py-2 text-[12px] text-ink" data-testid="spec-check">
          {`Greedy check, from “${SPEC_PROMPTS[0]}”: ${CHECK_WORDS} words written by greedy speculative decoding are ${check.same ? "identical to" : "DIFFERENT from"} plain greedy decoding, in ${check.passes} target passes instead of ${CHECK_WORDS}.`}
        </p>
      </div>
    </FigureFrame>
  );
}
