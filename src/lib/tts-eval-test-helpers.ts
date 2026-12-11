/** Test-only builders for text-to-speech eval: WAVs with a known level, and JSONL text sets. */
import { encodeWavPcm16 } from "@/lib/wav";

/** A 16 kHz mono sine of `seconds` at `amplitude` (0..1). */
export function sineWav(seconds: number, amplitude = 0.3, rate = 16_000): Uint8Array {
  const n = Math.round(seconds * rate);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / rate);
  return encodeWavPcm16(x, rate);
}

export const silentWav = (seconds: number, rate = 16_000): Uint8Array => encodeWavPcm16(new Float32Array(Math.round(seconds * rate)), rate);

/** A square wave that sits at full scale: every sample is clipped. */
export function clippedWav(seconds: number, rate = 16_000): Uint8Array {
  const n = Math.round(seconds * rate);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = i % 40 < 20 ? 1 : -1;
  return encodeWavPcm16(x, rate);
}

export const jsonl = (rows: Array<Record<string, unknown> | string>): Uint8Array =>
  new TextEncoder().encode(rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");

/** `n` distinct sentences without digits. */
export const sentences = (n: number): Array<{ text: string }> => Array.from({ length: n }, (_, i) => ({ text: `Kalimat nomor ${"abcdefghijklmnopqrstuvwxyz"[i % 26]} dibaca dengan jelas hari ini ${"xyz"[i % 3]}.` }));
