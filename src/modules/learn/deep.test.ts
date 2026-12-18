import { describe, expect, it } from "vitest";

import { deepRun, initScale } from "@/modules/learn/lib/deep";

const base = { depth: 20, act: "tanh", init: "small", gain: 1, norm: "none" } as const;
const last = (a: number[]) => a[a.length - 1];

describe("deepRun", () => {
  it("is deterministic", () => {
    expect(deepRun(base)).toEqual(deepRun(base));
  });
  it("scales: small is 0.01, Xavier 1/sqrt(n), He sqrt(2/n)", () => {
    expect(initScale("small", 64)).toBe(0.01);
    expect(initScale("xavier", 64)).toBeCloseTo(0.125, 12);
    expect(initScale("he", 64)).toBeCloseTo(0.1767767, 6);
  });
  it("N(0, 0.01^2) with tanh: the signal shrinks by about 0.08 per layer, and the gradient does too", () => {
    const r = deepRun(base);
    const perLayer = Math.pow(last(r.act) / r.act[0], 1 / 20);
    expect(perLayer).toBeGreaterThan(0.06);
    expect(perLayer).toBeLessThan(0.1);
    expect(last(r.act)).toBeLessThan(1e-18);
    expect(r.grad[0] / r.grad[20]).toBeLessThan(1e-18);
  });
  it("Xavier holds tanh near unit scale; with ReLU it falls short, and He restores it", () => {
    const xt = deepRun({ ...base, init: "xavier" });
    expect(last(xt.act)).toBeGreaterThan(0.1);
    expect(last(xt.act)).toBeLessThan(1);
    const xr = deepRun({ ...base, init: "xavier", act: "relu" });
    const hr = deepRun({ ...base, init: "he", act: "relu" });
    expect(last(xr.act)).toBeLessThan(0.01);
    expect(last(hr.act)).toBeGreaterThan(0.2);
    expect(last(hr.act)).toBeLessThan(5);
  });
  it("a gain of 3 with tanh saturates most units", () => {
    const r = deepRun({ ...base, init: "xavier", gain: 3 });
    expect(last(r.sat)).toBeGreaterThan(0.3);
    expect(last(deepRun({ ...base, init: "xavier" }).sat)).toBeLessThan(0.05);
  });
  it("a norm layer brings even the worst init back to unit scale, forward and backward", () => {
    for (const norm of ["layer", "rms"] as const) {
      const r = deepRun({ ...base, norm });
      expect(last(r.act)).toBeGreaterThan(0.3);
      expect(r.grad[0]).toBeGreaterThan(1e-3);
    }
  });
  for (const norm of ["none", "layer", "rms"] as const) {
    for (const act of ["tanh", "relu"] as const) {
      it(`backward pass matches a finite difference (${act}, ${norm})`, () => {
        const cfg = { depth: 4, act, init: "xavier", gain: 1.5, norm, width: 6, batch: 2 } as const;
        const size = 12;
        const x0 = Float64Array.from({ length: size }, (_, i) => Math.sin(i + 1) + 0.3);
        const g0 = Float64Array.from({ length: size }, (_, i) => Math.cos(2 * i + 1));
        const loss = (x: Float64Array) => {
          const o = deepRun({ ...cfg, x0: x, g0 }).out;
          return o.reduce((s, v, i) => s + v * g0[i], 0);
        };
        const { gradIn } = deepRun({ ...cfg, x0, g0 });
        for (const i of [0, 5, 11]) {
          const e = 1e-6;
          const up = Float64Array.from(x0);
          const dn = Float64Array.from(x0);
          up[i] += e;
          dn[i] -= e;
          expect(gradIn[i], `${act}/${norm}[${i}]`).toBeCloseTo((loss(up) - loss(dn)) / (2 * e), 5);
        }
      });
    }
  }
});
