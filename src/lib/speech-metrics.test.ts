import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  AsrCompareError,
  compareAsrRuns,
  compareTtsRuns,
  corpusScore,
  editCounts,
  mulberry32,
  normalizeTranscript,
  pairedBootstrapDelta,
  scoreUtterance,
  TtsCompareError,
  type AsrCaseLike,
  type TtsCaseLike,
  type UttScore,
} from "@/lib/speech-metrics";

// The Python trainer (trainers/whisper-asr-train/asr_train_utils.py) reads the SAME fixture, so the WER the job
// logs and the WER the Evals screen shows cannot drift apart.
const FIXTURE = join(process.cwd(), "trainers", "whisper-asr-train", "fixtures", "wer_cases.json");
const werCases = JSON.parse(readFileSync(FIXTURE, "utf-8")) as Array<{
  ref: string;
  hyp: string;
  wer: number;
  cer: number;
  sub: number;
  del: number;
  ins: number;
  refWords: number;
  refChars: number;
  wordEdits: number;
  charEdits: number;
}>;

describe("scoreUtterance", () => {
  it("identical transcripts score 0", () => {
    const s = scoreUtterance("saya makan nasi", "saya makan nasi");
    expect(s.wer).toBe(0);
    expect(s.cer).toBe(0);
    expect(s.wordEdits).toBe(0);
  });

  it("one deletion in three words is WER 1/3", () => {
    const s = scoreUtterance("saya makan nasi", "saya nasi");
    expect(s.wer).toBeCloseTo(1 / 3, 12);
    expect(s.del).toBe(1);
    expect(s.sub + s.ins).toBe(0);
  });

  it("substitution plus insertion counts two edits", () => {
    const s = scoreUtterance("saya makan nasi", "saya minum nasi goreng");
    expect(s.sub).toBe(1);
    expect(s.ins).toBe(1);
    expect(s.wordEdits).toBe(2);
    expect(s.wer).toBeCloseTo(2 / 3, 12);
  });

  it("empty hypothesis is all deletions", () => {
    const s = scoreUtterance("satu dua tiga", "");
    expect(s).toMatchObject({ del: 3, sub: 0, ins: 0, wer: 1, cer: 1 });
  });

  it("CER counts characters including spaces", () => {
    // "saya makan nasi" is 15 characters; dropping "makan " removes 6 of them.
    const s = scoreUtterance("saya makan nasi", "saya nasi");
    expect(s.refChars).toBe(15);
    expect(s.charEdits).toBe(6);
    expect(s.cer).toBeCloseTo(6 / 15, 12);
  });

  it("an empty reference has no rate", () => {
    expect(scoreUtterance("", "").wer).toBe(0);
    expect(scoreUtterance("", "kata").ins).toBe(1);
  });
});

describe("normalizeTranscript", () => {
  it("normalizer lowercases, drops punctuation and collapses spaces", () => {
    expect(normalizeTranscript("Halo, Dunia!  ")).toBe("halo dunia");
  });

  it("hyphenated reduplication matches the spaced form", () => {
    expect(scoreUtterance("anak-anak bermain", "anak anak bermain").wer).toBe(0);
  });

  it("folds full-width letters (NFKC) and keeps accents", () => {
    expect(normalizeTranscript("ＡＢＣ　ｄｅｆ")).toBe("abc def");
    expect(normalizeTranscript("Café")).toBe("café");
  });

  it("keeps digits as written", () => {
    expect(normalizeTranscript("Tahun 2026.")).toBe("tahun 2026");
  });
});

describe("editCounts", () => {
  it("counts hits and the three kinds of edit", () => {
    expect(editCounts(["a", "b", "c"], ["a", "x", "c", "d"])).toEqual({ hits: 2, sub: 1, del: 0, ins: 1 });
    expect(editCounts([], ["a"])).toEqual({ hits: 0, sub: 0, del: 0, ins: 1 });
    expect(editCounts(["a"], [])).toEqual({ hits: 0, sub: 0, del: 1, ins: 0 });
  });
});

