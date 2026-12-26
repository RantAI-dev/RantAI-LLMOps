"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

import { FIGURE_HEIGHTS, type FigureId, type FigureProps } from "@/modules/learn/figures/ids";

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
export const FIGURES: Record<FigureId, ComponentType<FigureProps>> = {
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
  "b1-split": dynamic(() => import("@/modules/learn/figures/b1-split"), {
    ssr: false,
    loading: () => <Skeleton id="b1-split" />,
  }),
  "b1-merge": dynamic(() => import("@/modules/learn/figures/b1-merge"), {
    ssr: false,
    loading: () => <Skeleton id="b1-merge" />,
  }),
  "b1-encode": dynamic(() => import("@/modules/learn/figures/b1-encode"), {
    ssr: false,
    loading: () => <Skeleton id="b1-encode" />,
  }),
  "b2-embed": dynamic(() => import("@/modules/learn/figures/b2-embed"), {
    ssr: false,
    loading: () => <Skeleton id="b2-embed" />,
  }),
  "b2-arith": dynamic(() => import("@/modules/learn/figures/b2-arith"), {
    ssr: false,
    loading: () => <Skeleton id="b2-arith" />,
  }),
  "b3-ngram": dynamic(() => import("@/modules/learn/figures/b3-ngram"), {
    ssr: false,
    loading: () => <Skeleton id="b3-ngram" />,
  }),
  "b4-window": dynamic(() => import("@/modules/learn/figures/b4-window"), {
    ssr: false,
    loading: () => <Skeleton id="b4-window" />,
  }),
  "b5-bptt": dynamic(() => import("@/modules/learn/figures/b5-bptt"), {
    ssr: false,
    loading: () => <Skeleton id="b5-bptt" />,
  }),
  "c1-bottleneck": dynamic(() => import("@/modules/learn/figures/c1-bottleneck"), {
    ssr: false,
    loading: () => <Skeleton id="c1-bottleneck" />,
  }),
  "c2-qkv": dynamic(() => import("@/modules/learn/figures/c2-qkv"), {
    ssr: false,
    loading: () => <Skeleton id="c2-qkv" />,
  }),
  "c3-matrix": dynamic(() => import("@/modules/learn/figures/c3-matrix"), {
    ssr: false,
    loading: () => <Skeleton id="c3-matrix" />,
  }),
  "c4-heads": dynamic(() => import("@/modules/learn/figures/c4-heads"), {
    ssr: false,
    loading: () => <Skeleton id="c4-heads" />,
  }),
  "c5-rope": dynamic(() => import("@/modules/learn/figures/c5-rope"), {
    ssr: false,
    loading: () => <Skeleton id="c5-rope" />,
  }),
  "c6-resid": dynamic(() => import("@/modules/learn/figures/c6-resid"), {
    ssr: false,
    loading: () => <Skeleton id="c6-resid" />,
  }),
  "c6-mlp": dynamic(() => import("@/modules/learn/figures/c6-mlp"), {
    ssr: false,
    loading: () => <Skeleton id="c6-mlp" />,
  }),
  "c7-norm": dynamic(() => import("@/modules/learn/figures/c7-norm"), {
    ssr: false,
    loading: () => <Skeleton id="c7-norm" />,
  }),
  "c8-flow": dynamic(() => import("@/modules/learn/figures/c8-flow"), {
    ssr: false,
    loading: () => <Skeleton id="c8-flow" />,
  }),
  "c9-sample": dynamic(() => import("@/modules/learn/figures/c9-sample"), {
    ssr: false,
    loading: () => <Skeleton id="c9-sample" />,
  }),
  "c9-generate": dynamic(() => import("@/modules/learn/figures/c9-generate"), {
    ssr: false,
    loading: () => <Skeleton id="c9-generate" />,
  }),
  "c10-circuits": dynamic(() => import("@/modules/learn/figures/c10-circuits"), {
    ssr: false,
    loading: () => <Skeleton id="c10-circuits" />,
  }),
  "c11-shape": dynamic(() => import("@/modules/learn/figures/c11-shape"), {
    ssr: false,
    loading: () => <Skeleton id="c11-shape" />,
  }),
  "c12-count": dynamic(() => import("@/modules/learn/figures/c12-count"), {
    ssr: false,
    loading: () => <Skeleton id="c12-count" />,
  }),
  "d1-train": dynamic(() => import("@/modules/learn/figures/d1-train"), {
    ssr: false,
    loading: () => <Skeleton id="d1-train" />,
  }),
  "d2-scale": dynamic(() => import("@/modules/learn/figures/d2-scale"), {
    ssr: false,
    loading: () => <Skeleton id="d2-scale" />,
  }),
  "d3-lora": dynamic(() => import("@/modules/learn/figures/d3-lora"), {
    ssr: false,
    loading: () => <Skeleton id="d3-lora" />,
  }),
  "d4-template": dynamic(() => import("@/modules/learn/figures/d4-template"), {
    ssr: false,
    loading: () => <Skeleton id="d4-template" />,
  }),
  "d5-ppo": dynamic(() => import("@/modules/learn/figures/d5-ppo"), {
    ssr: false,
    loading: () => <Skeleton id="d5-ppo" />,
  }),
  "d6-bench": dynamic(() => import("@/modules/learn/figures/d6-bench"), {
    ssr: false,
    loading: () => <Skeleton id="d6-bench" />,
  }),
  "d7-rlvr": dynamic(() => import("@/modules/learn/figures/d7-rlvr"), {
    ssr: false,
    loading: () => <Skeleton id="d7-rlvr" />,
  }),
  "d8-distil": dynamic(() => import("@/modules/learn/figures/d8-distil"), {
    ssr: false,
    loading: () => <Skeleton id="d8-distil" />,
  }),
  "d9-eval": dynamic(() => import("@/modules/learn/figures/d9-eval"), {
    ssr: false,
    loading: () => <Skeleton id="d9-eval" />,
  }),
  "e1-quant": dynamic(() => import("@/modules/learn/figures/e1-quant"), {
    ssr: false,
    loading: () => <Skeleton id="e1-quant" />,
  }),
  "e2-kv": dynamic(() => import("@/modules/learn/figures/e2-kv"), {
    ssr: false,
    loading: () => <Skeleton id="e2-kv" />,
  }),
  "e3-moe": dynamic(() => import("@/modules/learn/figures/e3-moe"), {
    ssr: false,
    loading: () => <Skeleton id="e3-moe" />,
  }),
  "e4-spec": dynamic(() => import("@/modules/learn/figures/e4-spec"), {
    ssr: false,
    loading: () => <Skeleton id="e4-spec" />,
  }),
  "e5-serve": dynamic(() => import("@/modules/learn/figures/e5-serve"), {
    ssr: false,
    loading: () => <Skeleton id="e5-serve" />,
  }),
  "e6-roof": dynamic(() => import("@/modules/learn/figures/e6-roof"), {
    ssr: false,
    loading: () => <Skeleton id="e6-roof" />,
  }),
  "e7-flash": dynamic(() => import("@/modules/learn/figures/e7-flash"), {
    ssr: false,
    loading: () => <Skeleton id="e7-flash" />,
  }),
  "f1-gguf": dynamic(() => import("@/modules/learn/figures/f1-gguf"), {
    ssr: false,
    loading: () => <Skeleton id="f1-gguf" />,
  }),
  "f2-lens": dynamic(() => import("@/modules/learn/figures/f2-lens"), {
    ssr: false,
    loading: () => <Skeleton id="f2-lens" />,
  }),
  "f3-steer": dynamic(() => import("@/modules/learn/figures/f3-steer"), {
    ssr: false,
    loading: () => <Skeleton id="f3-steer" />,
  }),
  "f4-calib": dynamic(() => import("@/modules/learn/figures/f4-calib"), {
    ssr: false,
    loading: () => <Skeleton id="f4-calib" />,
  }),
  "g1-catalogue": dynamic(() => import("@/modules/learn/figures/g1-catalogue"), {
    ssr: false,
    loading: () => <Skeleton id="g1-catalogue" />,
  }),
  "g2-shared": dynamic(() => import("@/modules/learn/figures/g2-shared"), {
    ssr: false,
    loading: () => <Skeleton id="g2-shared" />,
  }),
  "g2-recipe": dynamic(() => import("@/modules/learn/figures/g2-recipe"), {
    ssr: false,
    loading: () => <Skeleton id="g2-recipe" />,
  }),
  "g3-sparse": dynamic(() => import("@/modules/learn/figures/g3-sparse"), {
    ssr: false,
    loading: () => <Skeleton id="g3-sparse" />,
  }),
  "g3-routing": dynamic(() => import("@/modules/learn/figures/g3-routing"), {
    ssr: false,
    loading: () => <Skeleton id="g3-routing" />,
  }),
  "g4-cache": dynamic(() => import("@/modules/learn/figures/g4-cache"), {
    ssr: false,
    loading: () => <Skeleton id="g4-cache" />,
  }),
  "g5-hybrid": dynamic(() => import("@/modules/learn/figures/g5-hybrid"), {
    ssr: false,
    loading: () => <Skeleton id="g5-hybrid" />,
  }),
  "g6-loop": dynamic(() => import("@/modules/learn/figures/g6-loop"), {
    ssr: false,
    loading: () => <Skeleton id="g6-loop" />,
  }),
  "g7-ternary": dynamic(() => import("@/modules/learn/figures/g7-ternary"), {
    ssr: false,
    loading: () => <Skeleton id="g7-ternary" />,
  }),
  "g8-modes": dynamic(() => import("@/modules/learn/figures/g8-modes"), {
    ssr: false,
    loading: () => <Skeleton id="g8-modes" />,
  }),
  "g9-draft": dynamic(() => import("@/modules/learn/figures/g9-draft"), {
    ssr: false,
    loading: () => <Skeleton id="g9-draft" />,
  }),
  "g10-sealion": dynamic(() => import("@/modules/learn/figures/g10-sealion"), {
    ssr: false,
    loading: () => <Skeleton id="g10-sealion" />,
  }),
  "r1-grid": dynamic(() => import("@/modules/learn/figures/r1-grid"), {
    ssr: false,
    loading: () => <Skeleton id="r1-grid" />,
  }),
  "r2-qlearn": dynamic(() => import("@/modules/learn/figures/r2-qlearn"), {
    ssr: false,
    loading: () => <Skeleton id="r2-qlearn" />,
  }),
  "r3-pg": dynamic(() => import("@/modules/learn/figures/r3-pg"), {
    ssr: false,
    loading: () => <Skeleton id="r3-pg" />,
  }),
  "r4-race": dynamic(() => import("@/modules/learn/figures/r4-race"), {
    ssr: false,
    loading: () => <Skeleton id="r4-race" />,
  }),
  "r5-dagger": dynamic(() => import("@/modules/learn/figures/r5-dagger"), {
    ssr: false,
    loading: () => <Skeleton id="r5-dagger" />,
  }),
  "r5-bt": dynamic(() => import("@/modules/learn/figures/r5-bt"), {
    ssr: false,
    loading: () => <Skeleton id="r5-bt" />,
  }),
  "r6-mcts": dynamic(() => import("@/modules/learn/figures/r6-mcts"), {
    ssr: false,
    loading: () => <Skeleton id="r6-mcts" />,
  }),
  "s1-cost": dynamic(() => import("@/modules/learn/figures/s1-cost"), {
    ssr: false,
    loading: () => <Skeleton id="s1-cost" />,
  }),
  "s2-fuse": dynamic(() => import("@/modules/learn/figures/s2-fuse"), {
    ssr: false,
    loading: () => <Skeleton id="s2-fuse" />,
  }),
  "s3-formats": dynamic(() => import("@/modules/learn/figures/s3-formats"), {
    ssr: false,
    loading: () => <Skeleton id="s3-formats" />,
  }),
  "s4-plan": dynamic(() => import("@/modules/learn/figures/s4-plan"), {
    ssr: false,
    loading: () => <Skeleton id="s4-plan" />,
  }),
  "s5-crawl": dynamic(() => import("@/modules/learn/figures/s5-crawl"), {
    ssr: false,
    loading: () => <Skeleton id="s5-crawl" />,
  }),
  "s6-fit": dynamic(() => import("@/modules/learn/figures/s6-fit"), {
    ssr: false,
    loading: () => <Skeleton id="s6-fit" />,
  }),
  "m1-conv": dynamic(() => import("@/modules/learn/figures/m1-conv"), {
    ssr: false,
    loading: () => <Skeleton id="m1-conv" />,
  }),
  "m1-stack": dynamic(() => import("@/modules/learn/figures/m1-stack"), {
    ssr: false,
    loading: () => <Skeleton id="m1-stack" />,
  }),
  "m2-patches": dynamic(() => import("@/modules/learn/figures/m2-patches"), {
    ssr: false,
    loading: () => <Skeleton id="m2-patches" />,
  }),
  "m3-clip": dynamic(() => import("@/modules/learn/figures/m3-clip"), {
    ssr: false,
    loading: () => <Skeleton id="m3-clip" />,
  }),
  "m4-vlm": dynamic(() => import("@/modules/learn/figures/m4-vlm"), {
    ssr: false,
    loading: () => <Skeleton id="m4-vlm" />,
  }),
  "m5-diffusion": dynamic(() => import("@/modules/learn/figures/m5-diffusion"), {
    ssr: false,
    loading: () => <Skeleton id="m5-diffusion" />,
  }),
  "p1-icl": dynamic(() => import("@/modules/learn/figures/p1-icl"), {
    ssr: false,
    loading: () => <Skeleton id="p1-icl" />,
  }),
  "p2-vote": dynamic(() => import("@/modules/learn/figures/p2-vote"), {
    ssr: false,
    loading: () => <Skeleton id="p2-vote" />,
  }),
  "p3-rag": dynamic(() => import("@/modules/learn/figures/p3-rag"), {
    ssr: false,
    loading: () => <Skeleton id="p3-rag" />,
  }),
  "p4-agent": dynamic(() => import("@/modules/learn/figures/p4-agent"), {
    ssr: false,
    loading: () => <Skeleton id="p4-agent" />,
  }),
  "p5-judge": dynamic(() => import("@/modules/learn/figures/p5-judge"), {
    ssr: false,
    loading: () => <Skeleton id="p5-judge" />,
  }),
  "p6-inject": dynamic(() => import("@/modules/learn/figures/p6-inject"), {
    ssr: false,
    loading: () => <Skeleton id="p6-inject" />,
  }),
};
