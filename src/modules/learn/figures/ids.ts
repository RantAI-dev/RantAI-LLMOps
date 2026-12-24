/**
 * Every interactive figure of the course, by id, with the height (px) its placeholder reserves while the figure's
 * chunk loads so the page does not jump. The component of each id lives in `figures/<id>.tsx` and is wired up in
 * `registry.ts`. Ids are `<lesson>-<name>`.
 */
export const FIGURE_HEIGHTS = {
  "a1-dot": 564,
  "a1-matmul": 526,
  "a1-space": 500,
  "a2-neuron": 548,
  "a2-acts": 488,
  "a2-layer": 556,
  "a3-playground": 899,
  "a4-descent": 428,
  "a4-chain": 660,
  "a5-softmax": 602,
  "a5-surprise": 467,
  "a6-optim": 518,
  "a6-schedule": 641,
  "a7-gap": 529,
  "a8-depth": 738,
  "a8-curves": 571,
  "b1-split": 526,
  "b1-merge": 476,
  "b1-encode": 442,
  "b2-embed": 826,
  "b2-arith": 358,
  "b3-ngram": 628,
  "b4-window": 683,
  "b5-bptt": 782,
  "c1-bottleneck": 608,
  "c2-qkv": 744,
  "c3-matrix": 874,
  "c4-heads": 1131,
  "c5-rope": 699,
  "c6-resid": 742,
  "c6-mlp": 653,
  "c7-norm": 530,
  "c8-flow": 570,
  "c9-sample": 586,
  "c9-generate": 416,
  "c10-circuits": 570,
  "c11-shape": 898,
  "c12-count": 666,
  "d1-train": 716,
  "d2-scale": 529,
  "d3-lora": 623,
  "d4-template": 536,
  "d5-ppo": 634,
  "d6-bench": 790,
  "d7-rlvr": 794,
  "d8-distil": 714,
  "d9-eval": 600,
  "e1-quant": 616,
  "e2-kv": 560,
  "e3-moe": 706,
  "e4-spec": 748,
  "e5-serve": 586,
  "e6-roof": 734,
  "e7-flash": 516,
  "f1-gguf": 474,
  "f2-lens": 603,
  "f3-steer": 878,
  "f4-calib": 606,
  "g1-catalogue": 1033,
  "g2-shared": 511,
  "g2-recipe": 710,
  "g3-sparse": 824,
  "g3-routing": 628,
  "g4-cache": 632,
  "g5-hybrid": 648,
  "g6-loop": 725,
  "g7-ternary": 851,
  "g8-modes": 668,
  "g9-draft": 670,
  "g10-sealion": 687,
  "r1-grid": 755,
  "r2-qlearn": 761,
  "r3-pg": 607,
  "r4-race": 806,
  "r5-dagger": 706,
  "r5-bt": 752,
  "r6-mcts": 670,
  "s1-cost": 905,
  "s2-fuse": 798,
  "s3-formats": 797,
  "s4-plan": 980,
  "s5-crawl": 1128,
  "s6-fit": 868,
} as const;

export type FigureId = keyof typeof FIGURE_HEIGHTS;

export const FIGURE_IDS = Object.keys(FIGURE_HEIGHTS) as FigureId[];

export function isFigureId(id: string): id is FigureId {
  return Object.prototype.hasOwnProperty.call(FIGURE_HEIGHTS, id);
}

/** What a lesson may pass to a figure besides its id. Most figures take nothing. */
export type FigureProps = { variant?: string };

/** The views a figure can be opened on (`{ kind: "figure", id, variant }` in a lesson); an id missing here accepts none. */
export const FIGURE_VARIANTS: Partial<Record<FigureId, readonly string[]>> = { "g1-catalogue": ["licence"] };