describe("corpusScore", () => {
  it("corpus WER weights by reference length", () => {
    // One word wrong out of 1, none wrong out of 9: corpus WER is 1/10, not the mean of 1 and 0.
    const cases = [scoreUtterance("kata", "lain"), scoreUtterance("a b c d e f g h i", "a b c d e f g h i")];
    expect(corpusScore(cases).wer).toBeCloseTo(0.1, 12);
    expect((cases[0]!.wer + cases[1]!.wer) / 2).toBe(0.5);
  });

  it("matches every case in wer_cases.json", () => {
    expect(werCases.length).toBeGreaterThan(10);
    for (const c of werCases) {
      const s = scoreUtterance(c.ref, c.hyp);
      expect(s.wer, c.ref).toBeCloseTo(c.wer, 9);
      expect(s.cer, c.ref).toBeCloseTo(c.cer, 9);
      expect([s.sub, s.del, s.ins], c.ref).toEqual([c.sub, c.del, c.ins]);
      expect([s.refWords, s.refChars, s.wordEdits, s.charEdits], c.ref).toEqual([c.refWords, c.refChars, c.wordEdits, c.charEdits]);
    }
  });
});

const utts = (pairs: Array<[string, string]>): UttScore[] => pairs.map(([r, h]) => scoreUtterance(r, h));

