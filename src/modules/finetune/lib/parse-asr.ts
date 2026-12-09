/**
 * The Whisper trainer logs (trainers/whisper-asr-train/train.py):
 *
 *   ASR eval before: WER 0.412 CER 0.150 (100 rows, 21 s)
 *   ASR eval after: WER 0.298 CER 0.101 (100 rows, 20 s)
 *   ASR eval summary: WER 0.412 -> 0.298, CER 0.150 -> 0.101
 *
 * Reading them from the job output needs no extra API. The last line of each kind wins, and a report is
 * only returned once both the before and the after line are present.
 */
export type AsrScore = { wer: number; cer: number; rows?: number };
export type AsrReport = { before: AsrScore; after: AsrScore };

const SCORE = /ASR eval (before|after): WER ([0-9.]+) CER ([0-9.]+)(?: \((\d+) rows)?/;

export function parseAsrReport(output: string): AsrReport | null {
  const found: Partial<Record<"before" | "after", AsrScore>> = {};
  for (const line of output.split(/\r|\n/)) {
    const m = SCORE.exec(line);
    if (!m) continue;
    const wer = Number(m[2]);
    const cer = Number(m[3]);
    if (!Number.isFinite(wer) || !Number.isFinite(cer)) continue;
    found[m[1] as "before" | "after"] = { wer, cer, ...(m[4] ? { rows: Number(m[4]) } : {}) };
  }
  return found.before && found.after ? { before: found.before, after: found.after } : null;
}
