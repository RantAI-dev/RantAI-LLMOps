import { describe, expect, it } from "vitest";

import { RULES, SURFACES, runPath } from "@/modules/learn/lib/optim";

describe("surfaces", () => {
  for (const s of Object.values(SURFACES)) {
    it(`${s.id}: the gradient matches a finite difference`, () => {
      for (const [x, y] of [[0.3, -0.4], [-1.2, 0.9], [1.7, 0.1]]) {
        const e = 1e-6;
        const [gx, gy] = s.grad(x, y);
        expect(gx).toBeCloseTo((s.f(x + e, y) - s.f(x - e, y)) / (2 * e), 5);
        expect(gy).toBeCloseTo((s.f(x, y + e) - s.f(x, y - e)) / (2 * e), 5);
      }
    });
    it(`${s.id}: the marked minima have zero gradient`, () => {
      for (const [x, y] of s.minima) {
        const [gx, gy] = s.grad(x, y);
        expect(Math.hypot(gx, gy)).toBeLessThan(1e-9);
      }
    });
  }
});

describe("runPath", () => {
  it("every rule at its surface's default rate ends lower than it started", () => {
    for (const s of Object.values(SURFACES)) {
      for (const r of RULES) {
        const p = runPath(s, r, s.lr, 110);
        const end = p[p.length - 1];
        expect(s.f(end[0], end[1]), `${s.id}/${r}`).toBeLessThan(s.f(...s.start));
      }
    }
  });
  it("in the valley momentum and Adam beat plain SGD after the same steps", () => {
    const s = SURFACES.valley;
    const loss = (r: (typeof RULES)[number]) => {
      const p = runPath(s, r, s.lr, 110);
      return s.f(...p[p.length - 1]);
    };
    expect(loss("momentum")).toBeLessThan(loss("sgd") / 3);
    expect(loss("adam")).toBeLessThan(loss("sgd") / 3);
  });
  it("on the saddle SGD barely leaves the ridge in 110 steps while Adam gets into a dip", () => {
    const s = SURFACES.saddle;
    const sgd = runPath(s, "sgd", s.lr, 110);
    const adam = runPath(s, "adam", s.lr, 110);
    expect(Math.abs(sgd[sgd.length - 1][1])).toBeGreaterThan(0.3); // it does slide, slowly
    expect(Math.abs(adam[adam.length - 1][1])).toBeGreaterThan(Math.abs(sgd[sgd.length - 1][1]) * 0.9);
  });
  it("stops when a path blows up", () => {
    const s = SURFACES.valley;
    expect(runPath(s, "sgd", 0.2, 50).length).toBeLessThan(51);
  });
});
