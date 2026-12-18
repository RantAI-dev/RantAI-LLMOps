import { describe, expect, it } from "vitest";

import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { sigmoid, sigmoidSlope } from "@/modules/learn/lib/activations";
import { judge } from "@/modules/learn/lib/judge";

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
  it("agrees that the sigmoid slope is s(1-s)", () => {
    expect(sigmoidSlope(Math.log(99))).toBeCloseTo(0.0099, 6); // sigmoid(ln 99) = 0.99
  });
});
