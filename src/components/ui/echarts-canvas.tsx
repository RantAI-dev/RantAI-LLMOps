"use client";

import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart, ScatterChart } from "echarts/charts";
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";
import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

// Register only Canvas2D and the chart primitives we actually render (zero WebGL, tree-shakeable).
echarts.use([
  LineChart,
  BarChart,
  HeatmapChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

export type EChartsCanvasProps = {
  option: EChartsCoreOption;
  className?: string;
  height?: number;
  ariaLabel: string;
};

/**
 * Modular ECharts Canvas2D surface. Reads CSS theme variables via ResizeObserver
 * and disposes cleanly on unmount. Always load inside a client boundary (or via
 * `next/dynamic({ ssr: false })`) so chart chunks stay off non-chart routes.
 */
export function EChartsCanvas({ option, className, height = 260, ariaLabel }: EChartsCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={ariaLabel}
      className={cn("w-full min-w-0", className)}
      style={{ height }}
    />
  );
}
