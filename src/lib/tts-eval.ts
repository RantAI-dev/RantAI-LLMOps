/**
 * Text-to-speech (TTS) eval: the shapes a run stores and the report built from its cases. Pure and free of Node
 * imports, so the Evaluate screen can import the types and the report builder in the browser.
 *
 * The main score is a ROUND TRIP: the voice says a sentence, a speech recognition model (the judge, named in the
 * run) writes down what it heard, and the two texts are compared (character error rate, then word error rate).
 * That measures how intelligible the speech is to the judge. It does not measure how natural the voice sounds or
 * whether it resembles anyone: that is what the optional 1 to 5 ratings (MOS-lite) are for, kept apart.
 *
 * A request that failed is NOT a wrong answer: its case carries `error`, all scores zero, and it is left out of
 * every number (the report says how many).
 */
import { corpusScore, type UttScore } from "@/lib/speech-metrics";
import { latencyStats } from "@/lib/asr-eval";

export type TtsFlag = "silent" | "clipped" | "too_short" | "too_long";
export const TTS_FLAGS: readonly TtsFlag[] = ["silent", "clipped", "too_short", "too_long"];

/**
 * Cheap checks on the audio itself. They are measured on the first runs against the real base voice and may need
 * adjusting there (a flag that fires on most clips of a healthy voice says nothing).
 */
export const TTS_THRESHOLDS = {
  /** RMS of the samples (0..1) below which the audio counts as silent. */
  silentRms: 0.005,
  /** Share of samples with |x| >= `clipLevel` above which the audio counts as clipped. */
  clipShare: 0.001,
  clipLevel: 0.999,
  /** Text characters per second of audio. Above the first, the audio is too SHORT for the text (rushed or cut off); below the second, too LONG (long pauses or a drawn-out voice). */
  maxCharsPerSecond: 25,
  minCharsPerSecond: 2.5,
} as const;

export type TtsAudioStats = { audioSeconds: number; rms: number; peak: number; charsPerSecond: number; flags: TtsFlag[] };

/** RMS, peak and flags of mono float samples for a sentence of `chars` characters. Pure. */
export function audioStats(samples: Float32Array, sampleRate: number, chars: number): TtsAudioStats {
  const n = samples.length;
  const audioSeconds = sampleRate > 0 ? n / sampleRate : 0;
  let sumSq = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.abs(samples[i]!);
    sumSq += x * x;
    if (x > peak) peak = x;
    if (x >= TTS_THRESHOLDS.clipLevel) clipped++;
  }
  const rms = n ? Math.sqrt(sumSq / n) : 0;
  const charsPerSecond = audioSeconds > 0 ? chars / audioSeconds : 0;
  const flags: TtsFlag[] = [];
  if (n === 0 || rms < TTS_THRESHOLDS.silentRms) flags.push("silent");
  if (n > 0 && clipped / n > TTS_THRESHOLDS.clipShare) flags.push("clipped");
  if (n > 0 && charsPerSecond > TTS_THRESHOLDS.maxCharsPerSecond) flags.push("too_short");
  if (n > 0 && audioSeconds > 0 && charsPerSecond < TTS_THRESHOLDS.minCharsPerSecond) flags.push("too_long");
  return { audioSeconds, rms, peak, charsPerSecond, flags };
}

export type TtsRating = 1 | 2 | 3 | 4 | 5;
export const isTtsRating = (v: unknown): v is TtsRating => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5;

export type TtsCase = UttScore & {
  /** Position of the sentence in the text set; stays the same across runs, which is what makes two runs comparable. */
  id: number;
  /** What the voice was asked to say (cut at 2000 characters; scored against the full text). */
  text: string;
  /** What the judge heard. */
  hyp: string;
  audioSeconds: number;
  /** Time the voice took to answer, in ms. */
  synthMs: number;
  /** Time the judge took, in ms. */
  asrMs: number;
  rms: number;
  peak: number;
  charsPerSecond: number;
  flags: TtsFlag[];
  /** Characters the engine dropped because its vocabulary has no symbol for them. */
  droppedChars?: number;
  /** A person's 1 to 5 rating of how natural the voice sounded (MOS-lite); only this field is ever written after the run. */
  rating?: TtsRating;
  error?: string;
};

export type TtsReport = {
  /** Sentences in the set. */
  rows: number;
  /** Sentences that were spoken, heard and scored. */
  scored: number;
  /** Sentences whose request failed (left out of the numbers). */
  errors: number;
  cer: number;
  wer: number;
  sub: number;
  del: number;
  ins: number;
  /** Seconds of audio produced by the scored sentences. */
  audioSeconds: number;
  meanSynthMs: number;
  medianSynthMs: number;
  p90SynthMs: number;
  /** Real-time factor of the voice: seconds of compute per second of audio (below 1 is faster than real time). */
  rtf: number;
  /** How many scored sentences carry each audio flag. */
  flagged: Record<TtsFlag, number>;
  /** Mean of the ratings people gave, with how many (absent until someone rates a case). Not an automatic metric. */
  mosLite?: { mean: number; n: number };
};

/** A case for a sentence whose request failed: no scores, only the error. */
export function failedTtsCase(base: Pick<TtsCase, "id" | "text">, message: string): TtsCase {
  return {
    ...base,
    hyp: "",
    wer: 0,
    cer: 0,
    sub: 0,
    del: 0,
    ins: 0,
    refWords: 0,
    refChars: 0,
    wordEdits: 0,
    charEdits: 0,
    audioSeconds: 0,
    synthMs: 0,
    asrMs: 0,
    rms: 0,
    peak: 0,
    charsPerSecond: 0,
    flags: [],
    error: message,
  };
}

export function buildTtsReport(cases: readonly TtsCase[]): TtsReport {
  const scoredCases = cases.filter((c) => !c.error);
  const corpus = corpusScore(scoredCases);
  const synth = scoredCases.reduce((n, c) => n + c.synthMs, 0);
  const seconds = scoredCases.reduce((n, c) => n + c.audioSeconds, 0);
  const lat = latencyStats(scoredCases.map((c) => c.synthMs));
  const flagged: Record<TtsFlag, number> = { silent: 0, clipped: 0, too_short: 0, too_long: 0 };
  for (const c of scoredCases) for (const f of c.flags) flagged[f]++;
  const rated = scoredCases.filter((c) => c.rating !== undefined);
  const report: TtsReport = {
    rows: cases.length,
    scored: scoredCases.length,
    errors: cases.length - scoredCases.length,
    cer: corpus.cer,
    wer: corpus.wer,
    sub: corpus.sub,
    del: corpus.del,
    ins: corpus.ins,
    audioSeconds: seconds,
    meanSynthMs: scoredCases.length ? synth / scoredCases.length : 0,
    medianSynthMs: lat.median,
    p90SynthMs: lat.p90,
    rtf: seconds > 0 ? synth / 1000 / seconds : 0,
    flagged,
  };
  if (rated.length > 0) report.mosLite = { mean: rated.reduce((n, c) => n + (c.rating ?? 0), 0) / rated.length, n: rated.length };
  return report;
}
