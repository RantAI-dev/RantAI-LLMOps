/**
 * Row format of a speech dataset (speech recognition and text to speech), validated before it is stored or
 * trained on.
 *
 * TypeScript twin of trainers/whisper-asr-train/speech_schema.py: keep the two in step. This one runs at
 * upload time (browser and server), the Python one inside the training job. Both read the same fixture,
 * trainers/whisper-asr-train/fixtures/speech_cases.jsonl (the convention for `audioExists` there: an audio
 * path that contains "missing" is not in the dataset). Pure functions, no Node or browser APIs.
 *
 * One JSONL line:
 *
 *   {"audio": "audio/0001.wav", "text": "Saya pergi ke pasar kemarin sore.", "speaker": "spk03", "language": "id"}
 *
 * Rules (the first failure is the reason):
 *  - `audio` is a relative path under `audio/`: no "..", not absolute, no backslash, at most 300 characters.
 *    Before the browser normalises a ZIP the extension may be wav, mp3, flac, ogg, m4a or webm; what is stored
 *    on the server is always `.wav` (`normalized: true`).
 *  - `text` is a string with something in it after trimming, at most 1000 characters.
 *  - `speaker` and `language` are optional strings; `language` looks like "id" or "eng" (`^[a-z]{2,3}$`).
 *  - other keys are ignored.
 */

export const SPEECH_AUDIO_EXTENSIONS = ["wav", "mp3", "flac", "ogg", "m4a", "webm"] as const;
export const SPEECH_MAX_AUDIO_PATH = 300;
export const SPEECH_MAX_TEXT_CHARS = 1000;
/** The trainer aborts above this share of invalid rows; the upload refuses at the same point. */
export const SPEECH_MAX_INVALID_FRACTION = 0.02;
export const MIN_SPEECH_ROWS = 20;
export const MIN_SPEECH_EVAL_ROWS = 5;
/** A Whisper window is 30 s, so a clip longer than that cannot be a training example. */
export const SPEECH_MIN_CLIP_SEC = 0.3;
export const SPEECH_MAX_CLIP_SEC = 30;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export type SpeechOptions = {
  /** Does the audio path exist in the dataset? Absent = do not check. */
  audioExists?: (path: string) => boolean;
  /** true: the audio must already be `.wav` (what the server stores). false (default): any accepted extension. */
  normalized?: boolean;
};

export type SpeechRowResult = { ok: boolean; /** "" when valid */ why: string };

/** null when `ref` is a usable audio path; else why not. */
export function audioRelpathProblem(ref: string, normalized = false): string | null {
  if (ref.trim() === "") return "is empty";
  if (ref.length > SPEECH_MAX_AUDIO_PATH) return `is longer than ${SPEECH_MAX_AUDIO_PATH} characters`;
  if (/^[A-Za-z]:[\\/]/.test(ref) || ref.startsWith("/") || ref.startsWith("\\")) return "is an absolute path";
  if (/^[a-z][a-z0-9+.-]+:/i.test(ref)) return "uses a URL scheme (use a relative path inside the dataset)";
  if (ref.includes("\\") || ref.includes("\0")) return "has a backslash or NUL in the path";
  const segments = normalizeAudioPath(ref).split("/");
  if (segments.includes("..")) return 'must not contain ".."';
  if (segments.some((s) => s === "" || s === ".")) return 'has an empty or "." path segment';
  if (segments[0] !== "audio" || segments.length < 2) return 'must be inside the "audio/" folder';
  const exts = normalized ? ["wav"] : SPEECH_AUDIO_EXTENSIONS;
  if (!new RegExp(`\\.(${exts.join("|")})$`, "i").test(ref)) return `must end in ${exts.map((e) => `.${e}`).join(", ")}`;
  return null;
}

/** Relative path as looked up in the dataset: a leading "./" is not part of the name. */
export function normalizeAudioPath(ref: string): string {
  let p = ref;
  while (p.startsWith("./")) p = p.slice(2);
  return p;
}

type Sink = { referenced?: Set<string>; missing?: Set<string> };

