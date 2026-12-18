import type { ReactNode } from "react";

export type PlotSeries = { points: readonly (readonly [number, number])[]; className: string; dash?: string; width?: number };
export type PlotFrame = { w: number; h: number; l: number; r: number; t: number; b: number };

/** Linear scales of a plot area; `X`/`Y` turn data values into SVG coordinates. */
export function plotScales(f: PlotFrame, xr: readonly [number, number], yr: readonly [number, number]) {
  const X = (v: number) => f.l + ((v - xr[0]) / (xr[1] - xr[0] || 1)) * (f.w - f.l - f.r);
  const Y = (v: number) => f.h - f.b - ((v - yr[0]) / (yr[1] - yr[0] || 1)) * (f.h - f.t - f.b);
  return { X, Y };
}

/** A small SVG line chart with axes, ticks and labels, drawn in the design tokens (works in both themes). */
export function LinePlot({
  frame,
  x,
  y,
  xTicks,
  yTicks,
  xFormat = String,
  yFormat = String,
  xLabel,
  yLabel,
  series,
  label,
  children,
}: {
  frame: PlotFrame;
  x: readonly [number, number];
  y: readonly [number, number];
  xTicks: number[];
  yTicks: number[];
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  xLabel?: string;
  yLabel?: string;
  series: PlotSeries[];
  /** Accessible description of the chart. */
  label: string;
  /** Extra SVG drawn on top, given the scales. */
  children?: (s: ReturnType<typeof plotScales>) => ReactNode;
}) {
  const s = plotScales(frame, x, y);
  const clamp = (v: number) => Math.max(y[0], Math.min(y[1], v));
  return (
    <svg viewBox={`0 0 ${frame.w} ${frame.h}`} role="img" aria-label={label} className="w-full">
      {yTicks.map((v) => (
        <g key={`y${v}`}>
          <line x1={frame.l} x2={frame.w - frame.r} y1={s.Y(v)} y2={s.Y(v)} className={v === y[0] ? "stroke-ink-faint" : "stroke-border"} strokeDasharray={v === y[0] ? undefined : "3 3"} />
          <text x={frame.l - 6} y={s.Y(v) + 3.5} textAnchor="end" className="fill-ink-soft text-[10px]">
            {yFormat(v)}
          </text>
        </g>
      ))}
      {xTicks.map((v) => (
        <text key={`x${v}`} x={s.X(v)} y={frame.h - frame.b + 14} textAnchor="middle" className="fill-ink-soft text-[10px]">
          {xFormat(v)}
        </text>
      ))}
      {xLabel ? (
        <text x={(frame.l + frame.w - frame.r) / 2} y={frame.h - 4} textAnchor="middle" className="fill-ink-soft text-[10px]">
          {xLabel}
        </text>
      ) : null}
      {yLabel ? (
        <text x={frame.l} y={frame.t - 4} textAnchor="start" className="fill-ink-soft text-[10px]">
          {yLabel}
        </text>
      ) : null}
      {series.map((ser, i) => (
        <polyline
          key={i}
          fill="none"
          strokeWidth={ser.width ?? 2}
          strokeLinejoin="round"
          strokeDasharray={ser.dash}
          className={ser.className}
          points={ser.points.map((p) => `${s.X(p[0]).toFixed(1)},${s.Y(clamp(p[1])).toFixed(1)}`).join(" ")}
        />
      ))}
      {children?.(s)}
    </svg>
  );
}