describe("pairedBootstrapDelta", () => {
  const ref = Array.from({ length: 40 }, (_, i) => `kata${i} dua tiga empat lima`);
  const base = utts(ref.map((r, i) => [r, i % 2 ? r.replace("dua", "x") : r.replace("tiga", "y").replace("lima", "z")]));
  const tuned = utts(ref.map((r, i) => [r, i % 5 === 0 ? r.replace("dua", "x") : r]));

  it("paired bootstrap is deterministic for a seed", () => {
    const a = pairedBootstrapDelta(base, tuned);
    const b = pairedBootstrapDelta(base, tuned);
    expect(a).toEqual(b);
    const c = pairedBootstrapDelta(base, tuned, { seed: 1 });
    expect(c.low).not.toBe(a.low);
  });

  it("paired bootstrap of identical runs is [0, 0]", () => {
    const r = pairedBootstrapDelta(base, base);
    expect(r.delta).toBe(0);
    expect(r.low).toBe(0);
    expect(r.high).toBe(0);
    expect(r.same).toBe(base.length);
  });

  it("an improvement has an interval below zero and counts the clips", () => {
    const r = pairedBootstrapDelta(base, tuned);
    expect(r.delta).toBeLessThan(0);
    expect(r.high).toBeLessThan(0);
    expect(r.better + r.worse + r.same).toBe(40);
    expect(r.better).toBeGreaterThan(r.worse);
  });

  it("refuses runs of different length", () => {
    expect(() => pairedBootstrapDelta(base, tuned.slice(1))).toThrow();
  });

  it("mulberry32 is reproducible and in [0, 1)", () => {
    const a = mulberry32(3407);
    const b = mulberry32(3407);
    for (let i = 0; i < 20; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

const asCase = (id: number, gold: string, pred: string, extra: Partial<AsrCaseLike> = {}): AsrCaseLike => ({
  id,
  audio: `audio/${id}.wav`,
  gold,
  pred,
  ...scoreUtterance(gold, pred),
  ...extra,
});

describe("compareAsrRuns", () => {
  const golds = Array.from({ length: 30 }, (_, i) => `kata${i} dua tiga empat lima enam`);
  const base = { setId: "s1", model: "base", cases: golds.map((g, i) => asCase(i, g, i % 2 ? g.replace("dua", "x") : g)) };
  const better = { setId: "s1", model: "tuned", cases: golds.map((g, i) => asCase(i, g, g)) };

  it("compareAsrRuns refuses runs on different sets", () => {
    expect(() => compareAsrRuns(base, { ...better, setId: "s2" })).toThrow(AsrCompareError);
  });

  it("verdict is better only when the whole interval is below 0", () => {
    const r = compareAsrRuns(base, better);
    expect(r.verdict).toBe("better");
    expect(r.ci.high).toBeLessThan(0);
    expect(r.deltaWer).toBeLessThan(0);
    expect(r.topImproved.length).toBe(5);
    expect(r.topWorsened.length).toBe(0);
    // Same model against itself: nothing to claim.
    expect(compareAsrRuns(base, base).verdict).toBe("no clear difference");
    // The other way round it is worse.
    expect(compareAsrRuns(better, base).verdict).toBe("worse");
  });

  it("a clip that failed in either run is left out of both", () => {
    const broken = { ...better, cases: better.cases.map((c, i) => (i === 0 ? { ...c, error: "boom" } : c)) };
    expect(compareAsrRuns(base, broken).rows).toBe(29);
  });
});

describe("pairedBootstrapDelta with metric cer", () => {
  // The same words, but the tuned run gets the characters right: word edits are equal, character edits are not.
  const golds = Array.from({ length: 30 }, (_, i) => `kata${i} selamat pagi semuanya`);
  const near = utts(golds.map((g) => [g, g.replace("selamat", "selamt")]));
  const far = utts(golds.map((g) => [g, g.replace("selamat", "slmt")]));

  it("bootstrap with metric cer uses character edits", () => {
    const wer = pairedBootstrapDelta(far, near);
    const cer = pairedBootstrapDelta(far, near, { metric: "cer" });
    // one wrong word in both runs: no word-level difference, a clear character-level one
    expect(wer.delta).toBe(0);
    expect(wer.same).toBe(30);
    expect(cer.delta).toBeLessThan(0);
    expect(cer.high).toBeLessThan(0);
    expect(cer.better).toBe(30);
    const expected = corpusScore(near).cer - corpusScore(far).cer;
    expect(cer.delta).toBeCloseTo(expected, 10);
  });

  it("default metric is still wer", () => {
    expect(pairedBootstrapDelta(base0(), tuned0())).toEqual(pairedBootstrapDelta(base0(), tuned0(), { metric: "wer" }));
    const r = pairedBootstrapDelta(base0(), tuned0());
    expect(r.delta).toBeCloseTo(corpusScore(tuned0()).wer - corpusScore(base0()).wer, 10);
  });
});

function base0(): UttScore[] {
  return utts(Array.from({ length: 20 }, (_, i) => [`kata${i} dua tiga empat`, i % 2 ? `kata${i} x tiga empat` : `kata${i} dua tiga empat`]));
}
function tuned0(): UttScore[] {
  return utts(Array.from({ length: 20 }, (_, i) => [`kata${i} dua tiga empat`, `kata${i} dua tiga empat`]));
}

const asTts = (id: number, text: string, hyp: string, extra: Partial<TtsCaseLike> = {}): TtsCaseLike => ({ id, text, hyp, ...scoreUtterance(text, hyp), ...extra });

describe("compareTtsRuns", () => {
  const texts = Array.from({ length: 30 }, (_, i) => `kalimat${i} selamat pagi semuanya`);
  const base = { setId: "s1", judgeModel: "whisper-small-id", model: "base", cases: texts.map((g, i) => asTts(i, g, i % 2 ? g.replace("selamat", "selamt") : g)) };
  const tuned = { setId: "s1", judgeModel: "whisper-small-id", model: "tuned", cases: texts.map((g, i) => asTts(i, g, g)) };

  it("compareTtsRuns refuses different judges", () => {
    expect(() => compareTtsRuns(base, { ...tuned, judgeModel: "whisper-small" })).toThrow(TtsCompareError);
    expect(() => compareTtsRuns(base, { ...tuned, judgeModel: "whisper-small" })).toThrow(/different speech recognition/);
  });

  it("compareTtsRuns refuses different sets", () => {
    expect(() => compareTtsRuns(base, { ...tuned, setId: "s2" })).toThrow(/different text sets/);
  });

  it("verdict is better only when the whole CER interval is below 0, and errors drop out of both", () => {
    const r = compareTtsRuns(base, tuned);
    expect(r.verdict).toBe("better");
    expect(r.deltaCer).toBeLessThan(0);
    expect(r.ci.high).toBeLessThan(0);
    expect(r.topImproved).toHaveLength(5);
    expect(r.topWorsened).toHaveLength(0);
    expect(compareTtsRuns(base, base).verdict).toBe("no clear difference");
    expect(compareTtsRuns(tuned, base).verdict).toBe("worse");
    const broken = { ...tuned, cases: tuned.cases.map((c, i) => (i === 0 ? { ...c, error: "boom" } : c)) };
    expect(compareTtsRuns(base, broken).rows).toBe(29);
  });
});
