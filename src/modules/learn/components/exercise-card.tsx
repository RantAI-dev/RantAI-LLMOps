"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { judge } from "@/modules/learn/lib/judge";
import { progress, useProgress } from "@/modules/learn/lib/progress-store";
import type { Exercise } from "@/modules/learn/types";

export type ExerciseCardProps = {
  lessonId: string;
  exId: string;
  /** 1-based position in the lesson. */
  number: number;
  prompt: ReactNode;
  answer: Exercise["answer"];
  hint: ReactNode;
  solution: ReactNode;
};

type Feedback = "correct" | "wrong" | "invalid" | "format" | null;

/** One worked problem: type an answer, check it, ask for the hint, or open the worked solution. */
export function ExerciseCard({ lessonId, exId, number, prompt, answer, hint, solution }: ExerciseCardProps) {
  const state = useProgress().lessons[lessonId]?.ex?.[exId] ?? {};
  const [value, setValue] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const unit = answer.type === "number" ? answer.unit : undefined;

  function check() {
    const v = judge(answer, value);
    setFeedback(v);
    if (v === "correct") progress.exercise(lessonId, exId, { solved: true });
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4" data-testid={`exercise-${exId}`}>
      <p className="text-xs font-medium text-ink-soft">Exercise {number}</p>
      <div className="mt-1 text-[15px] leading-6 text-ink">{prompt}</div>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          check();
        }}
      >
        <label className="sr-only" htmlFor={`${lessonId}-${exId}-answer`}>
          Your answer to exercise {number}
        </label>
        <Input
          id={`${lessonId}-${exId}-answer`}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setFeedback(null);
          }}
          inputMode={answer.type === "number" ? "decimal" : "text"}
          autoComplete="off"
          spellCheck={false}
          placeholder={answer.type === "number" ? "Your answer" : "Your answer (a word)"}
          className="h-9 w-48"
        />
        {unit ? <span className="text-sm text-ink-soft">{unit}</span> : null}
        <Button type="submit" size="sm">
          Check
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => progress.exercise(lessonId, exId, { hint: true })}>
          Hint
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => progress.exercise(lessonId, exId, { solution: true })}>
          Show solution
        </Button>
      </form>
      <div role="status" className="mt-2 min-h-5 text-sm">
        {feedback === "correct" ? <span className="font-semibold text-success">Correct.</span> : null}
        {feedback === "wrong" ? <span className="font-semibold text-danger">Not yet. Try the hint.</span> : null}
        {feedback === "invalid" ? (
          <span className="text-warning">{answer.type === "number" ? "Enter a number, e.g. 0.25 or 1.5e9." : "Type your answer first."}</span>
        ) : null}
        {feedback === "format" ? <span className="text-warning">Use a dot for decimals, e.g. 0.25.</span> : null}
        {state.solved && feedback !== "correct" ? (
          <span className={cn("text-ink-soft", feedback ? "ml-3" : "font-semibold text-success")}>Solved earlier.</span>
        ) : null}
      </div>
      {state.hint ? (
        <div className={cn("mt-1 rounded-md bg-info-soft px-3 py-2 text-[13px] leading-6 text-ink")} data-testid="exercise-hint">
          <span className="font-semibold">Hint. </span>
          {hint}
        </div>
      ) : null}
      {state.solution ? (
        <div className="mt-2 rounded-md bg-surface-2 px-3 py-2 text-[13px] leading-6 text-ink" data-testid="exercise-solution">
          <span className="font-semibold">Worked solution. </span>
          {solution}
        </div>
      ) : null}
    </div>
  );
}

/** "1 of 3 solved" for the exercise section heading. */
export function ExerciseCounter({ lessonId, ids }: { lessonId: string; ids: string[] }) {
  const ex = useProgress().lessons[lessonId]?.ex ?? {};
  const n = ids.filter((id) => ex[id]?.solved).length;
  return (
    <span className="text-sm font-normal text-ink-soft" data-testid="exercise-counter">
      {n} of {ids.length} solved
    </span>
  );
}
