/**
 * Runs a TTS eval: every sentence of a text set is spoken by the SERVED voice, a SERVED speech recognition model (the
 * judge) writes down what it heard, and the two texts are compared (character and word error rate). Cheap checks on
 * the audio itself (silence, clipping, length against the text) are made on the way. The audio of every sentence is
 * kept with the run so it can be played afterwards. Progress is written to the run store after each sentence. The
 * caller starts it detached (the HTTP response returns as soon as the run is queued), so the page can be closed and
 * reopened.
 *
 * Both engines answer through the same `/v1/audio/speech` and `/v1/audio/transcriptions` the Playground and the
 * gateway use, so the eval measures what people actually call. Those engines are SHARED, hence the small worker pool.
 */
import { logServerError } from "@/lib/log";
import { scoreUtterance } from "@/lib/speech-metrics";
import { synthesize, transcribe } from "@/lib/speech-engines";
import { audioStats, buildTtsReport, failedTtsCase, type TtsCase } from "@/lib/tts-eval";
import type { TtsEvalRow } from "@/lib/tts-eval-set-store";
import { pruneTtsEvalRuns, saveTtsEvalAudio, saveTtsEvalRun, type TtsEvalRun } from "@/lib/tts-eval-store";
import { parseWav, wavChannel } from "@/lib/wav";

/** Sentences in flight at once. The engines are shared, so two keep them busy without crowding other users out. */
export const TTS_CONCURRENCY = 2;
/** Stored text is cut here: the case table needs the start of a sentence, not a runaway one. */
const STORED_TEXT_CHARS = 2000;

/** What one sentence produced: the audio, what the judge heard and how long each step took. */
export type TtsAnswer = { wav: Uint8Array; hyp: string; synthMs: number; asrMs: number; droppedChars?: number };
export type TtsPredict = (row: TtsEvalRow) => Promise<TtsAnswer>;

const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s);

export type TtsEvalOptions = {
  /**
   * Run the first sentence once through voice and judge before the run, unscored and unsaved (default true). Both
   * engines' first request is slow (about a minute for a speech recognition model on the GB10), and with two
   * workers the first two sentences would both pay for it and drag the median and mean time of the run up.
   */
  warmup?: boolean;
};

export async function runTtsEval(run: TtsEvalRun, rows: TtsEvalRow[], predict: TtsPredict, opts: TtsEvalOptions = {}): Promise<void> {
  if (opts.warmup !== false && rows.length > 0) {
    // Never part of the result: not scored, not stored, and a failure does not stop the run (the sentences then report it).
    await predict(rows[0]!).catch((err) => logServerError("tts eval warm-up", err));
  }
  const cases: TtsCase[] = new Array(rows.length);
  let next = 0;
  let completed = 0;
  let errors = 0;
  let errorSample: string | undefined;
  const progress = () => ({ completed, total: rows.length, errors });
  // Two workers finish sentences at overlapping times. Saves go through one chain, and the progress snapshot is taken
  // when a save actually runs, so a slower write can never put an older count on disk after a newer one.
  let saving: Promise<unknown> = Promise.resolve();
  const saveProgress = () => {
    saving = saving.then(() => saveTtsEvalRun({ ...run, progress: progress(), errorSample }).catch(() => {}));
    return saving;
  };

  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= rows.length) return;
      const row = rows[i]!;
      const base = { id: row.id, text: clip(row.text, STORED_TEXT_CHARS) };
      try {
        const answer = await predict(row);
        let info: ReturnType<typeof parseWav>;
        try {
          info = parseWav(answer.wav);
        } catch (err) {
          throw new Error(`The voice answered with audio that is not a usable WAV file (${err instanceof Error ? err.message : "unreadable"})`);
        }
        const stats = audioStats(wavChannel(answer.wav, info, 0), info.sampleRate, row.text.length);
        // Scored against the whole sentence, not the stored (cut) copy.
        const hyp = answer.hyp ?? "";
        cases[i] = {
          ...base,
          hyp: clip(hyp, STORED_TEXT_CHARS),
          ...scoreUtterance(row.text, hyp),
          ...stats,
          synthMs: answer.synthMs,
          asrMs: answer.asrMs,
          ...(answer.droppedChars ? { droppedChars: answer.droppedChars } : {}),
        };
        await saveTtsEvalAudio(run.id, row.id, answer.wav).catch((err) => logServerError("tts eval audio", err));
      } catch (err) {
        // A failed request is not a wrong answer: the sentence is left out of the metrics and counted, so the report
        // says how many sentences it really covers instead of quietly scoring them as misses.
        const message = err instanceof Error ? err.message : String(err);
        cases[i] = failedTtsCase(base, clip(message, 500));
        errors++;
        errorSample ??= clip(message, 500);
      }
      completed++;
      await saveProgress();
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(TTS_CONCURRENCY, rows.length) }, worker));
    const report = buildTtsReport(cases);
    if (report.scored === 0) {
      // Nothing was scored: every request failed.
      await saveTtsEvalRun({
        ...run,
        status: "error",
        finishedAt: Date.now(),
        progress: progress(),
        errorSample,
        error: errorSample ? `No sentence could be spoken and transcribed: ${errorSample}` : "No sentence could be spoken and transcribed",
      });
    } else {
      await saveTtsEvalRun({ ...run, status: "done", finishedAt: Date.now(), progress: progress(), errorSample, report, cases });
    }
  } catch (err) {
    logServerError("tts eval run", err);
    await saveTtsEvalRun({
      ...run,
      status: "error",
      finishedAt: Date.now(),
      progress: progress(),
      errorSample,
      error: err instanceof Error ? err.message : "The eval failed to run",
    }).catch(() => {});
  }
  await pruneTtsEvalRuns();
}

type Engines = { synthesize: typeof synthesize; transcribe: typeof transcribe };

/**
 * `predict` for the real engines: the sentence is spoken by `model` (same seed for every sentence, so a run can be
 * repeated), and the WAV it returns goes to `judgeModel` with the set's language and temperature 0 (see `transcribe`).
 * `engines` is only for tests.
 */
export function createTtsPredict(opts: { model: string; judgeModel: string; language: string; seed: number }, engines: Engines = { synthesize, transcribe }): TtsPredict {
  return async (row) => {
    const spoken = await engines.synthesize({ model: opts.model, input: row.text, seed: opts.seed });
    const heard = await engines.transcribe({ model: opts.judgeModel, wav: spoken.wav, language: opts.language === "auto" ? undefined : opts.language });
    return { wav: spoken.wav, hyp: heard.text, synthMs: spoken.latencyMs, asrMs: heard.latencyMs, droppedChars: spoken.droppedChars };
  };
}
