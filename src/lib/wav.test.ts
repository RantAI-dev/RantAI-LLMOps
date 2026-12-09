import { describe, expect, it } from "vitest";

import { downmix, encodeWavPcm16, parseWav, resampleLinear, sniffAudioMime, wavChannel, WavError } from "@/lib/wav";

const tone = (n: number, hz = 440, rate = 16000) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

describe("wav", () => {
  it("encode then parse round-trips duration and rate", () => {
    const wav = encodeWavPcm16(tone(16000), 16000);
    const info = parseWav(wav);
    expect(info).toMatchObject({ format: "pcm16", channels: 1, sampleRate: 16000, frames: 16000, dataOffset: 44, dataBytes: 32000 });
    expect(info.durationSec).toBe(1);
    const back = wavChannel(wav, info, 0);
    expect(Math.abs(back[100]! - tone(16000)[100]!)).toBeLessThan(1e-3);
  });

  it("clips samples outside [-1, 1]", () => {
    const wav = encodeWavPcm16(Float32Array.from([2, -2, 0.5]), 16000);
    const back = wavChannel(wav, parseWav(wav), 0);
    expect(back[0]).toBeCloseTo(32767 / 32768, 5);
    expect(back[1]).toBe(-1);
    expect(back[2]!).toBeCloseTo(0.5, 3);
  });

  it("skips a LIST chunk before data", () => {
    const wav = encodeWavPcm16(tone(100), 16000);
    const list = new Uint8Array(8 + 6);
    list.set([0x4c, 0x49, 0x53, 0x54]); // LIST
    new DataView(list.buffer).setUint32(4, 6, true);
    const out = new Uint8Array(wav.length + list.length);
    out.set(wav.subarray(0, 36));
    out.set(list, 36);
    out.set(wav.subarray(36), 36 + list.length);
    const info = parseWav(out);
    expect(info.frames).toBe(100);
    expect(info.dataOffset).toBe(44 + list.length);
  });

  it("rejects a non-RIFF file", () => {
    expect(() => parseWav(new TextEncoder().encode("this is not a wav file at all"))).toThrow(WavError);
    expect(() => parseWav(new Uint8Array(3))).toThrow(WavError);
  });

  it("rejects a truncated data chunk", () => {
    const wav = encodeWavPcm16(tone(1000), 16000);
    expect(() => parseWav(wav.subarray(0, wav.length - 10))).toThrow(/truncated/);
  });

  it("rejects an encoding it cannot read", () => {
    const wav = encodeWavPcm16(tone(10), 16000);
    new DataView(wav.buffer).setUint16(34, 24, true); // 24-bit
    expect(() => parseWav(wav)).toThrow(/Unsupported/);
  });

  it("sniffs wav, mp3, flac, ogg, mp4 and webm", () => {
    const ascii = (s: string, pad = 0) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)).concat(new Array(pad).fill(0)));
    expect(sniffAudioMime(encodeWavPcm16(tone(4), 16000))).toBe("audio/wav");
    expect(sniffAudioMime(ascii("ID3", 9))).toBe("audio/mpeg");
    expect(sniffAudioMime(Uint8Array.from([0xff, 0xfb, 0x90, 0x00]))).toBe("audio/mpeg");
    expect(sniffAudioMime(ascii("fLaC", 8))).toBe("audio/flac");
    expect(sniffAudioMime(ascii("OggS", 8))).toBe("audio/ogg");
    expect(sniffAudioMime(Uint8Array.from([0, 0, 0, 0x20, ...ascii("ftypM4A ", 4)]))).toBe("audio/mp4");
    expect(sniffAudioMime(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))).toBe("audio/webm");
    expect(sniffAudioMime(ascii("hello world!"))).toBeNull();
    expect(sniffAudioMime(new Uint8Array(2))).toBeNull();
  });

  it("resampleLinear halves the length from 32k to 16k", () => {
    const out = resampleLinear(tone(3200, 440, 32000), 32000, 16000);
    expect(out.length).toBe(1600);
    expect(resampleLinear(out, 16000, 16000)).toBe(out);
  });

  it("downmix averages channels", () => {
    const m = downmix([Float32Array.from([1, 0]), Float32Array.from([0, 1])]);
    expect(Array.from(m)).toEqual([0.5, 0.5]);
  });
});
