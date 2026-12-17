import type { CompareCandidate } from "@/lib/compare-candidates";
import type { ChatMetrics } from "@/modules/playground/types";

export type SlotStatus = "idle" | "waiting" | "streaming" | "done" | "stopped" | "error";

/** One model's run in the Compare tab. Times are `performance.now()` readings. */
export type SlotRun = {
  status: SlotStatus;
  text: string;
  error: string | null;
  startedAt: number | null;
  firstTokenAt: number | null;
  endedAt: number | null;
  /** The server-measured frame (`rantai_metrics`), when one arrived. */
  server: ChatMetrics | null;
};

export const EMPTY_RUN: SlotRun = {
  status: "idle",
  text: "",
  error: null,
  startedAt: null,
  firstTokenAt: null,
  endedAt: null,
  server: null,
};

export type CompareSettings = { system: string; temperature: number; maxTokens: number | null; oneAtATime: boolean };
export const DEFAULT_SETTINGS: CompareSettings = { system: "", temperature: 0.7, maxTokens: null, oneAtATime: false };

/** `null` means "not measured": shown as "—", never as 0. */
export type CompareMetrics = {
  ttftMs: number | null;
  totalMs: number | null;
  outputTokens: number | null;
  tokS: number | null;
  sample: boolean;
};

const pos = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/**
 * What to show under a reply. The server frame wins (same numbers as Chat and the Dashboard); a value
 * of 0 there means the engine did not report it. Without a frame only the browser's own timing is
 * known, and the total only when the reply finished. Tokens are never estimated from characters.
 */
export function compareMetrics(run: SlotRun): CompareMetrics {
  if (run.status === "error") return { ttftMs: null, totalMs: null, outputTokens: null, tokS: null, sample: false };
  const s = run.server;
  if (s) {
    const tokS = pos(s.tokS);
    return {
      ttftMs: roundOrNull(pos(s.ttftMs)),
      totalMs: roundOrNull(pos(s.totalMs)),
      outputTokens: roundOrNull(pos(s.completionTokens)),
      tokS: tokS === null ? null : Math.round(tokS * 10) / 10,
      sample: s.sample === true,
    };
  }
  const ttft = run.startedAt !== null && run.firstTokenAt !== null ? pos(run.firstTokenAt - run.startedAt) : null;
  const total =
    run.status === "done" && run.startedAt !== null && run.endedAt !== null ? pos(run.endedAt - run.startedAt) : null;
  return { ttftMs: roundOrNull(ttft), totalMs: roundOrNull(total), outputTokens: null, tokS: null, sample: false };
}

function roundOrNull(v: number | null): number | null {
  return v === null ? null : Math.round(v);
}

export function buildCompareBody(c: CompareCandidate, s: CompareSettings, prompt: string) {
  const messages: Array<{ role: "system" | "user"; content: string }> = [];
  if (s.system.trim() !== "") messages.push({ role: "system", content: s.system });
  messages.push({ role: "user", content: prompt });
  return {
    messages,
    model: c.model,
    engine: c.engine,
    temperature: s.temperature,
    ...(s.maxTokens !== null ? { max_tokens: s.maxTokens } : {}),
    onlyLoaded: true as const,
    compare: true as const,
  };
}

export function fmtMs(v: number | null): string {
  if (v === null) return "—";
  return v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;
}

export function fmtCount(v: number | null): string {
  return v === null ? "—" : v.toLocaleString("en-US");
}

export function fmtTokS(v: number | null): string {
  return v === null ? "—" : v.toFixed(1);
}
