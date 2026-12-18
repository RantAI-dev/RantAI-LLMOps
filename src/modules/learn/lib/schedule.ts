export type Schedule = { peak: number; warmup: number; steps: number };

/** Share of the peak rate the decay never goes below. */
export const FLOOR = 0.1;

/**
 * Learning rate at `step`: a linear warm-up to `peak` over `warmup` steps, multiplied by a cosine decay that falls from
 * 1 to the floor (0.1) over the whole run: lr(s) = peak * min(1, s/w) * (0.9 * (1 + cos(pi s / S)) / 2 + 0.1).
 */
export function lrAt(step: number, { peak, warmup, steps }: Schedule): number {
  const ramp = warmup > 0 ? Math.min(1, step / warmup) : 1;
  const cos = (1 + Math.cos((Math.PI * Math.min(step, steps)) / steps)) / 2;
  return peak * ramp * ((1 - FLOOR) * cos + FLOOR);
}
