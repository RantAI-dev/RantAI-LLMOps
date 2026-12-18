import type { Rng } from "@/modules/learn/lib/rng";

/** A labelled point of the plane square [-1, 1]^2; the label is +1 (blue) or -1 (red). */
export type Point = { x: number; y: number; label: 1 | -1 };

export type DatasetName = "circle" | "xor" | "gauss" | "spiral";
export const DATASET_NAMES: { id: DatasetName; label: string }[] = [
  { id: "circle", label: "Circle" },
  { id: "xor", label: "XOR" },
  { id: "gauss", label: "Two blobs" },
  { id: "spiral", label: "Spiral" },
];

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

type Gen = (n: number, noise: number, rng: Rng) => Point[];

const circle: Gen = (n, noise, rng) =>
  Array.from({ length: n }, (_, i) => {
    const inner = i % 2 === 0;
    const r = inner ? 0.4 * Math.sqrt(rng.next()) : 0.65 + 0.3 * rng.next();
    const t = 2 * Math.PI * rng.next();
    return { x: clamp(r * Math.cos(t) + noise * 0.3 * rng.normal()), y: clamp(r * Math.sin(t) + noise * 0.3 * rng.normal()), label: inner ? 1 : -1 } as Point;
  });

const xor: Gen = (n, noise, rng) =>
  Array.from({ length: n }, () => {
    // Keep clear of the axes so the four quadrants are separate before noise blurs them.
    const side = () => (rng.next() < 0.5 ? -1 : 1) * (0.12 + 0.83 * rng.next());
    const x = side();
    const y = side();
    return { x: clamp(x + noise * 0.3 * rng.normal()), y: clamp(y + noise * 0.3 * rng.normal()), label: x * y > 0 ? 1 : -1 } as Point;
  });

const gauss: Gen = (n, noise, rng) =>
  Array.from({ length: n }, (_, i) => {
    const pos = i % 2 === 0;
    const c = pos ? 0.45 : -0.45;
    const sd = 0.17 + noise * 0.25;
    return { x: clamp(c + sd * rng.normal()), y: clamp(c + sd * rng.normal()), label: pos ? 1 : -1 } as Point;
  });

const spiral: Gen = (n, noise, rng) =>
  Array.from({ length: n }, (_, i) => {
    const arm = i % 2;
    const f = rng.next();
    const r = 0.1 + 0.85 * f;
    const t = f * 3.2 * Math.PI + arm * Math.PI;
    return { x: clamp(r * Math.cos(t) + noise * 0.2 * rng.normal()), y: clamp(r * Math.sin(t) + noise * 0.2 * rng.normal()), label: arm === 0 ? 1 : -1 } as Point;
  });

export const DATASETS: Record<DatasetName, Gen> = { circle, xor, gauss, spiral };

/** Input features offered by the playground: a feature set is a prefix of this list. */
export type Feature = { id: string; label: string; f: (p: { x: number; y: number }) => number };
export const FEATURES: Feature[] = [
  { id: "x1", label: "x₁", f: (p) => p.x },
  { id: "x2", label: "x₂", f: (p) => p.y },
  { id: "x1sq", label: "x₁²", f: (p) => p.x * p.x },
  { id: "x2sq", label: "x₂²", f: (p) => p.y * p.y },
  { id: "x1x2", label: "x₁x₂", f: (p) => p.x * p.y },
  { id: "sin1", label: "sin x₁", f: (p) => Math.sin(Math.PI * p.x) },
  { id: "sin2", label: "sin x₂", f: (p) => Math.sin(Math.PI * p.y) },
];
export const FEATURE_SETS = { plain: 2, squares: 5, sines: 7 } as const;
