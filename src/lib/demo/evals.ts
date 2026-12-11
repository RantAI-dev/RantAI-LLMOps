/**
 * DEMO fixtures for the Evaluate screens that read their history from file stores: Decision, Vision and the
 * side-by-side answers. The numbers here are SAMPLE data (no benchmark name, no claim): they only make the screens
 * show what a finished run looks like. Reports are built with the same functions the real runs use
 * (`buildDecisionReport`, `buildVlmReport`), so every figure on a page agrees with its cases.
 */
import type { DecisionServerState } from "@/lib/decision-server";
import { buildDecisionReport, type DecisionCase, type DecisionResult, type QuestionMeta } from "@/lib/decision-eval";
import type { DecisionEvalSet } from "@/lib/decision-eval-set-store";
import type { DecisionEvalRun, DecisionEvalRunSummary } from "@/lib/decision-eval-store";
import type { GenHistoryEntry } from "@/lib/gen-history-store";
import { buildVlmReport, type VlmCase } from "@/lib/vlm-eval";
import type { VlmEvalRow, VlmEvalSet } from "@/lib/vlm-eval-set-store";
import type { VlmEvalRun, VlmEvalRunSummary } from "@/lib/vlm-eval-store";

const at = (day: number, hour: number, min = 0) => Date.UTC(2026, 11, day, hour - 7, min); // UTC+7 wall clock

// ---------------------------------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------------------------------

export const DEMO_DECISION_MODEL = "support-triage-v1";
export const DEMO_DECISION_SET = "ticket-triage-sample";
export const DEMO_DECISION_RUN = "demo-decision-run-01";

const URGENCY = ["low", "medium", "high"];
const META: Record<string, QuestionMeta> = {
  urgency: { type: "choice", options: URGENCY },
  needs_human: { type: "noul", options: ["true", "false"] },
};

export function demoDecisionServer(): DecisionServerState {
  return {
    configured: true,
    reachable: true,
    adminEnabled: true,
    models: [
      {
        name: DEMO_DECISION_MODEL,
        path: "/root/.transformerlab/orgs/demo/workspace/experiments/rantai-ft/jobs/demo-d01/models/support-triage_unsloth_decision_model",
        loaded: true,
        error: null,
        load_in_4bit: false,
        max_seq_length: 2048,
        loaded_at: at(11, 9, 30),
      },
    ],
    maxModels: 3,
  };
}

