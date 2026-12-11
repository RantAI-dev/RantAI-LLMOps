import { describe, expect, it } from "vitest";
import { isVitsTtsBase, TTS_VITS_DEFAULT_MODEL, TTS_VITS_LICENCE_NOTE, vitsLanguageOf, vitsParamProblems } from "./tts-base";

describe("isVitsTtsBase", () => {
  it("accepts MMS-TTS repos and the VitsModel architecture", () => {
    expect(isVitsTtsBase(TTS_VITS_DEFAULT_MODEL)).toBe(true);
    expect(isVitsTtsBase("facebook/mms-tts-eng")).toBe(true);
    expect(isVitsTtsBase("someone/their-voice", "VitsModel")).toBe(true);
  });
  it("refuses everything else", () => {
    expect(isVitsTtsBase("unsloth/orpheus-3b-0.1-ft", "OrpheusForConditionalGeneration")).toBe(false);
    expect(isVitsTtsBase("facebook/mms-1b-all")).toBe(false);
    expect(isVitsTtsBase("")).toBe(false);
    expect(isVitsTtsBase(undefined)).toBe(false);
  });
});

describe("vitsLanguageOf", () => {
  it("reads the MMS code from the name", () => {
    expect(vitsLanguageOf("facebook/mms-tts-ind")).toBe("ind");
    expect(vitsLanguageOf("facebook/mms-tts-jav")).toBe("jav");
    expect(vitsLanguageOf("someone/their-voice")).toBe("ind");
  });
});

describe("vitsParamProblems", () => {
  it("passes sane values and unset ones", () => {
    expect(vitsParamProblems({})).toEqual([]);
    expect(vitsParamProblems({ epochs: 200, batchSize: 16, learningRate: 2e-5, maxSteps: -1, maxTrainRows: 0 })).toEqual([]);
  });
  it("flags out-of-range values", () => {
    expect(vitsParamProblems({ epochs: 0 })).toHaveLength(1);
    expect(vitsParamProblems({ batchSize: 100 })).toHaveLength(1);
    expect(vitsParamProblems({ learningRate: 0.5 })).toHaveLength(1);
    expect(vitsParamProblems({ maxSteps: 0 })).toHaveLength(1);
    expect(vitsParamProblems({ epochs: 1.5, batchSize: 0 })).toHaveLength(2);
  });
  it("states the licence", () => {
    expect(TTS_VITS_LICENCE_NOTE).toContain("CC-BY-NC");
  });
});
