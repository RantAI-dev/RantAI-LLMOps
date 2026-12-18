"use client";

import { useSyncExternalStore } from "react";

/** The design tokens the figures draw with (`--ink`, `--info`, ...), as resolved colours, so both themes work. */
export const PALETTE_VARS = {
  ink: "--ink",
  inkSoft: "--ink-soft",
  inkFaint: "--ink-faint",
  card: "--card",
  surface2: "--surface-2",
  border: "--border",
  info: "--info",
  danger: "--danger",
  success: "--success",
  warning: "--warning",
  purple: "--purple",
} as const;

export type PaletteKey = keyof typeof PALETTE_VARS;
export type Rgb = [number, number, number];
export type Palette = Record<PaletteKey, Rgb>;

const FALLBACK: Palette = {
  ink: [26, 26, 26],
  inkSoft: [102, 102, 102],
  inkFaint: [140, 140, 140],
  card: [255, 255, 255],
  surface2: [235, 233, 228],
  border: [220, 217, 210],
  info: [37, 99, 235],
  danger: [220, 38, 38],
  success: [21, 128, 61],
  warning: [180, 83, 9],
  purple: [124, 58, 237],
};

export const css = (c: Rgb, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

let probe: CanvasRenderingContext2D | null | undefined;
/** Any CSS colour (hex, oklch, ...) to RGB, by letting a 1x1 canvas parse it. */
function toRgb(value: string, fallback: Rgb): Rgb {
  if (probe === undefined) {
    try {
      probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    } catch {
      probe = null;
    }
  }
  if (!probe || !value) return fallback;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

let sig = "";
let cached: Palette = FALLBACK;

function snapshot(): Palette {
  if (typeof document === "undefined") return FALLBACK;
  const cs = getComputedStyle(document.documentElement);
  const raw = (Object.values(PALETTE_VARS) as string[]).map((v) => cs.getPropertyValue(v).trim());
  const s = raw.join("|");
  if (s !== sig) {
    sig = s;
    const out = { ...FALLBACK };
    (Object.keys(PALETTE_VARS) as PaletteKey[]).forEach((k, i) => {
      out[k] = toRgb(raw[i], FALLBACK[k]);
    });
    cached = out;
  }
  return cached;
}

function subscribe(cb: () => void) {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  return () => mo.disconnect();
}

/** The figure palette; re-read whenever the theme switches. */
export function useThemeColors(): Palette {
  return useSyncExternalStore(subscribe, snapshot, () => FALLBACK);
}
