/**
 * Speech recognition (ASR) eval: the shapes a run stores and the report built from its cases. Pure and free of
 * Node imports, so the Evaluate screen can import the types and the report builder in the browser.
 *
 * A case is one clip: what the model heard against what was said. A request that failed is NOT a wrong answer:
 * its case carries `error`, all scores zero, and it is left out of every number (the report says how many).
 */
import { corpusScore, normalizeTranscript, type UttScore } from "@/lib/speech-metrics";

export type AsrCase = UttScore & {
  /** Position of the clip in the test set; stays the same across runs, which is what makes two runs comparable. */
  id: number;
  /** Path inside the set (`audio/0001.wav`). */
  audio: string;
  gold: string;
  pred: string;
  audioSeconds: number;
  latencyMs: number;
  error?: string;
};

export type AsrReport = {
  /** Clips in the set. */
  rows: number;
  /** Clips that were transcribed and scored. */
  scored: number;
  /** Clips whose request failed (left out of the numbers). */
  errors: number;
  /** Scored clips where the model returned no words at all. */
  empty: number;
  wer: number;
  cer: number;
  sub: number;
  del: number;
  ins: number;
  refWords: number;
  meanLatencyMs: number;
  /** Latency percentiles over the scored clips (absent in runs made before they were added). The mean hides a few very slow clips; these do not. */
  medianLatencyMs?: number;
  p90LatencyMs?: number;
  maxLatencyMs?: number;
  /** Real-time factor: seconds of compute per second of audio (below 1 is faster than real time). */
  rtf: number;
};

/** A case for a clip whose request failed: no scores, only the error. */
export function failedCase(base: Pick<AsrCase, "id" | "audio" | "gold">, message: string, latencyMs: number, audioSeconds = 0): AsrCase {
  return {
    ...base,
    pred: "",
    wer: 0,
    cer: 0,
    sub: 0,
    del: 0,
    ins: 0,
    refWords: 0,
    refChars: 0,
    wordEdits: 0,
    charEdits: 0,
    audioSeconds,
    latencyMs,
    error: message,
  };
}

/** Median and nearest-rank 90th percentile of a list of latencies (empty list: zeros). */
export function latencyStats(values: readonly number[]): { median: number; p90: number; max: number } {
  if (values.length === 0) return { median: 0, p90: 0, max: 0 };
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const median = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return { median, p90: s[Math.ceil(0.9 * s.length) - 1]!, max: s[s.length - 1]! };
}

export function buildAsrReport(cases: readonly AsrCase[]): AsrReport {
  const scoredCases = cases.filter((c) => !c.error);
  const corpus = corpusScore(scoredCases);
  const latency = scoredCases.reduce((n, c) => n + c.latencyMs, 0);
  const seconds = scoredCases.reduce((n, c) => n + c.audioSeconds, 0);
  const lat = latencyStats(scoredCases.map((c) => c.latencyMs));
  return {
    rows: cases.length,
    scored: scoredCases.length,
    errors: cases.length - scoredCases.length,
    empty: scoredCases.filter((c) => normalizeTranscript(c.pred) === "").length,
    wer: corpus.wer,
    cer: corpus.cer,
    sub: corpus.sub,
    del: corpus.del,
    ins: corpus.ins,
    refWords: corpus.refWords,
    meanLatencyMs: scoredCases.length ? latency / scoredCases.length : 0,
    medianLatencyMs: lat.median,
    p90LatencyMs: lat.p90,
    maxLatencyMs: lat.max,
    rtf: seconds > 0 ? latency / 1000 / seconds : 0,
  };
}
