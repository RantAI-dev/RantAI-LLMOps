"use client";

import { Check, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { progress, useProgress, type CheckPlan } from "@/modules/learn/lib/progress-store";

export type CheckQuestionProps = {
  lessonId: string;
  qid: string;
  /** 1-based position in the lesson, for the label. */
  number: number;
  prompt: ReactNode;
  /** Options in the lesson's own order; `order` is the order they are shown in. */
  options: { label: ReactNode; why: ReactNode }[];
  correctIndex: number;
  order: number[];
  /** Correct option of every question of the lesson, so the lesson can complete itself when all are right. */
  plan: CheckPlan;
};

/** One multiple-choice check. Picking an option explains it; the choice is remembered in this browser. */
export function CheckQuestion({ lessonId, qid, number, prompt, options, correctIndex, order, plan }: CheckQuestionProps) {
  const store = useProgress();
  const picked = store.lessons[lessonId]?.checks?.[qid];
  const [revealed, setRevealed] = useState(false);
  const answered = picked !== undefined && picked < options.length;
  const right = answered && picked === correctIndex;

  function pick(i: number) {
    setRevealed(false);
    progress.check(lessonId, qid, i, plan);
  }
  function reset() {
    setRevealed(false);
    progress.clearCheck(lessonId, qid);
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4" data-testid={`check-${qid}`}>
      <p className="text-xs font-medium text-ink-soft">Question {number}</p>
      <div className="mt-1 text-[15px] leading-6 text-ink">{prompt}</div>
      <div role="group" aria-label={`Answers to question ${number}`} className="mt-3 space-y-2">
        {order.map((oi) => {
          const o = options[oi];
          const isPicked = answered && picked === oi;
          const showRight = revealed && oi === correctIndex && !right;
          return (
            <div key={oi}>
              <button
                type="button"
                aria-pressed={isPicked}
                onClick={() => pick(oi)}
                className={cn(
                  "flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left text-sm leading-6 transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  isPicked && right && "border-success bg-success-soft text-ink",
                  isPicked && !right && "border-danger bg-danger-soft text-ink",
                  showRight && "border-success bg-success-soft text-ink",
                  !isPicked && !showRight && "border-border bg-background text-ink hover:bg-surface-2",
                )}
              >
                <span className="mt-1 size-4 shrink-0" aria-hidden>
                  {isPicked && right ? <Check className="size-4 text-success" /> : isPicked ? <X className="size-4 text-danger" /> : showRight ? <Check className="size-4 text-success" /> : null}
                </span>
                <span className="min-w-0 flex-1">{o.label}</span>
              </button>
              {(isPicked || showRight) && (
                <div className="mt-1.5 ml-6 text-[13px] leading-6 text-ink-soft" data-testid="check-why">
                  {o.why}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {answered ? (
        <div className="mt-3 flex flex-wrap items-center gap-2" role="status">
          <span className={cn("text-sm font-semibold", right ? "text-success" : "text-danger")}>{right ? "Correct." : "Not quite."}</span>
          {!right && !revealed ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setRevealed(true)}>
              Show answer
            </Button>
          ) : null}
          {!right ? (
            <Button type="button" variant="ghost" size="sm" onClick={reset}>
              Try again
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
