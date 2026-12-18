import { describe, expect, it } from "vitest";

import { LESSON_LOADERS } from "@/modules/learn/content/load";
import { shuffleOrder } from "@/modules/learn/lib/shuffle";

describe("shuffleOrder", () => {
  it("is a permutation and is the same every time for a seed", () => {
    for (const n of [1, 2, 3, 4, 5]) {
      const o = shuffleOrder(`seed-${n}`, n);
      expect([...o].sort()).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(shuffleOrder(`seed-${n}`, n)).toEqual(o);
    }
  });
  it("differs between seeds", () => {
    const seen = new Set(Array.from({ length: 30 }, (_, i) => shuffleOrder(`q${i}`, 4).join()));
    expect(seen.size).toBeGreaterThan(5);
  });
  it("does not leave the right answer in the same slot across the course", async () => {
    const slots: number[] = [];
    for (const load of Object.values(LESSON_LOADERS)) {
      const lesson = (await load()).default;
      for (const q of lesson.checks) {
        const order = shuffleOrder(`${lesson.id}:${q.id}`, q.options.length);
        slots.push(order.indexOf(q.options.findIndex((o) => o.correct)));
      }
    }
    expect(slots.length).toBeGreaterThan(1);
    expect(new Set(slots).size).toBeGreaterThan(1);
  });
});
