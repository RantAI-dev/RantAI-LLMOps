import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { encodeWavPcm16, parseWav } from "@/lib/wav";
import { normalizeSpeechZip, renderSpeechClips, speechZipLayout } from "@/modules/datasets/lib/speech-zip";

// No audio decoder exists under test (no AudioContext): a clip that is already 16 kHz mono WAV passes through, a
// 44.1 kHz stereo WAV takes the by-hand fallback, and bytes that are not audio fail to decode. That is enough to
// drive every branch of the normaliser without mocking.
const tone = (sec: number, rate = 16000) => Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 300 * i) / rate));
const wav16 = (sec: number) => encodeWavPcm16(tone(sec), 16000);

/** A stereo 44.1 kHz PCM16 WAV built by hand. */
function stereo44k(sec: number): Uint8Array {
  const frames = Math.round(sec * 44100);
  const out = new Uint8Array(44 + frames * 4);
  const v = new DataView(out.buffer);
  const put = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  put(0, "RIFF");
  v.setUint32(4, 36 + frames * 4, true);
  put(8, "WAVE");
  put(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 44100, true);
  v.setUint32(28, 44100 * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  put(36, "data");
  v.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames * 2; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i / 50) * 8000), true);
  return out;
}

const jl = (rows: Array<Record<string, unknown>>) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const rows = (n: number, prefix = "audio/c", ext = "wav") => Array.from({ length: n }, (_, i) => ({ audio: `${prefix}${i}.${ext}`, text: `kalimat nomor ${i}`, language: "id" }));
const clips = (n: number, prefix = "c", sec = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`audio/${prefix}${i}.wav`, wav16(sec)]));

describe("speechZipLayout", () => {
  it("finds the jsonl files and the audio, and strips a wrapper folder", () => {
    const l = speechZipLayout([
      { name: "ds/", size: 0 },
      { name: "ds/train.jsonl", size: 5 },
      { name: "ds/test.jsonl", size: 5 },
      { name: "ds/audio/a.wav", size: 9 },
      { name: "__MACOSX/ds/._a.wav", size: 1 },
      { name: "ds/README.md", size: 1 },
    ]);
    expect(l.prefix).toBe("ds/");
    expect(l.train?.name).toBe("ds/train.jsonl");
    expect(l.test?.name).toBe("ds/test.jsonl");
    expect([...l.audio.keys()]).toEqual(["audio/a.wav"]);
    expect(l.ignored).toBe(1);
  });
});

