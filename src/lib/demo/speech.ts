/**
 * DEMO fixtures for Speech (recognition and text to speech): the test sets, the eval runs, the comparisons, the
 * fine-tuned models the registry lists, and the audio datasets. Shapes follow the exported types of the real
 * modules (type-only imports), so the real routes and screens render them unchanged.
 *
 * What is MEASURED and what is not. The numbers that carry a claim are real results from our test server (Dec 2026,
 * `AI_KNOWLEDGE_LOG.md` and `docs/RENCANA-TTS.md` §7.1):
 *   - ASR, Google FLEURS Indonesian test, 300 clips never trained on: Whisper small WER 17.87%, the fine-tune 16.59%
 *     (CER 4.49%); median time per clip 171 / 172.5 ms (p90 242 / 253, max 375 / 386, mean 177.4 / 181.5); paired
 *     bootstrap difference -1.29 points, 95% interval [-2.06, -0.44], 110 clips better / 64 worse / 126 unchanged.
 *   - TTS, 100 FLEURS sentences read back by the Whisper fine-tune: base voice CER 4.88%, WER 19.6%, RTF 0.48; the
 *     one-speaker fine-tune CER 10.19%, WER 35.8%, RTF 0.49; difference +5.31 points, interval [+4.50, +6.15],
 *     11 better / 87 worse / 2 unchanged, verdict "worse".
 * Everything else here (the base model's CER, word-error splits, audio length, the sentences in the clip tables) is
 * ILLUSTRATIVE and is labelled so on the screen. There are no audio files: MMS-TTS and INDspeech are licensed for
 * non-commercial use, so the demo never plays MMS audio (the players are switched off, see `DemoAudio`).
 */
import type { AsrEvalSet } from "@/lib/asr-eval-set-store";
import type { AsrEvalRun, AsrEvalRunSummary } from "@/lib/asr-eval-store";
import type { AsrCase } from "@/lib/asr-eval";
import {
  scoreUtterance,
  type AsrComparison,
  type TtsComparison,
} from "@/lib/speech-metrics";
import type { TtsCase } from "@/lib/tts-eval";
import type { TtsEvalSet } from "@/lib/tts-eval-set-store";
import type { TtsEvalRun, TtsEvalRunSummary } from "@/lib/tts-eval-store";
import type { TrainedSpeechModelInfo } from "@/lib/serve-trained-models";

const at = (day: number, hour: number, min = 0) => Date.UTC(2026, 11, day, hour - 7, min); // UTC+7 wall clock

// ---------------------------------------------------------------------------------------------------
// Names shared with the other demo fixtures
// ---------------------------------------------------------------------------------------------------

export const DEMO_ASR_JOB = "demo-asr-01";
export const DEMO_TTS_JOB = "demo-tts-01";
const TL_MODELS = "/root/.transformerlab/orgs/demo/workspace/experiments/rantai-ft/jobs";
export const DEMO_ASR_MODEL_PATH = `${TL_MODELS}/${DEMO_ASR_JOB}/models/whisper_asr_model`;
export const DEMO_TTS_MODEL_PATH = `${TL_MODELS}/${DEMO_TTS_JOB}/models/vits_tts_model`;
export const DEMO_ASR_SET = "fleurs-id-test";
export const DEMO_TTS_SET = "fleurs-id-tts-100";
export const DEMO_ASR_BASE_RUN = "demo-asr-run-base";
export const DEMO_ASR_FT_RUN = "demo-asr-run-finetune";
export const DEMO_TTS_BASE_RUN = "demo-tts-run-base";
export const DEMO_TTS_FT_RUN = "demo-tts-run-finetune";

/** The voice-eval judge, and the speech models the served engines report. */
export const DEMO_ASR_SERVED = "whisper-small-id";
export const DEMO_TTS_SERVED = ["mms-tts-ind", "voice-ft-demo"] as const;

/** The one real sentence pair the Playground "Check" shows (base voice, Dec 2026 box test). */
export const DEMO_SPEAK_TEXT = "Selamat pagi apa kabar hari ini.";
export const DEMO_SPEAK_HEARD = "Selamat pagi, apakah hari ini?";
export const DEMO_SAMPLE_TRANSCRIPT = "selamat pagi semuanya terima kasih sudah datang hari ini";

