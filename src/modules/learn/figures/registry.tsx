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
  "a3-playground": dynamic(() => import("@/modules/learn/figures/a3-playground"), {
    ssr: false,
    loading: () => <Skeleton id="a3-playground" />,
  }),
  "a4-descent": dynamic(() => import("@/modules/learn/figures/a4-descent"), {
    ssr: false,
    loading: () => <Skeleton id="a4-descent" />,
  }),
  "a4-chain": dynamic(() => import("@/modules/learn/figures/a4-chain"), {
    ssr: false,
    loading: () => <Skeleton id="a4-chain" />,
  }),
  "a5-softmax": dynamic(() => import("@/modules/learn/figures/a5-softmax"), {
    ssr: false,
    loading: () => <Skeleton id="a5-softmax" />,
  }),
  "a5-surprise": dynamic(() => import("@/modules/learn/figures/a5-surprise"), {
    ssr: false,
    loading: () => <Skeleton id="a5-surprise" />,
  }),
  "a6-optim": dynamic(() => import("@/modules/learn/figures/a6-optim"), {
    ssr: false,
    loading: () => <Skeleton id="a6-optim" />,
  }),
  "a6-schedule": dynamic(() => import("@/modules/learn/figures/a6-schedule"), {
    ssr: false,
    loading: () => <Skeleton id="a6-schedule" />,
  }),
  "a7-gap": dynamic(() => import("@/modules/learn/figures/a7-gap"), {
    ssr: false,
    loading: () => <Skeleton id="a7-gap" />,
  }),
  "a8-depth": dynamic(() => import("@/modules/learn/figures/a8-depth"), {
    ssr: false,
    loading: () => <Skeleton id="a8-depth" />,
  }),
  "a8-curves": dynamic(() => import("@/modules/learn/figures/a8-curves"), {
    ssr: false,
    loading: () => <Skeleton id="a8-curves" />,
  }),
};
