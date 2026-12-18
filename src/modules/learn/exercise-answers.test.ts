import { describe, expect, it } from "vitest";

import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { sigmoid, sigmoidSlope } from "@/modules/learn/lib/activations";
import { judge } from "@/modules/learn/lib/judge";
import { Net } from "@/modules/learn/lib/nn";
import { lrAt } from "@/modules/learn/lib/schedule";
import { crossEntropy, softmax } from "@/modules/learn/lib/softmax";

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const matmul = (A: number[][], B: number[][]) => A.map((row) => B[0].map((_, j) => dot(row, B.map((r) => r[j]))));

/**
 * Every exercise answer, recomputed from the numbers in its prompt. A wrong stored answer fails here, not in front of
 * a learner. Add a line per exercise when a lesson is added.
 */
const FORMULAS: Record<string, () => number> = {
  // a1 e1: w . x
  "a1/e1": () => dot([0.4, -0.2, 0.7, 0.1], [1.5, 2, -1, 3]),
  // a1 e2: one multiplication per matrix entry
  "a1/e2": () => 2560 * 2560,
  // a1 e3: bottom-right entry of B A
  "a1/e3": () =>
    matmul(
      [
        [2, 0],
        [1, 1],
      ],
      [
        [1, 2],
        [0, 1],
      ],
    )[1][1],
  // a2 e1: sigmoid(w . x + b)
  "a2/e1": () => sigmoid(dot([2, -1], [1, 3]) + 0.5),
  // a2 e2: 2 x1 + 0.5 = 0
  "a2/e2": () => -0.5 / 2,
  // a2 e3: s (1 - s) at s = 0.99
  "a2/e3": () => 0.99 * (1 - 0.99),
  // a3 e1, e2: parameters of 2-4-4-1 and 5-4-4-1, counted by the network class itself
  "a3/e1": () => new Net([2, 4, 4, 1]).paramCount(),
  "a3/e2": () => new Net([5, 4, 4, 1]).paramCount(),
  // a4 e1: w - eta * 2 (w - 3) at w = 1
  "a4/e1": () => 1 - 0.1 * 2 * (1 - 3),
  // a4 e2: dL/dh * x with h = w x, L = (h - t)^2
  "a4/e2": () => 2 * (0.5 * 2 - 3) * 2,
  // a4 e3: one forward plus two backward passes
  "a4/e3": () => 3 * 8e9,
  // a5 e1: -ln p of token 2 for scores (2, 1, 0)
  "a5/e1": () => crossEntropy([2, 1, 0], 1),
  // a5 e2: p - 1 at the true token
  "a5/e2": () => softmax([2, 1, 0])[1] - 1,
  // a5 e3: ln of the vocabulary size
  "a5/e3": () => Math.log(151936),
  // a6 e1: Adam's first step is lr * mhat / (sqrt(vhat) + eps) with mhat = g, vhat = g^2
  "a6/e1": () => (0.001 * 0.05) / (Math.sqrt(0.05 * 0.05) + 1e-8),
  // a6 e2: 16 bytes per parameter, 7e9 parameters, in GB
  "a6/e2": () => (16 * 7e9) / 1e9,
  // a6 e3: the schedule of the figure at step 1300
  "a6/e3": () => lrAt(1300, { peak: 0.006, warmup: 40, steps: 2600 }),
  // a7 e1: epoch (1-based) of the smallest held-out loss
  "a7/e1": () => {
    const held = [2.31, 1.94, 1.72, 1.55, 1.49, 1.52, 1.64];
    return held.indexOf(Math.min(...held)) + 1;
  },
  // a7 e2: degree 9 polynomial has 10 coefficients
  "a7/e2": () => 9 + 1,
  // a7 e3: lambda * sum w^2
  "a7/e3": () => 0.01 * (3 ** 2 + (-4) ** 2),
  // a8 e1: sqrt(2 / n)
  "a8/e1": () => Math.sqrt(2 / 1024),
  // a8 e2: (sigma sqrt n)^20
  "a8/e2": () => (0.01 * Math.sqrt(64)) ** 20,
  // a8 e3: (1 - eta lambda)^steps
  "a8/e3": () => (1 - 3e-4 * 0.1) ** 10000,
  // a8 e4: ln of the vocabulary size
  "a8/e4": () => Math.log(151936),
};

describe("exercise answers", () => {
  it("has a formula for every exercise, and no formula for a missing one", async () => {
    const ids: string[] = [];
    for (const [id, load] of Object.entries(LESSON_LOADERS)) for (const e of (await load()).default.exercises) ids.push(`${id}/${e.id}`);
    expect(Object.keys(FORMULAS).sort()).toEqual(ids.sort());
  });
  it("matches the stored answer of each exercise", async () => {
    for (const [id, load] of Object.entries(LESSON_LOADERS)) {
      for (const e of (await load()).default.exercises) {
        const f = FORMULAS[`${id}/${e.id}`]();
        if (e.answer.type !== "number") continue;
        expect(f, `${id}/${e.id}`).toBeCloseTo(e.answer.value, 4);
        expect(judge(e.answer, String(f)), `${id}/${e.id} accepts the exact value`).toBe("correct");
      }
    }
  });
  it("rejects a neighbour of every exact answer (tol 0)", async () => {
    for (const [id, load] of Object.entries(LESSON_LOADERS)) {
      for (const e of (await load()).default.exercises) {
        if (e.answer.type !== "number" || e.answer.tol !== 0) continue;
        const step = 2 * (e.answer.abs ?? 0);
        expect(judge(e.answer, String(e.answer.value + step)), `${id}/${e.id} +`).toBe("wrong");
        expect(judge(e.answer, String(e.answer.value - step)), `${id}/${e.id} -`).toBe("wrong");
      }
    }
  });
  it("a8/e2 accepts 1.15e-22 and 1.2e-22 but not 1.1e-22", async () => {
    const e = (await LESSON_LOADERS.a8()).default.exercises.find((x) => x.id === "e2")!;
    expect(judge(e.answer, "1.15e-22")).toBe("correct");
    expect(judge(e.answer, "1.2e-22")).toBe("correct");
    expect(judge(e.answer, "1.1e-22")).toBe("wrong");
  });
  it("agrees that the sigmoid slope is s(1-s)", () => {
    expect(sigmoidSlope(Math.log(99))).toBeCloseTo(0.0099, 6); // sigmoid(ln 99) = 0.99
  });
});