// ---------------------------------------------------------------------------------------------------
// ASR: test set, two finished runs, a fixed comparison
// ---------------------------------------------------------------------------------------------------

export function demoAsrSets(): AsrEvalSet[] {
  return [
    {
      id: DEMO_ASR_SET,
      name: DEMO_ASR_SET,
      language: "id",
      rows: 300,
      audioSeconds: 2700, // ILLUSTRATIVE: not recorded
      source: "upload",
      createdAt: at(10, 19, 0),
    },
  ];
}

/** ILLUSTRATIVE clip rows (written for the demo, not lines of the FLEURS set): gold, what the base heard, what the fine-tune heard. */
const ASR_ROWS: [string, string, string][] = [
  ["pasar tradisional buka setiap hari sejak pukul lima pagi", "pasar tradisional buka setiap hari sejak pukul lima pagi", "pasar tradisional buka setiap hari sejak pukul lima pagi"],
  ["kereta menuju bandung berangkat dari stasiun gambir", "kereta menuju bandung berangkat dari stasiun gambir", "kereta menuju bandung berangkat dari stasiun gambir"],
  ["dia membeli tiga kilogram beras dan dua liter minyak goreng", "dia membeli tiga kilogram beras dan dua liter minyak goring", "dia membeli tiga kilogram beras dan dua liter minyak goreng"],
  ["hujan deras turun sepanjang malam sehingga jalan tergenang", "hujan deras turun sepanjang malam sehingga jalan tergenang air", "hujan deras turun sepanjang malam sehingga jalan tergenang"],
  ["guru meminta murid mengumpulkan tugas sebelum hari jumat", "guru meminta murid mengumpulkan tugas sebelum hari jum at", "guru meminta murid mengumpulkan tugas sebelum hari jumat"],
  ["pemerintah daerah akan membangun jembatan baru di tepi sungai", "pemerintah daerah akan membangun jembatan baru di tepi sungai", "pemerintah daerah akan membangun jembatan baru di tepi sungai"],
  ["festival musik tahunan itu dihadiri ribuan penonton", "festival musik tahunan itu dihadiri ribuan penonton", "festival musik tahunan itu dihadiri ribu penonton"],
  ["peneliti menemukan spesies kupu kupu baru di hutan", "peneliti menemukan spesies kupu kupu baru di hutan", "peneliti menemukan spesies kupu kupu baru di hutan"],
  ["harga cabai naik karena pasokan dari petani berkurang", "harga cabai naik karena pasokan dari petani berkurang", "harga cabai naik karena pasokan dari petani berkurang"],
  ["nenek menyiapkan makan malam untuk seluruh keluarga", "nenek menyiapkan makan malam untuk seluruh keluarga besar", "nenek menyiapkan makan malam untuk seluruh keluarga"],
  ["atlet muda itu memecahkan rekor nasional lari seratus meter", "atlet muda itu memecahkan rekor nasional lari 100 meter", "atlet muda itu memecahkan rekor nasional lari 100 meter"],
  ["aplikasi baru membantu warga membayar pajak lewat ponsel", "aplikasi baru membantu warga membayar pajak lewat ponsel", "aplikasi baru membantu warga membayar pajak lewat telepon"],
];

function asrCases(which: 1 | 2): AsrCase[] {
  return ASR_ROWS.map((r, i) => {
    const pred = r[which];
    const audioSeconds = 4.2 + ((i * 7) % 29) / 10;
    return {
      ...scoreUtterance(r[0], pred),
      id: i,
      audio: `audio/${String(i + 1).padStart(4, "0")}.wav`,
      gold: r[0],
      pred,
      audioSeconds,
      latencyMs: (which === 1 ? 168 : 170) + ((i * 11) % 23),
    };
  });
}

