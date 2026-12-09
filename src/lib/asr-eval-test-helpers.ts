/** Test-only builders for speech eval sets: a WAV of a given length and a ZIP in the shape the browser sends. */
import { zipSync } from "fflate";

import { encodeWavPcm16 } from "@/lib/wav";

/** A silent WAV PCM16 mono at `rate` (16 kHz by default). */
export const wavOf = (seconds: number, rate = 16_000): Uint8Array => encodeWavPcm16(new Float32Array(Math.round(seconds * rate)), rate);

export type AsrZipOptions = {
  n?: number;
  /** Which jsonl holds the rows. */
  file?: "test.jsonl" | "train.jsonl";
  /** Also write the other jsonl with different (decoy) rows. */
  decoy?: boolean;
  /** Replace the bytes or the entry of some clip: `{ 3: bytes }` overrides audio/0003.wav. */
  override?: Record<number, Uint8Array>;
  /** Folder wrapping everything. */
  wrapper?: string;
  seconds?: number;
  /** Extra raw entries. */
  extra?: Record<string, Uint8Array>;
  language?: string;
  texts?: (i: number) => string;
};

export const clipName = (i: number) => `audio/${String(i).padStart(4, "0")}.wav`;

export function makeAsrZip(o: AsrZipOptions = {}): Uint8Array {
  const n = o.n ?? 8;
  const entries: Record<string, Uint8Array> = {};
  const rows: string[] = [];
  for (let i = 0; i < n; i++) {
    entries[clipName(i)] = o.override?.[i] ?? wavOf(o.seconds ?? 1);
    rows.push(JSON.stringify({ audio: clipName(i), text: o.texts ? o.texts(i) : `kalimat nomor ${i}` }));
  }
  const file = o.file ?? "test.jsonl";
  entries[file] = new TextEncoder().encode(rows.join("\n") + "\n");
  if (o.decoy) {
    const other = file === "test.jsonl" ? "train.jsonl" : "test.jsonl";
    entries[other] = new TextEncoder().encode(rows.map((_, i) => JSON.stringify({ audio: clipName(i), text: `decoy ${i}` })).join("\n") + "\n");
  }
  for (const [k, v] of Object.entries(o.extra ?? {})) entries[k] = v;
  const wrapped = o.wrapper ? Object.fromEntries(Object.entries(entries).map(([k, v]) => [`${o.wrapper}/${k}`, v])) : entries;
  return zipSync(wrapped, { level: 0 });
}
