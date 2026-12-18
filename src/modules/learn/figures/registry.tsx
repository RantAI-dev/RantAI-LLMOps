"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

import { FIGURE_HEIGHTS, type FigureId } from "@/modules/learn/figures/ids";

function Skeleton({ id }: { id: FigureId }) {
  return (
    <div
      aria-busy="true"
      data-figure-loading={id}
      style={{ height: FIGURE_HEIGHTS[id] }}
      className="my-6 animate-pulse rounded-lg border border-border bg-surface-2/40"
    />
  );
}

/** Figure id to component. Each entry is a separate chunk, fetched only on a lesson page that shows it. */
export const FIGURES: Record<FigureId, ComponentType> = {
  "a1-dot": dynamic(() => import("@/modules/learn/figures/a1-dot"), {
    ssr: false,
    loading: () => <Skeleton id="a1-dot" />,
  }),
  "a1-matmul": dynamic(() => import("@/modules/learn/figures/a1-matmul"), {
    ssr: false,
    loading: () => <Skeleton id="a1-matmul" />,
  }),
  "a1-space": dynamic(() => import("@/modules/learn/figures/a1-space"), {
    ssr: false,
    loading: () => <Skeleton id="a1-space" />,
  }),
  "a2-neuron": dynamic(() => import("@/modules/learn/figures/a2-neuron"), {
    ssr: false,
    loading: () => <Skeleton id="a2-neuron" />,
  }),
  "a2-acts": dynamic(() => import("@/modules/learn/figures/a2-acts"), {
    ssr: false,
    loading: () => <Skeleton id="a2-acts" />,
  }),
  "a2-layer": dynamic(() => import("@/modules/learn/figures/a2-layer"), {
    ssr: false,
    loading: () => <Skeleton id="a2-layer" />,
  }),
};