function asrRun(opts: { id: string; model: string; startedAt: number; cer: number; wer: number; edits: [number, number, number]; latency: { mean: number; median: number; p90: number; max: number }; withCases: boolean }): AsrEvalRun {
  const { edits, latency } = opts;
  const run: AsrEvalRun = {
    id: opts.id,
    setId: DEMO_ASR_SET,
    setName: DEMO_ASR_SET,
    model: opts.model,
    language: "id",
    status: "done",
    startedAt: opts.startedAt,
    finishedAt: opts.startedAt + 90_000,
    updatedAt: opts.startedAt + 90_000,
    progress: { completed: 300, total: 300, errors: 0 },
    report: {
      rows: 300,
      scored: 300,
      errors: 0,
      empty: 0,
      wer: opts.wer,
      cer: opts.cer,
      sub: edits[0],
      del: edits[1],
      ins: edits[2],
      refWords: 6000, // ILLUSTRATIVE
      meanLatencyMs: latency.mean,
      medianLatencyMs: latency.median,
      p90LatencyMs: latency.p90,
      maxLatencyMs: latency.max,
      rtf: 0.02, // ILLUSTRATIVE
    },
  };
  return opts.withCases ? { ...run, cases: opts.model === "whisper-small" ? asrCases(1) : asrCases(2) } : run;
}

const ASR_BASE = { id: DEMO_ASR_BASE_RUN, model: "whisper-small", startedAt: at(10, 19, 20), wer: 0.1787, cer: 0.0481 /* ILLUSTRATIVE */, edits: [640, 232, 200] as [number, number, number], latency: { mean: 177.4, median: 171, p90: 242, max: 375 } };
const ASR_FT = { id: DEMO_ASR_FT_RUN, model: DEMO_ASR_SERVED, startedAt: at(10, 19, 40), wer: 0.1659, cer: 0.04485, edits: [585, 215, 195] as [number, number, number], latency: { mean: 181.5, median: 172.5, p90: 253, max: 386 } };

export function demoAsrRuns(): AsrEvalRunSummary[] {
  return [asrRun({ ...ASR_FT, withCases: false }), asrRun({ ...ASR_BASE, withCases: false })];
}
export function demoAsrRun(id: string): AsrEvalRun | null {
  if (id === DEMO_ASR_FT_RUN) return asrRun({ ...ASR_FT, withCases: true });
  if (id === DEMO_ASR_BASE_RUN) return asrRun({ ...ASR_BASE, withCases: true });
  return null;
}

function pairsOf(a: AsrCase[], b: AsrCase[]) {
  const pairs = a.map((c, i) => ({ id: c.id, audio: c.audio, gold: c.gold, a: c.pred, b: b[i]!.pred, werA: c.wer, werB: b[i]!.wer }));
  return {
    improved: pairs.filter((p) => p.werB < p.werA).sort((x, y) => x.werB - x.werA - (y.werB - y.werA) || x.id - y.id),
    worsened: pairs.filter((p) => p.werB > p.werA).sort((x, y) => y.werB - y.werA - (x.werB - x.werA) || x.id - y.id),
  };
}

/** The measured comparison of the two runs. The example clips under it are the illustrative ones. */
export function demoAsrComparison(): AsrComparison {
  const { improved, worsened } = pairsOf(asrCases(1), asrCases(2));
  return {
    deltaWer: -0.01286,
    deltaCer: ASR_FT.cer - ASR_BASE.cer,
    ci: { low: -0.02058, high: -0.00444 },
    better: 110,
    worse: 64,
    same: 126,
    rows: 300,
    topImproved: improved.slice(0, 5),
    topWorsened: worsened.slice(0, 5),
    verdict: "better",
  };
}

// ---------------------------------------------------------------------------------------------------
// TTS: text set, two finished runs, a fixed comparison
// ---------------------------------------------------------------------------------------------------

export function demoTtsSets(): TtsEvalSet[] {
  return [{ id: DEMO_TTS_SET, name: DEMO_TTS_SET, language: "id", rows: 100, chars: 8900 /* ILLUSTRATIVE */, createdAt: at(11, 10, 0) }];
}