describe("normalizeSpeechZip", () => {
  it("normalizes a valid ZIP to audio/*.wav", async () => {
    const zip = zipSync({
      "train.jsonl": strToU8(jl(rows(24))),
      "eval.jsonl": strToU8(jl(rows(6, "audio/e"))),
      ...clips(24),
      ...clips(6, "e"),
    });
    const r = await normalizeSpeechZip(zip, { purpose: "asr" });
    expect(r.report).toMatchObject({ rows: 30, okRows: 30, trainRows: 24, evalRows: 6, blocked: false, sampleRate: 16000, problems: [] });
    expect(r.report.totalSeconds).toBeCloseTo(30, 5);
    expect(r.files).toHaveLength(30);
    expect(r.files.every((f) => /^audio\/[A-Za-z0-9._-]+\.wav$/.test(f.relpath))).toBe(true);
    const first = JSON.parse(r.trainJsonl.split("\n")[0]!);
    expect(first.audio).toBe("audio/c0.wav");
    expect(parseWav(r.files[0]!.bytes)).toMatchObject({ format: "pcm16", channels: 1, sampleRate: 16000 });
    expect(r.evalJsonl?.split("\n").filter(Boolean)).toHaveLength(6);
    expect(r.source).toBe("train.jsonl");
  });

  it("converts a stereo 44.1 kHz clip to mono 16 kHz", async () => {
    const wavs = { ...clips(23) };
    const zip = zipSync({
      "train.jsonl": strToU8(jl([...rows(23), { audio: "audio/stereo.wav", text: "dua kanal" }])),
      ...wavs,
      "audio/stereo.wav": stereo44k(2),
    });
    const r = await normalizeSpeechZip(zip, { purpose: "asr" });
    expect(r.report.blocked).toBe(false);
    const stereo = r.files.find((f) => f.relpath === "audio/stereo.wav")!;
    const info = parseWav(stereo.bytes);
    expect(info).toMatchObject({ channels: 1, sampleRate: 16000 });
    expect(info.durationSec).toBeCloseTo(2, 1);
  });

  it("converts to 24 kHz for text to speech", async () => {
    const zip = zipSync({ "train.jsonl": strToU8(jl(rows(20))), ...clips(20) });
    const r = await normalizeSpeechZip(zip, { purpose: "tts" });
    expect(r.report.sampleRate).toBe(24000);
    expect(parseWav(r.files[0]!.bytes).sampleRate).toBe(24000);
  });

  it("reports a missing audio file by line", async () => {
    const list = rows(60);
    list[4] = { ...list[4]!, audio: "audio/gone.wav" };
    const r = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(list)), ...clips(60) }), { purpose: "asr" });
    expect(r.report.problems).toEqual([{ file: "train.jsonl", line: 5, audio: "audio/gone.wav", why: expect.stringContaining("is not in the dataset") }]);
    expect(r.report.okRows).toBe(59);
    expect(r.report.blocked).toBe(false); // 1 of 60 is within the 2 % the trainer allows
  });

  it("refuses a path that escapes the folder", async () => {
    const list = rows(60);
    list[0] = { ...list[0]!, audio: "audio/../secret.wav" };
    const r = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(list)), ...clips(60) }), { purpose: "asr" });
    expect(r.report.problems[0]).toMatchObject({ line: 1, why: expect.stringContaining('must not contain "..') });
    expect(r.trainJsonl).not.toContain("secret");
  });

  it("renames colliding stems", async () => {
    const list = [...rows(20, "audio/a/x"), { audio: "audio/b/x0.wav", text: "bentrok" }];
    const files = { ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`audio/a/x${i}.wav`, wav16(1)])), "audio/b/x0.wav": wav16(1.5) };
    const r = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(list)), ...files }), { purpose: "asr" });
    const names = r.files.map((f) => f.relpath);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("audio/x0.wav");
    expect(names).toContain("audio/x0-2.wav");
    const last = JSON.parse(r.trainJsonl.trim().split("\n").pop()!);
    expect(last.audio).toBe("audio/x0-2.wav");
  });

  it("blocks a clip longer than 30 s for asr, and reports the unreadable and too short ones, above 2 %", async () => {
    const files = { ...clips(22), "audio/long.wav": wav16(45), "audio/short.wav": wav16(0.1), "audio/junk.wav": strToU8("not audio at all") };
    const list = [...rows(22), { audio: "audio/long.wav", text: "panjang" }, { audio: "audio/short.wav", text: "pendek" }, { audio: "audio/junk.wav", text: "rusak" }];
    const r = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(list)), ...files }), { purpose: "asr" });
    const why = (n: number) => r.report.problems.find((p) => p.line === n)?.why ?? "";
    expect(why(23)).toContain("longer than 30 s");
    expect(why(24)).toContain("shorter than 0.3 s");
    expect(why(25)).toContain("could not be read as audio");
    expect(r.report.blocked).toBe(true);
    expect(r.report.blockReason).toContain("3 of 25 rows cannot be used");
  });

  it("eval.jsonl is optional", async () => {
    const r = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(rows(20))), ...clips(20) }), { purpose: "asr" });
    expect(r.evalJsonl).toBeUndefined();
    expect(r.report.evalRows).toBe(0);
    expect(r.report.blocked).toBe(false);
  });

  it("needs train.jsonl, and enough rows", async () => {
    const none = await normalizeSpeechZip(zipSync({ ...clips(3) }), { purpose: "asr" });
    expect(none.report.blockReason).toContain("train.jsonl");
    const few = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(rows(5))), ...clips(5) }), { purpose: "asr" });
    expect(few.report.blockReason).toContain("at least 20");
  });

  it("builds a test set from test.jsonl, falling back to train.jsonl", async () => {
    const test = await normalizeSpeechZip(zipSync({ "test.jsonl": strToU8(jl(rows(6))), ...clips(6) }), { purpose: "asr", entry: "test" });
    expect(test.source).toBe("test.jsonl");
    expect(test.report.blocked).toBe(false);
    expect(test.report.trainRows).toBe(6);
    const fallback = await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(rows(6))), ...clips(6) }), { purpose: "asr", entry: "test" });
    expect(fallback.report.blocked).toBe(false);
  });

  it("keepFiles false keeps no bytes, and renderSpeechClips produces them later", async () => {
    const zip = zipSync({ "train.jsonl": strToU8(jl(rows(20))), ...clips(20) });
    const r = await normalizeSpeechZip(zip, { purpose: "asr", keepFiles: false });
    expect(r.files).toEqual([]);
    expect(r.clips).toHaveLength(20);
    const out = await renderSpeechClips(zip, r.clips.slice(0, 2), "asr");
    expect(out.map((o) => o.relpath)).toEqual(["audio/c0.wav", "audio/c1.wav"]);
    expect(out[0]!.bytes.byteLength).toBe(r.clips[0]!.bytes);
  });

  it("reports progress per distinct clip", async () => {
    const seen: number[] = [];
    await normalizeSpeechZip(zipSync({ "train.jsonl": strToU8(jl(rows(20))), ...clips(20) }), { purpose: "asr", onProgress: (d, t) => seen.push(d * 100 + t) });
    expect(seen.at(-1)).toBe(20 * 100 + 20);
  });
});
