"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { LoadingState } from "@/components/ui/loading-state";
import { SegmentedTabs, useUrlTab } from "@/components/ui/segmented-tabs";
import { InfoTip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AsrEval } from "@/modules/evals/components/asr-eval";
import { BenchmarkLeaderboard } from "@/modules/evals/components/benchmark-leaderboard";
import { ClassificationEval } from "@/modules/evals/components/classification-eval";
import { DecisionEval } from "@/modules/evals/components/decision-eval";
import { EvalCompare } from "@/modules/evals/components/eval-compare";
import { EvalForm } from "@/modules/evals/components/eval-form";
import { EvalJobList } from "@/modules/evals/components/eval-job-list";
import { GroundingEval } from "@/modules/evals/components/grounding-eval";
import { RetentionView } from "@/modules/evals/components/retention-view";
import { TtsEval } from "@/modules/evals/components/tts-eval";
import { VlmEval } from "@/modules/evals/components/vlm-eval";
import { useEvals } from "@/modules/evals/hooks/use-evals";
import { GenerationsPage } from "@/modules/generations";

const TABS = [
  { id: "benchmarks", label: "Benchmarks" },
  { id: "grounding", label: "Grounding" },
  { id: "classification", label: "Classification" },
  { id: "side-by-side", label: "Side-by-side" },
  { id: "advanced", label: "Advanced" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const BENCH_VIEWS = [
  { id: "run", label: "Run a benchmark" },
  { id: "compare", label: "Compare runs" },
  { id: "retention", label: "Base vs fine-tune" },
  { id: "leaderboard", label: "Leaderboard" },
] as const;
type BenchView = (typeof BENCH_VIEWS)[number]["id"];

const ADVANCED_VIEWS = [
  { id: "decision", label: "Decision model" },
  { id: "vision", label: "Vision model" },
  { id: "asr", label: "Speech (ASR)" },
  { id: "tts", label: "Speech (TTS)" },
] as const;
type AdvancedView = (typeof ADVANCED_VIEWS)[number]["id"];

/** Older tab ids (links from before Dec 2026, e.g. Deploy's "?tab=decision") and where they live now. */
const TAB_ALIASES: Record<string, Tab> = {
  single: "benchmarks",
  compare: "benchmarks",
  retention: "benchmarks",
  decision: "advanced",
  vision: "advanced",
  asr: "advanced",
  tts: "advanced",
  generations: "side-by-side",
};

/**
 * Evaluate: five tabs. Benchmarks (standard tests: run one, compare runs, base vs fine-tune), Grounding (answers
 * only from the material, refuses, cites), Classification (labelled cases), Side-by-side (the same prompts to the
 * base and the fine-tune, read the answers; formerly Generations) and Advanced (Decision, Vision and Speech models, only
 * needed for those kinds of fine-tune).
 */
export function EvalsPage() {
  const {
    options, jobs, loading, submitting, preparing, merge, error, submit,
    comparing, compareProgress, submitCompare,
  } = useEvals();
  const params = useSearchParams();
  const legacy = params.get("tab") ?? "";
  const [tab, setTab] = useUrlTab<Tab>(
    TABS.map((t) => t.id),
    "benchmarks",
    TAB_ALIASES
  );
  const [benchView, setBenchView] = useState<BenchView>(
    legacy === "compare" || legacy === "retention" || legacy === "leaderboard" ? legacy : "run"
  );
  const [advancedView, setAdvancedView] = useState<AdvancedView>(
    legacy === "vision"
      ? "vision"
      : legacy === "asr" || params.get("adv") === "asr"
        ? "asr"
        : legacy === "tts" || params.get("adv") === "tts"
          ? "tts"
          : "decision"
  );

  return (
    <div className={cn("mx-auto w-full space-y-5", tab === "side-by-side" || (tab === "benchmarks" && benchView === "leaderboard") ? "max-w-5xl" : "max-w-3xl")}>
      <div className="flex items-center gap-1.5">
        <h1 className="text-lg font-semibold text-primary">Evaluate</h1>
        <InfoTip label="About evaluating">
          Measure model quality, and compare the base against your <strong>fine-tune</strong> to see the effect.
          <strong> Benchmarks</strong> runs standard tests (EleutherAI LM-Eval-Harness). <strong>Grounding</strong>{" "}
          checks that the model answers only from the material provided, refuses when the answer is not there, and
          cites its source. <strong>Classification</strong> scores answers against labelled cases.{" "}
          <strong>Side-by-side</strong> sends the same prompts to two models so you can read the answers.{" "}
          <strong>Advanced</strong> grades Decision, Vision and Speech (ASR and TTS) fine-tunes.
        </InfoTip>
      </div>

      {loading ? (
        <LoadingState label="Loading evals workspace…" />
      ) : (
        <>
          <SegmentedTabs label="Evaluation types" tabs={TABS} value={tab} onChange={setTab} />
          {tab === "benchmarks" ? (
            <SegmentedTabs
              label="Benchmark views"
              tabs={BENCH_VIEWS}
              value={benchView}
              onChange={setBenchView}
              className="w-fit border-transparent bg-transparent p-0"
            />
          ) : tab === "advanced" ? (
            <SegmentedTabs
              label="Advanced evaluations"
              tabs={ADVANCED_VIEWS}
              value={advancedView}
              onChange={setAdvancedView}
              className="w-fit border-transparent bg-transparent p-0"
            />
          ) : null}

          {/* Single run: kick off a test, then the run log — each run its own
              rich card. Compare: its own scoreboard. Grounding: self-contained.
              The run history lives only under Single run; a run IS a single
              model on a single benchmark, which is what its history records. */}
          {tab === "benchmarks" && benchView === "run" ? (
            <>
              <EvalForm options={options} submitting={submitting} error={error} onSubmit={submit} />
              {preparing ? (
                <div className="rounded-lg border border-primary/30 bg-primary-soft/50 px-3 py-2 text-[12px] text-primary">
                  {merge?.status === "RUNNING" ? (
                    <>
                      Merging the adapter into its base model
                      {merge.label ? ` for ${merge.label}` : ""} — {mergeElapsed(merge.startedAt)} so
                      far. A 4B model writes about 8&nbsp;GB here, so twenty minutes or more is
                      normal. The eval is queued and will appear below once the merge finishes.
                    </>
                  ) : (
                    <>
                      Preparing the model and queuing the eval… For a fine-tune, the adapter is
                      merged into the base model first — the job will appear in the history below.
                    </>
                  )}
                </div>
              ) : null}
              <div>
                <h2 className="mb-2 text-sm font-semibold text-primary">Run history</h2>
                <EvalJobList jobs={jobs} />
              </div>
            </>
          ) : tab === "benchmarks" && benchView === "compare" ? (
            <EvalCompare
              options={options}
              jobs={jobs}
              comparing={comparing}
              compareProgress={compareProgress}
              onCompare={submitCompare}
            />
          ) : tab === "benchmarks" && benchView === "leaderboard" ? (
            <BenchmarkLeaderboard />
          ) : tab === "benchmarks" ? (
            <RetentionView
              options={options}
              jobs={jobs}
              // Jump to Run a benchmark on launch so the new base eval's progress is
              // visible (Retensi only shows a quiet spinner until the score lands).
              onRunBase={async (body) => {
                const ok = await submit(body);
                if (ok) setBenchView("run");
                return ok;
              }}
              submitting={submitting}
            />
          ) : tab === "grounding" ? (
            <GroundingEval />
          ) : tab === "classification" ? (
            <ClassificationEval />
          ) : tab === "side-by-side" ? (
            <GenerationsPage embedded />
          ) : advancedView === "decision" ? (
            <DecisionEval />
          ) : advancedView === "asr" ? (
            <AsrEval />
          ) : advancedView === "tts" ? (
            <TtsEval />
          ) : (
            <VlmEval />
          )}
        </>
      )}
    </div>
  );
}

/** "3 min" / "just started" — a merge's age, so the note shows progress. */
function mergeElapsed(startedAt: number): string {
  const mins = Math.floor((Date.now() - startedAt) / 60_000);
  if (mins < 1) return "just started";
  return `${mins} min`;
}
