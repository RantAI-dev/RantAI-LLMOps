/** The activation functions of Foundations, with their slopes. */
export type ActName = "tanh" | "sigmoid" | "relu" | "linear";

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
/** Slope of the sigmoid at x, which equals s(1 - s) for s = sigmoid(x). */
export const sigmoidSlope = (x: number) => {
  const s = sigmoid(x);
  return s * (1 - s);
};

export const ACT: Record<ActName, { label: string; f: (x: number) => number; slope: (x: number) => number }> = {
  tanh: { label: "tanh", f: Math.tanh, slope: (x) => 1 - Math.tanh(x) ** 2 },
  sigmoid: { label: "sigmoid", f: sigmoid, slope: sigmoidSlope },
  relu: { label: "ReLU", f: (x) => (x > 0 ? x : 0), slope: (x) => (x > 0 ? 1 : 0) },
  linear: { label: "none", f: (x) => x, slope: () => 1 },
};
