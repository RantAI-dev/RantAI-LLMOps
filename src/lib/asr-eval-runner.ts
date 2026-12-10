/**
 * Runs an ASR eval: every clip of a test set is sent to the SERVED speech model, the transcripts are scored
 * against what was said (word and character error rate), and progress is written to the run store after each
 * clip. The caller starts it detached (the HTTP response returns as soon as the run is queued), so the page can
 * be closed and reopened.
 *
 * The model answers through the same `/v1/audio/transcriptions` the Playground and the gateway use, so the eval
 * measures the model people actually call. That engine is SHARED, hence the small worker pool.
 */
import { buildAsrReport, failedCase, type AsrCase } from "@/lib/asr-eval";
import { pruneAsrEvalRuns, saveAsrEvalRun, type AsrEvalRun } from "@/lib/asr-eval-store";
import { readAsrEvalAudio, type AsrEvalRow } from "@/lib/asr-eval-set-store";
import { logServerError } from "@/lib/log";
import { scoreUtterance } from "@/lib/speech-metrics";
import { transcribe } from "@/lib/speech-engines";
import { parseWav } from "@/lib/wav";

/** Requests in flight at once. The engine is shared, so two keep it busy without crowding other users out. */
export const ASR_CONCURRENCY = 2;
/** Stored text is cut here: the case table needs the start of a transcript, not a runaway one. */
const STORED_TEXT_CHARS = 2000;

export type AsrAnswer = { text: string; audioSeconds: number; latencyMs: number };
export type AsrPredict = (row: AsrEvalRow) => Promise<AsrAnswer>;

const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s);

export type AsrEvalOptions = {
  /**
   * Send the first clip once before the run, unscored and unsaved (default true). A speech engine's first request is
   * slow (about a minute on the GB10), and with two workers the first two clips would both pay for it and drag the
   * mean latency of a 300-clip run up by more than 100 ms.
   */
  warmup?: boolean;
};

export async function runAsrEval(run: AsrEvalRun, rows: AsrEvalRow[], predict: AsrPredict, opts: AsrEvalOptions = {}): Promise<void> {
  if (opts.warmup !== false && rows.length > 0) {
    // Never part of the result: not scored, not stored, and a failure does not stop the run (the clips then report it).
    await predict(rows[0]!).catch((err) => logServerError("asr eval warm-up", err));
  }
  const cases: AsrCase[] = new Array(rows.length);
  let next = 0;
  let completed = 0;
  let errors = 0;
  let errorSample: string | undefined;
  const progress = () => ({ completed, total: rows.length, errors });
  // Two workers finish clips at overlapping times. Saves go through one chain, and the progress snapshot is taken
  // when a save actually runs, so a slower write can never put an older count on disk after a newer one.
  let saving: Promise<unknown> = Promise.resolve();
  const saveProgress = () => {
    saving = saving.then(() => saveAsrEvalRun({ ...run, progress: progress(), errorSample }).catch(() => {}));
    return saving;
  };

  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= rows.length) return;
      const row = rows[i]!;
      const base = { id: row.id, audio: row.audio, gold: clip(row.text, STORED_TEXT_CHARS) };
      const t0 = Date.now();
      try {
        const answer = await predict(row);
        const text = answer.text ?? "";
        // Scored against the whole reference, not the stored (cut) copy.
        cases[i] = { ...base, pred: clip(text, STORED_TEXT_CHARS), ...scoreUtterance(row.text, text), audioSeconds: answer.audioSeconds, latencyMs: answer.latencyMs };
      } catch (err) {
        // A failed request is not a wrong answer: the clip is left out of the metrics and counted, so the report
        // says how many clips it really covers instead of quietly scoring them as misses.
        const message = err instanceof Error ? err.message : String(err);
        cases[i] = failedCase(base, clip(message, 500), Date.now() - t0);
        errors++;
        errorSample ??= clip(message, 500);
      }
      completed++;
      await saveProgress();
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(ASR_CONCURRENCY, rows.length) }, worker));
    const report = buildAsrReport(cases);
    if (report.scored === 0) {
      // Nothing was scored: every request failed.
      await saveAsrEvalRun({
        ...run,
        status: "error",
        finishedAt: Date.now(),
        progress: progress(),
        errorSample,
        error: errorSample ? `No clip could be transcribed: ${errorSample}` : "No clip could be transcribed",
      });
    } else {
      await saveAsrEvalRun({ ...run, status: "done", finishedAt: Date.now(), progress: progress(), errorSample, report, cases });
    }
  } catch (err) {
    logServerError("asr eval run", err);
    await saveAsrEvalRun({
      ...run,
      status: "error",
      finishedAt: Date.now(),
      progress: progress(),
      errorSample,
      error: err instanceof Error ? err.message : "The eval failed to run",
    }).catch(() => {});
  }
  await pruneAsrEvalRuns();
}

/**
 * `predict` for the real engine: the clip is read from the set's folder and sent as the WAV it is, with the
 * set's language, temperature 0 (see `transcribe`).
 */
export function createAsrPredict(opts: { model: string; setId: string; language: string }): AsrPredict {
  return async (row) => {
    const wav = await readAsrEvalAudio(opts.setId, row.audio);
    if (!wav) throw new Error(`Clip ${row.audio} is missing from the test set`);
    const audioSeconds = parseWav(wav).durationSec;
    const out = await transcribe({ model: opts.model, wav, language: opts.language === "auto" ? undefined : opts.language });
    return { text: out.text, audioSeconds, latencyMs: out.latencyMs };
  };
}
