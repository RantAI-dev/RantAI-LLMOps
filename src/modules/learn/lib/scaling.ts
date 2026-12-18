/**
 * The Chinchilla fit used by lesson D2 (Hoffmann et al., 2022, the third of their three approaches):
 *   L(N, D) = E + A / N^alpha + B / D^beta, with compute C = 6 N D.
 * A formula, not something measured here. `S6` of the course fits such a law from scratch.
 */
export const CHINCHILLA = { E: 1.69, A: 406.4, B: 410.7, alpha: 0.34, beta: 0.28 } as const;

export function lossOf(N: number, D: number): number {
  return CHINCHILLA.E + CHINCHILLA.A * Math.pow(N, -CHINCHILLA.alpha) + CHINCHILLA.B * Math.pow(D, -CHINCHILLA.beta);
}

/**
 * Along the line C = 6 N D, the point of lowest loss. With D = C / 6N the loss is E + A N^-alpha + B (C/6)^-beta N^beta, and
 * setting its derivative to zero gives N = (alpha A / beta B)^(1 / (alpha + beta)) * (C / 6)^(beta / (alpha + beta)).
 */
export function bestForBudget(C: number): { N: number; D: number; loss: number; logN: number } {
  const { A, B, alpha, beta } = CHINCHILLA;
  const N = Math.pow((alpha * A) / (beta * B), 1 / (alpha + beta)) * Math.pow(C / 6, beta / (alpha + beta));
  const D = C / (6 * N);
  return { N, D, loss: lossOf(N, D), logN: Math.log10(N) };
}

/** The loss along the iso-compute line C = 6 N D, as [log10 N, loss] pairs. */
export function isoComputeCurve(C: number, step = 0.04): [number, number][] {
  const out: [number, number][] = [];
  for (let lg = 6; lg <= 12 + 1e-9; lg += step) {
    const N = Math.pow(10, lg);
    const D = C / (6 * N);
    if (D < 1e6) continue;
    out.push([lg, lossOf(N, D)]);
  }
  return out;
}
