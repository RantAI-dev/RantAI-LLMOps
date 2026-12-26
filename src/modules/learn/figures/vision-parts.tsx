"use client";

import { useEffect, useRef } from "react";

import { mix, type Palette, type Rgb } from "@/modules/learn/figures/use-theme-colors";

/** A small bitmap shown crisp at any size (the pixels of an image, a feature map, one patch's vector). Not a figure itself. */
export function PixelCanvas({
  w,
  h,
  rgba,
  label,
  className,
  style,
}: {
  w: number;
  h: number;
  rgba: Uint8ClampedArray;
  label: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  }, [rgba, w, h]);
  return <canvas ref={ref} width={w} height={h} role="img" aria-label={label} className={className} style={{ imageRendering: "pixelated", ...style }} />;
}

/** A grey ramp from the card colour (0) to the ink colour (1): an image reads as an image in either theme. */
export const grayOf = (pal: Palette) => (v: number): Rgb => mix(pal.card, pal.ink, Math.min(1, Math.max(0, v)));

/** Blue above zero, orange below, the card colour at zero. `v` is in [-1, 1]. */
export const signOf = (pal: Palette) => (v: number): Rgb => {
  const k = Math.min(1, Math.abs(v));
  return mix(pal.card, v < 0 ? pal.warning : pal.info, k * 0.9);
};

/** Packs an array of colours into canvas pixels. */
export function toRgba(n: number, at: (i: number) => Rgb): Uint8ClampedArray {
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const c = at(i);
    out[4 * i] = c[0];
    out[4 * i + 1] = c[1];
    out[4 * i + 2] = c[2];
    out[4 * i + 3] = 255;
  }
  return out;
}

/**
 * A little landscape (sky, sun, hill, a house with a roof, a tree, a cloud) drawn at R×R pixels from shapes in a 100×100 frame, in the figure
 * palette. M2 cuts it into patches and M4 into tiles. Returns RGB triples, three numbers per pixel (what the flattened patch vector holds).
 */
export function sceneRgb(R: number, pal: Palette): Uint8ClampedArray {
  const sky = mix(pal.surface2, pal.info, 0.32);
  const hill = mix(pal.surface2, pal.success, 0.55);
  const cloud = mix(pal.card, pal.surface2, 0.35);
  const out = new Uint8ClampedArray(R * R * 3);
  const u = 100 / R;
  const inEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let py = 0; py < R; py++)
    for (let px = 0; px < R; px++) {
      const x = (px + 0.5) * u;
      const y = (py + 0.5) * u;
      let c: Rgb = sky;
      if (y > 66 + 6 * Math.sin(x / 13)) c = hill;
      if (inEllipse(x, y, 76, 22, 10, 10)) c = pal.warning;
      if (x >= 18 && x <= 44 && y >= 46 && y <= 70) c = pal.purple;
      if (y >= 32 && y <= 47 && Math.abs(x - 31) <= ((y - 32) / 15) * 17) c = pal.danger;
      if (x >= 27 && x <= 34 && y >= 57 && y <= 70) c = pal.card;
      if (x >= 36 && x <= 41 && y >= 51 && y <= 56) c = mix(pal.card, pal.ink, 0.15);
      if (x >= 70 && x <= 74 && y >= 52 && y <= 72) c = pal.inkSoft;
      if (inEllipse(x, y, 72, 46, 10, 10)) c = mix(pal.success, pal.ink, 0.15);
      if (inEllipse(x, y, 30, 16, 11, 4) || inEllipse(x, y, 38, 13, 7, 4)) c = cloud;
      const o = 3 * (py * R + px);
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
    }
  return out;
}