/** Deterministic, so the page shows the same run on every request. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function result(r: () => number, gold: string, options: string[], accuracy: number): DecisionResult {
  const right = r() < accuracy;
  const others = options.filter((o) => o !== gold);
  const pred = right ? gold : others[Math.floor(r() * others.length)]!;
  const conf = right ? 0.68 + r() * 0.3 : 0.42 + r() * 0.3;
  const rest = others.filter((o) => o !== pred);
  const probs: Record<string, number> = { [pred]: conf };
  // The remaining probability goes to the other options; a wrong answer leaves the gold label a fair share.
  const share = (1 - conf) / Math.max(1, options.length - 1);
  for (const o of options) if (o !== pred) probs[o] = share;
  void rest;
  return { gold, pred, conf, pGold: probs[gold] ?? 0, probs, correct: pred === gold };
}

function decisionCases(): DecisionCase[] {
  const r = rng(20261211);
  const cases: DecisionCase[] = [];
  for (let i = 0; i < 60; i++) {
    const u = r();
    const urgencyGold = u < 0.5 ? "low" : u < 0.8 ? "medium" : "high";
    const needsGold = urgencyGold === "high" ? (r() < 0.8 ? "true" : "false") : r() < 0.2 ? "true" : "false";
    cases.push({
      i,
      state: `Ticket ${String(i + 1).padStart(3, "0")}: sample support message`,
      results: {
        urgency: result(r, urgencyGold, URGENCY, 0.82),
        needs_human: result(r, needsGold, ["true", "false"], 0.88),
      },
    });
  }
  return cases;
}

export function demoDecisionSets(): DecisionEvalSet[] {
  return [{ id: DEMO_DECISION_SET, name: DEMO_DECISION_SET, rows: 60, source: "upload", createdAt: at(11, 9, 0), questions: ["urgency", "needs_human"] }];
}

export function demoDecisionRunFull(): DecisionEvalRun {
  const cases = decisionCases();
  return {
    id: DEMO_DECISION_RUN,
    model: DEMO_DECISION_MODEL,
    setId: DEMO_DECISION_SET,
    setName: DEMO_DECISION_SET,
    status: "done",
    createdAt: at(11, 9, 40),
    updatedAt: at(11, 9, 41),
    total: 60,
    completed: 60,
    errorCount: 0,
    meta: META,
    report: buildDecisionReport(cases, META),
    cases,
  };
}

export function demoDecisionRuns(): DecisionEvalRunSummary[] {
  const { cases: _cases, ...summary } = demoDecisionRunFull();
  void _cases;
  return [summary];
}

export function demoDecisionSetJsonl(): string {
  const row = (n: number, urgency: string, needs: string) =>
    JSON.stringify({
      state: `Ticket ${String(n).padStart(3, "0")}: sample support message`,
      questions: { urgency: { type: "choice", criteria: URGENCY }, needs_human: { type: "noul" } },
      gold: { urgency, needs_human: needs === "true" },
    });
  return [row(1, "low", "false"), row(2, "high", "true"), row(3, "medium", "false")].join("\n");
}

// ---------------------------------------------------------------------------------------------------
// Vision
// ---------------------------------------------------------------------------------------------------

export const DEMO_VLM_SET = "chart-qa-mini";
export const DEMO_VLM_RUN = "demo-vlm-run-01";

export function demoVlmSets(): VlmEvalSet[] {
  // No image files behind it: the preview is off, like the audio.
  return [{ id: DEMO_VLM_SET, name: DEMO_VLM_SET, scoring: "exact", rows: 20, images: 20, source: "upload", createdAt: at(11, 9, 5) }];
}

function vlmCases(): VlmCase[] {
  const questions: [string, string, string][] = [
    ["Which bar is the tallest?", "Q3", "bars"],
    ["What is the value of the last point?", "42", "lines"],
    ["Which slice is the smallest?", "Other", "pies"],
    ["How many bars are above 50?", "3", "bars"],
    ["What does the y axis show?", "Revenue", "lines"],
    ["Which category has the largest share?", "Direct", "pies"],
    ["Which year has the lowest value?", "2021", "bars"],
    ["What is the highest value shown?", "87", "lines"],
    ["Which slice is shaded blue?", "Online", "pies"],
    ["How many lines are drawn?", "2", "lines"],
  ];
  return Array.from({ length: 20 }, (_, i) => {
    const [prompt, gold, category] = questions[i % questions.length]!;
    // 12 of 20 right: a mixed result, so the table has both kinds of row.
    const correct = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 14, 15].includes(i);
    return {
      id: i,
      prompt,
      gold,
      pred: correct ? gold : gold === "2" ? "3" : "Q2",
      correct,
      score: correct ? 1 : 0,
      category,
      tokens: 4,
      latencyMs: 640 + ((i * 37) % 210),
    };
  });
}

/** The rows of the demo set: the questions and keys, with no image behind them (the preview shows "no image"). */
export function demoVlmRows(): VlmEvalRow[] {
  return vlmCases().map((c) => ({ id: c.id, images: [], prompt: c.prompt, gold: c.gold }));
}

export function demoVlmRunFull(): VlmEvalRun {
  const cases = vlmCases();
  return {
    id: DEMO_VLM_RUN,
    setId: DEMO_VLM_SET,
    setName: DEMO_VLM_SET,
    model: "base",
    engine: "vllm",
    scoring: "exact",
    maxTokens: 64,
    status: "done",
    startedAt: at(11, 9, 50),
    finishedAt: at(11, 9, 52),
    updatedAt: at(11, 9, 52),
    progress: { completed: 20, total: 20, errors: 0, correct: 12 },
    report: buildVlmReport(cases, "exact"),
    cases,
  };
}

export function demoVlmRuns(): VlmEvalRunSummary[] {
  const { cases: _cases, ...summary } = demoVlmRunFull();
  void _cases;
  return [summary];
}

// ---------------------------------------------------------------------------------------------------
// Side-by-side answers
// ---------------------------------------------------------------------------------------------------

export function demoGenHistory(): GenHistoryEntry[] {
  return [
    {
      id: "demo-gen-01",
      createdAt: at(11, 8, 30),
      baseLabel: "base",
      ftLabel: "ask",
      rows: [
        {
          prompt: "Apa itu teks berita?",
          base: "Teks berita adalah teks yang memberi tahu peristiwa.",
          fineTuned: "Teks berita adalah teks yang menyampaikan informasi tentang peristiwa aktual secara faktual dan objektif. [Sumber: materi Bahasa Indonesia]",
        },
        {
          prompt: "Siapa presiden pertama Indonesia?",
          base: "Presiden pertama Indonesia adalah Soekarno.",
          fineTuned: "Berdasarkan konteks yang diberikan, tidak ada informasi tentang presiden pertama, jadi saya tidak dapat menjawab dari materi ini.",
        },
      ],
    },
    {
      id: "demo-gen-02",
      createdAt: at(10, 16, 0),
      baseLabel: "base",
      ftLabel: "practice",
      rows: [
        {
          prompt: "Buat satu soal pilihan ganda tentang pecahan.",
          base: "Berapa hasil 1/2 + 1/4?",
          fineTuned: "Berapa hasil 1/2 + 1/4?\nA. 1/6\nB. 2/6\nC. 3/4\nD. 1/8\nJawaban: C",
        },
      ],
    },
  ];
}
