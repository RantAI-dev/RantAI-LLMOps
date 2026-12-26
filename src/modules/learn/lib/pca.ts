import { makeRng } from "@/modules/learn/lib/rng";

/**
 * The two leading principal components of a set of vectors, by power iteration with deflation on the covariance matrix
 * (lesson W1 lays the neurons' write directions out with it). `frac` is each component's share of the total variance.
 */
export function pca2(rows: readonly ArrayLike<number>[], seed = 7, iterations = 160): { proj: [number, number][]; frac: [number, number] } {
  const N = rows.length;
  const D = rows[0].length;
  const mu = new Float64Array(D);
  for (const r of rows) for (let d = 0; d < D; d++) mu[d] += r[d] / N;
  const C = new Float64Array(D * D);
  for (const r of rows)
    for (let i = 0; i < D; i++) {
      const a = r[i] - mu[i];
      for (let j = 0; j < D; j++) C[i * D + j] += (a * (r[j] - mu[j])) / N;
    }
  let trace = 0;
  for (let i = 0; i < D; i++) trace += C[i * D + i];
  const rng = makeRng(seed);
  const vecs: Float64Array[] = [];
  const vals: number[] = [];
  for (let k = 0; k < 2; k++) {
    let v = Float64Array.from({ length: D }, () => rng.normal());
    let lam = 0;
    for (let it = 0; it < iterations; it++) {
      const w = new Float64Array(D);
      for (let i = 0; i < D; i++) {
        let s = 0;
        for (let j = 0; j < D; j++) s += C[i * D + j] * v[j];
        w[i] = s;
      }
      for (const p of vecs) {
        let dp = 0;
        for (let i = 0; i < D; i++) dp += w[i] * p[i];
        for (let i = 0; i < D; i++) w[i] -= dp * p[i];
      }
      let nn = 0;
      for (let i = 0; i < D; i++) nn += w[i] * w[i];
      nn = Math.sqrt(nn) || 1;
      lam = nn;
      v = w.map((x) => x / nn);
    }
    vecs.push(v);
    vals.push(lam);
  }
  const proj = rows.map((r) => vecs.map((v) => v.reduce((s, x, d) => s + (r[d] - mu[d]) * x, 0)) as [number, number]);
  return { proj, frac: [vals[0] / (trace || 1), vals[1] / (trace || 1)] };
}
