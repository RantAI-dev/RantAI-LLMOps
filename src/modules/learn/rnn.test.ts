import { describe, expect, it } from "vitest";

import { largestSingular, lstmBackStep, lstmForward, lstmGradient, makeLstm, rnnGradient, spectralRadius } from "@/modules/learn/lib/rnn";
import { makeRng } from "@/modules/learn/lib/rng";

describe("spectral radius and largest singular value", () => {
  it("agree on a diagonal matrix, and the singular value is never below the radius", () => {
    const D = [
      [3, 0],
      [0, -1],
    ];
    expect(spectralRadius(D)).toBeCloseTo(3, 6);
    expect(largestSingular(D)).toBeCloseTo(3, 6);
    const r = makeRng(3);
    const M = Array.from({ length: 12 }, () => Array.from({ length: 12 }, () => r.normal() / Math.sqrt(12)));
    expect(largestSingular(M)).toBeGreaterThan(spectralRadius(M) - 1e-6);
  });
});

describe("LSTM backward step", () => {
  it("matches finite differences of L = g . h_T with respect to h_0 and c_0", () => {
    const cfg = { n: 4, inputs: 3, burnIn: 0 };
    const m = makeLstm(0.5, cfg, 9);
    const xs = Array.from({ length: 5 }, () => Array.from({ length: 3 }, () => m.r.normal()));
    const g = [0.3, -0.7, 0.2, 0.9];
    const loss = (h0: number[], c0: number[]) => {
      const st = lstmForward(m, xs, h0, c0);
      return st[st.length - 1].h.reduce((s, v, k) => s + v * g[k], 0);
    };
    const h0 = [0.1, -0.2, 0.3, 0.05];
    const c0 = [0.2, 0.1, -0.1, 0.4];
    const st = lstmForward(m, xs, h0, c0);
    let gh = g;
    let gc = [0, 0, 0, 0];
    for (let t = st.length - 1; t >= 0; t--) ({ gh, gc } = lstmBackStep(m, st[t], gh, gc));
    const eps = 1e-6;
    for (let k = 0; k < 4; k++) {
      const hp = [...h0];
      hp[k] += eps;
      const hm = [...h0];
      hm[k] -= eps;
      expect(gh[k]).toBeCloseTo((loss(hp, c0) - loss(hm, c0)) / (2 * eps), 6);
      const cp = [...c0];
      cp[k] += eps;
      const cm = [...c0];
      cm[k] -= eps;
      expect(gc[k]).toBeCloseTo((loss(h0, cp) - loss(h0, cm)) / (2 * eps), 6);
    }
  });
});

describe("the figure's defaults, as quoted in lesson b5", () => {
  it("RNN at 0.9: about 1e-7 at 50 steps and 1e-10 at 80; LSTM: about 0.1 at bias 3 and 1e-15 at bias 0", () => {
    const r = rnnGradient(0.9, 80, false).norms;
    expect(Math.log10(r[50])).toBeCloseTo(-7, 0);
    expect(Math.log10(r[80])).toBeCloseTo(-10, 0);
    expect(lstmGradient(3, 80).norms[80]).toBeGreaterThan(0.1);
    expect(lstmGradient(3, 80).norms[80]).toBeLessThan(0.3);
    expect(Math.log10(lstmGradient(0, 80).norms[80])).toBeLessThan(-13);
  });
});

describe("the claims of lesson b5, as measured here", () => {
  it("a tanh RNN at spectral radius 0.9 loses many orders of magnitude within 50 steps", () => {
    const c = rnnGradient(0.9, 80, false);
    expect(c.norms[0]).toBe(1);
    expect(c.rhoMeasured).toBeCloseTo(0.9, 2);
    expect(c.norms[50]).toBeLessThan(1e-4);
    expect(c.sigma).toBeGreaterThan(c.rhoMeasured);
  });
  it("a linear RNN above radius one explodes, following rho^k over a long run", () => {
    const c = rnnGradient(1.2, 60, true);
    expect(c.norms[60]).toBeGreaterThan(100);
    expect(Math.log(c.norms[60] / c.norms[40]) / 20).toBeCloseTo(Math.log(1.2), 1);
  });
  it("an LSTM with a forget-gate bias of 3 keeps far more gradient 80 steps back than the RNN", () => {
    const rnn = rnnGradient(0.9, 80, false).norms[80];
    const lstm3 = lstmGradient(3, 80);
    const lstm0 = lstmGradient(0, 80);
    expect(lstm3.meanForget).toBeGreaterThan(0.9);
    expect(lstm3.norms[80]).toBeGreaterThan(1e6 * rnn);
    expect(lstm3.norms[80]).toBeGreaterThan(100 * lstm0.norms[80]);
  });
});
