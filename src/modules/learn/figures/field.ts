import { mix, type Palette } from "@/modules/learn/figures/use-theme-colors";

/**
 * Paints a scalar field over the square [-half, half]^2 onto a canvas: blue where `f` is positive, red where it is
 * negative, the card colour at zero. The canvas is a low-resolution bitmap that the browser scales up smoothly.
 */
export function paintField(canvas: HTMLCanvasElement | null, f: (x: number, y: number) => number, half: number, pal: Palette) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const n = canvas.width;
  // A touch of ink keeps the middle of the scale visible on a dark card too.
  const neutral = mix(pal.card, pal.ink, 0.1);
  const img = ctx.createImageData(n, n);
  for (let j = 0; j < n; j++) {
    const y = half - ((j + 0.5) / n) * 2 * half;
    for (let i = 0; i < n; i++) {
      const x = -half + ((i + 0.5) / n) * 2 * half;
      const t = Math.max(-1, Math.min(1, f(x, y)));
      const c = t >= 0 ? mix(neutral, pal.info, t) : mix(neutral, pal.danger, -t);
      const o = (j * n + i) * 4;
      img.data[o] = c[0];
      img.data[o + 1] = c[1];
      img.data[o + 2] = c[2];
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Paints a ready-made square grid of values in [-1, 1] (row 0 at the top) onto a canvas whose width is the grid size. */
export function paintGrid(canvas: HTMLCanvasElement | null, grid: ArrayLike<number>, pal: Palette) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const n = canvas.width;
  const neutral = mix(pal.card, pal.ink, 0.1);
  const img = ctx.createImageData(n, n);
  for (let k = 0; k < n * n; k++) {
    const t = Math.max(-1, Math.min(1, grid[k]));
    const c = t >= 0 ? mix(neutral, pal.info, t) : mix(neutral, pal.danger, -t);
    img.data[k * 4] = c[0];
    img.data[k * 4 + 1] = c[1];
    img.data[k * 4 + 2] = c[2];
    img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