/** ILLUSTRATIVE sentences: text, what the judge heard from the base voice, from the fine-tune. The first row is the real Playground pair. */
const TTS_ROWS: [string, string, string][] = [
  [DEMO_SPEAK_TEXT, DEMO_SPEAK_HEARD, DEMO_SPEAK_TEXT],
  ["Hari ini cuaca cerah di seluruh kota.", "Hari ini cuaca cerah di seluruh kota.", "Hari ini cuaca cerah di seluruh kota."],
  ["Kami akan berangkat ke pasar sebelum siang.", "Kami akan berangkat ke pasar sebelum siang.", "Kami akan berangkat ke pasar sebelum siang."],
  ["Pelatih memuji kerja keras para pemain muda.", "Pelatih memuji kerja keras para pemain muda.", "Pelatih memuji kerja keras para pemain mudah."],
  ["Harga bahan pokok naik menjelang akhir tahun.", "Harga bahan pokok naik menjelang akhir tahun.", "Harga bahan pokok naik menjelang akhir tahu."],
  ["Perpustakaan baru itu buka setiap hari kecuali Minggu.", "Perpustakaan baru itu buka setiap hari kecuali minggu.", "Perpustakaan baru itu buka setiap hari kecuali bingu."],
  ["Mereka menanam seribu pohon di lereng bukit.", "Mereka menanam seribu pohon di lereng bukit.", "Mereka menanam seribu pohon di lereng bukit."],
  ["Aerosmith tampil di panggung utama malam ini.", "Aerosmith tampil di panggung utama malam ini.", "Kyle Smith tampil di panggung utama malam ini."],
  ["Dokter menyarankan pasien beristirahat dua hari.", "Dokter menyarankan pasien beristirahat dua hari.", "Dokter menyarankan pasien beristirahat dua ari."],
  ["Sungai meluap setelah hujan lebat semalam.", "Sungai meluap setelah hujan lebat semalam.", "Sungai meluap setelah hujan lebat semalam."],
  ["Siswa belajar menulis laporan percobaan sederhana.", "Siswa belajar menulis laporan percobaan sederhana.", "Siswa belajar menulis laporan percobaan sederhana."],
  ["Kereta cepat memangkas waktu tempuh hingga separuh.", "Kereta cepat memangkas waktu tempuh hingga separuh.", "Kereta cepat memangkas waktu tempuh hingga separo."],
];

function ttsCases(which: 1 | 2): TtsCase[] {
  return TTS_ROWS.map((r, i) => {
    const hyp = r[which];
    const audioSeconds = 3.1 + ((i * 5) % 23) / 10;
    return {
      ...scoreUtterance(r[0], hyp),
      id: i,
      text: r[0],
      hyp,
      audioSeconds,
      synthMs: Math.round(audioSeconds * (which === 1 ? 480 : 490)),
      asrMs: 170,
      rms: 0.06,
      peak: 0.62,
      charsPerSecond: Math.round((r[0].length / audioSeconds) * 10) / 10,
      flags: [],
    };
  });
}

function ttsRun(opts: { id: string; model: string; startedAt: number; cer: number; wer: number; rtf: number; sub: number; del: number; ins: number; withCases: boolean }): TtsEvalRun {
  const run: TtsEvalRun = {
    id: opts.id,
    setId: DEMO_TTS_SET,
    setName: DEMO_TTS_SET,
    model: opts.model,
    judgeModel: DEMO_ASR_SERVED,
    language: "id",
    seed: 0,
    status: "done",
    startedAt: opts.startedAt,
    finishedAt: opts.startedAt + 70_000,
    updatedAt: opts.startedAt + 70_000,
    progress: { completed: 100, total: 100, errors: 0 },
    report: {
      rows: 100,
      scored: 100,
      errors: 0,
      cer: opts.cer,
      wer: opts.wer,
      sub: opts.sub,
      del: opts.del,
      ins: opts.ins,
      audioSeconds: 520, // ILLUSTRATIVE
      meanSynthMs: Math.round(opts.rtf * 5200),
      medianSynthMs: Math.round(opts.rtf * 5000),
      p90SynthMs: Math.round(opts.rtf * 7600),
      rtf: opts.rtf,
      flagged: { silent: 0, clipped: 0, too_short: 0, too_long: 0 },
      // No mosLite: nobody rated the sentences ("not rated").
    },
  };
  return opts.withCases ? { ...run, cases: ttsCases(opts.model === "mms-tts-ind" ? 1 : 2) } : run;
}

const TTS_BASE = { id: DEMO_TTS_BASE_RUN, model: "mms-tts-ind", startedAt: at(11, 11, 10), cer: 0.0488, wer: 0.196, rtf: 0.48, sub: 140, del: 30, ins: 26 };
const TTS_FT = { id: DEMO_TTS_FT_RUN, model: "voice-ft-demo", startedAt: at(11, 11, 25), cer: 0.1019, wer: 0.358, rtf: 0.49, sub: 270, del: 58, ins: 30 };

