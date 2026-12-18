import { makeRng } from "@/modules/learn/lib/rng";

export type LowRank = {
  rank: number;
  /** The rank-r matrix, same layout as the input (row-major, rows x cols). */
  approx: Float64Array;
  /** What the rank-r matrix keeps of the input: the share of its squared (Frobenius) size. 1 is everything. */
  kept: number;
  /** Numbers stored by the two thin factors, r (rows + cols), against rows x cols for the matrix. */
  params: number;
  full: number;
};

/**
 * The best rank-r approximation of a matrix, found by orthogonal (subspace) iteration: start from r random directions,
 * multiply by M and by its transpose again and again, and re-orthogonalise. After a few dozen rounds the directions span
 * the r strongest singular directions, and projecting the matrix onto them is the truncated SVD (lesson D3). Own code, seeded.
 */
export function lowRank(M: ArrayLike<number>, rows: number, cols: number, rank: number, iterations = 30, seed = 3): LowRank {
  const r = Math.max(1, Math.min(Math.round(rank), rows, cols));
  const rng = makeRng(seed);
  // Q is cols x r with orthonormal columns, stored as r arrays of length cols.
  let Q: Float64Array[] = Array.from({ length: r }, () => Float64Array.from({ length: cols }, () => rng.normal()));
  const orthonormalise = (V: Float64Array[]) => {
    for (let k = 0; k < V.length; k++) {
      // a direction the matrix sends to (almost) zero has nothing left after the projection: draw a fresh one instead
      for (let attempt = 0; attempt < 3; attempt++) {
        for (let m = 0; m < k; m++) {
          let d = 0;
          for (let j = 0; j < cols; j++) d += V[k][j] * V[m][j];
          for (let j = 0; j < cols; j++) V[k][j] -= d * V[m][j];
        }
        let nn = 0;
        for (let j = 0; j < cols; j++) nn += V[k][j] * V[k][j];
        nn = Math.sqrt(nn);
        if (nn > 1e-9) {
          for (let j = 0; j < cols; j++) V[k][j] /= nn;
          break;
        }
        for (let j = 0; j < cols; j++) V[k][j] = rng.normal();
      }
    }
    return V;
  };
  Q = orthonormalise(Q);
  const mq = new Float64Array(rows);
  for (let it = 0; it < iterations; it++) {
    const next = Q.map((q) => {
      for (let i = 0; i < rows; i++) {
        let s = 0;
        for (let j = 0; j < cols; j++) s += M[i * cols + j] * q[j];
        mq[i] = s;
      }
      const out = new Float64Array(cols);
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) out[j] += M[i * cols + j] * mq[i];
      return out;
    });
    Q = orthonormalise(next);
  }
  // approx = M Q Q^T
  const approx = new Float64Array(rows * cols);
  for (const q of Q) {
    for (let i = 0; i < rows; i++) {
      let s = 0;
      for (let j = 0; j < cols; j++) s += M[i * cols + j] * q[j];
      for (let j = 0; j < cols; j++) approx[i * cols + j] += s * q[j];
    }
  }
  let total = 0;
  let got = 0;
  for (let i = 0; i < rows * cols; i++) {
    total += M[i] * M[i];
    got += approx[i] * approx[i];
  }
  return { rank: r, approx, kept: total > 0 ? got / total : 1, params: r * (rows + cols), full: rows * cols };
}
