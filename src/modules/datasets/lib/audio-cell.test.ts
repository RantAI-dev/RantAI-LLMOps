import { describe, expect, it } from "vitest";

import { audioDataUrlOf } from "@/modules/datasets/lib/audio-cell";

describe("audioDataUrlOf", () => {
  it("reads a data:audio string as it is", () => {
    expect(audioDataUrlOf("data:audio/wav;base64,UklGRg==")).toBe("data:audio/wav;base64,UklGRg==");
  });

  it("reads the audio_data_url of a Hugging Face Audio cell", () => {
    const cell = JSON.stringify({ audio_data_url: "data:audio/wav;base64,UklGRg==", sampling_rate: 16000, path: "a.wav" });
    expect(audioDataUrlOf(cell)).toBe("data:audio/wav;base64,UklGRg==");
  });

  it("ignores text, other data URLs and broken JSON", () => {
    expect(audioDataUrlOf("hello")).toBeNull();
    expect(audioDataUrlOf("data:image/png;base64,AAAA")).toBeNull();
    expect(audioDataUrlOf('{"audio_data_url": "https://evil.example/x.wav"}')).toBeNull();
    expect(audioDataUrlOf('{"audio_data_url": ')).toBeNull();
    expect(audioDataUrlOf(undefined)).toBeNull();
  });
});
