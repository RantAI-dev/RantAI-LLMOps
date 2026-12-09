/**
 * WAV helpers that run on the server and in the browser (no Node or DOM APIs).
 *
 * Audio is normalised in the BROWSER (see `audio-browser.ts`): the frontend container has no ffmpeg and the
 * trainer must not depend on torchcodec. What reaches the server is always WAV PCM16, mono, 16 kHz (speech
 * recognition) or 24 kHz (text to speech), and `parseWav` is the check that says so.
 */

export class WavError extends Error {}

export type WavInfo = {
  format: "pcm16" | "float32";
  channels: number;
  sampleRate: number;
  /** Sample frames (one sample per channel each). */
  frames: number;
  durationSec: number;
  /** Where the sample bytes start in the file, and how many there are. */
  dataOffset: number;
  dataBytes: number;
};

const ascii = (b: Uint8Array, at: number, len: number): string => {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(b[at + i] ?? 0);
  return s;
};

/**
 * Read the header of a RIFF/WAVE file. Skips chunks it does not need (`LIST`, `fact`, ...). Throws `WavError`
 * when the file is not WAVE, has no `fmt ` or `data` chunk, uses a format other than PCM16 or float32, or the
 * data chunk is cut short (a truncated upload).
 */
export function parseWav(bytes: Uint8Array): WavInfo {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") {
    throw new WavError("Not a WAV file (no RIFF/WAVE header)");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let fmt: { tag: number; channels: number; rate: number; bits: number } | null = null;
  while (pos + 8 <= bytes.length) {
    const id = ascii(bytes, pos, 4);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) throw new WavError("The fmt chunk is cut short");
      let tag = view.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE: the real tag is the first two bytes of the sub-format GUID.
      if (tag === 0xfffe && size >= 40 && body + 26 <= bytes.length) tag = view.getUint16(body + 24, true);
      fmt = { tag, channels: view.getUint16(body + 2, true), rate: view.getUint32(body + 4, true), bits: view.getUint16(body + 14, true) };
    } else if (id === "data") {
      if (!fmt) throw new WavError("The data chunk comes before the fmt chunk");
      if (body + size > bytes.length) throw new WavError("The data chunk is truncated");
      let format: WavInfo["format"];
      if (fmt.tag === 1 && fmt.bits === 16) format = "pcm16";
      else if (fmt.tag === 3 && fmt.bits === 32) format = "float32";
      else throw new WavError(`Unsupported WAV encoding (tag ${fmt.tag}, ${fmt.bits} bit)`);
      if (fmt.channels < 1 || fmt.rate < 1) throw new WavError("The WAV header is invalid");
      const frameBytes = fmt.channels * (fmt.bits / 8);
      const frames = Math.floor(size / frameBytes);
      return {
        format,
        channels: fmt.channels,
        sampleRate: fmt.rate,
        frames,
        durationSec: frames / fmt.rate,
        dataOffset: body,
        dataBytes: size,
      };
    }
    pos = body + size + (size % 2); // chunks are word-aligned
  }
  throw new WavError(fmt ? "The WAV file has no data chunk" : "The WAV file has no fmt chunk");
}

/** Mono samples in [-1, 1] to a 44-byte-header WAV with 16-bit PCM. Values outside the range are clipped. */
export function encodeWavPcm16(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const put = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  put(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  put(8, "WAVE");
  put(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  put(36, "data");
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return out;
}

/** Samples of a PCM16/float32 WAV for channel `channel`, as floats in [-1, 1]. */
export function wavChannel(bytes: Uint8Array, info: WavInfo, channel: number): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(info.frames);
  const step = info.format === "pcm16" ? 2 : 4;
  for (let i = 0; i < info.frames; i++) {
    const at = info.dataOffset + (i * info.channels + channel) * step;
    out[i] = info.format === "pcm16" ? view.getInt16(at, true) / 0x8000 : view.getFloat32(at, true);
  }
  return out;
}

export type AudioMime = "audio/wav" | "audio/mpeg" | "audio/flac" | "audio/ogg" | "audio/mp4" | "audio/webm";

/** What a file really is, from its first bytes (the file name and the browser's `type` can both be wrong). */
export function sniffAudioMime(bytes: Uint8Array): AudioMime | null {
  if (bytes.length < 4) return null;
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (ascii(bytes, 0, 3) === "ID3") return "audio/mpeg";
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return "audio/mpeg";
  if (ascii(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (ascii(bytes, 0, 4) === "OggS") return "audio/ogg";
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") return "audio/mp4";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "audio/webm";
  return null;
}

/** Average the channels into one. A single channel is returned as is. */
export function downmix(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0]!;
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const c of channels) s += c[i]!;
    out[i] = s / channels.length;
  }
  return out;
}

/**
 * Linear-interpolation resampler. A fallback for when WebAudio cannot do it: there is no low-pass filter, so
 * going DOWN a lot (48 kHz to 16 kHz) aliases a little. Fine for speech models, not for hi-fi audio.
 */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const outLen = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = samples[Math.min(samples.length - 1, i0)]! * (1 - frac) + samples[i1]! * frac;
  }
  return out;
}