export function demoTtsRuns(): TtsEvalRunSummary[] {
  return [ttsRun({ ...TTS_FT, withCases: false }), ttsRun({ ...TTS_BASE, withCases: false })];
}
export function demoTtsRun(id: string): TtsEvalRun | null {
  if (id === DEMO_TTS_FT_RUN) return ttsRun({ ...TTS_FT, withCases: true });
  if (id === DEMO_TTS_BASE_RUN) return ttsRun({ ...TTS_BASE, withCases: true });
  return null;
}

export function demoTtsComparison(): TtsComparison {
  const a = ttsCases(1);
  const b = ttsCases(2);
  const pairs = a.map((c, i) => ({ id: c.id, text: c.text, a: c.hyp, b: b[i]!.hyp, cerA: c.cer, cerB: b[i]!.cer }));
  return {
    deltaCer: 0.0531,
    deltaWer: TTS_FT.wer - TTS_BASE.wer,
    ci: { low: 0.045, high: 0.0615 },
    better: 11,
    worse: 87,
    same: 2,
    rows: 100,
    topImproved: pairs.filter((p) => p.cerB < p.cerA).sort((x, y) => x.cerB - x.cerA - (y.cerB - y.cerA) || x.id - y.id).slice(0, 5),
    topWorsened: pairs.filter((p) => p.cerB > p.cerA).sort((x, y) => y.cerB - y.cerA - (x.cerB - x.cerA) || x.id - y.id).slice(0, 5),
    verdict: "worse",
  };
}

// ---------------------------------------------------------------------------------------------------
// Fine-tuned models on disk (what the registry lists) and fine-tune job samples
// ---------------------------------------------------------------------------------------------------

export function demoTrainedSpeechModels(): TrainedSpeechModelInfo[] {
  return [
    {
      jobId: DEMO_ASR_JOB,
      path: DEMO_ASR_MODEL_PATH,
      kind: "asr",
      base: "openai/whisper-small",
      language: "id",
      merged: true,
      werBefore: 0.1787,
      werAfter: 0.1659,
      createdAt: new Date(at(10, 18, 0)).toISOString(),
      dtype: "float16",
      modelType: "whisper",
      generation: { language: "id", task: "transcribe", max_length: 448, num_beams: 1, do_sample: false },
      weightsBytes: 484_000_000, // ILLUSTRATIVE
      files: ["config.json", "generation_config.json", "model.safetensors", "preprocessor_config.json", "rantai_speech.json", "tokenizer.json"],
    },
    {
      jobId: DEMO_TTS_JOB,
      path: DEMO_TTS_MODEL_PATH,
      kind: "tts",
      base: "facebook/mms-tts-ind",
      language: "id",
      merged: null,
      werBefore: null,
      werAfter: null,
      createdAt: new Date(at(11, 9, 0)).toISOString(),
      dtype: "float32",
      modelType: "vits",
      generation: {},
      weightsBytes: 145_000_000, // ILLUSTRATIVE
      files: ["config.json", "model.safetensors", "rantai_speech.json", "tokenizer_config.json", "vocab.json"],
    },
  ];
}

/** The artifacts of the demo voice job: the four sample names the Before/After panel looks for (no audio behind them). */
export function demoJobArtifacts(jobId: string): { filename: string; is_directory: boolean }[] {
  if (jobId !== DEMO_TTS_JOB) return [];
  return ["sample_a_before_training.wav", "sample_a_after_training.wav"].map((filename) => ({ filename, is_directory: false }));
}

// ---------------------------------------------------------------------------------------------------
// Audio datasets on the Datasets page
// ---------------------------------------------------------------------------------------------------

/** The text rows the Datasets preview shows for the two audio datasets. ILLUSTRATIVE sentences; no audio is behind the paths. */
export function demoSpeechPreview(id: string): { columns: string[]; rows: Array<Record<string, string>>; speech: true } | null {
  if (id !== "fleurs-id-train" && id !== "voice-demo-150") return null;
  const sentences = ASR_ROWS.map((r) => r[0]);
  return {
    columns: ["audio", "text"],
    rows: sentences.map((text, i) => ({ audio: `audio/${String(i + 1).padStart(4, "0")}.wav`, text })),
    speech: true,
  };
}
