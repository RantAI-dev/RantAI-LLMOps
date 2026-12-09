/**
 * Audio in the browser: decode anything the browser can play, and hand back WAV PCM16 mono at the rate a model
 * wants (16 kHz for speech recognition, 24 kHz for text to speech). Nothing here is imported on the server:
 * it needs `AudioContext`, `MediaRecorder` and friends.
 *
 * Why in the browser: the frontend container has no ffmpeg and the trainer must not depend on torchcodec, so the
 * only audio format that crosses the wire is one both sides can read with a few lines of code. See `wav.ts`.
 */
import { downmix, encodeWavPcm16, parseWav, resampleLinear, wavChannel } from "@/lib/wav";

type OfflineCtx = { decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> };

function offlineContext(sampleRate: number): OfflineCtx {
  const Ctor =
    (globalThis as unknown as { OfflineAudioContext?: new (c: number, l: number, r: number) => OfflineCtx }).OfflineAudioContext ??
    (globalThis as unknown as { webkitOfflineAudioContext?: new (c: number, l: number, r: number) => OfflineCtx }).webkitOfflineAudioContext;
  if (!Ctor) throw new Error("This browser cannot decode audio (no AudioContext).");
  // A context decodes into ITS sample rate, so one at the target rate resamples while it decodes.
  return new Ctor(1, 1, sampleRate);
}

/** Mono float samples at `sampleRate` from any audio file the browser can decode (wav, mp3, flac, ogg, m4a, webm). */
export async function decodeToMono(bytes: Uint8Array, sampleRate: number): Promise<Float32Array> {
  // A copy: decodeAudioData detaches the buffer it is given, and the caller may still need the bytes.
  const copy = bytes.slice().buffer as ArrayBuffer;
  try {
    const buf = await offlineContext(sampleRate).decodeAudioData(copy);
    const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const mono = downmix(chans);
    return buf.sampleRate === sampleRate ? mono : resampleLinear(mono, buf.sampleRate, sampleRate);
  } catch (err) {
    // A WAV the browser refused (some exotic header) can still be read by hand.
    try {
      const info = parseWav(bytes);
      const chans = Array.from({ length: info.channels }, (_, c) => wavChannel(bytes, info, c));
      return resampleLinear(downmix(chans), info.sampleRate, sampleRate);
    } catch {
      throw err instanceof Error ? err : new Error("The audio could not be decoded");
    }
  }
}

export type NormalizedClip = { wav: Uint8Array; durationSec: number };

/**
 * Any audio file to WAV PCM16 mono at `targetRate`. A file that already is exactly that is returned untouched
 * (nothing is decoded, so a 16 kHz FLEURS clip costs nothing and cannot change).
 */
export async function normalizeClip(bytes: Uint8Array, targetRate: number): Promise<NormalizedClip> {
  try {
    const info = parseWav(bytes);
    if (info.format === "pcm16" && info.channels === 1 && info.sampleRate === targetRate) {
      return { wav: bytes, durationSec: info.durationSec };
    }
  } catch {
    /* not a WAV we can read by hand: decode it */
  }
  const mono = await decodeToMono(bytes, targetRate);
  return { wav: encodeWavPcm16(mono, targetRate), durationSec: mono.length / targetRate };
}

export type MicRecording = {
  /** Stop and get what was recorded (container chosen by the browser: webm/opus or mp4). */
  stop(): Promise<Uint8Array>;
  /** Give up: release the microphone, keep nothing. */
  cancel(): void;
};

export class MicError extends Error {}

export const micSupported = (): boolean =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

/**
 * Record the microphone. `onTick` gets the elapsed seconds every 250 ms; when `maxSeconds` is reached the
 * recording stops by itself and `stop()` still resolves with what was captured. Rejects with a `MicError` whose
 * message says what to do (permission denied, no microphone, ...).
 */
export async function recordMic(opts: { maxSeconds: number; onTick?: (seconds: number) => void; onAutoStop?: () => void }): Promise<MicRecording> {
  if (!micSupported()) throw new MicError("This browser cannot record audio. Upload a file instead.");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new MicError("Microphone access was denied. Allow it in the browser's site settings, or upload a file instead.");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new MicError("No microphone was found. Upload a file instead.");
    throw new MicError("The microphone could not be opened.");
  }
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  const started = Date.now();
  const release = () => stream.getTracks().forEach((t) => t.stop());
  let ended: Promise<void> | null = null;
  const finished = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const timer = setInterval(() => {
    const s = (Date.now() - started) / 1000;
    opts.onTick?.(s);
    if (s >= opts.maxSeconds && recorder.state === "recording") {
      recorder.stop();
      opts.onAutoStop?.();
    }
  }, 250);
  recorder.start();
  const end = () => {
    clearInterval(timer);
    if (recorder.state === "recording") recorder.stop();
    ended ??= finished.then(release);
    return ended;
  };
  return {
    async stop() {
      await end();
      return new Uint8Array(await new Blob(chunks).arrayBuffer());
    },
    cancel() {
      chunks.length = 0;
      void end();
    },
  };
}
