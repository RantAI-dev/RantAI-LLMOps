/** Softmax of a list of scores, computed from the maximum down so large scores cannot overflow. */
export function softmax(z: number[]): number[] {
  const m = Math.max(...z);
  const e = z.map((v) => Math.exp(v - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
}

/** Cross-entropy loss in nats when `truth` is the index of the right token. */
export function crossEntropy(z: number[], truth: number): number {
  return -Math.log(softmax(z)[truth]);
}