function checkRow(row: unknown, opts: SpeechOptions, sink: Sink): string {
  if (!isObj(row)) return "row is not a JSON object";
  const audio = row.audio;
  if (typeof audio !== "string") return 'needs an "audio" string';
  const problem = audioRelpathProblem(audio, opts.normalized);
  if (problem) return `audio ${JSON.stringify(audio)} ${problem}`;
  const text = row.text;
  if (typeof text !== "string") return 'needs a "text" string';
  if (text.trim() === "") return "text is empty";
  if (text.length > SPEECH_MAX_TEXT_CHARS) return `text is longer than ${SPEECH_MAX_TEXT_CHARS} characters`;
  if (row.speaker !== undefined && typeof row.speaker !== "string") return "speaker must be a string";
  if (row.language !== undefined) {
    if (typeof row.language !== "string" || !/^[a-z]{2,3}$/.test(row.language)) {
      return 'language must be a code like "id" or "en"';
    }
  }
  const path = normalizeAudioPath(audio);
  sink.referenced?.add(path);
  if (opts.audioExists && !opts.audioExists(path)) {
    sink.missing?.add(path);
    return `audio ${JSON.stringify(audio)} is not in the dataset`;
  }
  return "";
}

/** Validate one row. `why` is "" when valid. Twin of validate_row in speech_schema.py. */
export function validateSpeechRow(row: unknown, opts: SpeechOptions = {}): SpeechRowResult {
  const why = checkRow(row, opts, {});
  return { ok: why === "", why };
}

export type SpeechReport = {
  total: number;
  valid: number;
  invalid: number;
  invalidRatio: number;
  /** The first 20 problems, with the real file line number. */
  problems: Array<{ line: number; why: string }>;
  /** Distinct relative paths referenced by any row. */
  referenced: string[];
  /** Distinct paths `audioExists` said are not in the dataset. */
  missing: string[];
};

const MAX_PROBLEMS = 20;

/** Validate a whole JSONL file. Never throws on bad rows: they are counted and the first 20 described. */
export function validateSpeechJsonl(text: string, opts: SpeechOptions = {}): SpeechReport {
  const report: SpeechReport = { total: 0, valid: 0, invalid: 0, invalidRatio: 0, problems: [], referenced: [], missing: [] };
  const sink: Sink = { referenced: new Set(), missing: new Set() };
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  clean.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    report.total += 1;
    let why: string;
    try {
      why = checkRow(JSON.parse(line) as unknown, opts, sink);
    } catch {
      why = "not valid JSON";
    }
    if (why === "") {
      report.valid += 1;
      return;
    }
    report.invalid += 1;
    if (report.problems.length < MAX_PROBLEMS) report.problems.push({ line: i + 1, why });
  });
  report.invalidRatio = report.total ? report.invalid / report.total : 0;
  report.referenced = [...sink.referenced!];
  report.missing = [...sink.missing!];
  return report;
}

/**
 * Why a validated dataset cannot be trained on, or null when it can. Shared by the upload form (instant
 * feedback in the browser) and the server, so the two never disagree about "usable". Twin of dataset_problem.
 */
export function speechDatasetProblem(report: SpeechReport, label = "dataset", minRows = MIN_SPEECH_ROWS): string | null {
  const first = report.problems
    .slice(0, 3)
    .map((p) => `line ${p.line}: ${p.why}`)
    .join(" | ");
  if (report.total === 0) return `The ${label} is empty`;
  if (report.valid < minRows) {
    return `The ${label} has ${report.valid} valid rows; at least ${minRows} are needed.${first ? ` ${first}` : ""}`;
  }
  if (report.invalidRatio > SPEECH_MAX_INVALID_FRACTION) {
    return (
      `${report.invalid} of ${report.total} ${label} rows are invalid ` +
      `(the trainer stops above ${Math.round(SPEECH_MAX_INVALID_FRACTION * 100)}%). ${first}`
    );
  }
  return null;
}

/** Only the lines that validate, trimmed, as JSONL text. Rows are kept exactly as written. */
export function validSpeechLines(text: string, opts: SpeechOptions = {}): string {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const kept: string[] = [];
  for (const raw of clean.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    try {
      if (checkRow(JSON.parse(line) as unknown, opts, {}) === "") kept.push(line);
    } catch {
      /* not JSON: dropped */
    }
  }
  return kept.join("\n");
}

/** The manifest the server writes at the root of a speech dataset when the upload completes. */
export type SpeechManifest = {
  kind: "speech";
  purpose: "asr" | "tts";
  sampleRate: number;
  rows: number;
  evalRows: number;
  totalSeconds: number;
  createdAt: number;
};

export const SPEECH_PURPOSE_RATE = { asr: 16000, tts: 24000 } as const;
export type SpeechPurpose = keyof typeof SPEECH_PURPOSE_RATE;
export const isSpeechPurpose = (v: unknown): v is SpeechPurpose => v === "asr" || v === "tts";
